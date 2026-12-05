<script setup lang="ts">
/**
 * 独立棋谱研习工作区：
 * - 复用 `GoBoard` 与统一设计令牌，保持与试摆/规则工作台一致的视觉质感；
 * - 完全持有独立 `useStudySession` 状态（外部只传入 `stoneStyle` 与 `fitHeight`）；
 * - 顶部提供清晰「返回原工作区」按钮与边界声明，返回时原模式与盘面原样保留；
 * - 内部独立维护轻提示条，不污染原工作区的通知、历史或快捷键。
 * - 反馈只用于**错误与必要操作说明**：落子、试下、撤销等成功结果由棋盘与
 *   紧贴棋盘的读数条直接体现，不再另弹成功提示。
 *
 * 导入棋谱时的势力可见性（与内置棋例刻意不同）：
 * - 回放工具条上常驻「全盘势力 / 仅本手变化 / 隐藏」切换，进入即可发现；
 * - 侧栏用 `ForceBalancePanel` 给出双方势力读数，与棋盘读同一帧的
 *   `board` + `influence`，不重算、不另取局面；
 * - 内置原创棋例依旧是「研习显示辅助」里的可选开关，默认关闭。
 *
 * 试下的入口与临时状态：
 * - 入口与状态都在紧贴棋盘下方的 `StudyTrialBar`（返回原谱 > 撤销一手 > 清空）；
 * - 主行动是「返回原谱」，撤销一手做成大而易点的按钮，清空弱化成文字按钮；
 * - 试下期间主线导航停用，避免静默丢掉本地变化。
 */

import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue';

import ForceBalancePanel from './ForceBalancePanel.vue';
import GoBoard from './GoBoard.vue';
import SgfImportPanel from './SgfImportPanel.vue';
import StudySidebar from './StudySidebar.vue';
import StudyTrialBar from './StudyTrialBar.vue';
import { useSgfImportSession } from '../composables/useSgfImportSession';
import { useStudySession } from '../composables/useStudySession';
import { summarizeInfluence } from '../ui/influenceSummary';
import { countChangedPoints, type DisplayMode } from '../ui/presentation';
import { failureMessage } from '../ui/rulePresentation';
import type { StoneStyle } from '../ui/stoneStyle';
import { formatProgressAnnouncement, formatProgressLabel } from '../ui/trialPresentation';

const props = defineProps<{
  fitHeight: boolean;
  stoneStyle: StoneStyle;
  /** 返回按钮上的上下文标签（例如「自由试摆」「黑白轮流」「规则对局」「主界面」）。 */
  returnLabel: string;
  /** 返回按钮的去向：从主工作区进入时回原模式，从主界面进入时回主界面。 */
  returnTarget: 'home' | 'workspace';
}>();

const emit = defineEmits<{
  exit: [];
  /** 直接返回主界面（从主工作区进入研习时提供，避免先退回再进主界面）。 */
  home: [];
}>();

/** 返回按钮提示文案随去向变化。 */
const backTitle =
  props.returnTarget === 'home' ? '返回主界面（Esc 快捷键）' : '返回原工作区（Esc 快捷键）';

/** 从主界面直接进来时只需「返回主界面」，无需解释盘面保留。 */
const backLabel =
  props.returnTarget === 'home' ? '返回主界面' : `返回${props.returnLabel}（保留原盘面）`;

const study = useStudySession();
const sgf = useSgfImportSession();

/**
 * 进入焦点：淡入后把焦点放到棋盘，键盘用户不必先 Tab 找位置；
 * 返回时 `App` 负责把焦点交还给入口按钮，避免焦点丢到 body。
 */
const boardRef = useTemplateRef<InstanceType<typeof GoBoard>>('boardRef');
const trialBarRef = useTemplateRef<InstanceType<typeof StudyTrialBar>>('trialBarRef');
const importPanelRef = useTemplateRef<InstanceType<typeof SgfImportPanel>>('importPanelRef');
const backBtnRef = useTemplateRef<HTMLButtonElement>('backBtnRef');

