/**
 * 棋谱研习会话：独立管理选棋例、逐手进退、研习点提问/预测/揭示、
 * 揭示后的规则试下（不污染主线）以及势力层默认关闭的独立开关。
 *
 * 架构边界：
 * - 不接触 `useGameSession`、`useRuleGame` 或 `useMoveComparison` 的任何状态；
 * - 主线推进与跳转只读预编译的 `StudyLesson.snapshots`；
 * - 揭示后的「试下一手」从同一停顿基准快照经 `playRuleAction` 裁定合法性，
 *   保留示范着与主线原样不变，导航或换例时自动清理所有瞬态（预测/揭示/试下）。
 */

import { computed, shallowRef, type ComputedRef } from 'vue';

import { formatCoordinate, type Board, type Color, type Move } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import { playRuleAction, type RulePosition } from '../domain/rules';
import {
  STUDY_LESSONS,
  getCheckpointDemoMove,
  type StudyCheckpoint,
  type StudyLesson,
} from '../domain/study';
import type { DisplayMode } from '../ui/presentation';
import type { RuleFailureReason } from '../ui/rulePresentation';

/** 研习点的交互阶段。 */
export type StudyStage = 'browse' | 'prompt' | 'revealed' | 'trial';

/** 预测选择：用户选了一个合法点，或选择了「先不猜」。 */
export type StudyPrediction =
  | Readonly<{ kind: 'point'; index: number; coordinate: string }>
  | Readonly<{ kind: 'skip' }>
  | null;

/** 棋盘点击动作的结果，供面板展示简明反馈。 */
export type StudyBoardActionOutcome =
  | Readonly<{ ok: true; kind: 'predicted' | 'trial' }>
  | Readonly<{ ok: false; reason: 'not-interactive' | RuleFailureReason }>;

export type StudyTrialState = Readonly<{
  index: number;
  coordinate: string;
  color: Color;
  position: RulePosition;
  capturedCount: number;
}>;

export type StudyDemoInfo = Readonly<{
  stepNumber: number;
  index: number;
  coordinate: string;
  color: Color;
}>;

export type StudySession = Readonly<{
  /** 所有内置原创棋例。 */
  lessons: readonly StudyLesson[];
  /** 当前选中的棋例。 */
  lesson: ComputedRef<StudyLesson>;
  /** 当前所在主线基准手数（0..totalMoves）。 */
  step: ComputedRef<number>;
  /** 当前棋例主线总手数。 */
  totalMoves: ComputedRef<number>;
  /** 当前所处研习点（若当前手数命中某研习点，或正处于该研习点的揭示/试下视图）。 */
  activeCheckpoint: ComputedRef<StudyCheckpoint | null>;
  /** 当前交互阶段：浏览 / 提问中 / 已揭示示范着 / 试下中。 */
  stage: ComputedRef<StudyStage>;
  /** 用户在研习点留下的预测（坐标或先不猜）。 */
  prediction: ComputedRef<StudyPrediction>;
  /** 是否已揭示当前研习点。 */
  revealed: ComputedRef<boolean>;
  /** 当前研习点的示范着（未揭示前为 null，防止泄漏答案）。 */
  revealedDemo: ComputedRef<StudyDemoInfo | null>;
  /** 揭示后用户在基准盘面上按规则试下的一手。 */
  trial: ComputedRef<StudyTrialState | null>;
  /** 当前展示的完整规则局面快照。 */
  position: ComputedRef<RulePosition>;
  /** 当前展示盘面。 */
  board: ComputedRef<Board>;
  /** 当前展示手数数组。 */
  numbers: ComputedRef<readonly (number | null)[]>;
  /** 当前展示的最近一手。 */
  lastMove: ComputedRef<Move | null>;
  /** 即将落下的颜色（用于幽灵预落子与状态提示）。 */
  nextColor: ComputedRef<Color>;
  /** 当前展示盘面的势力数据（同源计算）。 */
  influence: ComputedRef<ReturnType<typeof calculateInfluence>>;
  /** 相对上一手或基准盘面的本手变化。 */
  moveDelta: ComputedRef<readonly number[]>;
  /** 当前展示的总手数（揭示示范着或试下时 = checkpoint.step + 1）。 */
  displayStepNumber: ComputedRef<number>;
  /** 研习模式独立的势力层开关：默认关闭（hidden），可随时打开。 */
  displayMode: ComputedRef<DisplayMode>;
  /** 研习模式独立的手数开关。 */
  showNumbers: ComputedRef<boolean>;
  /** 棋盘当前是否可点击落子（研习点选预测，或揭示/试下后试一手）。 */
  canInteractBoard: ComputedRef<boolean>;
  canStepBack: ComputedRef<boolean>;
  canStepForward: ComputedRef<boolean>;
  /** 切换棋例并清理全部瞬态。 */
  selectLesson: (lessonId: string) => boolean;
  /** 跳到指定主线手数并清理全部瞬态。 */
  goToStep: (targetStep: number) => void;
  /** 上一手（若处于揭示/试下视图，先退回该研习点基准盘面，或退至上一手）。 */
  stepBack: () => void;
  /** 下一手。 */
  stepForward: () => void;
  /** 跳到指定研习点（停在提问基准盘面，清理旧瞬态）。 */
  jumpToCheckpoint: (checkpointId: string) => boolean;
  /** 在研习点选择「先不猜，直接揭示」。 */
  skipAndReveal: () => void;
  /** 揭示当前研习点示范着与原创编辑讲解。 */
  revealCheckpoint: () => boolean;
  /** 在棋盘点击交叉点：提问阶段记录预测；揭示/试下阶段按规则试下一手。 */
  handleBoardClick: (index: number) => StudyBoardActionOutcome;
  /** 回到示范着视图（仅清理试下一手，保留已揭示状态，不改主线）。 */
  returnToDemo: () => void;
  /** 清除预测并留在提问阶段（仅在未揭示前有效）。 */
  clearPrediction: () => void;
  /** 设置研习模式势力显示模式（默认 hidden）。 */
  setDisplayMode: (mode: DisplayMode) => void;
  /** 切换手数显示。 */
  toggleNumbers: () => void;
}>;

