import { BOARD_SIZE, POINT_COUNT, type Board, type Color } from './board';

export type RuleAction = Readonly<{ color: Color; index: number | null }>;

export type RulePosition = Readonly<{
  board: Board;
  numbers: readonly (number | null)[];
  nextColor: Color;
  captures: Readonly<Record<Color, number>>;
  consecutivePasses: number;
  actionCount: number;
  lastAction: RuleAction | null;
  /** 上一次行动前的棋盘，用于简单劫；初局或上一手为停着时为 null。 */
  koReference?: Board | null;
}>;

function isValidIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < POINT_COUNT;
}

function neighbors(index: number): number[] {
  const points: number[] = [];
  const column = index % BOARD_SIZE;
  if (column > 0) points.push(index - 1);
  if (column < BOARD_SIZE - 1) points.push(index + 1);
  if (index >= BOARD_SIZE) points.push(index - BOARD_SIZE);
  if (index < POINT_COUNT - BOARD_SIZE) points.push(index + BOARD_SIZE);
  return points;
}

function scanGroup(board: Board, index: number, color: Color) {
  const stones = [index];
  const visited = new Set(stones);
  let hasLiberty = false;
  for (const stone of stones) {
    for (const adjacent of neighbors(stone)) {
      const cell = board[adjacent];
      if (cell === null) hasLiberty = true;
      if (cell === color && !visited.has(adjacent)) {
        visited.add(adjacent);
        stones.push(adjacent);
      }
    }
  }
  return { stones, hasLiberty };
}

/** 返回同色四连通棋组；空点或非法序号返回空数组。 */
export function collectGroup(board: Board, index: number): readonly number[] {
  const color = isValidIndex(index) ? board[index] : null;
  return Object.freeze(color ? scanGroup(board, index, color).stones : []);
}

/**
 * 自由摆子：试摆板用的一手，不裁定任何规则。
 *
 * 与规则落子区分开：
 * - 只拒绝越界与已占点，**不提子、不判自杀、不判劫**；
 * - 手数按行动顺序递增（第 n 手为 n），与规则对局的手数语义保持一致；
 * - 轮到的颜色仍交替记录，供试摆会话读取。
 *
 * 保留 `RulePosition` 的形状，让两套会话可共用同一套盘面/手数/提子派生逻辑。
 */
export function playFreeAction(
  position: RulePosition,
  index: number,
): { ok: true; position: RulePosition } | { ok: false; reason: 'invalid' | 'occupied' } {
  if (!isValidIndex(index)) return { ok: false, reason: 'invalid' };
  if (position.board[index] !== null) return { ok: false, reason: 'occupied' };

  const color = position.nextColor;
  const actionCount = position.actionCount + 1;
  const board = [...position.board];
  board[index] = color;
  const numbers = [...position.numbers];
  numbers[index] = actionCount;

  return {
    ok: true,
    position: Object.freeze({
      board: Object.freeze(board),
      numbers: Object.freeze(numbers),
      nextColor: color === 'black' ? 'white' : 'black',
      captures: position.captures,
      consecutivePasses: 0,
      actionCount,
      lastAction: Object.freeze({ color, index }),
      koReference: null,
    }),
  };
}

/** 开局摆子（让子棋或题解式初局）；序号必须唯一且不重叠。 */
export type RuleSetup = Readonly<{
  black?: readonly number[];
  white?: readonly number[];
  /** 即将落下的一方；缺省为黑先。 */
  nextColor?: Color;
}>;

/**
 * 创建初始局面（默认空盘黑先）。
 *
 * 传入 `setup` 时在空盘上摆放指定棋子（棋谱导入的让子/摆子初局），
 * 摆子不计入手数、不产生提子，`numbers` 一律为 `null`（摆子没有手数）。
 * 摆子越界或重复一律抛错，不做静默修正。
 */
