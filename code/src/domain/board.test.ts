import { describe, expect, it } from 'vitest';

import {
  BOARD_SIZE,
  POINT_COUNT,
  createBoard,
  formatCoordinate,
  placeMove,
  type Move,
} from './board';

/** 便捷构造：按 index 生成一步棋。 */
function move(index: number, color: 'black' | 'white'): Move {
  return { index, color };
}

describe('常量', () => {
  it('19 路盘共 361 个交叉点', () => {
    expect(BOARD_SIZE).toBe(19);
    expect(POINT_COUNT).toBe(361);
    expect(BOARD_SIZE * BOARD_SIZE).toBe(POINT_COUNT);
  });
});

describe('createBoard', () => {
  it('空历史得到全空盘', () => {
    const board = createBoard([]);

    expect(board).toHaveLength(POINT_COUNT);
    expect(board.every((cell) => cell === null)).toBe(true);
  });

  it('按历史在对应交叉点放上棋子', () => {
    const board = createBoard([move(0, 'black'), move(1, 'white'), move(360, 'black')]);

    expect(board).toHaveLength(POINT_COUNT);
    expect(board[0]).toBe('black');
    expect(board[1]).toBe('white');
    expect(board[360]).toBe('black');
    expect(board.filter((cell) => cell !== null)).toHaveLength(3);
    expect(board[2]).toBeNull();
  });

  it('返回只读棋盘，不修改入参历史', () => {
    const moves: Move[] = [move(40, 'black')];
    const board = createBoard(moves);

    expect(Object.isFrozen(board)).toBe(true);
    expect(() => {
      (board as unknown as (string | null)[])[40] = 'white';
    }).toThrow();
    expect(moves).toEqual([move(40, 'black')]);
    expect(board[40]).toBe('black');
  });

  it('同色可在多个点连续落子', () => {
    const board = createBoard([move(0, 'white'), move(10, 'white'), move(20, 'white')]);

    expect(board[0]).toBe('white');
    expect(board[10]).toBe('white');
    expect(board[20]).toBe('white');
  });

  it('非法历史抛出错误而不是静默修正', () => {
    // 重复落在同一交叉点（不可覆盖）
    expect(() => createBoard([move(5, 'black'), move(5, 'white')])).toThrow(RangeError);
    // 越界
    expect(() => createBoard([move(POINT_COUNT, 'black')])).toThrow(RangeError);
    expect(() => createBoard([move(-1, 'black')])).toThrow(RangeError);
    // 非整数
    expect(() => createBoard([move(1.5, 'white')])).toThrow(RangeError);
    expect(() => createBoard([move(Number.NaN, 'white')])).toThrow(RangeError);
    // 运行时颜色非法（绕过 TS 类型的脏数据）
    expect(() => createBoard([{ index: 7, color: 'red' } as unknown as Move])).toThrow(TypeError);
  });
});

describe('placeMove', () => {
  it('成功落子返回新数组，原历史不变', () => {
    const moves: readonly Move[] = [move(3, 'black')];
    const next = placeMove(moves, 4, 'white');

    expect(next).not.toBe(moves);
    expect(next).toHaveLength(2);
    expect(next).toEqual([move(3, 'black'), move(4, 'white')]);
    expect(moves).toEqual([move(3, 'black')]);
    expect(Object.isFrozen(next)).toBe(true);
  });

  it('空历史可落第一手', () => {
    const next = placeMove([], 180, 'black');

    expect(next).toHaveLength(1);
    expect(next[0]).toEqual(move(180, 'black'));
  });

  it('同色可连续落子，颜色不受上一手限制', () => {
    const first = placeMove([], 0, 'black');
    const second = placeMove(first, 1, 'black');
    const third = placeMove(second, 2, 'white');

    expect(third.map((entry) => entry.color)).toEqual(['black', 'black', 'white']);
  });

  it('已占交叉点返回同一引用，不可覆盖', () => {
    const moves: readonly Move[] = [move(9, 'black')];
    const result = placeMove(moves, 9, 'white');

    expect(result).toBe(moves);
    expect(result).toHaveLength(1);
  });

  it('非法点返回同一引用', () => {
    const moves: readonly Move[] = [move(9, 'black')];

    // 越界
    expect(placeMove(moves, -1, 'black')).toBe(moves);
    expect(placeMove(moves, POINT_COUNT, 'black')).toBe(moves);
    expect(placeMove(moves, 1000, 'white')).toBe(moves);
    // 非整数
    expect(placeMove(moves, 1.5, 'black')).toBe(moves);
    expect(placeMove(moves, Number.NaN, 'black')).toBe(moves);
    expect(placeMove(moves, Number.POSITIVE_INFINITY, 'white')).toBe(moves);
    // 运行时颜色非法
    expect(placeMove(moves, 10, 'blue' as unknown as 'black')).toBe(moves);
  });

  it('新增的落子对象是只读的', () => {
    const next = placeMove([], 12, 'white');

    expect(Object.isFrozen(next[0])).toBe(true);
  });
});

