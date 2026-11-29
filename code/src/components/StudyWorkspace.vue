<script setup lang="ts">
/**
 * 独立棋谱研习工作区：
 * - 复用 `GoBoard` 与统一设计令牌，保持与试摆/规则工作台一致的视觉质感；
 * - 完全持有独立 `useStudySession` 状态（外部只传入 `stoneStyle` 与 `fitHeight`）；
 * - 顶部提供清晰「返回原工作区」按钮与边界声明，返回时原模式与盘面原样保留；
 * - 内部独立维护轻提示条，不污染原工作区的通知、历史或快捷键。
 *
 * 导入棋谱时的势力可见性（与内置棋例刻意不同）：
 * - 回放工具条上常驻「全盘势力 / 仅本手变化 / 隐藏」切换，进入即可发现；
 * - 侧栏用 `ForceBalancePanel` 给出双方势力读数，与棋盘读同一帧的
 *   `board` + `influence`，不重算、不另取局面；
 * - 内置原创棋例依旧是「研习显示辅助」里的可选开关，默认关闭。
 */

import { computed, shallowRef, watch } from 'vue';

import ForceBalancePanel from './ForceBalancePanel.vue';
import GoBoard from './GoBoard.vue';
import SgfImportPanel from './SgfImportPanel.vue';
import StudySidebar from './StudySidebar.vue';
import { useSgfImportSession } from '../composables/useSgfImportSession';
import { useStudySession } from '../composables/useStudySession';
import { formatCoordinate } from '../domain/board';
import { summarizeInfluence } from '../ui/influenceSummary';
import { countChangedPoints, type DisplayMode } from '../ui/presentation';
import { failureMessage } from '../ui/rulePresentation';
import type { StoneStyle } from '../ui/stoneStyle';

const props = defineProps<{
  fitHeight: boolean;
  stoneStyle: StoneStyle;
  /** 返回按钮上的上下文标签（例如「自由试摆」「黑白轮流」「规则对局」）。 */
  returnLabel: string;
}>();

const emit = defineEmits<{
  exit: [];
}>();

const study = useStudySession();
const sgf = useSgfImportSession();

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
        canBack: sgf.canStepBack.value,
        canForward: sgf.canStepForward.value,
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

/** 导入时回放工具条上的势力视图；内置棋例仍用侧栏的独立开关。 */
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

const stageBadge = computed(() => {
  if (importActive.value) {
    return '本地棋谱回放 · 仅主线';
  }
  switch (study.stage.value) {
    case 'prompt':
      return '研习点 · 观察提问';
    case 'revealed':
      return '已揭示示范着';
    case 'trial':
      return '试下一手（不改主线）';
    default:
      return '主线回放';
  }
});

const boardHint = computed(() => {
  if (importActive.value) {
    return '本地棋谱回放：用上方按钮逐手进退，右键退一手；导入的记录不可落子改棋。';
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
    return '本地棋谱回放：用上方「上一手」「下一手」按钮浏览主线，方向键仅移动焦点，不支持落子。';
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
    setFeedback('导入的棋谱是只读记录：只能逐手回放，不能在盘上落子或改棋。', true);
    return;
  }
  const outcome = study.handleBoardClick(index);
  if (!outcome.ok) {
    if (outcome.reason === 'not-interactive') {
      setFeedback('当前处于主线浏览：请先跳到研习点，再选择预测点或试下一手。', false);
      return;
    }
    setFeedback(failureMessage(outcome.reason, index), true);
    return;
  }

  if (outcome.kind === 'predicted') {
    setFeedback(`已记录你的预测点 ${formatCoordinate(index)}，随时可在右侧揭示示范着对照。`, false);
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
    if (sgf.canStepBack.value) {
      sgf.stepBack();
    }
    clearFeedback();
    return;
  }
  if (study.stage.value === 'trial') {
    study.returnToDemo();
    setFeedback('已回到当前研习点的示范着。', false);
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
}

async function onPickSgfFile(file: File): Promise<void> {
  const ok = await sgf.loadFile(file);
  if (ok) {
    clearFeedback();
    return;
  }
  // 导入失败：盘面、手数与内置棋例一律保持不变。
  setFeedback('导入失败：当前盘面未改动，可继续浏览原有内容或换一个文件。', true);
}

function onExitImport(): void {
  sgf.clearImport();
  clearFeedback();
}

function onJumpCheckpoint(checkpointId: string): void {
  if (importActive.value) {
    return;
  }
  study.jumpToCheckpoint(checkpointId);
  clearFeedback();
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
  () => [study.lesson.value.id, study.step.value, sgf.step.value, sgf.record.value],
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
          type="button"
          class="back-btn"
          @click="emit('exit')"
        >
          <svg class="back-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M10.5 3.5 6 8l4.5 4.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>返回{{ returnLabel }}（保留原盘面）</span>
        </button>

        <div class="study-topbar__title-wrap">
          <h1 class="study-topbar__title">棋谱研习</h1>
          <span class="study-topbar__sub">
            {{ importActive ? '本地棋谱只读回放 · 独立工作区' : '原创 19 路教学棋例 · 独立工作区' }}
          </span>
        </div>
      </div>

      <span class="study-disclaimer-pill">
        <span class="study-disclaimer-pill__dot" aria-hidden="true"></span>
        非 AI 复盘 · 势力示意非地盘、非胜率、非棋手判断
      </span>
    </header>

    <main class="study-workspace">
      <!-- 左侧棋盘主舞台：回放进度条 + GoBoard 复用 -->
      <section id="board-region" class="study-stage" aria-labelledby="study-board-heading">
        <h2 id="study-board-heading" class="visually-hidden">研习棋盘区域</h2>

        <div class="study-dock" role="toolbar" aria-label="研习回放控制">
          <div class="study-dock__nav">
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canBack"
              title="回到开局"
              @click="onGoToStart"
            >
              开局
            </button>
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canBack"
              title="退一手"
              @click="onStepBack"
            >
              上一手
            </button>
            <span class="step-pill" aria-live="polite">
              第 <strong>{{ progress.step }}</strong> / {{ progress.total }} 手
            </span>
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canForward"
              title="进一手"
              @click="onStepForward"
            >
              下一手
            </button>
            <button
              type="button"
              class="dock-btn"
              :disabled="!progress.canForward"
              title="跳到终局"
              @click="onGoToEnd"
            >
              终局
            </button>
          </div>

          <div class="study-dock__status">
            <span
              class="stage-tag"
              :class="{
                'stage-tag--prompt': !importActive && study.stage.value === 'prompt',
                'stage-tag--trial': !importActive && study.stage.value === 'trial',
              }"
            >
              {{ stageBadge }}
            </span>

            <!-- 导入棋谱：势力视图直接放在回放工具条，导入后第一眼即可切换 -->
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

        <p
          v-if="feedback"
          class="study-notice"
          :class="{ 'study-notice--error': feedbackIsError }"
          role="status"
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

        <StudySidebar
          v-if="!importActive"
          :lessons="study.lessons"
          :lesson="study.lesson.value"
          :step="study.step.value"
          :total-moves="study.totalMoves.value"
          :display-step-number="study.displayStepNumber.value"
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

.back-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.back-btn:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.back-btn__icon {
  width: 15px;
  height: 15px;
  flex: none;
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

.step-pill {
  display: inline-flex;
  gap: 3px;
  align-items: baseline;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.step-pill strong {
  color: var(--color-accent-strong);
  font-size: 13px;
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

.stage-tag {
  padding: 4px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
}

.stage-tag--prompt {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.stage-tag--trial {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
  color: var(--color-info-text);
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
