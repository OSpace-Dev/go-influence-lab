/**
 * 本地棋谱导入会话：只读回放用户自己选择的 `.sgf` 文件。
 *
 * 架构边界（与教学层严格隔离）：
 * - 不接触 `useStudySession` 的棋例、研习点、预测或试下状态；
 * - 没有教学层就不产出任何讲解：导入的棋谱只回放着法与原始批注，
 *   绝不编造「专业点评」「AI 判断」或「唯一正解」；
 * - **导入失败不改动既有状态**：解析抛错时保留当前记录的盘面与手数，
 *   仅把错误信息放进 `error`，用户可继续浏览原本的内容；
 * - 不落子、不提子、不改写棋谱：回放快照全部来自 `parseSgf` 的预编译结果。
 *
 * 显示开关（与内置棋例默认不同，刻意区分）：
 * - 导入的棋谱默认**全盘势力**，打开就能看到这一局的势力分布，不必先找开关；
 * - 内置原创棋例默认**隐藏**（`useStudySession`），避免教学讲解被热图抢先。
 *
 * 「从第 N 手试下」（本地临时变化）：
 * - 锚点仍是原谱某一手，锚点及其之前的着法、手数、last move 一律不动；
 * - 试下手在**本会话内**逐手累积，用 `playRecordAction` 裁定（提子/禁入/简单劫与对局一致）；
 *   执子方只有**第一手**沿用棋谱下一手声明的颜色（衔接原谱，轮次不符的 SGF 也照棋谱），
 *   之后分支严格黑白交替，不借原谱后续手数；
 * - 试下严格只读原记录：不清空、不改写 `record`，可撤销一手、清空试下或一键回到原谱同手；
 * - 主线导航在试下期间被调用则先丢弃分支（界面会停用导航，避免无意丢变化）；
 * - 换谱成功或退出导入会清掉分支；**导入失败保留当前状态**，试下分支照旧。
 */

import { computed, shallowRef, type ComputedRef } from 'vue';

import { formatCoordinate, type Board, type Color, type Move } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import { playRecordAction, type RulePosition } from '../domain/rules';
import {
  SgfImportError,
  decodeSgfBytes,
  parseSgf,
  type SgfRecord,
} from '../domain/sgf';
import type { DisplayMode } from '../ui/presentation';
import type { RuleFailureReason } from '../ui/rulePresentation';

