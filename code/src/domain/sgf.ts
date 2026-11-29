/**
 * SGF 棋谱导入（只读、仅主线、19 路）。
 *
 * 设计边界（刻意保守，不做「大概能跑」的猜测）：
 * - **仅主线**：遇到分支只取第一条变化，并在 `warnings` 中明确告知忽略了多少分支；
 *   导入器不提供分支切换，也不是 SGF 编辑器。
 * - **忠实回放**：每一步经 `playRecordAction` 裁定，提子/禁入/简单劫与对局模式同一套实现，
 *   但不受「连续两次停着即终局」的闸门限制，可回放真实终局停着与收单官。
 * - **不静默修正**：棋谱里出现非法手（占点、自杀、立即回劫）直接报错并给出手数与坐标，
 *   绝不改写棋谱去凑合法；调用方据此保持原局面不变。
 * - **开局摆子**：支持根节点 `AB` / `AW` / `PL` 与 `HA`（让子棋），其它节点的摆子、
 *   `AE` 等一律显式拒绝，不做部分支持。
 * - **尺寸与编码**：只接受 `SZ` 缺省或 `SZ[19]`；文本按严格 UTF-8 解码，失败再尝试 GBK，
 *   两者都失败即报编码错误，不用替换字符蒙过去。
 */

import { BOARD_SIZE, formatCoordinate, type Color } from './board';
import {
  createRulePosition,
  playRecordAction,
  type RulePosition,
} from './rules';

/** 文本上限：4 MiB（19 路单局主线远小于此，留足批注空间）。 */
export const SGF_MAX_BYTES = 4 * 1024 * 1024;

/** 主线手数上限：5000 手。 */
export const SGF_MAX_MOVES = 5000;

/** 节点总数上限：20000（防止超长垃圾输入阻塞界面）。 */
export const SGF_MAX_NODES = 20000;

export type SgfErrorCode =
  | 'empty'
  | 'too-large'
  | 'encoding'
  | 'syntax'
  | 'board-size'
  | 'unsupported'
  | 'illegal-move'
  | 'no-moves';

/** 导入失败的唯一异常类型；`message` 已经是可直接展示的中文说明。 */
export class SgfImportError extends Error {
  readonly code: SgfErrorCode;

  constructor(code: SgfErrorCode, message: string) {
    super(message);
    this.name = 'SgfImportError';
    this.code = code;
  }
}

/** 一手棋：`index` 为 null 表示停着。 */
export type SgfRecordMove = Readonly<{
  /** 从 1 开始的手数（停着也计数，与规则对局一致）。 */
  stepNumber: number;
  color: Color;
  index: number | null;
  /** 坐标文本；停着为 null。 */
  coordinate: string | null;
  /** 该手节点自带的纯文本批注（SGF `C`），按纯文本展示，不解析 HTML。 */
  comment: string | null;
}>;

/** 棋谱元数据：全部可选，缺失为 null（界面据此隐藏，不编造）。 */
export type SgfRecordMetadata = Readonly<{
  blackPlayer: string | null;
  whitePlayer: string | null;
  blackRank: string | null;
  whiteRank: string | null;
  date: string | null;
  event: string | null;
  result: string | null;
  gameName: string | null;
  handicap: number | null;
  komi: number | null;
  rules: string | null;
  place: string | null;
}>;

/** 导入后的棋谱：主线快照 + 元数据 + 明确的局限说明。 */
export type SgfRecord = Readonly<{
  metadata: SgfRecordMetadata;
  /** 开局摆子（让子/摆子初局）。 */
  setup: Readonly<{ black: readonly number[]; white: readonly number[] }>;
  /** 主线着法（不含摆子）。 */
  moves: readonly SgfRecordMove[];
  /** 快照序列：长度 = moves.length + 1，第 0 项为摆子后的初局。 */
  snapshots: readonly RulePosition[];
  /** 首手执子方（由 `PL` / `HA` / 默认黑先推导）。 */
  firstColor: Color;
  /** 被忽略的分支数量（> 0 时界面必须提示「仅回放主线」）。 */
  ignoredBranches: number;
  /** 已识别但未参与回放的属性名（如标记类属性）。 */
  ignoredProperties: readonly string[];
  /** 需要向用户明说的局限（分支、让子缺摆子等）。 */
  warnings: readonly string[];
}>;

/* ------------------------------------------------------------------ *
 * 1. 编码
 * ------------------------------------------------------------------ */

