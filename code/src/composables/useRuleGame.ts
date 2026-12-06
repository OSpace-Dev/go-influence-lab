/**
 * 规则对局会话：与试摆会话**互不相干**的独立盘面与不可变快照栈。
 *
 * 设计要点：
 * - 快照栈保证撤销能一次恢复完整状态（盘面、手数、轮到谁、提子数、停着计数、
 *   劫参考），停着同样占一格栈，因此可以撤销；终局撤销即回到对局。
 * - 试摆的棋子永远不会进入这里：规则对局从空盘黑先开始，切模式不改盘面。
 * - 终局（连续两次停着）只允许标死、取消标死、确认计分或撤销；确认后冻结
 *   结果，需显式「返回修改死子」才能继续改，撤销终局最后一步会同时清掉
 *   死子与确认状态。
 * - 按「活子 + 单色边界空点」数子，默认白贴 7.5 点；
 *   提子数只展示，不参与计分；未确认时**不提供**胜负结论。
 */

import { computed, shallowRef, type ComputedRef } from 'vue';

import { scoringReasonAt, type ScoringReason } from '../domain/aiGameRules';
import type { Board, Color, Move } from '../domain/board';
import {
  collectGroup,
  createRulePosition,
  playRuleAction,
  type RuleAction,
  type RulePosition,
  type RuleSetup,
} from '../domain/rules';
import { calculateAreaScore, DEFAULT_KOMI } from '../domain/scoring';
import type { AreaScore, RulePhase } from '../ui/rulePresentation';

/** 规则对局的动作结果：成功或带原因的拒绝。 */
export type RuleOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'invalid' | 'occupied' | 'suicide' | 'ko' | 'finished' }>;

/** 空死子集合（复用同一引用，避免每次计算都新建）。 */
const NO_DEAD: ReadonlySet<number> = Object.freeze(new Set<number>());

type RuleGameOpening = Readonly<{ setup?: RuleSetup; komi?: number; autoPassColor?: Color }>;

function scoringReasonForStack(stack: readonly RulePosition[], autoPassColor?: Color): ScoringReason | null {
  const last = stack.at(-1)?.lastAction;
  return scoringReasonAt((offset) => stack[stack.length - 1 - offset]?.lastAction?.index,
    last?.color, autoPassColor);
}

export type RuleGame = Readonly<{
  /** 当前完整局面（栈顶）。 */
  position: ComputedRef<RulePosition>;
  board: ComputedRef<Board>;
  /** 现存棋子的全局手数；被提的棋子为 null。 */
  numbers: ComputedRef<readonly (number | null)[]>;
  /** 本手落下前的盘面；第一手之前为 null（供本手变化比较）。 */
  previousBoard: ComputedRef<Board | null>;
  nextColor: ComputedRef<Color>;
  captures: ComputedRef<Readonly<Record<Color, number>>>;
  actionCount: ComputedRef<number>;
  consecutivePasses: ComputedRef<number>;
  lastAction: ComputedRef<RuleAction | null>;
  /** 最近一手落子；停着或初局为 null。 */
  lastMove: ComputedRef<Move | null>;
  /** 阶段：对局中 / 待确认 / 已确认。 */
  phase: ComputedRef<RulePhase>;
  scoringReason: ComputedRef<ScoringReason | null>;
  /** 已被标为死子的交叉点。 */
  dead: ComputedRef<ReadonlySet<number>>;
  deadCount: ComputedRef<number>;
  /** 含手动死子的数子结果（未确认时也可核对明细，但不代表结论）。 */
  score: ComputedRef<AreaScore>;
  /** 不含死子的盘面估算，仅用于对局中的粗略参考。 */
  estimate: ComputedRef<AreaScore>;
  canUndo: ComputedRef<boolean>;
  canClear: ComputedRef<boolean>;
  canPass: ComputedRef<boolean>;
  canMarkDead: ComputedRef<boolean>;
  canConfirm: ComputedRef<boolean>;
  canReopen: ComputedRef<boolean>;
  /** 落子；原因直接来自规则引擎。 */
  place: (index: number) => RuleOutcome;
  /** 停一手：占一手、不落子；连续两次后进入待确认。 */
  pass: () => RuleOutcome;
  /** 撤销一步（含停着），并清理死子与确认状态。 */
  undo: () => void;
  /** 清盘：回到本局的初始盘面与首手方。 */
  clear: () => void;
  /** 从着手序列与可选死子/确认状态恢复完整局面；若着手非法则返回 false 且不改动原状态。 */
  restore: (
    snapshot: Readonly<{
      moves: readonly (number | null)[];
      dead?: readonly number[];
      confirmed?: boolean;
    }>,
    opening?: RuleGameOpening,
  ) => boolean;
  /** 整块切换死子标记；只在待确认阶段生效。返回是否发生变化。 */
  toggleDead: (index: number) => boolean;
  /** 确认计分并冻结结果。 */
  confirmScoring: () => boolean;
  /** 返回修改死子：解除冻结，回到待确认。 */
  reopenScoring: () => boolean;
}>;

