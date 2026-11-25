/**
 * 试摆会话：落子历史是唯一数据源，其余状态（棋盘、势力、本手变化）全部派生。
 *
 * 只负责「试摆板」的行为，不涉及规则裁定：不判提子、禁入、打劫，也不评价着法。
 */

import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';

import {
  createBoard,
  placeMove,
  type Board,
  type Color,
  type Move,
} from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import type { DisplayMode } from '../ui/presentation';

/** 落子结果：被接受（历史已更新）或被忽略（无效点击）。 */
export type PlaceOutcome = 'placed' | 'ignored';

export type GameSession = Readonly<{
  /** 当前选中的执子颜色。 */
  currentColor: ShallowRef<Color>;
  /** 显示模式。 */
  displayMode: ShallowRef<DisplayMode>;
  /** 落子历史（只读）。 */
  history: ComputedRef<readonly Move[]>;
  /** 当前盘面。 */
  board: ComputedRef<Board>;
  /** 当前全盘势力。 */
  influence: ComputedRef<ReturnType<typeof calculateInfluence>>;
  /** 最近一手；空盘为 `null`。 */
  lastMove: ComputedRef<Move | null>;
  /** 本手落下前的盘面；第一手之前是与当前等长的空盘，无最近一手时为 `null`。 */
  previousBoard: ComputedRef<Board | null>;
  /** 本手变化（只比较两步都为空的点）；无最近一手时全为 0。 */
  moveDelta: ComputedRef<ReturnType<typeof calculateMoveDelta>>;
  /** 是否有可撤销的一手。 */
  canUndo: ComputedRef<boolean>;
  /** 是否有棋子可以清盘。 */
  canClear: ComputedRef<boolean>;
  setColor: (color: Color) => void;
  setDisplayMode: (mode: DisplayMode) => void;
  /** 落子；无效点击（越界/已占）返回 'ignored'，不改历史。 */
  place: (index: number) => PlaceOutcome;
  undo: () => void;
  clear: () => void;
}>;

export function useGameSession(): GameSession {
  const currentColor = shallowRef<Color>('black');
  const displayMode = shallowRef<DisplayMode>('full');
  const moves = shallowRef<readonly Move[]>([]);

  const history = computed<readonly Move[]>(() => moves.value);
  const board = computed<Board>(() => createBoard(moves.value));
  const influence = computed(() => calculateInfluence(board.value));

  const lastMove = computed<Move | null>(() => {
    const all = moves.value;
    return all.length === 0 ? null : (all[all.length - 1] ?? null);
  });

  const previousBoard = computed<Board | null>(() => {
    const all = moves.value;
    if (all.length === 0) {
      return null;
    }
    return createBoard(all.slice(0, -1));
  });

  const moveDelta = computed(() => {
    const before = previousBoard.value;
    if (before === null) {
      // 无最近一手：不做比较。长度与棋盘一致，供渲染安全索引。
      return calculateMoveDelta(board.value, board.value);
    }
    return calculateMoveDelta(before, board.value);
  });

  const canUndo = computed(() => moves.value.length > 0);
  const canClear = computed(() => moves.value.length > 0);

  function setColor(color: Color): void {
    currentColor.value = color;
  }

  function setDisplayMode(mode: DisplayMode): void {
    displayMode.value = mode;
  }

  function place(index: number): PlaceOutcome {
    const next = placeMove(moves.value, index, currentColor.value);
    if (next === moves.value) {
      return 'ignored';
    }
    moves.value = next;
    return 'placed';
  }

  function undo(): void {
    if (moves.value.length === 0) {
      return;
    }
    moves.value = moves.value.slice(0, -1);
  }

  function clear(): void {
    if (moves.value.length === 0) {
      return;
    }
    moves.value = [];
  }

  return {
    currentColor,
    displayMode,
    history,
    board,
    influence,
    lastMove,
    previousBoard,
    moveDelta,
    canUndo,
    canClear,
    setColor,
    setDisplayMode,
    place,
    undo,
    clear,
  };
}