function focusBoard(): void {
  boardRef.value?.focusBoard();
}

/** 退出试下后把焦点给回入口，而不是掉到 body 或留在已消失的按钮上。 */
function focusTrialEntry(): void {
  trialBarRef.value?.focusEntry();
}

/** 返回时由 App 调用，管理焦点回到原工作区。 */
function focusStudyEntry(): void {
  backBtnRef.value?.focus({ preventScroll: true });
}

/**
 * 进入焦点：在 `onMounted` 里聚焦棋盘。
 * 本组件处在 `Transition mode="out-in"` 内，`setup` 期的 `nextTick` 仍处于离场动画中、
 * 棋盘 SVG 尚未进 DOM，那时 `focus()` 只会把焦点留在 `body`。
 */
onMounted(() => focusBoard());

defineExpose({
  focusStudyEntry,
});

// Esc 快捷键返回原工作区
let keydownListener: ((evt: KeyboardEvent) => void) | null = null;

watch(
  () => null,
  () => {
    keydownListener = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape' && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
        emit('exit');
      }
    };
    document.addEventListener('keydown', keydownListener);
    onBeforeUnmount(() => {
      if (keydownListener) {
        document.removeEventListener('keydown', keydownListener);
      }
    });
  },
  { immediate: true }
);

/** 导入的棋谱优先展示；为 false 时完全走内置原创棋例。 */
const importActive = computed(() => sgf.record.value !== null);

/** 棋盘数据源：导入时用棋谱快照，否则用研习会话快照（两套状态互不干扰）。 */
const boardSource = computed(() =>
  importActive.value
    ? {
        board: sgf.board.value,
        influence: sgf.influence.value,
        moveDelta: sgf.moveDelta.value,
        displayMode: sgf.displayMode.value,
        lastMove: sgf.lastMove.value,
        nextColor: sgf.nextColor.value,
        numbers: sgf.numbers.value,
        showNumbers: sgf.showNumbers.value,
      }
    : {
        board: study.board.value,
        influence: study.influence.value,
        moveDelta: study.moveDelta.value,
        displayMode: study.displayMode.value,
        lastMove: study.lastMove.value,
        nextColor: study.nextColor.value,
        numbers: study.numbers.value,
        showNumbers: study.showNumbers.value,
      },
);

/** 回放进度读数：两套真源统一读取，避免模板里到处判断。 */
const progress = computed(() =>
  importActive.value
    ? {
        step: sgf.displayStepNumber.value,
        total: sgf.totalMoves.value,
        // 试下期间主线导航一律停用：否则会静默丢掉本地变化。
        canBack: sgf.canStepBack.value && !trialActive.value,
        canForward: sgf.canStepForward.value && !trialActive.value,
      }
    : {
        step: study.displayStepNumber.value,
        total: study.totalMoves.value,
        canBack: study.canStepBack.value,
        canForward: study.canStepForward.value,
      },
);

/** 导入分支的势力读数：与棋盘读同一帧的盘面与势力，绝不重算另一局面。 */
const forceSummary = computed(() =>
  summarizeInfluence(boardSource.value.board, boardSource.value.influence),
);
const changedPointsCount = computed(() =>
  countChangedPoints(boardSource.value.moveDelta),
);

/** 试下分支读数：锚点手数固定，试下手数逐手累积，原谱手数不受影响。 */
const trialActive = computed(() => importActive.value && sgf.trialActive.value);
const trialMoveCount = computed(() => sgf.trial.value?.moves.length ?? 0);

/** 导入时回放工具条上的视图切换；内置棋例仍用侧栏的独立开关。 */
const IMPORT_DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const feedback = shallowRef('');
const feedbackIsError = shallowRef(false);

function setFeedback(text: string, isError = false): void {
  feedback.value = text;
  feedbackIsError.value = isError;
}

function clearFeedback(): void {
  feedback.value = '';
  feedbackIsError.value = false;
}

