/**
 * 试摆会话：不可变局面快照栈是唯一数据源，其余状态（棋盘、势力、本手变化）全部派生。
 *
 * 两种落子模式的规则强度不同，但共用同一套盘面：
 * - `free` 自由试摆（默认）：黑白随时切换、同色可连摆；只看占点，不提子、不判自杀或劫。
 * - `alternate` 黑白轮流：空盘黑先，成功落子才换色；**复用领域规则**（先提没气的对方棋块，
 *   再判自杀，并禁止立即复形构成的简单劫），失败不消耗手数、不换色。
 *
 * 两模式共享盘面：切到轮流模式后，盘面立刻按规则继续走（此时劫参考从当前局面重新开始）；
 * 已有棋子不会因为切换模式被改动或提掉。仍不做全局同形判定、不判死活、无 AI。
 */

import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';

import {
  playFreeAction,
  playRuleAction,
  type RulePosition,
} from '../domain/rules';
import { createRulePosition } from '../domain/rules';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import type { Board, Color, Move } from '../domain/board';
import type { DisplayMode } from '../ui/presentation';
import type { RuleFailureReason } from '../ui/rulePresentation';

/** 落子结果：成功，或带原因的拒绝（占点/自杀/劫）。 */
export type PlaceOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: Exclude<RuleFailureReason, 'finished'> }>;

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
  /** 落子 / 停着历史（只读）。 */
  history: ComputedRef<readonly Move[]>;
  /** 当前盘面。 */
  board: ComputedRef<Board>;
  /**
   * 现存棋子的全局手数：第 n 手为 n。
   * 自由试摆不会提子，因此与历史一一对应；轮流模式被提的棋子一并清空手数。
   */
  numbers: ComputedRef<readonly (number | null)[]>;
  /** 当前全盘势力。 */
  influence: ComputedRef<ReturnType<typeof calculateInfluence>>;
  /** 最近一手；空盘或最近一步是停着时为 `null`。 */
  lastMove: ComputedRef<Move | null>;
  /** 一手落下前的盘面；第一手之前为 `null`。 */
  previousBoard: ComputedRef<Board | null>;
  /** 本手变化（只比较两步都为空的点）；无最近一手时全为 0。 */
  moveDelta: ComputedRef<ReturnType<typeof calculateMoveDelta>>;
  /** 各方提子数：自由试摆恒为零，轮流模式按规则累计。 */
  captures: ComputedRef<Readonly<Record<Color, number>>>;
  /** 行动总数（含停着）；与 `history` 等长。 */
  actionCount: ComputedRef<number>;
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
  /**
   * 落子。自由模式只看占点；轮流模式按提子/自杀/简单劫裁定。
   * 被拒绝时返回原因，不改历史、不换色、不消耗手数。
   */
  place: (index: number) => PlaceOutcome;
  /** 撤销一手；轮流模式下把轮到色还给被撤销的那一手。 */
  undo: () => void;
  /** 清盘；轮流模式下回到黑先。 */
  clear: () => void;
}>;

/** 一步行动：落子记颜色与交叉点；停着记颜色与 `null`。 */
type SessionAction = Readonly<{ color: Color; index: number | null }>;

/** 由局面快照还原可直接渲染的行动历史（快照里只有最后一步）。 */
function snapshotActions(stack: readonly RulePosition[]): readonly Move[] {
  const moves: Move[] = [];
  let previous: RulePosition | undefined;
  for (const position of stack) {
    const action = position.lastAction;
    if (previous !== undefined && action !== null && action.index !== null) {
      moves.push(Object.freeze({ index: action.index, color: action.color }));
    }
    previous = position;
  }
  return Object.freeze(moves);
}