/** 可读取的本地文件的最小接口（便于测试注入，不依赖真实 `File`）。 */
export type SgfFileInput = Readonly<{
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

/** 试下中可展示的一手（坐标、执子方与这一手提掉几颗）。 */
export type SgfTrialMoveView = Readonly<{
  /** 相对锚点的第几手（1 起）。 */
  offset: number;
  /** 含原谱在内的连续手数（锚点手数 + offset）。 */
  stepNumber: number;
  color: Color;
  coordinate: string;
  capturedCount: number;
}>;

/** 试下分支的只读视图：锚点信息 + 已试下的着法。 */
export type SgfTrialView = Readonly<{
  /** 锚点手数（原谱中保持不动的那一手，0 = 开局）。 */
  anchorStep: number;
  /** 锚点这一手在原谱里的执子方与坐标；锚点为 0 时为 null。 */
  anchorColor: Color | null;
  anchorCoordinate: string | null;
  /** 锚点节点自带的原谱批注（不与试下手数混淆，界面需标为「锚点」）。 */
  anchorComment: string | null;
  moves: readonly SgfTrialMoveView[];
  /** 试下累计提子（按试下执子方分列），用于交代「这一手提掉了什么」。 */
  captures: Readonly<Record<Color, number>>;
}>;

/** 在棋盘上点一手试下的结果。 */
export type SgfTrialOutcome =
  | Readonly<{ ok: true; move: SgfTrialMoveView }>
  | Readonly<{ ok: false; reason: 'not-trial' | RuleFailureReason }>;

export type SgfImportSession = Readonly<{
  /** 当前已加载的棋谱；为 null 时界面应回到内置棋例。 */
  record: ComputedRef<SgfRecord | null>;
  /** 当前棋谱的文件名（仅用于展示，不上传、不持久化）。 */
  fileName: ComputedRef<string | null>;
  /** 是否正在读取/解析（用于禁用按钮与显示进度）。 */
  loading: ComputedRef<boolean>;
  /** 最近一次导入失败的中文说明；成功后清空。 */
  error: ComputedRef<string | null>;
  /** 当前所在手数（0 = 初局，含摆子）。 */
  step: ComputedRef<number>;
  totalMoves: ComputedRef<number>;
  /** 当前手数对应的规则快照。 */
  position: ComputedRef<RulePosition | null>;
  board: ComputedRef<Board>;
  numbers: ComputedRef<readonly (number | null)[]>;
  lastMove: ComputedRef<Move | null>;
  nextColor: ComputedRef<Color>;
  influence: ComputedRef<ReturnType<typeof calculateInfluence>>;
  moveDelta: ComputedRef<readonly number[]>;
  displayStepNumber: ComputedRef<number>;
  /** 当前这手棋谱自带的纯文本批注（无则 null，界面不得代填）。 */
  currentComment: ComputedRef<string | null>;
  displayMode: ComputedRef<DisplayMode>;
  showNumbers: ComputedRef<boolean>;
  canStepBack: ComputedRef<boolean>;
  canStepForward: ComputedRef<boolean>;
  /** 是否已导入棋谱（决定能否开始试下）。 */
  canStartTrial: ComputedRef<boolean>;
  /** 是否正处于「从第 N 手试下」的本地临时变化中。 */
  trialActive: ComputedRef<boolean>;
  /** 试下分支视图；未试下时为 null。 */
  trial: ComputedRef<SgfTrialView | null>;
  /** 试下期间主线导航必须停用（否则会丢掉临时变化）。 */
  navigationLocked: ComputedRef<boolean>;
  /** 读取并解析本地文件；返回是否成功（失败时原状态不变）。 */
  loadFile: (file: SgfFileInput) => Promise<boolean>;
  /** 丢弃当前导入，回到内置棋例。 */
  clearImport: () => void;
  goToStep: (targetStep: number) => void;
  stepBack: () => void;
  stepForward: () => void;
  setDisplayMode: (mode: DisplayMode) => void;
  toggleNumbers: () => void;
  /** 从当前手数开始试下（锚点 = 当前手数，清掉之前的试下）。 */
  startTrial: () => boolean;
  /** 在锚点之后按规则试下一手（不改写棋谱）。 */
  playTrialAt: (index: number) => SgfTrialOutcome;
  /** 撤销最近一手试下。 */
  undoTrialMove: () => void;
  /** 清空全部试下手，仍保留当前锚点继续试下。 */
  clearTrial: () => void;
  /** 回到原谱同手（丢弃试下分支，手数停在锚点）。 */
  returnToRecord: () => void;
}>;

const EMPTY_BOARD: Board = Object.freeze(
  Array.from({ length: 361 }, () => null),
) as Board;

const ZERO_DELTA: readonly number[] = Object.freeze(
  Array.from({ length: 361 }, () => 0),
);

const EMPTY_INFLUENCE = calculateInfluence(EMPTY_BOARD);

/** 一手试下的内部记录：保留该手落定后的整帧快照，撤销时直接取上一帧。 */
type TrialEntry = Readonly<{
  index: number;
  color: Color;
  position: RulePosition;
  capturedCount: number;
}>;

export function useSgfImportSession(): SgfImportSession {
  const recordRef = shallowRef<SgfRecord | null>(null);
  const fileNameRef = shallowRef<string | null>(null);
  const loadingRef = shallowRef<boolean>(false);
  const errorRef = shallowRef<string | null>(null);
  const stepRef = shallowRef<number>(0);
  /** 导入默认「全盘势力」：用户导入棋谱后第一眼即可看到势力分布。 */
  const displayModeRef = shallowRef<DisplayMode>('full');
  const showNumbersRef = shallowRef<boolean>(false);
  /** 试下锚点手数（null = 未进入试下）。 */
  const trialAnchorRef = shallowRef<number | null>(null);
  /** 试下逐手累积；每项自带落定后的快照，撤销即丢最后一项。 */
  const trialEntriesRef = shallowRef<readonly TrialEntry[]>([]);

  const totalMoves = computed(() => recordRef.value?.moves.length ?? 0);

  /** 原谱在 `stepRef` 处的快照（不含任何试下）。 */
  const recordPosition = computed<RulePosition | null>(() => {
    const record = recordRef.value;
    if (record === null) {
      return null;
    }
    return record.snapshots[stepRef.value] ?? record.snapshots[0] ?? null;
  });

  /** 试下锚点对应的原谱快照：进入试下后固定不动。 */
  const trialAnchorPosition = computed<RulePosition | null>(() => {
    const record = recordRef.value;
    const anchor = trialAnchorRef.value;
    if (record === null || anchor === null) {
      return null;
    }
    return record.snapshots[anchor] ?? record.snapshots[0] ?? null;
  });

  const trialActive = computed(
    () => trialAnchorRef.value !== null && recordRef.value !== null,
  );

  /**
   * 当前实际展示的局面：试下时取最后一手试下的快照，否则取原谱快照。
   * 试下有手数、势力、last move 都从这里派生，绝不混入原谱批注对应的着眼法。
   */
  const position = computed<RulePosition | null>(() => {
    if (!trialActive.value) {
      return recordPosition.value;
    }
    const entries = trialEntriesRef.value;
    const last = entries[entries.length - 1];
    return last === undefined ? trialAnchorPosition.value : last.position;
  });

  const board = computed<Board>(() => position.value?.board ?? EMPTY_BOARD);
  const numbers = computed<readonly (number | null)[]>(
    () => position.value?.numbers ?? EMPTY_BOARD.map(() => null),
  );

  const lastMove = computed<Move | null>(() => {
    const action = position.value?.lastAction ?? null;
    if (action === null || action.index === null) {
      return null;
    }
    return { index: action.index, color: action.color };
  });

  /**
   * 即将落下的一方：试下**第一手**优先用棋谱下一手声明的颜色（与原谱衔接，
   * 即使原谱轮次不符也照棋谱），之后分支严格黑白交替——
   * 绝不借原谱后续手数（尤其轮次不符的 SGF）去决定分支的执子方。
   */
  const nextColor = computed<Color>(() => {
    const anchor = trialAnchorRef.value;
    if (trialActive.value && anchor !== null && trialEntriesRef.value.length === 0) {
      const declared = recordRef.value?.moves[anchor]?.color;
      if (declared !== undefined) {
        return declared;
      }
    }
    return position.value?.nextColor ?? 'black';
  });

  const influence = computed(() =>
    position.value === null ? EMPTY_INFLUENCE : calculateInfluence(board.value),
  );

  /** 相对上一手的本手变化；初局（含摆子）没有「上一手」，返回零变化。 */
  const moveDelta = computed<readonly number[]>(() => {
    const record = recordRef.value;
    if (record === null) {
      return ZERO_DELTA;
    }
    if (trialActive.value) {
      const entries = trialEntriesRef.value;
      const previous = entries[entries.length - 2];
      const before = previous?.position.board ?? trialAnchorPosition.value?.board;
      const after = position.value?.board;
      if (before === undefined || after === undefined) {
        return ZERO_DELTA;
      }
      return calculateMoveDelta(before, after);
    }
    if (stepRef.value <= 0) {
      return ZERO_DELTA;
    }
    const before = record.snapshots[stepRef.value - 1];
    const after = record.snapshots[stepRef.value];
    if (before === undefined || after === undefined) {
      return ZERO_DELTA;
    }
    return calculateMoveDelta(before.board, after.board);
  });

  /** 展示手数：试下时 = 锚点 + 已试下手数；原谱手数本身不受影响。 */
  const displayStepNumber = computed(() => {
    const anchor = trialAnchorRef.value;
    if (anchor === null) {
      return stepRef.value;
    }
    return anchor + trialEntriesRef.value.length;
  });

  /** 当前手数对应节点上的原始批注；初局（第 0 手）或试下期间没有。 */
  const currentComment = computed<string | null>(() => {
    if (trialActive.value) {
      return null;
    }
    if (stepRef.value <= 0) {
      return null;
    }
    return recordRef.value?.moves[stepRef.value - 1]?.comment ?? null;
  });

  /** 试下视图：锚点读数 + 已试下的着法，全部由原记录与试下快照派生。 */
  const trial = computed<SgfTrialView | null>(() => {
    const record = recordRef.value;
    const anchor = trialAnchorRef.value;
    if (record === null || anchor === null) {
      return null;
    }
    const anchorMove = anchor > 0 ? (record.moves[anchor - 1] ?? null) : null;
    const entries = trialEntriesRef.value;
    const captures: Record<Color, number> = { black: 0, white: 0 };
    const moves: SgfTrialMoveView[] = entries.map((entry, index) => {
      captures[entry.color] += entry.capturedCount;
      return Object.freeze({
        offset: index + 1,
        stepNumber: anchor + index + 1,
        color: entry.color,
        coordinate: formatCoordinate(entry.index),
        capturedCount: entry.capturedCount,
      });
    });
    return Object.freeze({
      anchorStep: anchor,
      anchorColor: anchorMove?.color ?? null,
      anchorCoordinate: anchorMove?.coordinate ?? null,
      anchorComment: anchorMove?.comment ?? null,
      moves: Object.freeze(moves),
      captures: Object.freeze(captures),
    });
  });

  const canStepBack = computed(() => stepRef.value > 0);
  const canStepForward = computed(() => stepRef.value < totalMoves.value);
  const canStartTrial = computed(() => recordRef.value !== null && !loadingRef.value);
  const navigationLocked = computed(() => trialActive.value);

  /** 丢弃试下分支（不影响原记录与当前手数）。 */
  function discardTrial(): void {
    trialAnchorRef.value = null;
    trialEntriesRef.value = [];
  }

  async function loadFile(file: SgfFileInput): Promise<boolean> {
    loadingRef.value = true;
    errorRef.value = null;

    try {
      const buffer = await file.arrayBuffer();
      const text = decodeSgfBytes(buffer);
      const record = parseSgf(text);

      // 全部解析成功后才替换状态：失败路径绝不改变既有盘面、手数与试下分支。
      discardTrial();
      recordRef.value = record;
      fileNameRef.value = file.name;
      stepRef.value = 0;
      return true;
    } catch (error) {
      errorRef.value =
        error instanceof SgfImportError
          ? error.message
          : `读取文件失败：${error instanceof Error ? error.message : String(error)}`;
      return false;
    } finally {
      loadingRef.value = false;
    }
  }

  function clearImport(): void {
    discardTrial();
    recordRef.value = null;
    fileNameRef.value = null;
    errorRef.value = null;
    stepRef.value = 0;
    // 退出导入即回到「全盘势力」，下次导入仍是直接可见的状态。
    displayModeRef.value = 'full';
  }

  function goToStep(targetStep: number): void {
    const clamped = Math.min(totalMoves.value, Math.max(0, Math.trunc(targetStep)));
    // 防御性清理：界面在试下期间停用主线导航，这里再兜一层，避免留下过期分支。
    discardTrial();
    stepRef.value = clamped;
  }

  function stepBack(): void {
    goToStep(stepRef.value - 1);
  }

  function stepForward(): void {
    goToStep(stepRef.value + 1);
  }

  function setDisplayMode(mode: DisplayMode): void {
    displayModeRef.value = mode;
  }

  function toggleNumbers(): void {
    showNumbersRef.value = !showNumbersRef.value;
  }

  function startTrial(): boolean {
    if (recordRef.value === null) {
      return false;
    }
    trialAnchorRef.value = stepRef.value;
    trialEntriesRef.value = [];
    return true;
  }

  function playTrialAt(index: number): SgfTrialOutcome {
    const base = position.value;
    const anchor = trialAnchorRef.value;
    if (!trialActive.value || base === null || anchor === null) {
      return { ok: false, reason: 'not-trial' };
    }

    // 执子方：只有**第一手**试下沿用棋谱下一手声明的颜色（与本快照轮次不一致也照棋谱），
    // 之后的试下严格黑白交替，不借原谱后续手数。规则裁定完全复用 `playRecordAction`。
    const isFirstTrialMove = trialEntriesRef.value.length === 0;
    const declaredColor = isFirstTrialMove
      ? recordRef.value?.moves[anchor]?.color
      : undefined;
    const outcome = playRecordAction(base, index, declaredColor);
    if (!outcome.ok) {
      return { ok: false, reason: outcome.reason };
    }

    const color = declaredColor ?? base.nextColor;
    const capturedCount = outcome.position.captures[color] - base.captures[color];
    const entry: TrialEntry = Object.freeze({
      index,
      color,
      position: outcome.position,
      capturedCount,
    });
    const entries = Object.freeze([...trialEntriesRef.value, entry]);
    trialEntriesRef.value = entries;

    return {
      ok: true,
      move: Object.freeze({
        offset: entries.length,
        stepNumber: anchor + entries.length,
        color,
        coordinate: formatCoordinate(index),
        capturedCount,
      }),
    };
  }

  function undoTrialMove(): void {
    const entries = trialEntriesRef.value;
    if (entries.length === 0) {
      return;
    }
    trialEntriesRef.value = Object.freeze(entries.slice(0, -1));
  }

  /** 清空试下手但**不重新取锚点**，避免锚点随当前手数漂移。 */
  function clearTrial(): void {
    if (trialAnchorRef.value === null) {
      return;
    }
    trialEntriesRef.value = [];
  }

  function returnToRecord(): void {
    discardTrial();
  }

  return {
    record: computed(() => recordRef.value),
    fileName: computed(() => fileNameRef.value),
    loading: computed(() => loadingRef.value),
    error: computed(() => errorRef.value),
    step: computed(() => stepRef.value),
    totalMoves,
    position,
    board,
    numbers,
    lastMove,
    nextColor,
    influence,
    moveDelta,
    displayStepNumber,
    currentComment,
    displayMode: computed(() => displayModeRef.value),
    showNumbers: computed(() => showNumbersRef.value),
    canStepBack,
    canStepForward,
    canStartTrial,
    trialActive,
    trial,
    navigationLocked,
    loadFile,
    clearImport,
    goToStep,
    stepBack,
    stepForward,
    setDisplayMode,
    toggleNumbers,
    startTrial,
    playTrialAt,
    undoTrialMove,
    clearTrial,
    returnToRecord,
  };
}