/** 屏幕阅读器只播报变化的那一位；视觉读数仍由上方 step-pill 展示。 */
const progressAnnouncement = computed(() =>
  formatProgressAnnouncement({
    step: sgf.step.value,
    total: progress.value.total,
    trialActive: trialActive.value,
    trialMoveCount: trialMoveCount.value,
  }),
);

/** 手数读数：与试下条共用同一套映射，避免两处口径不一致。 */
const progressLabel = computed(() =>
  formatProgressLabel({ step: progress.value.step, total: progress.value.total }),
);

const boardHint = computed(() => {
  if (importActive.value) {
    if (trialActive.value) {
      return `试下中：点合法空点继续试下（第 ${sgf.displayStepNumber.value} 手），右键撤销一手；主线导航已停用。`;
    }
    return `本地棋谱回放：用上方按钮逐手进退，右键退一手；点「从第 ${sgf.step.value} 手试下」可在不改原谱的前提下试自己的下法。`;
  }
  switch (study.stage.value) {
    case 'prompt':
      return '研习点提问：点棋盘空点选一手预测（不判对错），或在右侧直接揭示示范着。';
    case 'revealed':
      return '已揭示示范着：点棋盘合法空点可从同一基准试下一手，右键或按钮可回到示范。';
    case 'trial':
      return '试下模式：点其他空点可替换试下，右键或「回到示范着」恢复示范着。';
    default:
      return '主线浏览：用上方按钮逐手进退或直接跳到研习点，暂不支持在非研习点落子。';
  }
});

const boardAriaHint = computed(() => {
  if (importActive.value) {
    if (trialActive.value) {
      return '棋谱试下中：方向键移动焦点，Enter 或空格按规则试下一手，右键撤销最近一手试下；此时主线导航已停用。';
    }
    return '本地棋谱回放：用上方「上一手」「下一手」按钮浏览主线，方向键仅移动焦点；要先落子请点「从第 N 手试下」进入本地试下。';
  }
  if (study.stage.value === 'prompt') {
    return '棋谱研习提问阶段：方向键移动焦点，Enter 或空格选择候选点，不直接改写主线。';
  }
  if (study.stage.value === 'revealed' || study.stage.value === 'trial') {
    return '棋谱研习揭示阶段：方向键移动焦点，Enter 或空格按规则试下一手，右键回到示范着。';
  }
  return '棋谱研习主线回放：可使用工具栏逐手进退或跳转研习点。';
});

function onBoardPlace(index: number): void {
  if (importActive.value) {
    // 未进入试下：回放严格只读。用错误样式指出原因并给出准确入口，
    // 入口按钮本身也在紧贴棋盘处的试下条上，不用再去上面找。
    if (!trialActive.value) {
      setFeedback(
        `这是只读回放：点「从第 ${sgf.step.value} 手试下」即可在不改原谱的前提下试自己的下法。`,
        true,
      );
      return;
    }
    const outcome = sgf.playTrialAt(index);
    if (!outcome.ok) {
      if (outcome.reason === 'not-trial') {
        setFeedback('当前不在试下状态：请先在棋盘下方点「从第 N 手试下」。', true);
        return;
      }
      setFeedback(failureMessage(outcome.reason, index), true);
      return;
    }
    // 成功落子由棋盘与试下条（手数 / 轮次）直接体现，不再另弹成功提示。
    clearFeedback();
    return;
  }
  const outcome = study.handleBoardClick(index);
  if (!outcome.ok) {
    if (outcome.reason === 'not-interactive') {
      setFeedback('当前处于主线浏览：请先跳到研习点，再选择预测点或试下一手。', true);
      return;
    }
    setFeedback(failureMessage(outcome.reason, index), true);
    return;
  }

  // 预测点已由侧栏与棋盘标记同步展示；只有提子这种必要信息才继续报。
  if (outcome.kind === 'predicted') {
    clearFeedback();
    return;
  }

  const trial = study.trial.value;
  if (trial !== null && trial.capturedCount > 0) {
    setFeedback(
      `已按规则试下 ${trial.coordinate}（合法提子 ${trial.capturedCount} 颗），主线未被修改。`,
      false,
    );
  } else {
    clearFeedback();
  }
}