export function useStudySession(
  lessons: readonly StudyLesson[] = STUDY_LESSONS,
): StudySession {
  if (lessons.length === 0) {
    throw new Error('useStudySession 至少需要一个研习棋例');
  }

  const lessonIdRef = shallowRef<string>(lessons[0]!.id);
  const stepRef = shallowRef<number>(0);
  const predictionRef = shallowRef<StudyPrediction>(null);
  const revealedRef = shallowRef<boolean>(false);
  const trialRef = shallowRef<StudyTrialState | null>(null);
  /** 势力层默认关闭，需要时由用户主动开启。 */
  const displayModeRef = shallowRef<DisplayMode>('hidden');
  const showNumbersRef = shallowRef<boolean>(false);

  const lesson = computed<StudyLesson>(() => {
    const found = lessons.find((item) => item.id === lessonIdRef.value);
    return found ?? lessons[0]!;
  });

  const totalMoves = computed(() => lesson.value.moves.length);

  const activeCheckpoint = computed<StudyCheckpoint | null>(() => {
    const currentStep = stepRef.value;
    return lesson.value.checkpoints.find((cp) => cp.step === currentStep) ?? null;
  });

  const stage = computed<StudyStage>(() => {
    if (activeCheckpoint.value === null) {
      return 'browse';
    }
    if (trialRef.value !== null) {
      return 'trial';
    }
    if (revealedRef.value) {
      return 'revealed';
    }
    return 'prompt';
  });

  const basePosition = computed<RulePosition>(() => {
    const snapshots = lesson.value.snapshots;
    return snapshots[stepRef.value] ?? snapshots[0]!;
  });

  const revealedDemo = computed<StudyDemoInfo | null>(() => {
    const checkpoint = activeCheckpoint.value;
    if (checkpoint === null || !revealedRef.value) {
      return null;
    }
    return getCheckpointDemoMove(lesson.value, checkpoint);
  });

  /** 当前实际展示在棋盘上的规则快照。 */
  const position = computed<RulePosition>(() => {
    const checkpoint = activeCheckpoint.value;
    if (checkpoint !== null) {
      if (trialRef.value !== null) {
        return trialRef.value.position;
      }
      if (revealedRef.value) {
        return lesson.value.snapshots[checkpoint.step + 1] ?? basePosition.value;
      }
    }
    return basePosition.value;
  });

  /** 用于计算本手变化的「上一盘面」：揭示示范着或试下时始终以基准盘面为 before。 */
  const previousBoard = computed<Board | null>(() => {
    const checkpoint = activeCheckpoint.value;
    if (checkpoint !== null && (revealedRef.value || trialRef.value !== null)) {
      return basePosition.value.board;
    }
    if (stepRef.value <= 0) {
      return null;
    }
    return lesson.value.snapshots[stepRef.value - 1]?.board ?? null;
  });

  const board = computed<Board>(() => position.value.board);
  const numbers = computed<readonly (number | null)[]>(() => position.value.numbers);

  const lastMove = computed<Move | null>(() => {
    const action = position.value.lastAction;
    if (action === null || action.index === null) {
      return null;
    }
    return { index: action.index, color: action.color };
  });

  /** 在研习点提问或试下时，棋盘预落子颜色是基准盘面即将落下的一方。 */
  const nextColor = computed<Color>(() => {
    if (activeCheckpoint.value !== null) {
      return basePosition.value.nextColor;
    }
    return position.value.nextColor;
  });

  const influence = computed(() => calculateInfluence(board.value));

  const moveDelta = computed<readonly number[]>(() => {
    const before = previousBoard.value;
    if (before === null) {
      return calculateMoveDelta(board.value, board.value);
    }
    return calculateMoveDelta(before, board.value);
  });

  const displayStepNumber = computed(() => position.value.actionCount);

  const canInteractBoard = computed(() => activeCheckpoint.value !== null);
  const canStepBack = computed(
    () => stepRef.value > 0 || revealedRef.value || trialRef.value !== null,
  );
  const canStepForward = computed(() => stepRef.value < totalMoves.value);

  function clearTransientState(): void {
    predictionRef.value = null;
    revealedRef.value = false;
    trialRef.value = null;
  }

  function selectLesson(lessonId: string): boolean {
    const exists = lessons.some((item) => item.id === lessonId);
    if (!exists) {
      return false;
    }
    clearTransientState();
    lessonIdRef.value = lessonId;
    stepRef.value = 0;
    return true;
  }

  function goToStep(targetStep: number): void {
    const clamped = Math.min(totalMoves.value, Math.max(0, Math.trunc(targetStep)));
    clearTransientState();
    stepRef.value = clamped;
  }

  function stepBack(): void {
    if (trialRef.value !== null || revealedRef.value) {
      clearTransientState();
      return;
    }
    if (stepRef.value <= 0) {
      return;
    }
    clearTransientState();
    stepRef.value -= 1;
  }

  function stepForward(): void {
    if (stepRef.value >= totalMoves.value) {
      return;
    }
    clearTransientState();
    stepRef.value += 1;
  }

  function jumpToCheckpoint(checkpointId: string): boolean {
    const found = lesson.value.checkpoints.find((cp) => cp.id === checkpointId);
    if (found === undefined) {
      return false;
    }
    clearTransientState();
    stepRef.value = found.step;
    return true;
  }

  function revealCheckpoint(): boolean {
    if (activeCheckpoint.value === null) {
      return false;
    }
    revealedRef.value = true;
    trialRef.value = null;
    return true;
  }

  function skipAndReveal(): void {
    if (activeCheckpoint.value === null) {
      return;
    }
    if (predictionRef.value === null) {
      predictionRef.value = Object.freeze({ kind: 'skip' });
    }
    revealedRef.value = true;
    trialRef.value = null;
  }

  function clearPrediction(): void {
    if (!revealedRef.value) {
      predictionRef.value = null;
    }
  }

  function returnToDemo(): void {
    if (activeCheckpoint.value === null || !revealedRef.value) {
      return;
    }
    trialRef.value = null;
  }

  function handleBoardClick(index: number): StudyBoardActionOutcome {
    const checkpoint = activeCheckpoint.value;
    if (checkpoint === null) {
      return { ok: false, reason: 'not-interactive' };
    }

    const base = basePosition.value;
    const outcome = playRuleAction(base, index);
    if (!outcome.ok) {
      return { ok: false, reason: outcome.reason };
    }

    const coordinate = formatCoordinate(index);

    if (!revealedRef.value) {
      predictionRef.value = Object.freeze({ kind: 'point', index, coordinate });
      return { ok: true, kind: 'predicted' };
    }

    const color = base.nextColor;
    const capturedCount = outcome.position.captures[color] - base.captures[color];

    trialRef.value = Object.freeze({
      index,
      coordinate,
      color,
      position: outcome.position,
      capturedCount,
    });
    return { ok: true, kind: 'trial' };
  }

  function setDisplayMode(mode: DisplayMode): void {
    displayModeRef.value = mode;
  }

  function toggleNumbers(): void {
    showNumbersRef.value = !showNumbersRef.value;
  }

  return {
    lessons,
    lesson,
    step: computed(() => stepRef.value),
    totalMoves,
    activeCheckpoint,
    stage,
    prediction: computed(() => predictionRef.value),
    revealed: computed(() => revealedRef.value),
    revealedDemo,
    trial: computed(() => trialRef.value),
    position,
    board,
    numbers,
    lastMove,
    nextColor,
    influence,
    moveDelta,
    displayStepNumber,
    displayMode: computed(() => displayModeRef.value),
    showNumbers: computed(() => showNumbersRef.value),
    canInteractBoard,
    canStepBack,
    canStepForward,
    selectLesson,
    goToStep,
    stepBack,
    stepForward,
    jumpToCheckpoint,
    skipAndReveal,
    revealCheckpoint,
    handleBoardClick,
    returnToDemo,
    clearPrediction,
    setDisplayMode,
    toggleNumbers,
  };
}
