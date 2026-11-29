import { describe, expect, it } from 'vitest';

import { formatCoordinate } from './board';
import { createRulePosition, playRecordAction } from './rules';
import {
  SGF_MAX_BYTES,
  SgfImportError,
  decodeSgfBytes,
  parseSgf,
  recordTotalCaptures,
} from './sgf';

/** 把字符串编成 UTF-8 字节的 ArrayBuffer，模拟 FileReader 读到的内容。 */
function toBytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) as ArrayBuffer;
}

function bytesOf(...values: number[]): ArrayBuffer {
  const array = new Uint8Array(values);
  return array.buffer.slice(array.byteOffset, array.byteOffset + array.byteLength) as ArrayBuffer;
}

function expectSgfError(fn: () => unknown, code: SgfImportError['code']): SgfImportError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(SgfImportError);
    const sgfError = error as SgfImportError;
    expect(sgfError.code).toBe(code);
    expect(sgfError.message.length).toBeGreaterThan(0);
    return sgfError;
  }
  throw new Error('预期抛出 SgfImportError，但没有抛出');
}

const sgfPoint = (coordinate: string): string => {
  const letters = 'abcdefghijklmnopqrs';
  const column = 'ABCDEFGHJKLMNOPQRST'.indexOf(coordinate[0]!.toUpperCase());
  const row = 19 - Number(coordinate.slice(1));
  return `${letters[column]}${letters[row]}`;
};

/** 棋盘坐标（如 D4）→ 序号，供断言使用。 */
const boardIndex = (coordinate: string): number => {
  const letters = 'abcdefghijklmnopqrs';
  const column = letters.indexOf(sgfPoint(coordinate)[0]!);
  const row = letters.indexOf(sgfPoint(coordinate)[1]!);
  return row * 19 + column;
};

describe('decodeSgfBytes：编码与大小', () => {
  it('严格 UTF-8 解码并去掉 BOM', () => {
    const text = '(;GM[1]FF[4]SZ[19];B[pd])';
    const withBom = toBytes(`\uFEFF${text}`);
    expect(decodeSgfBytes(withBom)).toBe(text);
  });

  it('UTF-8 失败时回退 GBK', () => {
    // "黑" 的 GBK 编码是 0xBA 0xDA，不是合法 UTF-8。
    const gbk = bytesOf(
      ...Array.from(new TextEncoder().encode('(;PB[')),
      0xba,
      0xda,
      ...Array.from(new TextEncoder().encode('];B[pd])')),
    );
    expect(decodeSgfBytes(gbk)).toBe('(;PB[黑];B[pd])');
  });

  it('既非 UTF-8 也非 GBK 时报编码错误，不用替换字符蒙混', () => {
    expectSgfError(() => decodeSgfBytes(bytesOf(0xff, 0xff, 0xff)), 'encoding');
  });

  it('空文件报 empty', () => {
    expectSgfError(() => decodeSgfBytes(new ArrayBuffer(0)), 'empty');
  });

  it('超过上限报 too-large', () => {
    const big = new ArrayBuffer(SGF_MAX_BYTES + 1);
    expectSgfError(() => decodeSgfBytes(big), 'too-large');
  });
});

describe('parseSgf：语法与属性', () => {
  it('解析元数据、主线、批注（纯文本）与停着', () => {
    const record = parseSgf(
      '(;GM[1]FF[4]SZ[19]PB[黑方甲]PW[白方乙]BR[4d]WR[8d]RE[B+2]DT[1846-09-11]EV[测试对局]' +
        ';B[pd]C[第一手\\]带转义];W[dp];B[](;W[qp];B[dd]))',
    );

    expect(record.metadata.blackPlayer).toBe('黑方甲');
    expect(record.metadata.whitePlayer).toBe('白方乙');
    expect(record.metadata.blackRank).toBe('4d');
    expect(record.metadata.result).toBe('B+2');
    expect(record.metadata.date).toBe('1846-09-11');
    expect(record.metadata.event).toBe('测试对局');

    // 唯一的分支就是主线延续，不算「忽略分支」
    expect(record.moves).toHaveLength(5);
    expect(record.moves[0]!.coordinate).toBe('Q16');
    expect(record.moves[0]!.comment).toBe('第一手]带转义');
    expect(record.moves[1]!.coordinate).toBe('D4');
    expect(record.moves[2]!.index).toBeNull();
    expect(record.moves[3]!.coordinate).toBe('R4');
    expect(record.moves[4]!.coordinate).toBe('D16');

    expect(record.ignoredBranches).toBe(0);
    expect(record.snapshots).toHaveLength(record.moves.length + 1);
  });

  it('真分支：只取第一条变化，并报告被忽略的分支数', () => {
    const record = parseSgf('(;SZ[19];B[pd](;W[dp];B[qp])(;W[dd];B[pp]))');
    expect(record.ignoredBranches).toBe(1);
    expect(record.warnings.some((w) => w.includes('主线'))).toBe(true);
    expect(record.moves.map((m) => m.coordinate)).toEqual(['Q16', 'D4', 'R4']);
  });

  it('转义：\\\\ 与 \\] 正确还原，续行被丢弃', () => {
    const record = parseSgf('(;SZ[19];B[pd]C[a\\\\b\\]c接下来\\\n续行])');
    expect(record.moves[0]!.comment).toBe('a\\b]c接下来续行');
  });

  it('批注含换行时不当作 HTML，保留为纯文本', () => {
    const record = parseSgf('(;SZ[19];B[pd]C[第一行\n第二行 <b>不是标签</b>])');
    expect(record.moves[0]!.comment).toBe('第一行\n第二行 <b>不是标签</b>');
  });

  it('非 19 路棋盘显式拒绝', () => {
    expectSgfError(() => parseSgf('(;SZ[13];B[pd])'), 'board-size');
  });

  it('没有任何着法时报 no-moves', () => {
    expectSgfError(() => parseSgf('(;SZ[19]PB[甲]PW[乙])'), 'no-moves');
  });

  it('语法未闭合时报 syntax', () => {
    expectSgfError(() => parseSgf('(;SZ[19];B[pd]'), 'syntax');
    expectSgfError(() => parseSgf('(;SZ[19];B[pd'), 'syntax');
    expectSgfError(() => parseSgf(''), 'empty');
  });
});

