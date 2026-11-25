import { describe, expect, it } from 'vitest';

import { BOARD_SIZE, POINT_COUNT, createBoard, type Board, type Move } from './board';
import { calculateInfluence, calculateMoveDelta, type InfluencePoint } from './influence';

/** index ↔ 行列，只在测试里用来表达「相距几格」。 */
function at(row: number, column: number): number {
  return row * BOARD_SIZE + column;
}

function move(index: number, color: 'black' | 'white'): Move {
  return { index, color };
}

/** 取某交叉点的势力值（不依赖 tsconfig 的索引访问检查）。 */
function point(points: readonly InfluencePoint[], index: number): InfluencePoint {
  const value = points[index];
  if (value === undefined) {
    throw new Error(`缺少 ${index} 的势力值`);
  }
  return value;
}

/** 取某交叉点的净变化值。 */
function delta(deltas: readonly number[], index: number): number {
  const value = deltas[index];
  if (value === undefined) {
    throw new Error(`缺少 ${index} 的变化值`);
  }
  return value;
}

/** 空盘（作为基线）。 */
const EMPTY: Board = createBoard([]);

/** 衰减尺度：w(d) = (1 - d / 5)^2。 */
const W_1 = 0.64;
const W_2 = 0.36;
const W_3 = 0.16;
const W_4 = 0.04;
const W_DIAG = (1 - Math.SQRT2 / 5) ** 2; // ≈ 0.5143