export function useGameSession(): GameSession {
  const mode = shallowRef<PlacementMode>('free');
  const displayMode = shallowRef<DisplayMode>('full');
  /** 局面快照栈：`free` 与 `alternate` 共用，切换模式只换裁定方式。 */
  const stack = shallowRef<readonly RulePosition[]>([createRulePosition()]);

  /** 自由模式下用户手选的落子颜色；切模式不改它，回自由时原样恢复。 */
  const manualColor = shallowRef<Color>('black');

  /** 轮流模式下「轮到谁」；显式记录，撤销时可直接还给被撤销的颜色。 */
  const turnColor = shallowRef<Color>('black');

  const currentColor = computed<Color>(() =>
    mode.value === 'alternate' ? turnColor.value : manualColor.value,
  );

  const position = computed<RulePosition>(() => {
    const top = stack.value[stack.value.length - 1];
    if (top === undefined) {
      throw new Error('试摆快照栈不应为空');
    }
    return top;
  });

  const history = computed<readonly Move[]>(() => snapshotActions(stack.value));
  const board = computed<Board>(() => position.value.board);
  const numbers = computed<readonly (number | null)[]>(() => position.value.numbers);
  const captures = computed<Readonly<Record<Color, number>>>(() => position.value.captures);
  const actionCount = computed(() => position.value.actionCount);
  const influence = computed(() => calculateInfluence(board.value));

  const lastMove = computed<Move | null>(() => {
    const action = position.value.lastAction;
    return action === null || action.index === null
      ? null
      : { index: action.index, color: action.color };
  });

  const previousBoard = computed<Board | null>(() => {
    const all = stack.value;
    if (all.length < 2) {
      return null;
    }
    return all[all.length - 2]?.board ?? null;
  });

  const moveDelta = computed(() => {
    const before = previousBoard.value;
    if (before === null) {
      // 无最近一手：不做比较。长度与棋盘一致，供渲染安全索引。
      return calculateMoveDelta(board.value, board.value);
    }
    return calculateMoveDelta(before, board.value);
  });

  const canUndo = computed(() => stack.value.length > 1);
  const canClear = computed(() => stack.value.length > 1);

  /** 轮流模式切入时的轮到色：有棋子取最后一手（含停着）的对方，空盘取黑。 */
  function colorAfterHistory(): Color {
    const action: SessionAction | null = position.value.lastAction;
    return action === null ? 'black' : oppositeColor(action.color);
  }

  function setMode(next: PlacementMode): void {
    if (mode.value === next) {
      return;
    }
    if (next === 'alternate') {
      // 不改盘面，只决定下一步该谁走；劫参考从切换后的局面重新开始。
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
    const current = position.value;
    // 轮流模式复用规则引擎；自由模式只占点，不裁定提子/自杀/劫。
    // 两个领域函数都按 `nextColor` 落子，这里显式对齐用户实际要下的颜色：
    // 自由模式由用户选色（可同色连摆），轮流模式本来就等于轮到的一方。
    const base: RulePosition =
      current.nextColor === color ? current : { ...current, nextColor: color };
    const result =
      mode.value === 'alternate'
        ? playRuleAction(base, index)
        : playFreeAction(base, index);

    if (!result.ok) {
      // 无效点击或非法着手：不落子、不换色、不消耗手数。
      // 试摆会话不会连续停着，`finished` 只可能来自防御性分支。
      const reason = result.reason === 'finished' ? 'invalid' : result.reason;
      return { ok: false, reason };
    }

    stack.value = Object.freeze([...stack.value, result.position]);
    if (mode.value === 'alternate') {
      turnColor.value = oppositeColor(color);
    }
    return { ok: true };
  }

  function undo(): void {
    const all = stack.value;
    if (all.length <= 1) {
      return;
    }
    const removed = all[all.length - 1]?.lastAction ?? null;
    stack.value = all.slice(0, -1);
    if (mode.value === 'alternate') {
      // 撤销后轮到被撤销的那一手重新落：显式还色，兼容混色历史与首手为白。
      turnColor.value = removed === null ? colorAfterHistory() : removed.color;
    }
  }

  function clear(): void {
    if (stack.value.length <= 1) {
      return;
    }
    stack.value = [createRulePosition()];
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
    captures,
    actionCount,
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
