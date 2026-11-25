/**
 * 试摆会话：落子历史是唯一数据源，其余状态（棋盘、势力、本手变化）全部派生。
 *
 * 只负责「试摆板」的行为，不涉及规则裁定：不判提子、禁入、打劫，也不评价着法。
 * 落子模式两种：
 * - `free` 自由试摆（默认）：黑白随时切换、同色可连摆。
 * - `alternate` 黑白轮流：空盘黑先，成功落子才换色，点已占点不换色。
 */

import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';

import {
  createBoard,
  placeMove,
  POINT_COUNT,
  type Board,
  type Color,
  type Move,
} from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import type { DisplayMode } from '../ui/presentation';

/** 落子结果：被接受（历史已更新）或被忽略（无效点击）。 */
export type PlaceOutcome = 'placed' | 'ignored';

/** 落子模式：自由试摆 / 黑白轮流。 */
export type PlacementMode = 'free' | 'alternate';

/** 颜色的对方。 */
export function oppositeColor(color: Color): Color {
  return color === 'black' ? 'white' : 'black';
}

export type GameSession = Readonly<{
  /** 当前落子模式。 */
  mode: ShallowRef<PlacementMode>;
  /** 当前该落的颜色：自由模式为用户所选，轮流模式为轮到的一方。 */
  currentColor: ComputedRef<Color>;
  /** 显示模式。 */
  displayMode: ShallowRef<DisplayMode>;
  /** 落子历史（只读）。 */
  history: ComputedRef<readonly Move[]>;
  /** 当前盘面。 */
  board: ComputedRef<Board>;
  /**
   * 现存棋子的全局手数：第 n 手为 n，停着不存在。
   * 试摆不会提子，因此与历史一一对应；索引长度始终等于棋盘。
   */
  numbers: ComputedRef<readonly (number | null)[]>;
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
  /** 切换模式；轮流模式切入时按最后一手的对方（空盘黑）继续，不改盘面。 */
  setMode: (mode: PlacementMode) => void;
  /**
   * 选择落子颜色。自由模式下生效并记住；轮流模式由规则决定颜色，
   * 此调用被忽略（返回 `false`），避免按钮覆盖轮流规则。
   */
  setColor: (color: Color) => boolean;
  setDisplayMode: (mode: DisplayMode) => void;
  /** 落子；无效点击（越界/已占）返回 'ignored'，不改历史也不换色。 */
  place: (index: number) => PlaceOutcome;
  /** 撤销一手；轮流模式下把轮到色还给被撤销的那一手。 */
  undo: () => void;
  /** 清盘；轮流模式下回到黑先。 */
  clear: () => void;
}>;

export function useGameSession(): GameSession {
  const mode = shallowRef<PlacementMode>('free');
  const displayMode = shallowRef<DisplayMode>('full');
  const moves = shallowRef<readonly Move[]>([]);

  /** 自由模式下用户手选的落子颜色；切模式不改它，回自由时原样恢复。 */
  const manualColor = shallowRef<Color>('black');

  /** 轮流模式下「轮到谁」；显式记录，撤销时可直接还给被撤销的颜色。 */
  const turnColor = shallowRef<Color>('black');

  const currentColor = computed<Color>(() =>
    mode.value === 'alternate' ? turnColor.value : manualColor.value,
  );

  const history = computed<readonly Move[]>(() => moves.value);
  const board = computed<Board>(() => createBoard(moves.value));
  const numbers = computed<readonly (number | null)[]>(() => {
    const cells: (number | null)[] = new Array<number | null>(POINT_COUNT).fill(null);
    moves.value.forEach((move, position) => {
      cells[move.index] = position + 1;
    });
    return Object.freeze(cells);
  });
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

  /** 轮流模式切入时的轮到色：有棋子取最后一手的对方，空盘取黑。 */
  function colorAfterHistory(): Color {
    const last = lastMove.value;
    return last === null ? 'black' : oppositeColor(last.color);
  }

  function setMode(next: PlacementMode): void {
    if (mode.value === next) {
      return;
    }
    if (next === 'alternate') {
      // 不改盘面，只决定下一步该谁走。
      turnColor.value = colorAfterHistory();
    }
    mode.value = next;
  }

  function setColor(color: Color): boolean {
    if (mode.value === 'alternate') {
      return false;
    }
    manualColor.value = color;
    return true;
  }

  function setDisplayMode(next: DisplayMode): void {
    displayMode.value = next;
  }

  function place(index: number): PlaceOutcome {
    const color = currentColor.value;
    const next = placeMove(moves.value, index, color);
    if (next === moves.value) {
      // 无效点击（已占/越界）不落子、不换色。
      return 'ignored';
    }
    moves.value = next;
    if (mode.value === 'alternate') {
      turnColor.value = oppositeColor(color);
    }
    return 'placed';
  }

  function undo(): void {
    const all = moves.value;
    if (all.length === 0) {
      return;
    }
    const removed = all[all.length - 1];
    moves.value = all.slice(0, -1);
    if (mode.value === 'alternate') {
      // 撤销后轮到被撤销的那一手重新落：显式还色，兼容混色历史与首手为白。
      turnColor.value =
        removed === undefined ? colorAfterHistory() : removed.color;
    }
  }

  function clear(): void {
    if (moves.value.length === 0) {
      return;
    }
    moves.value = [];
    if (mode.value === 'alternate') {
      turnColor.value = 'black';
    }
  }

  return {
    mode,
    currentColor,
    displayMode,
    history,
    board,
    numbers,
    influence,
    lastMove,
    previousBoard,
    moveDelta,
    canUndo,
    canClear,
    setMode,
    setColor,
    setDisplayMode,
    place,
    undo,
    clear,
  };
}