describe('formatCoordinate', () => {
  it('左上为 A19，右下为 T1', () => {
    expect(formatCoordinate(0)).toBe('A19');
    expect(formatCoordinate(BOARD_SIZE - 1)).toBe('T19');
    expect(formatCoordinate(POINT_COUNT - 1)).toBe('T1');
    expect(formatCoordinate(POINT_COUNT - BOARD_SIZE)).toBe('A1');
  });

  it('列字母跳过 I', () => {
    const columns = Array.from({ length: BOARD_SIZE }, (_, column) =>
      formatCoordinate(column).replace('19', ''),
    );

    expect(columns).toEqual([
      'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H',
      'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
    ]);
    expect(columns).not.toContain('I');
  });

  it('星位与常见坐标正确', () => {
    // 天元：第 10 行第 10 列
    expect(formatCoordinate(9 * BOARD_SIZE + 9)).toBe('K10');
    // 上部星位：D16 / Q16 / D4 / Q4
    expect(formatCoordinate(3 * BOARD_SIZE + 3)).toBe('D16');
    expect(formatCoordinate(3 * BOARD_SIZE + 15)).toBe('Q16');
    expect(formatCoordinate(15 * BOARD_SIZE + 3)).toBe('D4');
    expect(formatCoordinate(15 * BOARD_SIZE + 15)).toBe('Q4');
    // 小目（3-4 点）
    expect(formatCoordinate(3 * BOARD_SIZE + 2)).toBe('C16');
  });

  it('每个交叉点坐标唯一', () => {
    const coordinates = new Set<string>();
    for (let index = 0; index < POINT_COUNT; index++) {
      coordinates.add(formatCoordinate(index));
    }

    expect(coordinates.size).toBe(POINT_COUNT);
  });

  it('非法 index 抛出 RangeError', () => {
    expect(() => formatCoordinate(-1)).toThrow(RangeError);
    expect(() => formatCoordinate(POINT_COUNT)).toThrow(RangeError);
    expect(() => formatCoordinate(2.5)).toThrow(RangeError);
    expect(() => formatCoordinate(Number.NaN)).toThrow(RangeError);
  });
});

describe('撤销后的恢复', () => {
  it('去掉最后一手后棋盘回到上一步', () => {
    const history = [
      move(40, 'black'),
      move(41, 'white'),
      move(60, 'black'),
    ];
    const before = createBoard(history.slice(0, 2));
    const full = createBoard(history);

    expect(full[40]).toBe('black');
    expect(full[41]).toBe('white');
    expect(full[60]).toBe('black');
    expect(before[60]).toBeNull();

    // 撤销：去掉最后一步后重建，与之前逐步构建的棋盘一致
    const undone = createBoard(history.slice(0, 2));
    expect(undone).toEqual(before);
  });

  it('撤销到空历史得到全空盘', () => {
    let history: readonly Move[] = [];
    history = placeMove(history, 100, 'black');
    history = placeMove(history, 101, 'white');
    history = history.slice(0, 1);

    const board = createBoard(history);
    expect(board[100]).toBe('black');
    expect(board[101]).toBeNull();

    const cleared = createBoard([]);
    expect(cleared.every((cell) => cell === null)).toBe(true);
  });

  it('撤销后可重摆同一交叉点为另一颜色', () => {
    const withBlack = placeMove([], 200, 'black');
    const undone = withBlack.slice(0, 0);
    const withWhite = placeMove(undone, 200, 'white');

    expect(withWhite).toHaveLength(1);
    expect(withWhite[0]).toEqual(move(200, 'white'));
    expect(createBoard(withWhite)[200]).toBe('white');
  });
});