function onBoardContextUndo(): void {
  if (importActive.value) {
    if (trialActive.value) {
      if (trialMoveCount.value === 0) {
        setFeedback('试下还没有落子：点合法空点试下，或点「返回原谱」退出试下。', true);
        return;
      }
      sgf.undoTrialMove();
      clearFeedback();
      return;
    }
    if (sgf.canStepBack.value) {
      sgf.stepBack();
    }
    clearFeedback();
    return;
  }
  if (study.stage.value === 'trial') {
    study.returnToDemo();
    clearFeedback();
    return;
  }
  if (study.stage.value === 'prompt' && study.prediction.value !== null) {
    study.clearPrediction();
    clearFeedback();
    return;
  }
  if (study.canStepBack.value) {
    study.stepBack();
    clearFeedback();
  }
}

function onSelectLesson(lessonId: string): void {
  // 选内置棋例同时退出导入，两套状态彻底分开。
  if (importActive.value) {
    sgf.clearImport();
  }
  study.selectLesson(lessonId);
  clearFeedback();
  void nextTick(() => focusBoard());
}

async function onPickSgfFile(file: File): Promise<void> {
  const ok = await sgf.loadFile(file);
  if (ok) {
    clearFeedback();
    void nextTick(() => focusBoard());
    return;
  }
  // 导入失败：盘面、手数与内置棋例一律保持不变。
  setFeedback('导入失败：当前盘面未改动，可继续浏览原有内容或换一个文件。', true);
}

function onExitImport(): void {
  sgf.clearImport();
  clearFeedback();
  // 导入面板退出后回到「选择本地 SGF 文件」，否则焦点会掉到 body。
  void nextTick(() => importPanelRef.value?.focusPick());
}

/** 在当前手数开启本地试下：锚点固定，试下手数逐手累积，原谱一律不改。 */
function onStartTrial(): void {
  if (!importActive.value) {
    return;
  }
  if (!sgf.startTrial()) {
    return;
  }
  clearFeedback();
  void nextTick(() => focusBoard());
}

function onUndoTrialMove(): void {
  if (trialMoveCount.value === 0) {
    return;
  }
  sgf.undoTrialMove();
  clearFeedback();
}

/** 清空试下：丢弃全部试下手，锚点不动（不重新锚定当前手数），可重新试下。 */
function onClearTrial(): void {
  if (trialMoveCount.value === 0) {
    return;
  }
  sgf.clearTrial();
  clearFeedback();
}

/** 一键回到原谱同手：丢弃试下分支，手数停在锚点。 */
function onReturnToRecord(): void {
  sgf.returnToRecord();
  clearFeedback();
  // 焦点回到「从第 N 手试下」入口：用户下一步最可能再试一次。
  void nextTick(() => focusTrialEntry());
}

function onJumpCheckpoint(checkpointId: string): void {
  if (importActive.value) {
    return;
  }
  study.jumpToCheckpoint(checkpointId);
  clearFeedback();
  void nextTick(() => focusBoard());
}

function onStepBack(): void {
  if (importActive.value) {
    sgf.stepBack();
  } else {
    study.stepBack();
  }
  clearFeedback();
}

function onStepForward(): void {
  if (importActive.value) {
    sgf.stepForward();
  } else {
    study.stepForward();
  }
  clearFeedback();
}

function onGoToStart(): void {
  if (importActive.value) {
    sgf.goToStep(0);
  } else {
    study.goToStep(0);
  }
  clearFeedback();
}

function onGoToEnd(): void {
  if (importActive.value) {
    sgf.goToStep(sgf.totalMoves.value);
  } else {
    study.goToStep(study.totalMoves.value);
  }
  clearFeedback();
}

function onChangeDisplay(mode: DisplayMode): void {
  if (importActive.value) {
    sgf.setDisplayMode(mode);
  } else {
    study.setDisplayMode(mode);
  }
}

