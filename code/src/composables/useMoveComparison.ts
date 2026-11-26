/**
 * 同局面 A/B 一手试下：锁住原盘与下一手颜色，A/B 各存一个同色候选点。
 *
 * 关键约定（与产品契约一致）：
 * - 只在自由试摆 / 黑白轮流中启用；规则对局不开放。本模块不写任何历史或轮到色，
 *   退出只需丢弃候选，原盘自然恢复。
 * - 开始时固定原盘、原手数与下一手颜色。A/B 两个候选可落在同一个空点，不与原盘棋子冲突。
 * - 候选盘面 = 原盘 + 当前槽的一手；没有候选时就是原盘，本手变化全为零。
 * - 本手变化**始终**以锁定的原盘为 before（不是 A 比 B），也不计原有棋子和候选落点
 *   （`calculateMoveDelta` 只比较两边都空的点）。
 * - 对比视图默认「仅本手变化」，由界面临时切换；原显示设置不在这里读写。
 */

import { computed, shallowRef, type ComputedRef } from 'vue';

import { POINT_COUNT, type Board, type Color, type Move } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import type { DisplayMode } from '../ui/presentation';

/** 试下槽位。 */
export type TrialSlot = 'a' | 'b';

/** 候选落点结果：被接受或被忽略（越界/已有原盘棋子）。 */
export type TrialOutcome = 'placed' | 'ignored';

/** 开始比较时锁定的原盘快照。 */
export type ComparisonBase = Readonly<{
  /** 原盘（开始比较时的盘面）。 */
  board: Board;
  /** 原盘现存棋子的手数，用于「候选手数 = 原史 + 1」。 */
  numbers: readonly (number | null)[];
  /** 原史手数（不是原盘棋子数）。 */
  moveCount: number;
  /** 原盘最近一手；空盘为 `null`。 */
  lastMove: Move | null;
  /** 锁定的下一手颜色，A/B 共用。 */
  color: Color;
}>;

type LockedBase = Readonly<{
  board: Board;
  numbers: readonly (number | null)[];
  moveCount: number;
  lastMove: Move | null;
  color: Color;
}>;

const EMPTY_BOARD: Board = Object.freeze(new Array<Color | null>(POINT_COUNT).fill(null));
const EMPTY_NUMBERS: readonly (number | null)[] = Object.freeze(
  new Array<number | null>(POINT_COUNT).fill(null),
);
const EMPTY_INFLUENCE = Object.freeze(calculateInfluence(EMPTY_BOARD));
const ZERO_DELTA: readonly number[] = Object.freeze(new Array<number>(POINT_COUNT).fill(0));

/** 原盘锁定为独立、冻结的副本，避免调用方后续替换或（防御性地）改写数组。 */
function lockBase(base: ComparisonBase): LockedBase {
  const board: (Color | null)[] = new Array<Color | null>(POINT_COUNT).fill(null);
  for (let index = 0; index < POINT_COUNT; index++) {
    board[index] = base.board[index] ?? null;
  }

  const numbers: (number | null)[] = new Array<number | null>(POINT_COUNT).fill(null);
  for (let index = 0; index < POINT_COUNT; index++) {
    numbers[index] = base.numbers[index] ?? null;
  }

  return Object.freeze({
    board: Object.freeze(board),
    numbers: Object.freeze(numbers),
    moveCount: base.moveCount,
    lastMove: base.lastMove === null ? null : Object.freeze({ ...base.lastMove }),
    color: base.color,
  });
}

/** 在原盘上叠加一手；调用方已保证该点为空。 */
function withCandidate(board: Board, index: number, color: Color): Board {
  const cells: (Color | null)[] = new Array<Color | null>(POINT_COUNT).fill(null);
  for (let point = 0; point < POINT_COUNT; point++) {
    cells[point] = board[point] ?? null;
  }
  cells[index] = color;
  return Object.freeze(cells);
}

/** 在原手数上写入候选手数；调用方已保证候选点原本为空。 */
function withNumber(
  numbers: readonly (number | null)[],
  index: number,
  number: number,
): readonly (number | null)[] {
  const cells: (number | null)[] = new Array<number | null>(POINT_COUNT).fill(null);
  for (let point = 0; point < POINT_COUNT; point++) {
    cells[point] = numbers[point] ?? null;
  }
  cells[index] = number;
  return Object.freeze(cells);
}

