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
 */

import { computed, shallowRef, type ComputedRef } from 'vue';

import type { Board, Color, Move } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import type { RulePosition } from '../domain/rules';
import {
  SgfImportError,
  decodeSgfBytes,
  parseSgf,
  type SgfRecord,
} from '../domain/sgf';
import type { DisplayMode } from '../ui/presentation';

/** 可读取的本地文件的最小接口（便于测试注入，不依赖真实 `File`）。 */
export type SgfFileInput = Readonly<{
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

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
  /** 读取并解析本地文件；返回是否成功（失败时原状态不变）。 */
  loadFile: (file: SgfFileInput) => Promise<boolean>;
  /** 丢弃当前导入，回到内置棋例。 */
  clearImport: () => void;
  goToStep: (targetStep: number) => void;
  stepBack: () => void;
  stepForward: () => void;
  setDisplayMode: (mode: DisplayMode) => void;
  toggleNumbers: () => void;
}>;

const EMPTY_BOARD: Board = Object.freeze(
  Array.from({ length: 361 }, () => null),
) as Board;

const ZERO_DELTA: readonly number[] = Object.freeze(
  Array.from({ length: 361 }, () => 0),
);

const EMPTY_INFLUENCE = calculateInfluence(EMPTY_BOARD);

export function useSgfImportSession(): SgfImportSession {
  const recordRef = shallowRef<SgfRecord | null>(null);
  const fileNameRef = shallowRef<string | null>(null);
  const loadingRef = shallowRef<boolean>(false);
  const errorRef = shallowRef<string | null>(null);
  const stepRef = shallowRef<number>(0);
  /** 导入默认「全盘势力」：用户导入棋谱后第一眼即可看到势力分布。 */
  const displayModeRef = shallowRef<DisplayMode>('full');
  const showNumbersRef = shallowRef<boolean>(false);

  const totalMoves = computed(() => recordRef.value?.moves.length ?? 0);

  const position = computed<RulePosition | null>(() => {
    const record = recordRef.value;
    if (record === null) {
      return null;
    }
    return record.snapshots[stepRef.value] ?? record.snapshots[0] ?? null;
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

  const nextColor = computed<Color>(() => position.value?.nextColor ?? 'black');

  const influence = computed(() =>
    position.value === null ? EMPTY_INFLUENCE : calculateInfluence(board.value),
  );

  /** 相对上一手的本手变化；初局（含摆子）没有「上一手」，返回零变化。 */
  const moveDelta = computed<readonly number[]>(() => {
    const record = recordRef.value;
    if (record === null || stepRef.value <= 0) {
      return ZERO_DELTA;
    }
    const before = record.snapshots[stepRef.value - 1];
    const after = record.snapshots[stepRef.value];
    if (before === undefined || after === undefined) {
      return ZERO_DELTA;
    }
    return calculateMoveDelta(before.board, after.board);
  });

  const displayStepNumber = computed(() => stepRef.value);

  /** 当前手数对应节点上的原始批注；初局（第 0 手）没有批注。 */
  const currentComment = computed<string | null>(() => {
    if (stepRef.value <= 0) {
      return null;
    }
    return recordRef.value?.moves[stepRef.value - 1]?.comment ?? null;
  });

  const canStepBack = computed(() => stepRef.value > 0);
  const canStepForward = computed(() => stepRef.value < totalMoves.value);

  async function loadFile(file: SgfFileInput): Promise<boolean> {
    loadingRef.value = true;
    errorRef.value = null;

    try {
      const buffer = await file.arrayBuffer();
      const text = decodeSgfBytes(buffer);
      const record = parseSgf(text);

      // 全部解析成功后才替换状态：失败路径绝不改变既有盘面与手数。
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
    recordRef.value = null;
    fileNameRef.value = null;
    errorRef.value = null;
    stepRef.value = 0;
    // 退出导入即回到「全盘势力」，下次导入仍是直接可见的状态。
    displayModeRef.value = 'full';
  }

  function goToStep(targetStep: number): void {
    const clamped = Math.min(totalMoves.value, Math.max(0, Math.trunc(targetStep)));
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
    loadFile,
    clearImport,
    goToStep,
    stepBack,
    stepForward,
    setDisplayMode,
    toggleNumbers,
  };
}