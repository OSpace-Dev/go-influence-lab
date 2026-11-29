import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import { useGameSession, type GameSession } from './useGameSession';

/**
 * 组合式函数测试：在 `effectScope` 中运行，模拟组件 setup 生命周期，
 * 结束后统一停止，不残留响应式副作用。
 */
const scopes: ReturnType<typeof effectScope>[] = [];

function session(): GameSession {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useGameSession());
  if (created === undefined) {
    throw new Error('useGameSession 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

/** 常用于测试的坐标（行优先）。 */
const A19 = 0;
const K10 = 9 * 19 + 9;
const T1 = 360;
const C3 = 16 * 19 + 2;

describe('初始状态', () => {
  it('默认自由试摆、执黑、全盘势力、空盘、无最近一手', () => {
    const game = session();

    expect(game.mode.value).toBe('free');
    expect(game.currentColor.value).toBe('black');
    expect(game.displayMode.value).toBe('full');
    expect(game.history.value).toEqual([]);
    expect(game.board.value.every((cell) => cell === null)).toBe(true);
    expect(game.lastMove.value).toBeNull();
    expect(game.previousBoard.value).toBeNull();
    expect(game.canUndo.value).toBe(false);
    expect(game.canClear.value).toBe(false);
  });

  it('空盘势力全为零，本手变化全为零', () => {
    const game = session();

    expect(game.influence.value).toHaveLength(361);
    expect(game.influence.value.every((point) => point.net === 0)).toBe(true);
    expect(game.moveDelta.value).toHaveLength(361);
    expect(game.moveDelta.value.every((delta) => delta === 0)).toBe(true);
  });
});

describe('落子', () => {
  it('落子追加历史，盘面与最近一手同步更新', () => {
    const game = session();

    expect(game.place(K10)).toEqual({ ok: true });
    expect(game.history.value).toHaveLength(1);
    expect(game.board.value[K10]).toBe('black');
    expect(game.lastMove.value).toEqual({ index: K10, color: 'black' });
    expect(game.canUndo.value).toBe(true);
    expect(game.canClear.value).toBe(true);
  });

  it('同色可以连续落子，不自动轮流', () => {
    const game = session();

    game.place(A19);
    game.place(K10);
    game.place(T1);

    expect(game.history.value.map((move) => move.color)).toEqual(['black', 'black', 'black']);
    expect(game.currentColor.value).toBe('black');
  });

  it('切换颜色后按当前颜色落子，且不改变历史里已有颜色', () => {
    const game = session();

    game.place(A19);
    game.setColor('white');
    game.place(K10);

    expect(game.currentColor.value).toBe('white');
    expect(game.history.value).toEqual([
      { index: A19, color: 'black' },
      { index: K10, color: 'white' },
    ]);
    expect(game.board.value[A19]).toBe('black');
    expect(game.board.value[K10]).toBe('white');
  });

  it('重复落同一交叉点被忽略：历史不变、同一引用、盘面不被覆盖', () => {
    const game = session();

    game.place(K10);
    const historyBefore = game.history.value;
    const boardBefore = game.board.value;

    expect(game.place(K10)).toEqual({ ok: false, reason: 'occupied' });
    expect(game.history.value).toBe(historyBefore);
    expect(game.board.value).toBe(boardBefore);
    expect(game.board.value[K10]).toBe('black');
    expect(game.history.value).toHaveLength(1);
  });

  it('异色也不可覆盖已占点', () => {
    const game = session();

    game.place(K10);
    game.setColor('white');

    expect(game.place(K10)).toEqual({ ok: false, reason: 'occupied' });
    expect(game.board.value[K10]).toBe('black');
  });

  it('越界索引被忽略', () => {
    const game = session();

    expect(game.place(-1)).toEqual({ ok: false, reason: 'invalid' });
    expect(game.place(361)).toEqual({ ok: false, reason: 'invalid' });
    expect(game.place(1.5)).toEqual({ ok: false, reason: 'invalid' });
    expect(game.history.value).toHaveLength(0);
  });

  it('盘面是不可变快照：落子后旧棋盘引用未被修改', () => {
    const game = session();
    game.place(A19);
    const firstBoard = game.board.value;

    game.place(K10);
    const secondBoard = game.board.value;

    expect(secondBoard).not.toBe(firstBoard);
    expect(firstBoard[K10]).toBeNull();
    expect(secondBoard[K10]).toBe('black');
    expect(Object.isFrozen(secondBoard)).toBe(true);
  });
});

describe('派生：本手变化', () => {
  it('第一手之前是空盘，变化等于该手造成的净值变化', () => {
    const game = session();
    game.place(K10);

    expect(game.previousBoard.value?.every((cell) => cell === null)).toBe(true);
    expect(game.moveDelta.value[K10]).toBe(0);

    const neighbor = K10 + 1;
    expect(game.moveDelta.value[neighbor]).toBeGreaterThan(0);
    expect(game.moveDelta.value[neighbor]).toBeCloseTo(
      game.influence.value[neighbor]?.net ?? 0,
      10,
    );
  });

  it('白子使邻近空点朝白变化（负值）', () => {
    const game = session();
    game.setColor('white');
    game.place(K10);

    expect(game.moveDelta.value[K10 - 1]).toBeLessThan(0);
  });

  it('只比较两步都为空的点：落子点与被占点恒为 0', () => {
    const game = session();
    game.place(A19);
    game.place(K10);

    expect(game.moveDelta.value[A19]).toBe(0);
    expect(game.moveDelta.value[K10]).toBe(0);
  });

  it('变化与「当前净值减上一手净值」一致', () => {
    const game = session();
    game.place(A19);
    const beforeInfluence = game.influence.value;
    game.place(K10);
    const afterInfluence = game.influence.value;

    for (let index = 0; index < 361; index++) {
      const occupied = (game.board.value[index] ?? null) !== null;
      if (occupied) {
        expect(game.moveDelta.value[index]).toBe(0);
        continue;
      }
      const expected =
        (afterInfluence[index]?.net ?? 0) - (beforeInfluence[index]?.net ?? 0);
      expect(game.moveDelta.value[index]).toBeCloseTo(expected, 10);
    }
  });
});

describe('撤销', () => {
  it('撤销移除末手，盘面与最近一手回到上一状态', () => {
    const game = session();
    game.place(A19);
    game.place(K10);

    game.undo();

    expect(game.history.value).toEqual([{ index: A19, color: 'black' }]);
    expect(game.board.value[K10]).toBeNull();
    expect(game.board.value[A19]).toBe('black');
    expect(game.lastMove.value).toEqual({ index: A19, color: 'black' });
  });

  it('撤销后最近一手是历史中仍存在的最后一步，撤销本身不算落子', () => {
    const game = session();
    game.place(A19);
    game.place(C3);
    game.place(T1);

    game.undo();

    expect(game.lastMove.value).toEqual({ index: C3, color: 'black' });
    expect(game.history.value.some((move) => move.index === T1)).toBe(false);
  });

  it('连续撤销到空盘：无最近一手、无变化、无棋子', () => {
    const game = session();
    game.place(A19);
    game.place(K10);

    game.undo();
    game.undo();

    expect(game.history.value).toEqual([]);
    expect(game.lastMove.value).toBeNull();
    expect(game.canUndo.value).toBe(false);
    expect(game.board.value.every((cell) => cell === null)).toBe(true);
    expect(game.moveDelta.value.every((delta) => delta === 0)).toBe(true);
  });

  it('空盘撤销是空操作，不抛错也不产生历史', () => {
    const game = session();
    const before = game.history.value;

    expect(() => game.undo()).not.toThrow();
    expect(game.history.value).toBe(before);
    expect(game.canUndo.value).toBe(false);
  });

  it('撤销后可以重新落子，历史顺序正确', () => {
    const game = session();
    game.place(A19);
    game.place(K10);
    game.undo();
    game.place(C3);

    expect(game.history.value.map((move) => move.index)).toEqual([A19, C3]);
  });
});

describe('清盘', () => {
  it('清空历史与棋盘', () => {
    const game = session();
    game.place(A19);
    game.place(K10);

    game.clear();

    expect(game.history.value).toEqual([]);
    expect(game.board.value.every((cell) => cell === null)).toBe(true);
    expect(game.lastMove.value).toBeNull();
    expect(game.canClear.value).toBe(false);
  });

  it('清盘不改变当前执子颜色与显示视图', () => {
    const game = session();
    game.setColor('white');
    game.setDisplayMode('delta');
    game.place(K10);

    game.clear();

    expect(game.currentColor.value).toBe('white');
    expect(game.displayMode.value).toBe('delta');
  });

  it('空盘清盘是空操作', () => {
    const game = session();
    const before = game.history.value;

    expect(() => game.clear()).not.toThrow();
    expect(game.history.value).toBe(before);
  });
});

describe('显示视图', () => {
  it('默认全盘势力，可切换到仅本手变化与隐藏', () => {
    const game = session();
    expect(game.displayMode.value).toBe('full');

    game.setDisplayMode('delta');
    expect(game.displayMode.value).toBe('delta');

    game.setDisplayMode('hidden');
    expect(game.displayMode.value).toBe('hidden');

    game.setDisplayMode('full');
    expect(game.displayMode.value).toBe('full');
  });

  it('切换视图不修改历史与盘面', () => {
    const game = session();
    game.place(K10);
    const history = game.history.value;
    const board = game.board.value;

    game.setDisplayMode('hidden');
    game.setDisplayMode('delta');

    expect(game.history.value).toBe(history);
    expect(game.board.value).toBe(board);
    expect(game.board.value[K10]).toBe('black');
  });
});

describe('历史只读', () => {
  it('外部无法通过返回值改写历史', () => {
    const game = session();
    game.place(A19);

    expect(Object.isFrozen(game.history.value)).toBe(true);
    expect(() => {
      (game.history.value as unknown as { push: (move: unknown) => void }).push({
        index: T1,
        color: 'white',
      });
    }).toThrow();
    expect(game.history.value).toHaveLength(1);
  });
});
describe('落子模式：默认自由', () => {
  it('默认自由试摆，切换颜色不受限制', () => {
    const game = session();

    expect(game.mode.value).toBe('free');
    expect(game.setColor('white')).toBe(true);
    expect(game.currentColor.value).toBe('white');
  });
});

describe('轮流模式', () => {
  it('空盘黑先，成功落子后自动换色', () => {
    const game = session();
    game.setMode('alternate');

    expect(game.currentColor.value).toBe('black');
    game.place(A19);
    expect(game.history.value).toEqual([{ index: A19, color: 'black' }]);
    expect(game.currentColor.value).toBe('white');
    game.place(K10);
    expect(game.history.value[1]).toEqual({ index: K10, color: 'white' });
    expect(game.currentColor.value).toBe('black');
    game.place(T1);
    expect(game.history.value[2]).toEqual({ index: T1, color: 'black' });
    expect(game.currentColor.value).toBe('white');
  });

  it('点已占交叉点不换色、不改历史', () => {
    const game = session();
    game.setMode('alternate');
    game.place(K10);
    expect(game.currentColor.value).toBe('white');
    const history = game.history.value;

    expect(game.place(K10)).toEqual({ ok: false, reason: 'occupied' });
    expect(game.history.value).toBe(history);
    expect(game.currentColor.value).toBe('white');
  });

  it('越界点击不换色', () => {
    const game = session();
    game.setMode('alternate');

    expect(game.place(-1)).toEqual({ ok: false, reason: 'invalid' });
    expect(game.currentColor.value).toBe('black');
  });

  it('切换颜色被规则忽略，不改轮到色也不改历史', () => {
    const game = session();
    game.setMode('alternate');
    game.place(K10);
    const history = game.history.value;

    expect(game.setColor('black')).toBe(false);
    expect(game.currentColor.value).toBe('white');
    expect(game.history.value).toBe(history);
  });

  it('撤销后由被撤销那一手的颜色重新落子', () => {
    const game = session();
    game.setMode('alternate');
    game.place(A19);
    game.place(K10);
    game.place(T1);
    expect(game.currentColor.value).toBe('white');

    game.undo();
    // 被撤销的是黑子，所以轮到黑。
    expect(game.currentColor.value).toBe('black');
    game.undo();
    // 被撤销的是白子（混色历史里出现白），轮到色按被撤销子恢复。
    expect(game.currentColor.value).toBe('white');
    game.undo();
    // 撤销到空盘：黑先。
    expect(game.currentColor.value).toBe('black');
    expect(game.history.value).toEqual([]);
  });

  it('非交替历史下撤销仍按被撤销子的颜色归还轮到色', () => {
    const game = session();
    // 先在自由模式摆一手白，再进轮流：下一手是黑。
    game.setColor('white');
    game.place(A19);
    game.setMode('alternate');
    expect(game.currentColor.value).toBe('black');
    game.place(K10);

    game.undo();
    // 被撤销的是黑子，回到黑；而不是「末手对方」推出来的错误颜色。
    expect(game.currentColor.value).toBe('black');
    expect(game.history.value).toEqual([{ index: A19, color: 'white' }]);

    game.undo();
    expect(game.currentColor.value).toBe('white');
    expect(game.history.value).toEqual([]);
  });

  it('切入轮流时按最后一手的反色继续，不改盘面', () => {
    const game = session();
    game.place(A19);
    const history = game.history.value;
    const board = game.board.value;

    game.setMode('alternate');

    expect(game.currentColor.value).toBe('white');
    expect(game.history.value).toBe(history);
    expect(game.board.value).toBe(board);
  });

  it('空盘切入轮流为黑先', () => {
    const game = session();
    game.setColor('white');

    game.setMode('alternate');

    expect(game.currentColor.value).toBe('black');
  });

  it('轮流模式清盘回到黑先', () => {
    const game = session();
    game.setMode('alternate');
    game.place(A19);
    game.place(K10);
    expect(game.currentColor.value).toBe('black');

    game.clear();

    expect(game.history.value).toEqual([]);
    expect(game.currentColor.value).toBe('black');
  });

  it('切回自由恢复此前手选的颜色，无需保留每模式历史', () => {
    const game = session();
    game.setColor('white');
    game.setMode('alternate');
    game.place(A19);
    game.place(K10);

    game.setMode('free');

    expect(game.currentColor.value).toBe('white');
    // 自由模式恢复后可以同色连摆。
    game.place(T1);
    game.place(C3);
    expect(game.history.value.slice(-2).map((move) => move.color)).toEqual(['white', 'white']);
  });

  it('重复切回同一模式是空操作，不改变轮到色', () => {
    const game = session();
    game.setMode('alternate');
    game.place(A19);
    expect(game.currentColor.value).toBe('white');

    game.setMode('alternate');

    expect(game.currentColor.value).toBe('white');
  });

  it('自由模式下 out-of-turn 颜色仍可与历史混色（不是规则裁定）', () => {
    const game = session();
    game.setMode('alternate');
    game.place(A19);
    game.setMode('free');
    game.setColor('black');
    game.place(K10);

    expect(game.history.value.map((move) => move.color)).toEqual(['black', 'black']);
  });
});

describe('轮流模式：按规则裁定', () => {
  it('提掉没气的对方棋块，被提棋子的手数一并清空，提子数累计', () => {
    const game = session();
    game.setMode('alternate');

    // 黑 B19、白 A19、黑 A18：A19 白子无气被提。
    game.place(1);
    game.place(0);
    game.place(19);

    expect(game.board.value[0]).toBeNull();
    expect(game.numbers.value[0]).toBeNull();
    expect(game.board.value[19]).toBe('black');
    expect(game.numbers.value[19]).toBe(3);
    expect(game.captures.value).toEqual({ black: 1, white: 0 });
    expect(game.currentColor.value).toBe('white');
  });

  it('自杀被拒：不改盘面、不消耗手数、不换色', () => {
    const game = session();
    game.setMode('alternate');
    // 黑 B19、白 T1、黑 A18 后，白落 A19 的两气都被黑占住，属自杀。
    game.place(1);
    game.place(360);
    game.place(19);
    const boardBefore = game.board.value;
    const historyBefore = game.history.value;

    const outcome = game.place(0);
    expect(outcome).toEqual({ ok: false, reason: 'suicide' });
    expect(game.board.value).toBe(boardBefore);
    expect(game.history.value).toBe(historyBefore);
    expect(game.currentColor.value).toBe('white');
  });

  it('简单劫被拒：不能立即回提复形', () => {
    const game = session();
    game.setMode('alternate');
    // 黑 D19、白 C19、黑 C18、白 B18、黑 A19 提 C19。
    game.place(2);
    game.place(1);
    game.place(20);
    game.place(19);
    game.place(0);
    expect(game.captures.value).toEqual({ black: 1, white: 0 });
    expect(game.currentColor.value).toBe('white');

    // 白立即回提 C19 会复现上一局面。
    expect(game.place(1)).toEqual({ ok: false, reason: 'ko' });
    expect(game.captures.value).toEqual({ black: 1, white: 0 });
    expect(game.currentColor.value).toBe('white');
  });

  it('撤销轮流的提子恢复被提棋块、手数与提子数', () => {
    const game = session();
    game.setMode('alternate');
    game.place(1);
    game.place(0);
    game.place(19);
    expect(game.captures.value).toEqual({ black: 1, white: 0 });

    game.undo();

    expect(game.board.value[0]).toBe('white');
    expect(game.numbers.value[0]).toBe(2);
    expect(game.board.value[19]).toBeNull();
    expect(game.captures.value).toEqual({ black: 0, white: 0 });
    expect(game.currentColor.value).toBe('black');
  });

  it('自由模式摆过的棋子不受影响，切到轮流后按规则继续', () => {
    const game = session();
    // 自由摆：黑 A19、黑 B19（同色连摆）。
    game.place(0);
    game.place(1);
    expect(game.history.value.map((move) => move.color)).toEqual(['black', 'black']);

    game.setMode('alternate');
    // 切入轮流后从最后一手（黑）的对方继续。
    expect(game.currentColor.value).toBe('white');
    expect(game.board.value[0]).toBe('black');
    expect(game.board.value[1]).toBe('black');

    // 占点仍然被拒，不换色。
    expect(game.place(0)).toEqual({ ok: false, reason: 'occupied' });
    game.place(2);
    expect(game.board.value[2]).toBe('white');
    expect(game.currentColor.value).toBe('black');
  });
});