function onToggleNumbers(): void {
  if (importActive.value) {
    sgf.toggleNumbers();
  } else {
    study.toggleNumbers();
  }
}

function onReveal(): void {
  study.revealCheckpoint();
  clearFeedback();
}

function onSkipAndReveal(): void {
  study.skipAndReveal();
  clearFeedback();
}

function onReturnToDemo(): void {
  study.returnToDemo();
  clearFeedback();
}

watch(
  () => [
    study.lesson.value.id,
    study.step.value,
    sgf.step.value,
    sgf.record.value,
    sgf.trial.value?.anchorStep,
  ],
  () => {
    clearFeedback();
  },
);
</script>

<template>
  <div class="study-shell">
    <!-- 独立研习顶栏：返回原工作区（保留原模式与盘面）+ 边界声明 -->
    <header class="study-topbar">
      <div class="study-topbar__left">
        <button
          ref="backBtnRef"
          type="button"
          class="back-btn"
          :title="backTitle"
          @click="emit('exit')"
        >
          <span class="back-btn__arrow">←</span>
          <span class="back-btn__label">{{ backLabel }}</span>
          <span class="back-btn__shortcut">Esc</span>
        </button>

        <div class="study-topbar__title-wrap">
          <h1 class="study-topbar__title">棋谱研习</h1>
          <span class="study-topbar__sub">
            {{
              importActive
                ? '本地棋谱回放 · 独立工作区'
                : '原创 19 路教学棋例 · 独立工作区'
            }}
          </span>
        </div>
      </div>

      <div class="study-topbar__right">
        <!-- 从主工作区进入时，这里再给一个直达主界面的入口；回主界面时研习进度由 App 保留 -->
        <button
          v-if="returnTarget === 'workspace'"
          type="button"
          class="home-btn"
          title="返回主界面（保留当前盘面与研习入口）"
          @click="emit('home')"
        >
          <svg class="home-btn__icon" viewBox="0 0 18 18" aria-hidden="true">
            <path
              d="M3 8.5 9 3.3l6 5.2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M4.8 7.9v6.8h8.4V7.9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>主界面</span>
        </button>

        <span class="study-disclaimer-pill">
          <span class="study-disclaimer-pill__dot" aria-hidden="true"></span>
          非 AI 复盘 · 势力示意非地盘、非胜率、非棋手判断
        </span>
      </div>
    </header>

    <main class="study-workspace">
      <!-- 左侧棋盘主舞台：回放进度条 + GoBoard 复用 -->
      <section id="board-region" class="study-stage" aria-labelledby="study-board-heading">
        <h2 id="study-board-heading" class="visually-hidden">研习棋盘区域</h2>

        <!-- 试下：入口、锚点、轮次与关键动作都在回放工具栏之前，首屏可见 -->
        <StudyTrialBar
          v-if="importActive"
          ref="trialBarRef"
          :active="trialActive"
          :anchor-step="sgf.trial.value?.anchorStep ?? sgf.step.value"
          :anchor-coordinate="sgf.trial.value?.anchorCoordinate ?? null"
          :anchor-color="sgf.trial.value?.anchorColor ?? null"
          :trial-move-count="trialMoveCount"
          :step="sgf.step.value"
          :next-color="sgf.nextColor.value"
          :can-start-trial="sgf.canStartTrial.value"
          @start="onStartTrial"
          @undo="onUndoTrialMove"
          @clear="onClearTrial"
          @return-to-record="onReturnToRecord"
        />

        <div class="study-dock" role="toolbar" aria-label="研习回放控制">
          <div class="study-dock__nav">
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canBack"
              :title="trialActive ? '试下中已停用主线导航：请先撤销试下或返回原谱' : '回到开局'"
              @click="onGoToStart"
            >
              开局
            </button>
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canBack"
              :title="trialActive ? '试下中已停用主线导航：请先撤销试下或返回原谱' : '退一手'"
              @click="onStepBack"
            >
              上一手
            </button>

            <!-- 手数：非试下时是棋盘旁唯一一处读数；试下时整块交给下方试下条 -->
            <span v-if="!trialActive" class="step-pill">
              <strong>{{ progressLabel.head }}</strong>
              <span class="step-pill__total">{{ progressLabel.tail }}</span>
            </span>
            <p class="visually-hidden" role="status" aria-live="polite">
              {{ progressAnnouncement }}
            </p>

            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canForward"
              :title="trialActive ? '试下中已停用主线导航：请先撤销试下或返回原谱' : '进一手'"
              @click="onStepForward"
            >
              下一手
            </button>
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canForward"
              :title="trialActive ? '试下中已停用主线导航：请先撤销试下或返回原谱' : '跳到终局'"
              @click="onGoToEnd"
            >
              终局
            </button>
          </div>

          <div class="study-dock__status">
            <!-- 势力视图：导入后第一眼即可切换 -->
            <div
              v-if="importActive"
              class="dock-seg"
              role="group"
              aria-label="势力视图"
            >
              <button
                v-for="option in IMPORT_DISPLAY_OPTIONS"
                :key="option.value"
                type="button"
                class="dock-seg__btn"
                :class="{ 'dock-seg__btn--active': boardSource.displayMode === option.value }"
                :aria-pressed="boardSource.displayMode === option.value"
                @click="onChangeDisplay(option.value)"
              >
                {{ option.label }}
              </button>
            </div>

            <button
              type="button"
              class="dock-btn"
              :class="{ 'dock-btn--active': boardSource.showNumbers }"
              role="switch"
              :aria-checked="boardSource.showNumbers"
              @click="onToggleNumbers"
            >
              手数
            </button>
          </div>
        </div>

        <!-- 反馈只保留错误与必要说明；成功结果由棋盘与上方读数直接体现 -->
        <p
          v-if="feedback"
          class="study-notice"
          :class="{ 'study-notice--error': feedbackIsError }"
          :role="feedbackIsError ? 'alert' : 'status'"
          aria-live="polite"
        >
          <span>{{ feedback }}</span>
          <button
            type="button"
            class="study-notice__close"
            aria-label="关闭提示"
            @click="clearFeedback"
          >
            ✕
          </button>
        </p>

        <div class="study-stage__board">
          <GoBoard
            ref="boardRef"
            :board="boardSource.board"
            :influence="boardSource.influence"
            :move-delta="boardSource.moveDelta"
            :display-mode="boardSource.displayMode"
            :last-move="boardSource.lastMove"
            :next-color="boardSource.nextColor"
            :fit-height="props.fitHeight"
            :numbers="boardSource.numbers"
            :show-numbers="boardSource.showNumbers"
            :stone-style="props.stoneStyle"
            :read-only="importActive && !trialActive"
            :hint="boardHint"
            :aria-hint="boardAriaHint"
            @place="onBoardPlace"
            @undo="onBoardContextUndo"
          />
        </div>
      </section>

      <!-- 右侧教学引导栏（导入时切换为棋谱信息，教学层完全让位） -->
      <div class="study-sidebar-wrap">
        <SgfImportPanel
          ref="importPanelRef"
          :session="sgf"
          :active="importActive"
          @pick="onPickSgfFile"
          @exit="onExitImport"
        />

        <!-- 导入分支的双方势力读数：与棋盘同一帧的 board + influence -->
        <section v-if="importActive" class="study-card">
          <ForceBalancePanel
            :summary="forceSummary"
            :layer-hidden="boardSource.displayMode === 'hidden'"
            :changed-points="changedPointsCount"
          />
          <p class="study-import-balance__note">
            势力层默认按「全盘势力」打开，可用棋盘上方的切换条改为「仅本手变化」或隐藏；这里只解释本工具几何模型在该局面的响应，<strong>不是棋手判断，也不推断落子原因</strong>。
          </p>
        </section>

        <!-- 试下明细：锚点已固定在棋盘下方的试下条，这里只列变化与提子 -->
        <section v-if="importActive && trialActive && sgf.trial.value" class="study-card study-trial">
          <h2 class="study-trial__title">
            本地试下变化（锚点第 {{ sgf.trial.value.anchorStep }} 手，原谱不改）
          </h2>

          <p v-if="trialMoveCount === 0" class="study-trial__empty">
            还没有试下：点棋盘上任意合法空点落子，右键可撤销一手。
          </p>

          <template v-else>
            <p class="study-trial__meta">
              已试下 {{ trialMoveCount }} 手 · 提子 黑
              {{ sgf.trial.value.captures.black }} / 白 {{ sgf.trial.value.captures.white }}
            </p>

            <ol class="study-trial__list">
              <li
                v-for="move in sgf.trial.value.moves"
                :key="`trial-${move.stepNumber}`"
                class="study-trial__item"
              >
                <span class="study-trial__no">{{ move.stepNumber }}</span>
                <span class="study-trial__stone" :class="`study-trial__stone--${move.color}`">
                  {{ move.color === 'black' ? '黑' : '白' }}
                </span>
                <span class="study-trial__coord">{{ move.coordinate }}</span>
                <span v-if="move.capturedCount > 0" class="study-trial__capture">
                  提 {{ move.capturedCount }}
                </span>
              </li>
            </ol>
          </template>

          <p v-if="sgf.trial.value.anchorComment" class="study-trial__comment">
            <span class="study-trial__comment-tag">锚点那一手的原谱批注</span>
            {{ sgf.trial.value.anchorComment }}
          </p>

          <p class="study-trial__note">
            试下是本页面的临时变化，<strong>不写回棋谱、不影响主线</strong>；试下期间主线进退已停用，避免无意丢变化。提子/禁入/简单劫与对局规则一致。
          </p>
        </section>

        <StudySidebar
          v-if="!importActive"
          :lessons="study.lessons"
          :lesson="study.lesson.value"
          :step="study.step.value"
          :active-checkpoint="study.activeCheckpoint.value"
          :stage="study.stage.value"
          :prediction="study.prediction.value"
          :revealed="study.revealed.value"
          :revealed-demo="study.revealedDemo.value"
          :trial="study.trial.value"
          :display-mode="study.displayMode.value"
          :show-numbers="study.showNumbers.value"
          :captures="study.position.value.captures"
          @select-lesson="onSelectLesson"
          @jump-to-checkpoint="onJumpCheckpoint"
          @reveal="onReveal"
          @skip-and-reveal="onSkipAndReveal"
          @clear-prediction="study.clearPrediction"
          @return-to-demo="onReturnToDemo"
          @change-display="onChangeDisplay"
          @toggle-numbers="onToggleNumbers"
        />
      </div>
    </main>
  </div>