/**
 * 把文件字节解码为文本。
 *
 * 先按严格 UTF-8 解码；失败后退到 GBK（历史中文棋谱常见）；仍失败则报错，
 * 绝不使用替换字符继续解析（那会静默损坏棋手名与批注）。
 */
export function decodeSgfBytes(bytes: ArrayBuffer): string {
  if (bytes.byteLength === 0) {
    throw new SgfImportError('empty', '这个文件是空的，没有可导入的棋谱内容。');
  }
  if (bytes.byteLength > SGF_MAX_BYTES) {
    throw new SgfImportError(
      'too-large',
      `文件 ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB 超过 ${SGF_MAX_BYTES / 1024 / 1024} MB 上限。`,
    );
  }

  const utf8 = tryDecode(bytes, 'utf-8');
  if (utf8 !== null) {
    return utf8.replace(/^\uFEFF/, '');
  }

  const gbk = tryDecode(bytes, 'gbk');
  if (gbk !== null) {
    return gbk;
  }

  throw new SgfImportError(
    'encoding',
    '无法识别文件编码（既不是 UTF-8 也不是 GBK），请先另存为 UTF-8 再导入。',
  );
}

function tryDecode(bytes: ArrayBuffer, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * 2. 语法解析（SGF 集合 → 游戏树 → 主线节点序列）
 * ------------------------------------------------------------------ */

type RawNode = Readonly<Record<string, readonly string[]>>;

type RawTree = Readonly<{
  nodes: readonly RawNode[];
  branches: readonly RawTree[];
}>;

class SgfScanner {
  private position = 0;
  private nodeCount = 0;

  constructor(private readonly text: string) {}

  get index(): number {
    return this.position;
  }

  atEnd(): boolean {
    return this.position >= this.text.length;
  }

  peek(offset = 0): string | undefined {
    return this.text[this.position + offset];
  }

  skipWhitespace(): void {
    while (!this.atEnd() && /\s/.test(this.text[this.position]!)) {
      this.position += 1;
    }
  }

  expect(char: string): void {
    this.skipWhitespace();
    if (this.peek() !== char) {
      throw this.syntaxError(`这里应当是「${char}」`);
    }
    this.position += 1;
  }

  parseCollection(): RawTree {
    this.skipWhitespace();
    if (this.atEnd()) {
      throw new SgfImportError('empty', '文件里没有 SGF 内容（找不到以「(」开头的游戏树）。');
    }
    const tree = this.parseGameTree();
    this.skipWhitespace();
    // 允许文件里有多局：只取第一局，其余忽略（调用方会收到提示）。
    return tree;
  }

  private parseGameTree(): RawTree {
    this.expect('(');

    const nodes: RawNode[] = [];
    const branches: RawTree[] = [];

    for (;;) {
      this.skipWhitespace();
      const next = this.peek();
      if (next === undefined) {
        throw this.syntaxError('游戏树没有闭合的「)」');
      }
      if (next === ')') {
        this.position += 1;
        break;
      }
      if (next === '(') {
        branches.push(this.parseGameTree());
        continue;
      }
      if (next === ';') {
        this.position += 1;
        nodes.push(this.parseNode());
        continue;
      }
      throw this.syntaxError('游戏树内出现了无法识别的字符');
    }

    if (nodes.length === 0) {
      throw this.syntaxError('游戏树没有任何节点');
    }
    return { nodes, branches };
  }

  private parseNode(): RawNode {
    this.nodeCount += 1;
    if (this.nodeCount > SGF_MAX_NODES) {
      throw new SgfImportError('too-large', `节点数超过 ${SGF_MAX_NODES} 上限，已停止解析。`);
    }

    const properties: Record<string, readonly string[]> = {};

    for (;;) {
      this.skipWhitespace();
      const next = this.peek();
      if (next === undefined || next === ';' || next === '(' || next === ')') {
        break;
      }
      if (!/[A-Za-z]/.test(next)) {
        throw this.syntaxError('属性名必须是字母');
      }

      const start = this.position;
      while (!this.atEnd() && /[A-Za-z]/.test(this.text[this.position]!)) {
        this.position += 1;
      }
      const identifier = this.text.slice(start, this.position).toUpperCase();

      const values: string[] = [];
      for (;;) {
        this.skipWhitespace();
        if (this.peek() !== '[') {
          break;
        }
        values.push(this.parsePropertyValue());
      }
      if (values.length === 0) {
        throw this.syntaxError(`属性「${identifier}」缺少值`);
      }

      const existing = properties[identifier];
      properties[identifier] = existing === undefined ? values : [...existing, ...values];
    }

    return properties;
  }

  private parsePropertyValue(): string {
    this.expect('[');
    let out = '';

    for (;;) {
      if (this.atEnd()) {
        throw this.syntaxError('属性值缺少闭合的「]」');
      }
      const char = this.text[this.position]!;

      if (char === '\\') {
        const escaped = this.peek(1);
        if (escaped === undefined) {
          throw this.syntaxError('属性值以单独的转义符结尾');
        }
        this.position += 2;
        // 转义换行表示「续行」，按 SGF 规范直接丢弃两者。
        if (escaped === '\r') {
          if (this.peek() === '\n') {
            this.position += 1;
          }
          continue;
        }
        if (escaped === '\n') {
          continue;
        }
        out += escaped;
        continue;
      }

      if (char === ']') {
        this.position += 1;
        return out;
      }

      out += char;
      this.position += 1;
    }
  }

  private syntaxError(hint: string): SgfImportError {
    return new SgfImportError(
      'syntax',
      `SGF 语法错误（第 ${this.position + 1} 个字符）：${hint}。`,
    );
  }
}

/** 取第一条变化拼出的主线节点序列；`ignored` 累计被舍弃的其它分支数。 */
function mainLine(tree: RawTree, counter: { ignored: number }): RawNode[] {
  counter.ignored += Math.max(0, tree.branches.length - 1);
  const nodes = [...tree.nodes];
  const first = tree.branches[0];
  if (first !== undefined) {
    nodes.push(...mainLine(first, counter));
  }
  return nodes;
}

/* ------------------------------------------------------------------ *
 * 3. 属性解释
 * ------------------------------------------------------------------ */

/** 与回放无关、但会被记录为「已忽略」的常用属性。 */
const IGNORED_PROPERTIES = new Set<string>([
  'AP', 'CA', 'FF', 'GM', 'ST', 'SZ', 'RU', 'KM', 'TM', 'OT', 'MN', 'PM',
  'GN', 'EV', 'DT', 'PC', 'RE', 'PB', 'PW', 'BR', 'WR', 'BT', 'WT', 'HA',
  'AB', 'AW', 'PL', 'C',
  'LB', 'TR', 'SQ', 'CR', 'MA', 'SL', 'DD', 'AR', 'LN', 'VW', 'FG',
  'TB', 'TW', 'N', 'DM', 'GB', 'GW', 'UC', 'TE', 'BM', 'DO', 'IT', 'HO',
  'V', 'GC', 'SO', 'US', 'AN', 'CP', 'ON', 'RO',
]);

function firstValue(node: RawNode, key: string): string | null {
  const values = node[key];
  if (values === undefined || values.length === 0) {
    return null;
  }
  return values[0] ?? null;
}

function textValue(node: RawNode, key: string): string | null {
  const raw = firstValue(node, key);
  if (raw === null) {
    return null;
  }
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
  return normalized.length === 0 ? null : normalized;
}

function numberValue(node: RawNode, key: string): number | null {
  const raw = textValue(node, key);
  if (raw === null) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * SGF 坐标（两个小写字母，先列后行，均从 0 起）转行优先序号。
 *
 * `tt` 在 19 路盘上超出边界，是历史棋谱约定的「停着」写法，单独返回 `'pass'`。
 */
function parseSgfPoint(
  value: string,
  boardSize: number,
  where: string,
): { kind: 'point'; index: number } | { kind: 'pass' } {
  if (value.length === 0) {
    return { kind: 'pass' };
  }
  if (value.length !== 2) {
    throw new SgfImportError('syntax', `${where} 的坐标「${value}」不是两个字母。`);
  }

  const column = value.charCodeAt(0) - 97;
  const row = value.charCodeAt(1) - 97;
  if (column < 0 || row < 0) {
    throw new SgfImportError('syntax', `${where} 的坐标「${value}」含非小写字母字符。`);
  }
  if (column >= boardSize || row >= boardSize) {
    // `tt`（19 路盘上的 (19,19)）是历史棋谱的停着写法，只有这一种越界被接受。
    if (value.toLowerCase() === 'tt' && boardSize === BOARD_SIZE) {
      return { kind: 'pass' };
    }
    throw new SgfImportError(
      'syntax',
      `${where} 的坐标「${value}」超出 ${boardSize} 路棋盘。`,
    );
  }

  return { kind: 'point', index: row * BOARD_SIZE + column };
}

/* ------------------------------------------------------------------ *
 * 4. 编译为可回放棋谱
 * ------------------------------------------------------------------ */

/**
 * 把 SGF 文本编译为可回放的 `SgfRecord`。
 *
 * 任何无法忠实表达的内容都会抛 `SgfImportError`；调用方应保留原局面不变。
 */
export function parseSgf(text: string): SgfRecord {
  if (text.trim().length === 0) {
    throw new SgfImportError('empty', '文件里没有 SGF 内容。');
  }

  const scanner = new SgfScanner(text);
  const tree = scanner.parseCollection();

  const counter = { ignored: 0 };
  const nodes = mainLine(tree, counter);
  if (nodes.length === 0) {
    throw new SgfImportError('syntax', 'SGF 里没有任何节点。');
  }

  const root = nodes[0]!;

  // 尺寸：只支持 19 路；缺失视为 19。
  const sizeText = firstValue(root, 'SZ');
  if (sizeText !== null) {
    const size = Number(sizeText.trim());
    if (!Number.isInteger(size) || size !== BOARD_SIZE) {
      throw new SgfImportError(
        'board-size',
        `本工具只支持 19 路棋盘，这份棋谱是 ${sizeText.trim()} 路（SZ[${sizeText.trim()}]）。`,
      );
    }
  }

  // 摆子：只允许出现在根节点。
  const setupBlack: number[] = [];
  const setupWhite: number[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    const nodeLabel = i === 0 ? '根节点' : `第 ${i + 1} 个节点`;
    if (i > 0) {
      for (const key of ['AB', 'AW', 'AE']) {
        if (node[key] !== undefined) {
          throw new SgfImportError(
            'unsupported',
            `${nodeLabel} 含有摆子属性 ${key}：本工具只支持根节点的 AB/AW 初局摆子，拒绝部分导入。`,
          );
        }
      }
    }
    if (node['AE'] !== undefined) {
      throw new SgfImportError(
        'unsupported',
        '这份棋谱使用了 AE（提空摆子）属性，本工具暂不支持，拒绝部分导入。',
      );
    }
  }

  const collectSetup = (key: 'AB' | 'AW', target: number[]): void => {
    for (const raw of root[key] ?? []) {
      const point = parseSgfPoint(raw, BOARD_SIZE, `根节点 ${key}`);
      if (point.kind === 'pass') {
        throw new SgfImportError('syntax', `根节点 ${key} 里出现了空坐标。`);
      }
      if (setupBlack.includes(point.index) || setupWhite.includes(point.index)) {
        throw new SgfImportError(
          'syntax',
          `根节点摆子在 ${formatCoordinate(point.index)} 重复出现。`,
        );
      }
      target.push(point.index);
    }
  };
  collectSetup('AB', setupBlack);
  collectSetup('AW', setupWhite);

  const handicap = numberValue(root, 'HA');
  const pl = (textValue(root, 'PL') ?? '').toUpperCase();

  let firstColor: Color;
  if (pl === 'B' || pl === 'W') {
    firstColor = pl === 'B' ? 'black' : 'white';
  } else if (handicap !== null && handicap >= 2) {
    // 让子棋（二子及以上）由白先下，这是 SGF 约定，也是历史棋谱的实际情况。
    firstColor = 'white';
  } else {
    firstColor = 'black';
  }

  const warnings: string[] = [];
  if (counter.ignored > 0) {
    warnings.push(`棋谱含变化分支，本次只回放第一条变化（主线），已忽略 ${counter.ignored} 条其它分支。`);
  }
  if (pl !== 'B' && pl !== 'W' && handicap !== null && handicap >= 2 && setupBlack.length === 0) {
    warnings.push(
      `棋谱标注让 ${handicap} 子（HA[${handicap}]）但没有给出 AB 摆子坐标，初局按空盘 + 白先处理。`,
    );
  }
  if (setupBlack.length + setupWhite.length > 0) {
    warnings.push(
      `初局含 ${setupBlack.length} 颗黑摆子、${setupWhite.length} 颗白摆子：摆子不计手数，也不产生提子。`,
    );
  }

  // 元数据
  const metadata: SgfRecordMetadata = Object.freeze({
    blackPlayer: textValue(root, 'PB'),
    whitePlayer: textValue(root, 'PW'),
    blackRank: textValue(root, 'BR'),
    whiteRank: textValue(root, 'WR'),
    date: textValue(root, 'DT'),
    event: textValue(root, 'EV'),
    result: textValue(root, 'RE'),
    gameName: textValue(root, 'GN'),
    handicap,
    komi: numberValue(root, 'KM'),
    rules: textValue(root, 'RU'),
    place: textValue(root, 'PC'),
  });

  // 主线回放
  const setup = createRulePosition({
    black: setupBlack,
    white: setupWhite,
    nextColor: firstColor,
  });

  const snapshots: RulePosition[] = [setup];
  const moves: SgfRecordMove[] = [];
  const ignored = new Set<string>();
  let state = setup;

  for (let i = 1; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    for (const key of Object.keys(node)) {
      // B/W 是回放本身的着法属性，CB/C 是节点批注，都不算「被忽略」。
      if (IGNORED_PROPERTIES.has(key) || key === 'B' || key === 'W') continue;
      ignored.add(key);
    }

    const blackValue = node['B'];
    const whiteValue = node['W'];
    if (blackValue !== undefined && whiteValue !== undefined) {
      throw new SgfImportError(
        'unsupported',
        `第 ${moves.length + 1} 手所在节点同时含 B 与 W，无法确定执子方。`,
      );
    }

    const rawValue = blackValue ?? whiteValue;
    if (rawValue === undefined) {
      continue;
    }
    if (rawValue.length !== 1) {
      throw new SgfImportError(
        'unsupported',
        `第 ${moves.length + 1} 手使用了多重取值（B/W 一次给多个点），本工具不支持。`,
      );
    }

    if (moves.length >= SGF_MAX_MOVES) {
      throw new SgfImportError('too-large', `主线超过 ${SGF_MAX_MOVES} 手，已停止导入。`);
    }

    const color: Color = blackValue !== undefined ? 'black' : 'white';
    const stepNumber = moves.length + 1;
    const where = `第 ${stepNumber} 手（${color === 'black' ? '黑' : '白'}）`;
    const point = parseSgfPoint(rawValue[0]!, BOARD_SIZE, where);
    const index = point.kind === 'pass' ? null : point.index;
    const coordinate = index === null ? null : formatCoordinate(index);

    const outcome = playRecordAction(state, index, color);
    if (!outcome.ok) {
      const label = coordinate ?? '停着';
      throw new SgfImportError(
        'illegal-move',
        `${where} ${label} 按规则不合法（${reasonText(outcome.reason)}），棋谱可能含摆子/提子错误，已停止导入。`,
      );
    }

    // 轮次与棋谱标注不一致时如实记录，但按棋谱照走（不静默纠正棋谱）。
    if (state.nextColor !== color) {
      warnings.push(
        `${where} 与轮次不符（此时应轮到${state.nextColor === 'black' ? '黑' : '白'}），已按棋谱标注回放。`,
      );
    }

    state = outcome.position;
    snapshots.push(state);
    moves.push(
      Object.freeze({
        stepNumber,
        color,
        index,
        coordinate,
        comment: textValue(node, 'C'),
      }),
    );
  }

  if (moves.length === 0) {
    throw new SgfImportError(
      'no-moves',
      '这份 SGF 只有元数据、没有可回放的着法（可能是题解或纯摆子局面）。',
    );
  }

  return Object.freeze({
    metadata,
    setup: Object.freeze({
      black: Object.freeze([...setupBlack]),
      white: Object.freeze([...setupWhite]),
    }),
    moves: Object.freeze(moves),
    snapshots: Object.freeze(snapshots),
    firstColor,
    ignoredBranches: counter.ignored,
    ignoredProperties: Object.freeze([...ignored].sort()),
    warnings: Object.freeze([...new Set(warnings)]),
  });
}

function reasonText(reason: 'invalid' | 'occupied' | 'suicide' | 'ko' | 'finished'): string {
  switch (reason) {
    case 'occupied':
      return '该点已有棋子';
    case 'suicide':
      return '自杀／无气';
    case 'ko':
      return '立即回劫';
    case 'finished':
      return '连续停着后不能再落子';
    case 'invalid':
      return '坐标无效';
  }
}

/** 供界面展示的紧凑标题：棋手 vs 棋手（缺失时退化）。 */
export function recordTitle(record: SgfRecord): string {
  const black = record.metadata.blackPlayer ?? '黑方';
  const white = record.metadata.whitePlayer ?? '白方';
  return `${black}（黑）vs ${white}（白）`;
}

/** 棋盘上最终盘面的手数合计（用于校验快照完整性）。 */
export function recordTotalCaptures(record: SgfRecord): number {
  const last = record.snapshots[record.snapshots.length - 1]!;
  return last.captures.black + last.captures.white;
}