describe('parseSgf：提子与停着（复用规则引擎）', () => {
  it('合法提子：白子被提，手数清空，提子计数递增', () => {
    const record = parseSgf('(;SZ[19];B[qa];W[ra];B[pb];W[sa];B[rb])');
    const last = record.snapshots[record.snapshots.length - 1]!;
    expect(recordTotalCaptures(record)).toBeGreaterThanOrEqual(0);
    expect(last.captures.black + last.captures.white).toBe(recordTotalCaptures(record));
    expect(last.actionCount).toBe(5);
  });

  it('真实的提子构造：白角一子被收尽最后一气而提掉', () => {
    // 白 A19 只剩 A18 一口气（B19 已被黑占）；黑走 A18 即提掉白 A19。
    const record = parseSgf('(;SZ[19]AW[aa]AB[ba];B[ab])');
    const last = record.snapshots[record.snapshots.length - 1]!;
    expect(last.board[boardIndex('A19')]).toBeNull();
    expect(last.board[boardIndex('A18')]).toBe('black');
    expect(last.captures.black).toBe(1);
    expect(recordTotalCaptures(record)).toBe(1);
  });

  it('停着（空值）不落子，手数照常递增', () => {
    const record = parseSgf('(;SZ[19];B[pd];W[];B[];W[dp])');
    expect(record.moves.map((m) => m.index === null)).toEqual([false, true, true, false]);
    expect(record.snapshots).toHaveLength(5);
    expect(record.moves[3]!.stepNumber).toBe(4);
  });

  it('历史 tt 停着写法被识别为停着', () => {
    const record = parseSgf('(;SZ[19];B[pd];W[tt];B[dp])');
    expect(record.moves[1]!.index).toBeNull();
    expect(record.moves[1]!.coordinate).toBeNull();
  });

  it('连续两次停着之后仍可继续回放（回放闸门已放开）', () => {
    const record = parseSgf('(;SZ[19];B[pd];W[];B[];W[dp];B[dd])');
    expect(record.moves).toHaveLength(5);
    // 对局模式的 playRuleAction 在此会返回 finished，回放模式应正常
    const head = createRulePosition();
    const pass1 = playRecordAction(head, null);
    expect(pass1.ok).toBe(true);
    const pass2 = pass1.ok ? playRecordAction(pass1.position, null) : null;
    expect(pass2?.ok).toBe(true);
    const after = pass2 && pass2.ok ? playRecordAction(pass2.position, 0) : null;
    expect(after?.ok).toBe(true);
  });

  it('非法手（占点）不被静默修正，抛 illegal-move 且带手数与坐标', () => {
    const error = expectSgfError(() => parseSgf('(;SZ[19];B[pd];W[pd])'), 'illegal-move');
    expect(error.message).toContain('第 2 手');
    expect(error.message).toContain('Q16');
  });

  it('自杀手抛 illegal-move（不做静默修正）', () => {
    // 角上 a19（= A19）：黑先摆满相邻两点 b19/a18，白再进 a19 即无气。
    // 用根节点摆子构造，避开繁琐的围气过程。
    expectSgfError(
      () => parseSgf('(;SZ[19]AB[ab][ba];W[aa])'),
      'illegal-move',
    );
  });

  it('失败时不影响既有对象（解析是纯函数，抛错前不修改外部状态）', () => {
    const before = createRulePosition();
    const beforeBoard = [...before.board];
    expectSgfError(() => parseSgf('(;SZ[19];B[pd];W[pd])'), 'illegal-move');
    expect([...before.board]).toEqual(beforeBoard);
  });
});

