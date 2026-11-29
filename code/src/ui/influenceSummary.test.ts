import { describe, expect, it } from 'vitest';

import { BOARD_SIZE, POINT_COUNT, createBoard, type Board, type Move } from '../domain/board';
import { calculateInfluence } from '../domain/influence';
import {
  formatShare,
  influenceBarLabel,
  sideSummaryText,
  summarizeInfluence,
} from './influenceSummary';
import { influenceMark } from './presentation';

const at = (row: number, column: number) => row * BOARD_SIZE + column;

function summary(moves: readonly Move[]) {
  const board: Board = createBoard(moves);
  return summarizeInfluence(board, calculateInfluence(board));
}

const EMPTY = summary([]);

describe('summarizeInfluence：空盘', () => {
  it('没有棋子、没有标记、没有影响力', () => {
    expect(EMPTY.stones).toBe(0);
    expect(EMPTY.markedPoints).toBe(0);
    expect(EMPTY.neutralPoints).toBe(0);
    expect(EMPTY.hasInfluence).toBe(false);
    expect(EMPTY.black).toEqual({ color: 'black', stones: 0, points: 0, weight: 0, share: 0 });
    expect(EMPTY.white).toEqual({ color: 'white', stones: 0, points: 0, weight: 0, share: 0 });
  });

  it('结果不可变', () => {
    expect(Object.isFrozen(EMPTY)).toBe(true);
    expect(Object.isFrozen(EMPTY.black)).toBe(true);
    expect(Object.isFrozen(EMPTY.white)).toBe(true);
  });
});

describe('summarizeInfluence：单色', () => {
  const single = summary([{ index: at(9, 9), color: 'black' }]);

  it('只数到落子的一方，另一方保持为零', () => {
    expect(single.stones).toBe(1);
    expect(single.black.stones).toBe(1);
    expect(single.black.points).toBeGreaterThan(0);
    expect(single.black.weight).toBeGreaterThan(0);
    expect(single.black.share).toBeCloseTo(1, 10);
    expect(single.white.stones).toBe(0);
    expect(single.white.points).toBe(0);
    expect(single.white.weight).toBe(0);
    expect(single.white.share).toBe(0);
  });

  it('势力点数量与棋盘上的黑方标记完全一致', () => {
    const board = createBoard([{ index: at(9, 9), color: 'black' }]);
    const influence = calculateInfluence(board);
    let blackMarks = 0;
    for (let index = 0; index < POINT_COUNT; index++) {
      if ((board[index] ?? null) !== null) {
        continue;
      }
      if (influenceMark(influence[index] ?? { black: 0, white: 0, net: 0 })?.tone === 'black') {
        blackMarks++;
      }
    }
    expect(single.black.points).toBe(blackMarks);
    expect(single.markedPoints).toBeGreaterThanOrEqual(blackMarks);
  });

  it('棋子所在点不计入势力点（只统计空点）', () => {
    expect(single.markedPoints).toBe(single.black.points + single.white.points + single.neutralPoints);
  });
});

describe('summarizeInfluence：双方', () => {
  it('黑白各落一子时两方都出现势力点，占比之和为 1', () => {
    const both = summary([
      { index: at(3, 3), color: 'black' },
      { index: at(15, 15), color: 'white' },
    ]);

    expect(both.stones).toBe(2);
    expect(both.black.stones).toBe(1);
    expect(both.white.stones).toBe(1);
    expect(both.black.points).toBeGreaterThan(0);
    expect(both.white.points).toBeGreaterThan(0);
    expect(both.black.share + both.white.share).toBeCloseTo(1, 10);
    expect(both.hasInfluence).toBe(true);
  });

  it('提子后势力点与棋子数一起减少', () => {
    const before = summary([
      { index: at(3, 3), color: 'black' },
      { index: at(15, 15), color: 'white' },
    ]);
    const after = summary([{ index: at(3, 3), color: 'black' }]);

    expect(after.stones).toBeLessThan(before.stones);
    expect(after.white.points).toBe(0);
    expect(after.white.share).toBe(0);
  });

  it('相邻黑白棋子产生双方接近的中性点', () => {
    const adjacent = summary([
      { index: at(9, 9), color: 'black' },
      { index: at(9, 10), color: 'white' },
    ]);
    expect(adjacent.neutralPoints).toBeGreaterThan(0);
    expect(adjacent.markedPoints).toBeGreaterThanOrEqual(adjacent.neutralPoints);
  });
});

describe('呈现文案', () => {
  it('formatShare 四舍五入到整数百分比并夹在 0..100', () => {
    expect(formatShare(0)).toBe('0%');
    expect(formatShare(0.004)).toBe('0%');
    expect(formatShare(0.5)).toBe('50%');
    expect(formatShare(0.666)).toBe('67%');
    expect(formatShare(1)).toBe('100%');
    expect(formatShare(2)).toBe('100%');
    expect(formatShare(Number.NaN)).toBe('0%');
  });

  it('sideSummaryText 给出棋子数、势力点与示意占比', () => {
    const both = summary([
      { index: at(3, 3), color: 'black' },
      { index: at(15, 15), color: 'white' },
    ]);
    expect(sideSummaryText(both.black)).toMatch(/^1 子 · \d+ 个势力点 · 示意占比 \d+%$/);
  });

  it('influenceBarLabel 只读两方占比，不给胜负', () => {
    const both = summary([
      { index: at(3, 3), color: 'black' },
      { index: at(15, 15), color: 'white' },
    ]);
    const label = influenceBarLabel(both);
    expect(label).toContain('黑');
    expect(label).toContain('白');
    expect(label).not.toMatch(/胜|负|领先/);
  });
});
