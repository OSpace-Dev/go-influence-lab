import { describe, expect, it } from 'vitest';

import { BOARD_SIZE, POINT_COUNT, createBoard } from './board';
import { calculateAreaScore } from './scoring';

const at = (row: number, column: number) => row * BOARD_SIZE + column;

describe('calculateAreaScore', () => {
  it('无棋子接壤的空盘全中立，无贴目时为和局', () => {
    expect(calculateAreaScore(createBoard([]), new Set(), 0)).toEqual({
      black: { stones: 0, territory: 0, total: 0 },
      white: { stones: 0, territory: 0, total: 0 },
      neutral: POINT_COUNT, komi: 0, winner: null, margin: 0,
    });
  });

  it('双方独占的角空分别计分，共同接壤的外部空区中立，贴目只计入白分', () => {
    const board = createBoard([
      { index: at(0, 1), color: 'black' }, { index: at(1, 0), color: 'black' },
      { index: at(17, 18), color: 'white' }, { index: at(18, 17), color: 'white' },
    ]);
    expect(calculateAreaScore(board, new Set(), 6.5)).toEqual({
      black: { stones: 2, territory: 1, total: 3 },
      white: { stones: 2, territory: 1, total: 9.5 },
      neutral: POINT_COUNT - 6, komi: 6.5, winner: 'white', margin: 6.5,
    });
  });

  it('盘边不是边界颜色，不跨行相邻，也不沿斜线合并空区', () => {
    const board = createBoard([
      { index: at(0, 17), color: 'black' }, { index: at(1, 18), color: 'black' },
      { index: at(1, 0), color: 'white' },
    ]);
    expect(calculateAreaScore(board, new Set(), 0.5)).toEqual({
      black: { stones: 2, territory: 1, total: 3 },
      white: { stones: 1, territory: 0, total: 1.5 },
      neutral: POINT_COUNT - 4, komi: 0.5, winner: 'black', margin: 1.5,
    });
  });

  it('只移除手动标记的死子，重算空区，不另加提子分或修改输入', () => {
    const corner = at(0, 0);
    const board = createBoard([
      { index: corner, color: 'white' }, { index: at(18, 18), color: 'white' },
      { index: at(0, 2), color: 'black' }, { index: at(1, 0), color: 'black' },
      { index: at(1, 1), color: 'black' },
    ]);
    expect(calculateAreaScore(board, new Set(), 0)).toMatchObject({
      black: { stones: 3, territory: 0 }, white: { stones: 2, territory: 0 }, neutral: POINT_COUNT - 5,
    });
    const dead = new Set([corner, at(0, 1), -1, POINT_COUNT]);
    expect(calculateAreaScore(board, dead, 4)).toEqual({
      black: { stones: 3, territory: 2, total: 5 },
      white: { stones: 1, territory: 0, total: 5 },
      neutral: POINT_COUNT - 6, komi: 4, winner: null, margin: 0,
    });
    expect(board[corner]).toBe('white');
    expect(dead).toEqual(new Set([corner, at(0, 1), -1, POINT_COUNT]));
  });

  it('所有棋子移除后不再提供归属边界', () => {
    const board = createBoard([{ index: 180, color: 'black' }]);
    expect(calculateAreaScore(board, new Set(), 0).black).toEqual({
      stones: 1, territory: POINT_COUNT - 1, total: POINT_COUNT,
    });
    expect(calculateAreaScore(board, new Set([180]), 0)).toMatchObject({
      black: { stones: 0, territory: 0, total: 0 }, neutral: POINT_COUNT, winner: null,
    });
  });
});