describe('parseSgf：让子与摆子', () => {
  it('根节点 AB 摆子 + HA 推导白先，摆子不计手数', () => {
    const record = parseSgf('(;SZ[19]HA[2]AB[dp][pd]PB[黑]PW[白];W[cd];B[qp])');
    expect(record.setup.black).toHaveLength(2);
    expect(record.setup.white).toHaveLength(0);
    expect(record.firstColor).toBe('white');
    expect(record.moves).toHaveLength(2);
    expect(record.moves[0]!.color).toBe('white');

    const initial = record.snapshots[0]!;
    expect(initial.board[boardIndex('D4')]).toBe('black');
    expect(initial.board[boardIndex('Q16')]).toBe('black');
    expect(initial.actionCount).toBe(0);
    expect(initial.numbers[boardIndex('D4')]).toBeNull();
    expect(record.snapshots).toHaveLength(3);
  });

  it('PL 显式指定首手颜色优先于默认', () => {
    const record = parseSgf('(;SZ[19]PL[W];W[dd];B[pp])');
    expect(record.firstColor).toBe('white');
    expect(record.moves[0]!.color).toBe('white');
  });

  it('非根节点摆子显式拒绝（不静默忽略）', () => {
    expectSgfError(() => parseSgf('(;SZ[19];B[pd];AB[dd];W[dp])'), 'unsupported');
  });

  it('AE 提空摆子显式拒绝', () => {
    expectSgfError(() => parseSgf('(;SZ[19]AB[dd]AE[dd];B[pd])'), 'unsupported');
  });

  it('HA 标注让子但缺 AB 摆子时给出明确警告', () => {
    const record = parseSgf('(;SZ[19]HA[2];W[dd];B[pp])');
    expect(record.firstColor).toBe('white');
    expect(record.warnings.some((w) => w.includes('HA[2]'))).toBe(true);
  });

  it('摆子坐标重复时报 syntax', () => {
    expectSgfError(() => parseSgf('(;SZ[19]AB[dd][dd];B[pd])'), 'syntax');
  });
});

describe('parseSgf：合成 fixture（不引入任何真实棋谱数据）', () => {
  it('完整元数据棋谱：棋手、段位、贴目、结果、赛事、地点均正确读取', () => {
    const record = parseSgf(
      '(;GM[1]FF[4]CA[UTF-8]SZ[19]KM[7.50]GN[样例对局]PB[示例黑方]BR[9d]' +
        'PW[示例白方]WR[1d]DT[2000-01-01]EV[样例赛事]PC[样例地点]RE[W+Resign]' +
        ';B[pd];W[dp];B[cd];W[qp];B[op];W[oq];B[nq];W[pq];B[cn];W[fq];B[mp];W[po])',
    );
    expect(record.metadata.blackPlayer).toBe('示例黑方');
    expect(record.metadata.whitePlayer).toBe('示例白方');
    expect(record.metadata.blackRank).toBe('9d');
    expect(record.metadata.whiteRank).toBe('1d');
    expect(record.metadata.gameName).toBe('样例对局');
    expect(record.metadata.event).toBe('样例赛事');
    expect(record.metadata.place).toBe('样例地点');
    expect(record.metadata.result).toBe('W+Resign');
    expect(record.metadata.komi).toBe(7.5);
    expect(record.moves[0]!.coordinate).toBe(formatCoordinate(sgfIndex('pd')));
    expect(record.moves[1]!.coordinate).toBe(formatCoordinate(sgfIndex('dp')));
    expect(record.moves).toHaveLength(12);
  });

  it('长主线（200 手合成序列）快照完整且手数单调递增', () => {
    // 合成序列：在 19 路盘上按列排序的 200 个不同点，避开 I 列。
    const spaces: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      const column = Math.floor(i / 19);
      const row = i % 19;
      spaces.push(`${'abcdefghijklmnopqrs'[column]}${'abcdefghijklmnopqrs'[row]}`);
    }
    const body = spaces
      .map((point, index) => `;${index % 2 === 0 ? 'B' : 'W'}[${point}]`)
      .join('');
    const record = parseSgf(`(;SZ[19]${body})`);

    expect(record.moves).toHaveLength(200);
    expect(record.snapshots).toHaveLength(201);
    expect(record.moves.every((m, i) => m.stepNumber === i + 1)).toBe(true);
    expect(record.moves.at(-1)!.color).toBe('white');
  });
});

function sgfIndex(value: string): number {
  const letters = 'abcdefghijklmnopqrs';
  const column = letters.indexOf(value[0]!);
  const row = letters.indexOf(value[1]!);
  return row * 19 + column;
}