export function useRuleGame(initialOpening: RuleGameOpening = {}): RuleGame {
  const game = shallowRef({ opening: initialOpening, stack: [createRulePosition(initialOpening.setup)] as readonly RulePosition[] });
  const stack = computed(() => game.value.stack);
  const scoringReason = computed(() => scoringReasonForStack(stack.value, game.value.opening.autoPassColor));

  function replaceStack(next: readonly RulePosition[]): void {
    game.value = { ...game.value, stack: next };
  }
  /** 内部可写状态；对外只暴露只读 computed，避免外部直接改死子集合。 */
  const deadState = shallowRef<ReadonlySet<number>>(NO_DEAD);
  const confirmedState = shallowRef(false);

  const position = computed<RulePosition>(() => {
    const top = stack.value[stack.value.length - 1];
    if (top === undefined) {
      throw new Error('规则对局快照栈不应为空');
    }
    return top;
  });

  const phase = computed<RulePhase>(() => {
    if (confirmedState.value) {
      return 'confirmed';
    }
    return scoringReason.value === null ? 'playing' : 'finished';
  });

  const board = computed<Board>(() => position.value.board);
  const numbers = computed<readonly (number | null)[]>(() => position.value.numbers);
  const nextColor = computed<Color>(() => position.value.nextColor);
  const captures = computed<Readonly<Record<Color, number>>>(() => position.value.captures);
  const actionCount = computed(() => position.value.actionCount);
  const consecutivePasses = computed(() => position.value.consecutivePasses);
  const lastAction = computed<RuleAction | null>(() => position.value.lastAction);

  const lastMove = computed<Move | null>(() => {
    const action = lastAction.value;
    return action === null || action.index === null
      ? null
      : { index: action.index, color: action.color };
  });

  const previousBoard = computed<Board | null>(() => {
    const all = stack.value;
    if (all.length < 2) {
      return null;
    }
    // 停着一格同样入栈，但盘面不变：取上一格盘面即「本手之前」。
    return all[all.length - 2]?.board ?? null;
  });

  const komi = computed(() => game.value.opening.komi ?? DEFAULT_KOMI);
  const score = computed(() => calculateAreaScore(board.value, deadState.value, komi.value));
  const estimate = computed(() => calculateAreaScore(board.value, NO_DEAD, komi.value));
  const dead = computed<ReadonlySet<number>>(() => deadState.value);
  const deadCount = computed(() => deadState.value.size);

  const canUndo = computed(() => stack.value.length > 1);
  const canClear = computed(() => stack.value.length > 1);
  const canPass = computed(() => phase.value === 'playing');
  const canMarkDead = computed(() => phase.value === 'finished');
  const canConfirm = computed(() => phase.value === 'finished');
  const canReopen = computed(() => phase.value === 'confirmed');

  /** 入栈并清空终局编辑状态：任何新动作都意味着对局继续。 */
  function push(next: RulePosition): void {
    replaceStack(Object.freeze([...stack.value, next]));
    deadState.value = NO_DEAD;
    confirmedState.value = false;
  }

  function place(index: number): RuleOutcome {
    if (phase.value !== 'playing') {
      return { ok: false, reason: 'finished' };
    }
    const result = playRuleAction(position.value, index);
    if (!result.ok) {
      return result;
    }
    push(result.position);
    return { ok: true };
  }

  function pass(): RuleOutcome {
    if (phase.value !== 'playing') {
      return { ok: false, reason: 'finished' };
    }
    const result = playRuleAction(position.value, null);
    if (!result.ok) {
      return result;
    }
    push(result.position);
    return { ok: true };
  }

  function undo(): void {
    if (stack.value.length <= 1) {
      return;
    }
    replaceStack(stack.value.slice(0, -1));
    // 撤销可能离开终局：死子与确认状态必须一起清理，避免把旧标记带到新局面。
    deadState.value = NO_DEAD;
    confirmedState.value = false;
  }

  function clear(): void {
    replaceStack([stack.value[0]!]);
    deadState.value = NO_DEAD;
    confirmedState.value = false;
  }

  function restore(
    snapshot: Readonly<{
      moves: readonly (number | null)[];
      dead?: readonly number[];
      confirmed?: boolean;
    }>,
    opening = game.value.opening,
  ): boolean {
    const nextStack: RulePosition[] = [createRulePosition(opening.setup)];
    for (const move of snapshot.moves) {
      if (scoringReasonForStack(nextStack, opening.autoPassColor) !== null) return false;
      const top = nextStack[nextStack.length - 1]!;
      const outcome = playRuleAction(top, move);
      if (!outcome.ok) {
        return false;
      }
      nextStack.push(outcome.position);
    }

    const finalPosition = nextStack[nextStack.length - 1]!;
    const canScore = scoringReasonForStack(nextStack, opening.autoPassColor) !== null;
    const nextDead = new Set<number>();
    if (canScore && snapshot.dead !== undefined) {
      for (const point of snapshot.dead) {
        if (
          Number.isInteger(point) &&
          point >= 0 &&
          point < finalPosition.board.length &&
          finalPosition.board[point] !== null
        ) {
          nextDead.add(point);
        }
      }
    }

    game.value = { opening, stack: Object.freeze(nextStack) };
    deadState.value = nextDead.size > 0 ? nextDead : NO_DEAD;
    confirmedState.value = Boolean(canScore && snapshot.confirmed);
    return true;
  }

  function toggleDead(index: number): boolean {
    if (phase.value !== 'finished') {
      return false;
    }
    const current = board.value[index] ?? null;
    if (current === null) {
      return false;
    }
    const group = collectGroup(board.value, index);
    if (group.length === 0) {
      return false;
    }
    // 整块一起标：只要有一子未标死，就补全整块；全标死则整块取消。
    const fullyDead = group.every((point) => deadState.value.has(point));
    const next = new Set(deadState.value);
    for (const point of group) {
      if (fullyDead) {
        next.delete(point);
      } else {
        next.add(point);
      }
    }
    deadState.value = next;
    return true;
  }

  function confirmScoring(): boolean {
    if (phase.value !== 'finished') {
      return false;
    }
    confirmedState.value = true;
    return true;
  }

  function reopenScoring(): boolean {
    if (phase.value !== 'confirmed') {
      return false;
    }
    confirmedState.value = false;
    return true;
  }

  return {
    position,
    board,
    numbers,
    previousBoard,
    nextColor,
    captures,
    actionCount,
    consecutivePasses,
    lastAction,
    lastMove,
    phase,
    scoringReason,
    dead,
    deadCount,
    score,
    estimate,
    canUndo,
    canClear,
    canPass,
    canMarkDead,
    canConfirm,
    canReopen,
    place,
    pass,
    undo,
    clear,
    restore,
    toggleDead,
    confirmScoring,
    reopenScoring,
  };
}