</template>

<style scoped>
.study-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}

.study-topbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.study-topbar__left {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

.study-topbar__right {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}

.back-btn {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  min-height: 40px;
  padding: 8px 12px;
  border: 2px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}

.back-btn:hover {
  border-color: var(--color-accent-strong);
  background: rgb(224 166 75 / 20%);
  color: var(--color-text);
  box-shadow: 0 2px 8px rgb(0 0 0 / 12%);
}

.back-btn:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.back-btn__arrow {
  flex: none;
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.back-btn__label {
  min-width: 0;
  flex: 1;
}

.back-btn__shortcut {
  flex: none;
  min-width: 32px;
  padding: 2px 6px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: rgb(255 255 255 / 20%);
  color: var(--color-accent-strong);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  text-align: center;
}

.study-topbar__title-wrap {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.study-topbar__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.study-topbar__sub {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
}

.study-disclaimer-pill {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 11.5px;
  font-weight: 600;
}

.study-disclaimer-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  flex: none;
}

.study-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 368px;
  gap: 18px;
  align-items: start;
  flex: 1 1 0;
  min-height: 0;
}

.study-stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.study-stage__board {
  min-width: 0;
}

.study-dock {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.study-dock__nav,
.study-dock__status {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.dock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.dock-btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.dock-btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.dock-btn--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

/* 试下明细卡片：锚点与操作在棋盘旁的试下条，这里只列变化与提子 */
.study-trial {
  gap: 10px;
}

.study-trial__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  line-height: 1.4;
}

.study-trial__meta {
  color: var(--color-text-muted);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}

.study-trial__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  list-style: none;
  max-height: 190px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}

.study-trial__item {
  display: flex;
  gap: 7px;
  align-items: baseline;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.study-trial__no {
  flex: none;
  min-width: 2.4em;
  color: var(--color-text-faint);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-align: right;
}

.study-trial__stone {
  flex: none;
  min-width: 1.4em;
  text-align: center;
  font-size: 11.5px;
  font-weight: 650;
}

.study-trial__stone--black {
  color: var(--color-text);
}

.study-trial__stone--white {
  color: var(--color-text-muted);
}

.study-trial__coord {
  color: var(--color-accent-strong);
  font-family: var(--font-mono);
  font-weight: 600;
}

.study-trial__capture {
  padding: 0 5px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-xs);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-size: 10.5px;
  font-weight: 600;
}

.study-trial__empty {
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.5;
}

.study-trial__comment {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
  color: var(--color-text-muted);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.study-trial__comment-tag {
  color: var(--color-text-faint);
  font-size: 10.5px;
  font-weight: 700;
}

.study-trial__note {
  padding: 8px 10px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-xs);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11.5px;
  line-height: 1.5;
}

.step-pill {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: baseline;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.step-pill strong {
  color: var(--color-accent-strong);
  font-size: 13.5px;
  font-weight: 700;
}

.step-pill__total {
  color: var(--color-text-muted);
}

/* 回放工具条内的势力视图切换：与 App 的 Action Dock 保持一致的分段控件手感 */
.dock-seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.dock-seg__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.dock-seg__btn:hover:not(.dock-seg__btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.dock-seg__btn--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.study-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.study-import-balance__note {
  padding: 8px 10px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-xs);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11.5px;
  line-height: 1.5;
}

.study-import-balance__note strong {
  font-weight: 700;
}

.study-notice {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  border: 1px solid var(--color-info-border);
  border-left: 3.5px solid var(--color-info);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.45;
}

.study-notice--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.study-notice__close {
  flex: none;
  min-width: 26px;
  min-height: 26px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.study-sidebar-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

@media (max-width: 960px) {
  .study-workspace {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

@media (max-width: 720px) {
  .study-topbar {
    gap: 8px 12px;
    padding: 9px 12px;
  }

  .study-topbar__left {
    gap: 8px 10px;
  }

  .back-btn {
    min-height: 44px;
    padding: 8px 12px;
  }

  .study-disclaimer-pill {
    display: none;
  }

  .study-workspace {
    gap: 12px;
  }
}

/* 手机：回放工具条与试下条均不横向溢出，按钮维持 44px 触控高度 */
@media (max-width: 560px) {
  .study-dock {
    gap: 8px;
    padding: 8px;
  }

  .study-dock__nav,
  .study-dock__status {
    width: 100%;
  }

  .dock-btn,
  .step-pill {
    flex: 1 1 auto;
    min-height: 44px;
    padding: 8px 10px;
  }

  .step-pill {
    flex: 1 1 100%;
    order: -1;
    justify-content: center;
  }

  .dock-seg {
    flex: 1 1 100%;
  }

  .dock-seg__btn {
    flex: 1 1 0;
    min-height: 40px;
  }

  .study-notice {
    align-items: flex-start;
    padding: 8px 10px;
    font-size: 12px;
  }
}

@media (min-width: 961px) and (max-height: 619px) {
  .study-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (min-width: 961px) and (min-height: 620px) {
  .study-workspace {
    grid-template-columns: minmax(0, 1fr) minmax(344px, 392px);
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }

  .study-stage {
    min-height: 0;
  }

  .study-stage__board {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 0;
    min-height: 0;
  }

  .study-stage__board > :first-child {
    grid-row: 1;
    grid-column: 1;
    min-width: 0;
    min-height: 0;
  }

  .study-sidebar-wrap {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--color-border-strong) transparent;
  }
}
</style>