export function createRulePosition(setup?: RuleSetup): RulePosition {
  const board: (Color | null)[] = new Array<Color | null>(POINT_COUNT).fill(null);

  const placeSetup = (indices: readonly number[] | undefined, color: Color): void => {
    for (const index of indices ?? []) {
      if (!isValidIndex(index)) {
        throw new RangeError(`摆子交叉点越界或非整数：${String(index)}`);
      }
      if (board[index] !== null) {
        throw new RangeError(`摆子重复落在同一交叉点：${String(index)}`);
      }
      board[index] = color;
    }
  };

  placeSetup(setup?.black, 'black');
  placeSetup(setup?.white, 'white');

  const frozen = Object.freeze(board);
  return Object.freeze({
    board: frozen,
    numbers: Object.freeze(frozen.map(() => null)),
    nextColor: setup?.nextColor ?? 'black',
    captures: Object.freeze({ black: 0, white: 0 }),
    consecutivePasses: 0,
    actionCount: 0,
    lastAction: null,
    koReference: null,
  });
}

export type RuleActionOutcome =
  | { ok: true; position: RulePosition }
  | { ok: false; reason: 'invalid' | 'occupied' | 'suicide' | 'ko' | 'finished' };

/**
 * 规则裁定的唯一实现。
 *
 * `allowAfterTwoPasses` 只影响「连续两次停着后是否继续接受行动」这一道闸门，
 * 提子、禁入、简单劫的裁定完全共用；对局模式保持原语义，棋谱回放显式放开。
 */
function applyRuleAction(
  position: RulePosition,
  index: number | null,
  allowAfterTwoPasses: boolean,
): RuleActionOutcome {
  if (!allowAfterTwoPasses && position.consecutivePasses >= 2) {
    return { ok: false, reason: 'finished' };
  }

  const color = position.nextColor;
  const nextColor = color === 'black' ? 'white' : 'black';
  const actionCount = position.actionCount + 1;

  if (index === null) {
    return {
      ok: true,
      position: Object.freeze({
        ...position,
        nextColor,
        consecutivePasses: position.consecutivePasses + 1,
        actionCount,
        lastAction: Object.freeze({ color, index }),
        koReference: null,
      }),
    };
  }

  if (!isValidIndex(index)) return { ok: false, reason: 'invalid' };
  if (position.board[index] !== null) return { ok: false, reason: 'occupied' };

  const board = [...position.board];
  board[index] = color;
  const checked = new Set<number>();
  const captured: number[] = [];
  for (const adjacent of neighbors(index)) {
    if (board[adjacent] !== nextColor || checked.has(adjacent)) continue;
    const group = scanGroup(board, adjacent, nextColor);
    for (const stone of group.stones) {
      checked.add(stone);
      if (!group.hasLiberty) captured.push(stone);
    }
  }
  for (const stone of captured) board[stone] = null;

  if (!scanGroup(board, index, color).hasLiberty) return { ok: false, reason: 'suicide' };
  // 只禁止立即复现上一次落子前的棋盘，不检查更早的历史。
  const koReference = position.koReference;
  if (koReference && board.every((cell, point) => cell === koReference[point])) {
    return { ok: false, reason: 'ko' };
  }

  const numbers = [...position.numbers];
  for (const stone of captured) numbers[stone] = null;
  numbers[index] = actionCount;
  return {
    ok: true,
    position: Object.freeze({
      board: Object.freeze(board),
      numbers: Object.freeze(numbers),
      nextColor,
      captures: Object.freeze({ ...position.captures, [color]: position.captures[color] + captured.length }),
      consecutivePasses: 0,
      actionCount,
      lastAction: Object.freeze({ color, index }),
      koReference: position.board,
    }),
  };
}

/** 对局落子：连续两次停着后进入终局，不再接受行动。 */
export function playRuleAction(position: RulePosition, index: number | null): RuleActionOutcome {
  return applyRuleAction(position, index, false);
}

/**
 * 棋谱回放落子：提子/禁入/简单劫的裁定与 `playRuleAction` 完全一致，
 * 但不因连续两次停着而拒收后续手，以便忠实回放真实的终局停着与收单官。
 *
 * `color` 为棋谱声明的执子方：棋谱是权威记录，回放按声明颜色落子而不是
 * 闸门式地照轮次色落子（轮次不一致由调用方自行告知用户）。
 */
export function playRecordAction(
  position: RulePosition,
  index: number | null,
  color?: Color,
): RuleActionOutcome {
  const base =
    color === undefined || color === position.nextColor
      ? position
      : Object.freeze({ ...position, nextColor: color });
  return applyRuleAction(base, index, true);
}