describe('calculateInfluence：形状与尺度', () => {
  it('返回 361 个按 board index 排列的点', () => {
    const influence = calculateInfluence(EMPTY);

    expect(influence).toHaveLength(POINT_COUNT);
    for (let index = 0; index < POINT_COUNT; index++) {
      expect(point(influence, index)).toEqual({ black: 0, white: 0, net: 0 });
    }
  });

  it('空盘没有势力标记，结果只读', () => {
    const influence = calculateInfluence(EMPTY);

    expect(influence.every((entry) => entry.net === 0)).toBe(true);
    expect(Object.isFrozen(influence)).toBe(true);
    expect(Object.isFrozen(point(influence, 0))).toBe(true);
  });

  it('单子上限不超过 1，且只有黑方数值', () => {
    const influence = calculateInfluence(createBoard([move(at(9, 9), 'black')]));

    for (const entry of influence) {
      expect(entry.black).toBeGreaterThanOrEqual(0);
      expect(entry.black).toBeLessThanOrEqual(1);
      expect(entry.white).toBe(0);
      expect(entry.net).toBeCloseTo(entry.black, 12);
    }
  });

  it('棋子处为零，即使有其它棋子影响也不累计', () => {
    // 两颗相邻黑子：彼此都在对方半径内，仍应保持 0
    const board = createBoard([move(at(9, 9), 'black'), move(at(9, 10), 'black')]);
    const influence = calculateInfluence(board);

    expect(point(influence, at(9, 9))).toEqual({ black: 0, white: 0, net: 0 });
    expect(point(influence, at(9, 10))).toEqual({ black: 0, white: 0, net: 0 });

    // 异色棋子处同样为零
    const mixed = createBoard([move(at(9, 9), 'black'), move(at(9, 11), 'white')]);
    const mixedInfluence = calculateInfluence(mixed);
    expect(point(mixedInfluence, at(9, 11))).toEqual({ black: 0, white: 0, net: 0 });
    expect(point(mixedInfluence, at(9, 9))).toEqual({ black: 0, white: 0, net: 0 });
  });

  it('近处强、远处弱，最近一格约 0.64', () => {
    const influence = calculateInfluence(createBoard([move(at(9, 9), 'black')]));

    expect(point(influence, at(9, 10)).black).toBeCloseTo(W_1, 12);
    expect(point(influence, at(10, 9)).black).toBeCloseTo(W_1, 12);
    expect(point(influence, at(9, 8)).black).toBeCloseTo(W_1, 12);
    expect(point(influence, at(8, 9)).black).toBeCloseTo(W_1, 12);

    expect(point(influence, at(9, 11)).black).toBeCloseTo(W_2, 12);
    expect(point(influence, at(9, 12)).black).toBeCloseTo(W_3, 12);
    expect(point(influence, at(9, 13)).black).toBeCloseTo(W_4, 12);

    expect(point(influence, at(9, 10)).black).toBeGreaterThan(point(influence, at(9, 11)).black);
    expect(point(influence, at(9, 11)).black).toBeGreaterThan(point(influence, at(9, 12)).black);
    expect(point(influence, at(9, 12)).black).toBeGreaterThan(point(influence, at(9, 13)).black);
  });

  it('斜向按欧氏距离衰减', () => {
    const influence = calculateInfluence(createBoard([move(at(9, 9), 'black')]));

    expect(point(influence, at(10, 10)).black).toBeCloseTo(W_DIAG, 12);
    // 斜 1 格弱于直 1 格，强于直 2 格
    expect(point(influence, at(10, 10)).black).toBeLessThan(point(influence, at(9, 10)).black);
    expect(point(influence, at(10, 10)).black).toBeGreaterThan(point(influence, at(9, 11)).black);
  });

  it('半径 5 之外为零，半径内边界仍有极小值', () => {
    const influence = calculateInfluence(createBoard([move(at(9, 9), 'black')]));

    // 距离 4 仍在半径内
    expect(point(influence, at(9, 13)).black).toBeGreaterThan(0);
    expect(point(influence, at(5, 9)).black).toBeGreaterThan(0);
    // 距离 5 恰好在半径边界上，权重为 0
    expect(point(influence, at(9, 14)).black).toBe(0);
    expect(point(influence, at(4, 9)).black).toBe(0);
    // 距离 6 及更远
    expect(point(influence, at(9, 15)).black).toBe(0);
    expect(point(influence, at(3, 9)).black).toBe(0);
    // 斜向超出半径：(4,4) 距离约 5.66
    expect(point(influence, at(13, 13)).black).toBe(0);
    expect(point(influence, at(13, 12)).black).toBe(0);

    // 半径内最远处仍远小于最近一格
    expect(point(influence, at(9, 13)).black).toBeLessThan(W_1);
  });

  it('盘角上的子只在盘内产生标记', () => {
    const influence = calculateInfluence(createBoard([move(at(0, 0), 'black')]));

    expect(point(influence, at(0, 1)).black).toBeCloseTo(W_1, 12);
    expect(point(influence, at(1, 0)).black).toBeCloseTo(W_1, 12);
    expect(point(influence, at(1, 1)).black).toBeCloseTo(W_DIAG, 12);
    expect(point(influence, at(0, 0))).toEqual({ black: 0, white: 0, net: 0 });
    expect(influence).toHaveLength(POINT_COUNT);
  });
});