export type MoveComparison = Readonly<{
  /** 是否处于 A/B 比较中。 */
  active: ComputedRef<boolean>;
  /** 当前选择的槽位，默认 A。 */
  activeSlot: ComputedRef<TrialSlot>;
  /** 对比视图；默认仅本手变化。 */
  viewMode: ComputedRef<DisplayMode>;
  /** A 槽候选点；未试为 `null`。 */
  slotA: ComputedRef<number | null>;
  /** B 槽候选点；未试为 `null`。 */
  slotB: ComputedRef<number | null>;
  /** 当前槽的候选点；未试为 `null`。 */
  activeIndex: ComputedRef<number | null>;
  /** 锁定的下一手颜色；未开始时为 `null`。 */
  lockColor: ComputedRef<Color | null>;
  /** 原史手数；未开始时为 0。 */
  moveCount: ComputedRef<number>;
  /** 候选手数（原史 + 1）；未开始时为 0。 */
  candidateNumber: ComputedRef<number>;
  /** 当前槽的候选盘面；无候选时为原盘。 */
  board: ComputedRef<Board>;
  /** 候选盘面的手数；无候选时沿用原手数。 */
  numbers: ComputedRef<readonly (number | null)[]>;
  /** 候选盘面的势力示意。 */
  influence: ComputedRef<ReturnType<typeof calculateInfluence>>;
  /** 相对锁定原盘的本手变化；无候选时全为零。 */
  moveDelta: ComputedRef<readonly number[]>;
  /** 最近一手：有候选为候选，否则为原盘最近一手。 */
  lastMove: ComputedRef<Move | null>;
  /** 锁定原盘并清空候选，默认选 A、仅本手变化。 */
  start: (base: ComparisonBase) => void;
  /** 退出比较，丢弃候选；原盘与显示设置均不受影响。 */
  exit: () => void;
  /** 选择 A/B；未开始时忽略。 */
  select: (slot: TrialSlot) => void;
  /** 设置对比视图；未开始时忽略。 */
  setViewMode: (mode: DisplayMode) => void;
  /** 在当前槽放置或替换候选；已占点/越界返回 'ignored'。 */
  placeCandidate: (index: number) => TrialOutcome;
  /** 清除当前槽候选；有变化返回 `true`。 */
  clearActive: () => boolean;
}>;

export function useMoveComparison(): MoveComparison {
  const base = shallowRef<LockedBase | null>(null);
  const activeSlotRef = shallowRef<TrialSlot>('a');
  const slotARef = shallowRef<number | null>(null);
  const slotBRef = shallowRef<number | null>(null);
  const viewModeRef = shallowRef<DisplayMode>('delta');

  const active = computed(() => base.value !== null);
  const activeSlot = computed<TrialSlot>(() => activeSlotRef.value);
  const viewMode = computed<DisplayMode>(() => viewModeRef.value);
  const slotA = computed<number | null>(() => slotARef.value);
  const slotB = computed<number | null>(() => slotBRef.value);

  const activeIndex = computed<number | null>(() =>
    activeSlotRef.value === 'a' ? slotARef.value : slotBRef.value,
  );

  const lockColor = computed<Color | null>(() => base.value?.color ?? null);
  const moveCount = computed(() => base.value?.moveCount ?? 0);
  const candidateNumber = computed(() => (base.value === null ? 0 : base.value.moveCount + 1));

  const board = computed<Board>(() => {
    const locked = base.value;
    if (locked === null) {
      return EMPTY_BOARD;
    }
    const index = activeIndex.value;
    if (index === null) {
      return locked.board;
    }
    return withCandidate(locked.board, index, locked.color);
  });

  const numbers = computed<readonly (number | null)[]>(() => {
    const locked = base.value;
    if (locked === null) {
      return EMPTY_NUMBERS;
    }
    const index = activeIndex.value;
    if (index === null) {
      return locked.numbers;
    }
    return withNumber(locked.numbers, index, locked.moveCount + 1);
  });

  const influence = computed(() =>
    base.value === null ? EMPTY_INFLUENCE : calculateInfluence(board.value),
  );

  const moveDelta = computed<readonly number[]>(() => {
    const locked = base.value;
    if (locked === null) {
      return ZERO_DELTA;
    }
    // 始终以同一个锁定原盘为 before：不是 A→B，也不计原有棋子与候选落点。
    return calculateMoveDelta(locked.board, board.value);
  });

  const lastMove = computed<Move | null>(() => {
    const locked = base.value;
    if (locked === null) {
      return null;
    }
    const index = activeIndex.value;
    if (index === null) {
      return locked.lastMove;
    }
    return Object.freeze({ index, color: locked.color });
  });

  function start(next: ComparisonBase): void {
    base.value = lockBase(next);
    activeSlotRef.value = 'a';
    slotARef.value = null;
    slotBRef.value = null;
    viewModeRef.value = 'delta';
  }

  function exit(): void {
    base.value = null;
    activeSlotRef.value = 'a';
    slotARef.value = null;
    slotBRef.value = null;
    viewModeRef.value = 'delta';
  }

  function select(slot: TrialSlot): void {
    if (base.value === null) {
      return;
    }
    activeSlotRef.value = slot;
  }

  function setViewMode(mode: DisplayMode): void {
    if (base.value === null) {
      return;
    }
    viewModeRef.value = mode;
  }

  function placeCandidate(index: number): TrialOutcome {
    const locked = base.value;
    if (locked === null) {
      return 'ignored';
    }
    if (!Number.isInteger(index) || index < 0 || index >= POINT_COUNT) {
      return 'ignored';
    }
    // 只禁止覆盖原盘棋子；两个候选落在同一点是允许的。
    if ((locked.board[index] ?? null) !== null) {
      return 'ignored';
    }

    if (activeSlotRef.value === 'a') {
      slotARef.value = index;
    } else {
      slotBRef.value = index;
    }
    return 'placed';
  }

  function clearActive(): boolean {
    if (base.value === null) {
      return false;
    }
    if (activeSlotRef.value === 'a') {
      if (slotARef.value === null) {
        return false;
      }
      slotARef.value = null;
      return true;
    }
    if (slotBRef.value === null) {
      return false;
    }
    slotBRef.value = null;
    return true;
  }

  return {
    active,
    activeSlot,
    viewMode,
    slotA,
    slotB,
    activeIndex,
    lockColor,
    moveCount,
    candidateNumber,
    board,
    numbers,
    influence,
    moveDelta,
    lastMove,
    start,
    exit,
    select,
    setViewMode,
    placeCandidate,
    clearActive,
  };
}