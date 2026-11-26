import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import { createBoard, POINT_COUNT, type Board, type Color, type Move } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import { useMoveComparison, type ComparisonBase, type MoveComparison } from './useMoveComparison';

/**
 * 组合式函数测试：在 `effectScope` 中运行，模拟组件 setup 生命周期，
 * 结束后统一停止，不残留响应式副作用。
 */
const scopes: ReturnType<typeof effectScope>[] = [];

function comparison(): MoveComparison {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useMoveComparison());
  if (created === undefined) {
    throw new Error('useMoveComparison 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

const A19 = 0;
const K10 = 9 * 19 + 9;
const T1 = 360;
const C3 = 16 * 19 + 2;
const D4 = 15 * 19 + 3;

/** 用既有历史构造锁定快照：手数、最近一手与颜色都与真实会话一致。 */
function baseFrom(moves: readonly Move[], color: Color): ComparisonBase {
  const board: Board = createBoard(moves);
  const numbers: (number | null)[] = new Array<number | null>(POINT_COUNT).fill(null);
  moves.forEach((move, position) => {
    numbers[move.index] = position + 1;
  });
  const last = moves.length === 0 ? null : (moves[moves.length - 1] ?? null);
  return {
    board,
    numbers: Object.freeze(numbers),
    moveCount: moves.length,
    lastMove: last,
    color,
  };
}

/** 常见局面：原盘已有黑 A19、白 K10，下一手黑。 */
const EXISTING: readonly Move[] = [
  { index: A19, color: 'black' },
  { index: K10, color: 'white' },
];

function started(base: ComparisonBase = baseFrom(EXISTING, 'black')): MoveComparison {
  const session = comparison();
  session.start(base);
  return session;
}

describe('初始状态：未开始', () => {
  it('未开始时未激活、无候选、空盘与零变化', () => {
    const session = comparison();

    expect(session.active.value).toBe(false);
    expect(session.activeSlot.value).toBe('a');
    expect(session.viewMode.value).toBe('delta');
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBeNull();
    expect(session.lockColor.value).toBeNull();
    expect(session.moveCount.value).toBe(0);
    expect(session.candidateNumber.value).toBe(0);
    expect(session.board.value.every((cell) => cell === null)).toBe(true);
    expect(session.moveDelta.value).toHaveLength(POINT_COUNT);
    expect(session.moveDelta.value.every((delta) => delta === 0)).toBe(true);
    expect(session.lastMove.value).toBeNull();
  });

  it('未开始时放置/清除/切换槽位都是空操作', () => {
    const session = comparison();

    expect(session.placeCandidate(K10)).toBe('ignored');
    expect(session.clearActive()).toBe(false);
    session.select('b');
    session.setViewMode('full');
    session.exit();

    expect(session.active.value).toBe(false);
    expect(session.activeSlot.value).toBe('a');
    expect(session.viewMode.value).toBe('delta');
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBeNull();
  });
});

describe('开始比较：锁定原盘与颜色', () => {
  it('默认 A、仅本手变化，记录原史手数与候选手数', () => {
    const session = started();

    expect(session.active.value).toBe(true);
    expect(session.activeSlot.value).toBe('a');
    expect(session.viewMode.value).toBe('delta');
    expect(session.lockColor.value).toBe('black');
    expect(session.moveCount.value).toBe(2);
    expect(session.candidateNumber.value).toBe(3);
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBeNull();
  });

  it('无候选时盘面就是原盘，本手变化全为零', () => {
    const session = started();
    const origin = createBoard(EXISTING);

    expect(session.board.value).toEqual(origin);
    expect(session.moveDelta.value.every((delta) => delta === 0)).toBe(true);
    expect(session.lastMove.value).toEqual({ index: K10, color: 'white' });
    expect(session.numbers.value[K10]).toBe(2);
  });

  it('开始比较不修改传入的基准盘与手数', () => {
    const base = baseFrom(EXISTING, 'black');
    const boardRef = base.board;
    const snapshot = [...base.board];
    const session = comparison();

    session.start(base);
    session.placeCandidate(C3);
    session.select('b');
    session.placeCandidate(D4);

    expect(base.board).toBe(boardRef);
    expect(base.board).toEqual(snapshot);
    expect(base.board[C3]).toBeNull();
    expect(base.board[D4]).toBeNull();
  });

  it('锁定为独立副本：开始后外部改写原数组也不影响比较', () => {
    const mutable: (Color | null)[] = new Array<Color | null>(POINT_COUNT).fill(null);
    mutable[K10] = 'white';
    const session = comparison();
    session.start({
      board: mutable,
      numbers: new Array<number | null>(POINT_COUNT).fill(null),
      moveCount: 1,
      lastMove: { index: K10, color: 'white' },
      color: 'black',
    });

    // 非法写法仅用于证明内部已复制，不会被外界后续写入影响。
    mutable[K10] = null;

    expect(session.board.value[K10]).toBe('white');
    expect(session.moveDelta.value).toHaveLength(POINT_COUNT);
  });

  it('颜色锁定：A/B 都用同一颜色落子，调用方无法在比较中改色', () => {
    const session = started(baseFrom(EXISTING, 'white'));

    expect(session.lockColor.value).toBe('white');
    session.placeCandidate(C3);
    expect(session.board.value[C3]).toBe('white');
    expect(session.lastMove.value).toEqual({ index: C3, color: 'white' });

    session.select('b');
    session.placeCandidate(D4);

    expect(session.board.value[D4]).toBe('white');
    expect(session.lastMove.value).toEqual({ index: D4, color: 'white' });
  });
});

describe('候选落点', () => {
  it('A 放一手：盘面叠加候选，最近一手为候选，原史手数 +1', () => {
    const session = started();

    expect(session.placeCandidate(C3)).toBe('placed');
    expect(session.slotA.value).toBe(C3);
    expect(session.slotB.value).toBeNull();
    expect(session.board.value[C3]).toBe('black');
    expect(session.board.value[K10]).toBe('white');
    expect(session.lastMove.value).toEqual({ index: C3, color: 'black' });
    expect(session.numbers.value[C3]).toBe(3);
    expect(session.numbers.value[K10]).toBe(2);
    expect(session.numbers.value[K10]).toBe(2);
  });

  it('候选替换：同一槽再点另一个空点会替换，不留两个候选', () => {
    const session = started();
    session.placeCandidate(C3);

    expect(session.placeCandidate(D4)).toBe('placed');

    expect(session.slotA.value).toBe(D4);
    expect(session.board.value[D4]).toBe('black');
    expect(session.board.value[C3]).toBeNull();
    expect(session.numbers.value[D4]).toBe(3);
    expect(session.numbers.value[C3]).toBeNull();
  });

  it('两个候选互不影响：切到 B 不改变 A，切回 A 恢复 A 的盘面', () => {
    const session = started();
    session.placeCandidate(C3);
    const boardA = [...session.board.value];

    session.select('b');
    expect(session.slotB.value).toBeNull();
    // B 还未试：回到原盘（不含 A 的候选）。
    expect(session.board.value[C3]).toBeNull();
    expect(session.board.value[K10]).toBe('white');

    session.placeCandidate(D4);
    expect(session.board.value[D4]).toBe('black');
    expect(session.board.value[C3]).toBeNull();

    session.select('a');
    expect([...session.board.value]).toEqual(boardA);
    expect(session.board.value[C3]).toBe('black');
    expect(session.board.value[D4]).toBeNull();
  });

  it('独占清除：清掉 A 保留 B，清掉 B 保留 A', () => {
    const session = started();
    session.placeCandidate(C3);
    session.select('b');
    session.placeCandidate(D4);

    session.select('a');
    expect(session.clearActive()).toBe(true);
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBe(D4);
    // 当前槽（A）已空：盘面回到原盘，B 的候选不混进来。
    expect(session.board.value[C3]).toBeNull();
    expect(session.board.value[D4]).toBeNull();

    session.select('b');
    expect(session.board.value[D4]).toBe('black');
    expect(session.board.value[C3]).toBeNull();
    expect(session.clearActive()).toBe(true);
    expect(session.slotB.value).toBeNull();
    expect(session.slotA.value).toBeNull();
    expect(session.board.value[C3]).toBeNull();
    expect(session.board.value[D4]).toBeNull();
    expect(session.moveDelta.value.every((delta) => delta === 0)).toBe(true);
  });

  it('空槽再次清除是空操作', () => {
    const session = started();

    expect(session.clearActive()).toBe(false);
    expect(session.slotA.value).toBeNull();
  });

  it('两个候选允许落在同一个空点', () => {
    const session = started();
    session.placeCandidate(C3);
    session.select('b');
    session.placeCandidate(C3);

    expect(session.slotA.value).toBe(C3);
    expect(session.slotB.value).toBe(C3);
    expect(session.activeIndex.value).toBe(C3);
  });

  it('占点拦截：不能覆盖原盘棋子，各槽状态与盘面都不变', () => {
    const session = started();
    session.placeCandidate(C3);
    const board = [...session.board.value];

    expect(session.placeCandidate(K10)).toBe('ignored');

    expect(session.slotA.value).toBe(C3);
    expect([...session.board.value]).toEqual(board);
    expect(session.board.value[K10]).toBe('white');

    session.select('b');
    expect(session.placeCandidate(A19)).toBe('ignored');
    expect(session.slotB.value).toBeNull();
    expect(session.board.value[A19]).toBe('black');
    expect(session.board.value[C3]).toBeNull();
  });

  it('越界索引被忽略', () => {
    const session = started();

    expect(session.placeCandidate(-1)).toBe('ignored');
    expect(session.placeCandidate(POINT_COUNT)).toBe('ignored');
    expect(session.placeCandidate(1.5)).toBe('ignored');
    expect(session.slotA.value).toBeNull();
  });
});

describe('本手变化：相对锁定原盘', () => {
  it('与 calculateMoveDelta(原盘, 候选盘面) 完全一致（不是 A 减 B）', () => {
    const origin = createBoard(EXISTING);
    const session = started();
    session.placeCandidate(C3);

    const expectedA = calculateMoveDelta(origin, session.board.value);
    expect(session.moveDelta.value).toEqual(expectedA);

    session.select('b');
    session.placeCandidate(D4);
    const expectedB = calculateMoveDelta(origin, session.board.value);
    expect(session.moveDelta.value).toEqual(expectedB);

    // B 的变化以同一个原盘为基准：与原盘到「原盘 + D4」一致，
    // 而不是当前盘面 A→B 的差值。
    expect(session.moveDelta.value).not.toEqual(expectedA);
  });

  it('原有棋子与候选落点恒为 0，只有空点出现变化', () => {
    const session = started();
    session.placeCandidate(C3);

    expect(session.moveDelta.value[A19]).toBe(0);
    expect(session.moveDelta.value[K10]).toBe(0);
    expect(session.moveDelta.value[C3]).toBe(0);

    const changed = session.moveDelta.value.filter((delta) => delta !== 0);
    expect(changed.length).toBeGreaterThan(0);
    for (let index = 0; index < POINT_COUNT; index++) {
      if ((session.board.value[index] ?? null) !== null) {
        expect(session.moveDelta.value[index]).toBe(0);
      }
    }
  });

  it('空槽回到原盘时没有本手变化（不是保留上一槽的变化）', () => {
    const session = started();
    session.placeCandidate(C3);
    expect(session.moveDelta.value.some((delta) => delta !== 0)).toBe(true);

    session.clearActive();

    expect(session.moveDelta.value.every((delta) => delta === 0)).toBe(true);
    // 本手标记与手数也回到原盘：候选的手数与最近手不应残留。
    expect(session.numbers.value[C3]).toBeNull();
    expect(session.numbers.value[K10]).toBe(2);
    expect(session.lastMove.value).toEqual({ index: K10, color: 'white' });
  });

  it('势力示意来自候选盘面，不是原盘', () => {
    const session = started();
    session.placeCandidate(C3);

    expect(session.influence.value).toEqual(calculateInfluence(session.board.value));
    expect(session.influence.value[C3]?.net).toBe(0);
  });
});

describe('退出比较', () => {
  it('丢弃候选，回到未开始状态；原盘数据仍可重新开始', () => {
    const session = started();
    session.placeCandidate(C3);
    session.select('b');
    session.placeCandidate(D4);
    session.setViewMode('full');

    session.exit();

    expect(session.active.value).toBe(false);
    expect(session.activeSlot.value).toBe('a');
    expect(session.viewMode.value).toBe('delta');
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBeNull();
    expect(session.lockColor.value).toBeNull();
    expect(session.board.value.every((cell) => cell === null)).toBe(true);
    expect(session.moveDelta.value.every((delta) => delta === 0)).toBe(true);
  });

  it('重新开始会重新锁定原盘与颜色，候选清空', () => {
    const session = started();
    session.placeCandidate(C3);
    session.select('b');
    session.placeCandidate(D4);
    session.exit();

    session.start(baseFrom([{ index: A19, color: 'black' }], 'white'));

    expect(session.active.value).toBe(true);
    expect(session.activeSlot.value).toBe('a');
    expect(session.lockColor.value).toBe('white');
    expect(session.moveCount.value).toBe(1);
    expect(session.slotA.value).toBeNull();
    expect(session.slotB.value).toBeNull();
    expect(session.board.value[T1]).toBeNull();
  });

  it('切换对比视图只影响视图，不改候选与原盘', () => {
    const session = started();
    session.placeCandidate(C3);
    const board = session.board.value;

    session.setViewMode('hidden');
    expect(session.viewMode.value).toBe('hidden');
    session.setViewMode('full');
    expect(session.viewMode.value).toBe('full');

    expect([...session.board.value]).toEqual([...board]);
    expect(session.slotA.value).toBe(C3);
  });
});

describe('空盘开始比较', () => {
  it('空盘锁定后候选手数为第 1 手，颜色由调用方固定', () => {
    const session = started(baseFrom([], 'black'));

    expect(session.moveCount.value).toBe(0);
    expect(session.candidateNumber.value).toBe(1);
    expect(session.lastMove.value).toBeNull();

    session.placeCandidate(T1);

    expect(session.numbers.value[T1]).toBe(1);
    expect(session.lastMove.value).toEqual({ index: T1, color: 'black' });
    expect(session.board.value[T1]).toBe('black');
  });
});