describe('calculateInfluence：叠加与对称', () => {
  it('同色叠加：两子中间的点强于单子', () => {
    const single = calculateInfluence(createBoard([move(at(9, 9), 'black')]));
    const doubled = calculateInfluence(
      createBoard([move(at(9, 9), 'black'), move(at(9, 11), 'black')]),
    );

    // 中间点 (9,10) 到两子距离各 1，累计 2 × 0.64
    expect(point(doubled, at(9, 10)).black).toBeCloseTo(W_1 * 2, 12);
    expect(point(doubled, at(9, 10)).black).toBeGreaterThan(point(single, at(9, 10)).black);
    expect(point(doubled, at(9, 10)).white).toBe(0);
    expect(point(doubled, at(9, 10)).net).toBeCloseTo(W_1 * 2, 12);

    // 外侧点被更近的一子主导，同时叠加了另一子的弱影响
    expect(point(doubled, at(9, 8)).black).toBeCloseTo(W_1 + W_3, 12);
  });

  it('颜色对称：同一形状换成白子，数值对调', () => {
    const shape = [at(3, 3), at(3, 15), at(15, 3), at(9, 9)];
    const blackInfluence = calculateInfluence(
      createBoard(shape.map((index) => move(index, 'black'))),
    );
    const whiteInfluence = calculateInfluence(
      createBoard(shape.map((index) => move(index, 'white'))),
    );

    for (let index = 0; index < POINT_COUNT; index++) {
      expect(point(whiteInfluence, index).black).toBeCloseTo(point(blackInfluence, index).white, 12);
      expect(point(whiteInfluence, index).white).toBeCloseTo(point(blackInfluence, index).black, 12);
      expect(point(whiteInfluence, index).net).toBeCloseTo(-point(blackInfluence, index).net, 12);
    }
  });

  it('镜像盘面得到镜像数值', () => {
    const influence = calculateInfluence(createBoard([move(at(4, 4), 'black')]));
    const mirrored = calculateInfluence(
      createBoard([move(at(4, BOARD_SIZE - 1 - 4), 'white')]),
    );

    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let column = 0; column < BOARD_SIZE; column++) {
        expect(point(mirrored, at(row, BOARD_SIZE - 1 - column)).white).toBeCloseTo(
          point(influence, at(row, column)).black,
          12,
        );
      }
    }
  });

  it('黑白抵消：等距相持时净值为零，双方各自仍非零', () => {
    const influence = calculateInfluence(
      createBoard([move(at(9, 9), 'black'), move(at(9, 11), 'white')]),
    );
    const middle = point(influence, at(9, 10));

    expect(middle.black).toBeCloseTo(W_1, 12);
    expect(middle.white).toBeCloseTo(W_1, 12);
    expect(middle.net).toBeCloseTo(0, 12);
  });

  it('黑白不对等：净值符号指向较强一方', () => {
    // 黑子更近：黑在 (9,9)，白在 (9,12)，考察 (9,10)
    const influence = calculateInfluence(
      createBoard([move(at(9, 9), 'black'), move(at(9, 12), 'white')]),
    );
    const middle = point(influence, at(9, 10));

    expect(middle.black).toBeCloseTo(W_1, 12);
    expect(middle.white).toBeCloseTo(W_2, 12);
    expect(middle.net).toBeGreaterThan(0);
  });

  it('不动态归一化：新增远处棋子不改变原有数值尺度', () => {
    const center = calculateInfluence(createBoard([move(at(9, 9), 'black')]));
    // 在中心子影响范围之外加一颗黑子（行距 9）
    const extended = calculateInfluence(
      createBoard([move(at(9, 9), 'black'), move(at(18, 9), 'black')]),
    );

    expect(point(extended, at(9, 10)).black).toBeCloseTo(point(center, at(9, 10)).black, 12);
    expect(point(extended, at(9, 13)).black).toBeCloseTo(point(center, at(9, 13)).black, 12);
    expect(point(extended, at(9, 13)).black).toBeLessThan(1);
    // 新子附近同样是固定的 0.64 量级，而不是被放大
    expect(point(extended, at(17, 9)).black).toBeCloseTo(W_1, 12);
  });
});

describe('calculateMoveDelta', () => {
  it('落子前的空盘与落子后的盘：只有新子附近的空点变化', () => {
    const after = createBoard([move(at(9, 9), 'black')]);
    const deltaAfter = calculateMoveDelta(EMPTY, after);
    const influence = calculateInfluence(after);

    expect(deltaAfter).toHaveLength(POINT_COUNT);
    expect(Object.isFrozen(deltaAfter)).toBe(true);

    // 落子点自身不参与比较
    expect(delta(deltaAfter, at(9, 9))).toBe(0);
    // 距离 1 的点净变化等于其最终净值
    expect(delta(deltaAfter, at(9, 10))).toBeCloseTo(W_1, 12);
    expect(delta(deltaAfter, at(9, 10))).toBeCloseTo(point(influence, at(9, 10)).net, 12);
    // 远处维持 0
    expect(delta(deltaAfter, at(0, 0))).toBe(0);
    expect(delta(deltaAfter, at(18, 18))).toBe(0);
    // 半径外为 0
    expect(delta(deltaAfter, at(9, 14))).toBe(0);
    // 变化方向：黑子落下为正值
    expect(delta(deltaAfter, at(9, 10))).toBeGreaterThan(0);
  });

  it('白子落下使净值变负', () => {
    const after = createBoard([move(at(9, 9), 'white')]);
    const deltaAfter = calculateMoveDelta(EMPTY, after);

    expect(delta(deltaAfter, at(9, 10))).toBeCloseTo(-W_1, 12);
    expect(delta(deltaAfter, at(9, 10))).toBeLessThan(0);
  });

  it('只比较两步都为空的点：已占点恒为 0', () => {
    const before = createBoard([move(at(9, 9), 'black')]);
    const after = createBoard([move(at(9, 9), 'black'), move(at(9, 10), 'white')]);
    const deltaAfter = calculateMoveDelta(before, after);

    // 原有的黑子与刚落下的白子都不参与比较
    expect(delta(deltaAfter, at(9, 9))).toBe(0);
    expect(delta(deltaAfter, at(9, 10))).toBe(0);
    // 其他空点按净值变化返回，白子处使邻近点偏白
    expect(delta(deltaAfter, at(9, 11))).not.toBe(0);
    expect(delta(deltaAfter, at(9, 11))).toBeLessThan(0);
  });

  it('局部变化：远离落子处的 delta 为 0', () => {
    const before = createBoard([move(at(0, 0), 'black')]);
    const after = createBoard([move(at(0, 0), 'black'), move(at(18, 18), 'white')]);
    const deltaAfter = calculateMoveDelta(before, after);

    // 左上角的既有势力完全不变
    expect(delta(deltaAfter, at(0, 1))).toBe(0);
    expect(delta(deltaAfter, at(1, 1))).toBe(0);
    // 右下角新子附近为负变化
    expect(delta(deltaAfter, at(17, 18))).toBeCloseTo(-W_1, 12);
    expect(delta(deltaAfter, at(17, 17))).toBeCloseTo(-W_DIAG, 12);
  });

  it('与 calculateInfluence 的净值差一致（同色叠加、双方竞争）', () => {
    const before = createBoard([move(at(9, 9), 'black'), move(at(9, 12), 'white')]);
    const after = createBoard([
      move(at(9, 9), 'black'),
      move(at(9, 12), 'white'),
      move(at(10, 10), 'black'),
    ]);
    const beforeInfluence = calculateInfluence(before);
    const afterInfluence = calculateInfluence(after);
    const deltaAfter = calculateMoveDelta(before, after);

    for (let index = 0; index < POINT_COUNT; index++) {
      if (before[index] !== null || after[index] !== null) {
        expect(deltaAfter[index]).toBe(0);
        continue;
      }
      expect(delta(deltaAfter, index)).toBeCloseTo(
        point(afterInfluence, index).net - point(beforeInfluence, index).net,
        12,
      );
    }
  });

  it('撤销一手：delta 与落子时互为相反数，棋盘回到空盘', () => {
    const withStone = createBoard([move(at(9, 9), 'black')]);
    const undone = createBoard([]);

    const placed = calculateMoveDelta(EMPTY, withStone);
    const removed = calculateMoveDelta(withStone, undone);

    for (let index = 0; index < POINT_COUNT; index++) {
      if (index === at(9, 9)) {
        // 落子点：落子时为 0（after 已占），撤销时为 0（before 已占）
        expect(delta(placed, index)).toBe(0);
        expect(delta(removed, index)).toBe(0);
        continue;
      }
      expect(delta(removed, index)).toBeCloseTo(-delta(placed, index), 12);
    }
    // 撤销后势力与空盘一致
    expect(calculateInfluence(undone).every((entry) => entry.net === 0)).toBe(true);
  });

  it('相同棋盘之间 delta 全为零', () => {
    const board = createBoard([move(at(9, 9), 'black'), move(at(3, 3), 'white')]);
    const deltaSame = calculateMoveDelta(board, board);

    expect(deltaSame.every((value) => value === 0)).toBe(true);
  });
});