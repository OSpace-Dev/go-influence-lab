<script setup lang="ts">
/**
 * 应用外壳：统筹三模式会话（自由试摆 / 黑白轮流 / 规则对局）、A/B 试下、
 * 顶部工作区导航、棋盘快捷操控条与右侧专注分析栏。
 *
 * 两套盘面刻意分开（保持原有领域与会话契约）：
 * - `useGameSession`：自由试摆 / 黑白轮流，历史快照栈。
 * - `useRuleGame`：规则对局（提子、禁入、简单劫、停着、数子），快照栈撤销。
 */

import { computed, defineExpose, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import AiGameWorkspace from './components/AiGameWorkspace.vue';
import AreaScorePanel from './components/AreaScorePanel.vue';
import BoardActionDock from './components/BoardActionDock.vue';
import BoardLegend from './components/BoardLegend.vue';
import ForceBalancePanel from './components/ForceBalancePanel.vue';
import GoBoard from './components/GoBoard.vue';
import MoveComparisonPanel from './components/MoveComparisonPanel.vue';
import RuleControls from './components/RuleControls.vue';
import StudyWorkspace from './components/StudyWorkspace.vue';
import WorkspaceHeader, { type WorkspaceMode } from './components/WorkspaceHeader.vue';
import { useFitViewport } from './composables/useFitViewport';
import { useGameSession } from './composables/useGameSession';
import { useMoveComparison } from './composables/useMoveComparison';
import { useRuleGame, type RuleOutcome } from './composables/useRuleGame';
import { useWorkspaceShortcuts } from './composables/useWorkspaceShortcuts';
import { summarizeInfluence } from './ui/influenceSummary';
import type { Color } from './domain/board';
import { createBoard, formatCoordinate } from './domain/board';
import { calculateInfluence, calculateMoveDelta } from './domain/influence';
import { failureMessage, type RulePhase } from './ui/rulePresentation';
import { countChangedPoints, type DisplayMode } from './ui/presentation';
import {
  DEFAULT_STONE_STYLE,
  STONE_STYLES,
  isStoneStyle,
  type StoneStyle,
} from './ui/stoneStyle';

const {
  currentColor,
  displayMode,
  history,
  board,
  numbers,
  influence,
  lastMove,
  moveDelta,
  canUndo,
  canClear,
  captures,
  setMode,
  setColor,
  setDisplayMode,
  place,
  undo,
  clear,
} = useGameSession();

const rule = useRuleGame();
const comparison = useMoveComparison();
const isComparing = comparison.active;

const boardMode = shallowRef<WorkspaceMode>('free');
const isRule = computed(() => boardMode.value === 'rule');
const isAlternate = computed(() => boardMode.value === 'alternate');

/** 右侧栏过渡状态：切换模式时淡出再淡入 */
const inspectorTransitioning = shallowRef(false);

const inspectorClass = computed(() => ({
  'inspector--transitioning': inspectorTransitioning.value,
}));

/** 独立棋谱研习 / 人机对局工作区开关：切入时冻结并隐藏原会话，返回时原模式与盘面原样保留。 */
const studyOpen = shallowRef(false);
const aiOpen = shallowRef(false);
const overlayWorkspaceOpen = computed(() => studyOpen.value || aiOpen.value);

const returnModeLabel = computed(() => {
  if (boardMode.value === 'rule') {
    return '规则对局';
  }
  if (boardMode.value === 'alternate') {
    return '黑白轮流';
  }
  return '自由试摆';
});

function openStudy(): void {
  guideOpen.value = false;
  confirmingClear.value = false;
  aiOpen.value = false;
  studyOpen.value = true;
}

function openAi(): void {
  guideOpen.value = false;
  confirmingClear.value = false;
  studyOpen.value = false;
  aiOpen.value = true;
}

/** 顶栏只在主工作区存在，返回后再把焦点交回对应入口按钮。 */
const headerRef = useTemplateRef<InstanceType<typeof WorkspaceHeader>>('headerRef');

function exitStudy(): void {
  studyOpen.value = false;
  void nextTick(() => headerRef.value?.focusStudyTrigger());
}

function exitAi(): void {
  aiOpen.value = false;
  void nextTick(() => headerRef.value?.focusAiTrigger());
}

const fitViewport = useFitViewport();

/** 清盘二次确认状态（仅试摆模式使用；规则对局在 RuleControls 内确认）。 */
const confirmingClear = shallowRef(false);
const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

/** 高级设置卡片折叠状态（持久化到 localStorage）。 */
const advancedSettingsCollapsed = shallowRef(true);

/** 图例与快捷键引导抽屉（可从顶栏随时呼出或按 `?` 切换）。 */
const guideOpen = shallowRef(false);
const guideCloseButton = useTemplateRef<HTMLButtonElement>('guideCloseButton');

/** 唯一的状态反馈条（错误或阶段转折时出现）。 */
const notice = shallowRef('');
const noticeTone = shallowRef<'error' | 'info' | 'success'>('info');
const noticeTimeoutId = shallowRef<number | null>(null);

const noticeIcon = computed(() => {
  switch (noticeTone.value) {
    case 'error':
      return '🚫';
    case 'success':
      return '✓';
    case 'info':
    default:
      return 'ℹ️';
  }
});

function setNotice(text: string, tone: 'error' | 'info' | 'success' = 'info', dismissAfter = 1500): void {
  // 清除任何已存在的超时
  if (noticeTimeoutId.value !== null) {
    clearTimeout(noticeTimeoutId.value);
  }

  notice.value = text;
  noticeTone.value = tone;

  // 设置自动消失
  if (dismissAfter > 0) {
    const timeoutId = window.setTimeout(() => {
      if (notice.value === text) {
        clearNotice();
      }
    }, dismissAfter);
    noticeTimeoutId.value = timeoutId;
  }
}

function reportProblem(text: string): void {
  setNotice(text, 'error', 1500);
}

function reportSuccess(text: string): void {
  setNotice(text, 'success', 1500);
}

defineExpose({ reportSuccess });

function clearNotice(): void {
  if (noticeTimeoutId.value !== null) {
    clearTimeout(noticeTimeoutId.value);
    noticeTimeoutId.value = null;
  }
  if (notice.value !== '') {
    notice.value = '';
    noticeTone.value = 'info';
  }
}

/** 手数开关：三种模式共用，默认关闭。 */
const showNumbers = shallowRef(false);

/** 棋子外观：三种模式与 A/B 试下共用。 */
const stoneStyle = shallowRef<StoneStyle>(DEFAULT_STONE_STYLE);

const STONE_STYLE_OPTIONS = STONE_STYLES.map((style) => ({
  value: style.id,
  label: style.label,
  description: style.description,
}));

const COLOR_OPTIONS = [
  { value: 'black', label: '黑子' },
  { value: 'white', label: '白子' },
] as const satisfies readonly { value: Color; label: string }[];

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const EMPTY_BOARD = createBoard([]);
const EMPTY_DEAD: ReadonlySet<number> = new Set<number>();

const ruleInfluence = computed(() => calculateInfluence(rule.board.value));
const ruleMoveDelta = computed(() =>
  calculateMoveDelta(rule.previousBoard.value ?? EMPTY_BOARD, rule.board.value),
);

const activeBoard = computed(() => {
  if (isComparing.value) {
    return comparison.board.value;
  }
  return isRule.value ? rule.board.value : board.value;
});

const activeNumbers = computed(() => {
  if (isComparing.value) {
    return comparison.numbers.value;
  }
  return isRule.value ? rule.numbers.value : numbers.value;
});

const activeInfluence = computed(() => {
  if (isComparing.value) {
    return comparison.influence.value;
  }
  return isRule.value ? ruleInfluence.value : influence.value;
});

const activeMoveDelta = computed(() => {
  if (isComparing.value) {
    return comparison.moveDelta.value;
  }
  return isRule.value ? ruleMoveDelta.value : moveDelta.value;
});

const forceSummary = computed(() => summarizeInfluence(activeBoard.value, activeInfluence.value));
const changedPointsCount = computed(() => countChangedPoints(activeMoveDelta.value));

const activeLastMove = computed(() => {
  if (isComparing.value) {
    return comparison.lastMove.value;
  }
  return isRule.value ? rule.lastMove.value : lastMove.value;
});

const activeDisplayMode = computed<DisplayMode>(() =>
  isComparing.value ? comparison.viewMode.value : displayMode.value,
);

const activeDead = computed(() =>
  isRule.value ? rule.dead.value : EMPTY_DEAD,
);

/** 当前棋盘即将落下的颜色：供幽灵预落子与顶部操控条同步使用。 */
const activeNextColor = computed<Color>(() => {
  if (isComparing.value) {
    return comparison.lockColor.value ?? currentColor.value;
  }
  return isRule.value ? rule.nextColor.value : currentColor.value;
});

const activeCanUndo = computed(() => {
  if (isComparing.value) {
    return comparison.activeIndex.value !== null;
  }
  return isRule.value ? rule.canUndo.value : canUndo.value;
});

const activeMoveCount = computed(() => {
  if (isComparing.value) {
    return comparison.moveCount.value;
  }
  return isRule.value ? rule.actionCount.value : history.value.length;
});

const markDead = computed(() => isRule.value && rule.phase.value === 'finished');
const rulePhase = computed<RulePhase>(() => rule.phase.value);
const moveCount = computed(() => history.value.length);

const lastMoveLabel = computed(() => {
  const move = lastMove.value;
  if (move === null) {
    return null;
  }
  return `${formatCoordinate(move.index)} ${move.color === 'black' ? '黑' : '白'}`;
});

const colorShortLabel = computed(() => (currentColor.value === 'black' ? '黑' : '白'));
const turnNotice = computed(() => (isAlternate.value ? `轮到${colorShortLabel.value}` : ''));

const boardHint = computed(() => {
  if (isComparing.value) {
    return 'A/B 试下：点空点放置或替换当前槽候选，右键清除本槽，按 A / B 切换方案。';
  }
  if (markDead.value) {
    return '数子阶段：点击棋子按整块标记或取消死子，完成后在右侧确认计分。';
  }
  if (isRule.value) {
    return '规则对局：左键落子，右键或 Z 撤销一手（含停着），连续停着进入数子。';
  }
  if (isAlternate.value) {
    return '黑白轮流：左键落子（提子、禁入、简单劫生效），右键或 Z 撤销一手。';
  }
  return '自由试摆：左键落子，右键或 Z 撤销，按 X 切换黑白子。';
});

const boardAriaHint = computed(() =>
  isComparing.value
    ? 'A/B 试下：用方向键移动焦点，Enter 或空格放置当前槽候选，右键清除本槽。'
    : markDead.value
      ? '数子阶段：用方向键移动焦点，Enter 或空格切换该棋子整块死子；右键撤销上一手。'
      : isAlternate.value
        ? '黑白轮流：用方向键移动焦点，Enter 或空格落子，右键撤销一手；提子、禁入、简单劫生效。'
        : '用方向键移动焦点，Enter 或空格落子，右键撤销一手。',
);

function startComparison(): void {
  if (isRule.value || isComparing.value) {
    return;
  }
  comparison.start({
    board: board.value,
    numbers: numbers.value,
    moveCount: history.value.length,
    lastMove: lastMove.value,
    color: currentColor.value,
  });
  confirmingClear.value = false;
  clearNotice();
}

function exitComparison(): void {
  if (!isComparing.value) {
    return;
  }
  comparison.exit();
  clearNotice();
}

function toggleComparison(): void {
  if (isRule.value) {
    return;
  }
  if (isComparing.value) {
    exitComparison();
  } else {
    startComparison();
  }
}

function onPlace(index: number): void {
  if (isComparing.value) {
    const base = board.value[index] ?? null;
    const outcome = comparison.placeCandidate(index);
    if (outcome === 'ignored') {
      reportProblem(
        base === null
          ? `${formatCoordinate(index)} 无法试下。`
          : `${formatCoordinate(index)} 已有${base === 'black' ? '黑' : '白'}子，不能覆盖原盘。`,
      );
      return;
    }
    clearNotice();
    return;
  }
  if (isRule.value) {
    if (markDead.value) {
      return;
    }
    onRulePlace(index);
    return;
  }
  const outcome = place(index);
  if (!outcome.ok) {
    if (isAlternate.value) {
      reportProblem(failureMessage(outcome.reason, index));
      return;
    }
    const color = board.value[index] ?? null;
    reportProblem(
      color === null
        ? `${formatCoordinate(index)} 无法落子。`
        : `${formatCoordinate(index)} 已有${color === 'black' ? '黑' : '白'}子，不能覆盖。`,
    );
    return;
  }
  clearNotice();
}

function onRulePlace(index: number): void {
  const outcome = rule.place(index);
  if (!outcome.ok) {
    reportProblem(failureMessage(outcome.reason, index));
    return;
  }
  clearNotice();
}

function onPass(): void {
  const outcome: RuleOutcome = rule.pass();
  if (!outcome.ok) {
    reportProblem(failureMessage(outcome.reason));
    return;
  }
  if (rule.phase.value === 'finished') {
    setNotice('双方已连续停着，进入数子阶段：请在棋盘上点击死子并在右侧确认计分。');
    return;
  }
  clearNotice();
}

function onToggleDead(index: number): void {
  if (!markDead.value) {
    return;
  }
  const color = rule.board.value[index] ?? null;
  if (color === null) {
    reportProblem(`${formatCoordinate(index)} 是空点，只能标记棋子。`);
    return;
  }
  if (!rule.toggleDead(index)) {
    reportProblem('当前不能标记死子。');
    return;
  }
  clearNotice();
}

function onConfirmScore(): void {
  if (!rule.confirmScoring()) {
    reportProblem('只有双方连续停着后才能确认计分。');
    return;
  }
  clearNotice();
}

function onReopenScore(): void {
  if (!rule.reopenScoring()) {
    return;
  }
  clearNotice();
}

function onClearCandidate(): void {
  if (comparison.clearActive()) {
    clearNotice();
  }
}

function onUndo(): void {
  if (isComparing.value) {
    if (comparison.clearActive()) {
      clearNotice();
    }
    return;
  }
  if (isRule.value) {
    if (!rule.canUndo.value) {
      return;
    }
    rule.undo();
    clearNotice();
    return;
  }
  if (!canUndo.value) {
    return;
  }
  undo();
  clearNotice();
}

function onClear(): void {
  if (isRule.value) {
    if (!rule.canClear.value) {
      return;
    }
    rule.clear();
    clearNotice();
    return;
  }
  if (!canClear.value) {
    return;
  }
  clear();
  clearNotice();
}

function requestClear(): void {
  if (isRule.value ? !rule.canClear.value : !canClear.value) {
    return;
  }
  confirmingClear.value = true;
  void nextTick(() => confirmButton.value?.focus());
}

function cancelClear(): void {
  confirmingClear.value = false;
}

function confirmClear(): void {
  confirmingClear.value = false;
  onClear();
}

function toggleAdvancedSettings(): void {
  advancedSettingsCollapsed.value = !advancedSettingsCollapsed.value;
  localStorage.setItem('advancedSettings.collapsed', String(advancedSettingsCollapsed.value));
}

function onModeChange(next: WorkspaceMode): void {
  if (next === boardMode.value) {
    return;
  }
  exitComparison();
  // 开始过渡：右侧栏淡出
  inspectorTransitioning.value = true;
  setTimeout(() => {
    boardMode.value = next;
    if (next !== 'rule') {
      setMode(next);
    }
    clearNotice();
    confirmingClear.value = false;
    // DOM 更新后立即淡入
    void nextTick(() => {
      inspectorTransitioning.value = false;
    });
    // 切换模式成功提示，1.5秒后自动消失
    setNotice('切换成功，盘面保留', 'info');
    setTimeout(() => {
      if (notice.value === '切换成功，盘面保留') {
        clearNotice();
      }
    }, 1500);
  }, 200);
}

function onColorChange(color: Color): void {
  if (!setColor(color)) {
    reportProblem(`轮流模式由规则决定落子颜色，${turnNotice.value}。`);
    return;
  }
  clearNotice();
}

function onDisplayChange(mode: DisplayMode): void {
  if (isComparing.value) {
    comparison.setViewMode(mode);
  } else {
    setDisplayMode(mode);
  }
  clearNotice();
}

function cycleDisplayMode(): void {
  const order: readonly DisplayMode[] = ['full', 'delta', 'hidden'];
  const currentIndex = order.indexOf(activeDisplayMode.value);
  const next = order[(currentIndex + 1) % order.length] ?? 'full';
  onDisplayChange(next);
}

function onToggleNumbers(): void {
  showNumbers.value = !showNumbers.value;
  clearNotice();
}

function onStoneStyleChange(next: StoneStyle): void {
  if (!isStoneStyle(next) || next === stoneStyle.value) {
    return;
  }
  stoneStyle.value = next;
  clearNotice();
}

function toggleGuide(): void {
  guideOpen.value = !guideOpen.value;
  if (guideOpen.value) {
    void nextTick(() => guideCloseButton.value?.focus({ preventScroll: true }));
  }
}

function closeGuide(): void {
  guideOpen.value = false;
}

useWorkspaceShortcuts({
  enabled: () => !overlayWorkspaceOpen.value,
  undo: onUndo,
  toggleColor: () => {
    if (boardMode.value === 'free' && !isComparing.value) {
      onColorChange(currentColor.value === 'black' ? 'white' : 'black');
    }
  },
  cycleDisplay: cycleDisplayMode,
  toggleNumbers: onToggleNumbers,
  toggleComparison,
  selectSlotA: () => {
    if (isComparing.value) {
      comparison.select('a');
    }
  },
  selectSlotB: () => {
    if (isComparing.value) {
      comparison.select('b');
    }
  },
  exitOrDismiss: () => {
    if (guideOpen.value) {
      closeGuide();
      return;
    }
    if (confirmingClear.value) {
      cancelClear();
      return;
    }
    if (isComparing.value) {
      exitComparison();
    }
  },
  toggleGuide,
});


watch(
  () => overlayWorkspaceOpen.value,
  (isOpen) => {
    if (!isOpen) {
      const stored = localStorage.getItem('advancedSettings.collapsed');
      if (stored !== null) {
        advancedSettingsCollapsed.value = stored === 'true';
      }
    }
  },
  { immediate: true },
);

watch(
  () => (isRule.value ? rule.canClear.value : canClear.value),
  (value) => {
    if (!value) {
      confirmingClear.value = false;
    }
  },
);

watch(boardMode, () => {
  confirmingClear.value = false;
});
</script>

<template>
  <div class="studio" :class="{ 'studio--study': overlayWorkspaceOpen }">
    <a class="studio__skip" href="#board-region">跳到棋盘</a>

    <Transition name="workspace-fade" mode="out-in">
      <!-- 研习工作区 -->
      <StudyWorkspace
        v-if="studyOpen"
        key="study"
        :fit-height="fitViewport"
        :stone-style="stoneStyle"
        :return-label="returnModeLabel"
        @exit="exitStudy"
      />

      <!-- 人机对局工作区 -->
      <AiGameWorkspace
        v-else-if="aiOpen"
        key="ai"
        :fit-height="fitViewport"
        :stone-style="stoneStyle"
        :return-label="returnModeLabel"
        @exit="exitAi"
      />

      <!-- 主工作区（自由试摆 / 黑白轮流 / 规则对局） -->
      <div v-else key="main" class="workspace-container">
        <WorkspaceHeader
          ref="headerRef"
          :mode="boardMode"
          :guide-open="guideOpen"
          :study-active="studyOpen"
          :ai-active="aiOpen"
          @update:mode="onModeChange"
          @toggle-guide="toggleGuide"
          @open-study="openStudy"
          @open-ai="openAi"
        />

        <main class="workspace">
          <!-- 左侧核心舞台：快捷操控条 + 19 路棋盘主视觉 -->
          <section id="board-region" class="stage" aria-labelledby="board-heading">
            <h2 id="board-heading" class="visually-hidden">棋盘工作区</h2>

            <BoardActionDock
              :mode="boardMode"
              :current-color="activeNextColor"
              :display-mode="activeDisplayMode"
              :show-numbers="showNumbers"
              :can-undo="activeCanUndo"
              :can-pass="rule.canPass.value"
              :is-comparing="isComparing"
              :active-slot="comparison.activeSlot.value"
              :rule-phase="rulePhase"
              :move-count="activeMoveCount"
              @change-color="onColorChange"
              @change-display="onDisplayChange"
              @toggle-numbers="onToggleNumbers"
              @undo="onUndo"
              @pass="onPass"
              @toggle-compare="toggleComparison"
              @select-slot="comparison.select"
            />

            <!-- 唯一状态播报点：贴近棋盘顶部，操作报错或进入数子时第一眼可见 -->
            <p
              v-if="notice"
              class="notice"
              :class="`notice--${noticeTone}`"
              role="status"
              aria-live="polite"
            >
              <span class="notice__icon" aria-hidden="true">{{ noticeIcon }}</span>
              <span class="notice__text">{{ notice }}</span>
              <button
                type="button"
                class="notice__dismiss"
                aria-label="关闭提示"
                @click="clearNotice"
              >
                ✕
              </button>
            </p>

            <div class="stage__board">
              <GoBoard
                :board="activeBoard"
                :influence="activeInfluence"
                :move-delta="activeMoveDelta"
                :display-mode="activeDisplayMode"
                :last-move="activeLastMove"
                :next-color="activeNextColor"
                :fit-height="fitViewport"
                :numbers="activeNumbers"
                :show-numbers="showNumbers"
                :dead="activeDead"
                :mark-dead="markDead"
                :stone-style="stoneStyle"
                :hint="boardHint"
                :aria-hint="boardAriaHint"
                @place="onPlace"
                @undo="onUndo"
                @toggle-dead="onToggleDead"
              />
            </div>
          </section>

          <!-- 右侧专注检视栏：实时势力 -> 当前模式任务 -> 数子（规则模式）-> 棋面样式 -->
          <aside class="inspector" :class="inspectorClass" aria-label="势力读数与局面控制">
            <!-- 1. 双方势力：常驻首位，与棋盘同源同帧 -->
            <section class="card" aria-labelledby="balance-panel-heading">
              <h2 id="balance-panel-heading" class="visually-hidden">双方势力</h2>
              <ForceBalancePanel
                :summary="forceSummary"
                :layer-hidden="activeDisplayMode === 'hidden'"
                :changed-points="changedPointsCount"
              />
            </section>

            <!-- 2. 当前任务控制区：随模式/对比状态自适应 -->
            <section class="card" aria-labelledby="task-heading">
              <div class="card__head">
                <h2 id="task-heading" class="card__title">
                  {{ isRule ? '规则对局进程' : isComparing ? '对比沙盒' : isAlternate ? '黑白轮流进程' : '自由试摆控制' }}
                </h2>
                <span v-if="!isRule && !isComparing" class="card__badge">
                  {{ moveCount }} 手
                </span>
              </div>

              <!-- A/B 对比快速入口：在自由/轮流模式下始终突出显示 -->
              <div v-if="!isRule && !isComparing" class="compare-entry">
                <button
                  type="button"
                  class="compare-entry__btn"
                  @click="startComparison"
                >
                  <span class="compare-entry__icon">🔀</span>
                  <span class="compare-entry__text">试下两步</span>
                  <span class="compare-entry__hint"><kbd>C</kbd></span>
                </button>
              </div>

              <RuleControls
                v-if="isRule"
                :next-color="rule.nextColor.value"
                :action-count="rule.actionCount.value"
                :consecutive-passes="rule.consecutivePasses.value"
                :captures="rule.captures.value"
                :phase="rulePhase"
                :last-action="rule.lastAction.value"
                :can-undo="rule.canUndo.value"
                :can-pass="rule.canPass.value"
                :can-clear="rule.canClear.value"
                @pass="onPass"
                @undo="onUndo"
                @clear="onClear"
              />

              <template v-else>
                <MoveComparisonPanel
                  v-if="isComparing"
                  :slot-a="comparison.slotA.value"
                  :slot-b="comparison.slotB.value"
                  :active-slot="comparison.activeSlot.value"
                  :lock-color="comparison.lockColor.value"
                  :move-count="comparison.moveCount.value"
                  :candidate-number="comparison.candidateNumber.value"
                  @select="comparison.select"
                  @clear="onClearCandidate"
                  @exit="exitComparison"
                />

                <template v-else>
                  <div v-if="isAlternate" class="status-banner">
                    <span
                      class="stone-dot"
                      :class="`stone-dot--${currentColor}`"
                      aria-hidden="true"
                    ></span>
                    <span class="status-banner__main">{{ turnNotice }}</span>
                    <span class="status-banner__sub">
                      最近 {{ lastMoveLabel ?? '未落子' }}
                    </span>
                  </div>

                  <div v-if="isAlternate" class="mini-stats">
                    <div class="mini-stats__cell">
                      <span class="mini-stats__label">黑方提子</span>
                      <strong class="mini-stats__value">{{ captures.black }}</strong>
                    </div>
                    <div class="mini-stats__cell">
                      <span class="mini-stats__label">白方提子</span>
                      <strong class="mini-stats__value">{{ captures.white }}</strong>
                    </div>
                  </div>

                  <template v-else>
                    <div class="color-picker">
                      <span id="color-heading" class="field__label">当前执子 <kbd>X</kbd></span>
                      <div class="seg" role="group" aria-labelledby="color-heading">
                        <button
                          v-for="option in COLOR_OPTIONS"
                          :key="option.value"
                          type="button"
                          class="seg__btn"
                          :class="{ 'seg__btn--active': currentColor === option.value }"
                          :aria-pressed="currentColor === option.value"
                          @click="onColorChange(option.value)"
                        >
                          <span
                            class="stone-dot"
                            :class="`stone-dot--${option.value}`"
                            aria-hidden="true"
                          ></span>
                          {{ option.label }}
                        </button>
                      </div>
                    </div>
                    <p class="card__meta">
                      最近一手：<strong>{{ lastMoveLabel ?? '空盘尚未落子' }}</strong>
                    </p>
                  </template>

                  <div class="action-row">
                    <button type="button" class="btn" :disabled="!canUndo" @click="onUndo">
                      撤销一手
                    </button>
                    <button
                      type="button"
                      class="btn btn--danger"
                      :disabled="!canClear"
                      @click="requestClear"
                    >
                      清盘
                    </button>
                  </div>

                  <div class="confirm-wrapper" :class="{ 'confirm-wrapper--expanded': confirmingClear }">
                    <div class="confirm">
                      <p class="confirm__text" role="alert">
                        清空全部 {{ moveCount }} 手？此操作无法撤销。
                      </p>
                      <div class="confirm__actions">
                        <button
                          ref="confirmButton"
                          type="button"
                          class="btn btn--danger-solid"
                          @click="confirmClear"
                        >
                          确认清盘
                        </button>
                        <button type="button" class="btn" @click="cancelClear">取消</button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="compare-cta"
                    title="锁定当前盘面与下一手颜色，对比 A/B 两手候选；按 C 键快速切换"
                    @click="startComparison"
                  >
                    <span class="compare-cta__title">🔀 试下两步</span>
                    <span class="compare-cta__desc">锁定当前盘面，对比黑白两手候选 <kbd>C</kbd></span>
                  </button>
                </template>
              </template>
            </section>

            <!-- 3. 中国数子（仅规则对局模式出现） -->
            <section v-if="isRule && rule.phase.value === 'finished'" class="card" aria-labelledby="score-panel-heading">
              <h2 id="score-panel-heading" class="visually-hidden">中国数子</h2>
              <AreaScorePanel
                :phase="rulePhase"
                :score="rule.score.value"
                :estimate="rule.estimate.value"
                :dead-count="rule.deadCount.value"
                :captures="rule.captures.value"
                @confirm="onConfirmScore"
                @reopen="onReopenScore"
              />
            </section>

            <!-- 4. 高级设置（可折叠，默认折叠） -->
            <section class="card" aria-labelledby="advanced-heading">
              <div class="card__head">
                <button
                  type="button"
                  class="advanced__toggle"
                  :aria-expanded="!advancedSettingsCollapsed"
                  aria-controls="advanced-body"
                  @click="toggleAdvancedSettings"
                >
                  <span class="advanced__toggle-icon">{{ advancedSettingsCollapsed ? '▶' : '▼' }}</span>
                  <h2 id="advanced-heading" class="card__title">高级设置</h2>
                  <span class="advanced__item-count">(3 项)</span>
                </button>
              </div>
              <p v-if="!advancedSettingsCollapsed" class="card__desc">
                调整棋子质感、势力图层显示与手数标记，细化棋盘呈现。
              </p>

              <div
                v-if="true"
                id="advanced-body"
                :class="{ 'advanced__body--collapsed': advancedSettingsCollapsed }"
                class="advanced__body"
              >
                <div class="field">
                  <span id="stone-style-heading" class="field__label">棋子质感</span>
                  <div class="stone-styles" role="group" aria-labelledby="stone-style-heading">
                    <button
                      v-for="option in STONE_STYLE_OPTIONS"
                      :key="option.value"
                      type="button"
                      class="style-chip"
                      :class="{ 'style-chip--active': stoneStyle === option.value }"
                      :aria-pressed="stoneStyle === option.value"
                      :title="option.description"
                      @click="onStoneStyleChange(option.value)"
                    >
                      <span class="style-chip__preview" aria-hidden="true">
                        <span :class="`style-chip__stone style-chip__stone--${option.value}-b`"></span>
                        <span :class="`style-chip__stone style-chip__stone--${option.value}-w`"></span>
                      </span>
                      <span class="style-chip__name">{{ option.label }}</span>
                    </button>
                  </div>
                </div>

                <div class="field">
                  <span id="influence-side-heading" class="field__label">势力图层 <kbd>V</kbd></span>
                  <div class="seg" role="group" aria-labelledby="influence-side-heading">
                    <button
                      v-for="option in DISPLAY_OPTIONS"
                      :key="option.value"
                      type="button"
                      class="seg__btn seg__btn--sm"
                      :class="{ 'seg__btn--active': activeDisplayMode === option.value }"
                      :aria-pressed="activeDisplayMode === option.value"
                      @click="onDisplayChange(option.value)"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  class="switch"
                  role="switch"
                  :aria-checked="showNumbers"
                  aria-labelledby="numbers-side-label"
                  @click="onToggleNumbers"
                >
                  <span id="numbers-side-label" class="switch__label">🔢 显示手数 <kbd>N</kbd></span>
                  <span class="switch__track" aria-hidden="true">
                    <span class="switch__thumb"></span>
                  </span>
                </button>
              </div>
            </section>

            <!-- 5. 静态说明底注 -->
            <p class="inspector__footnote">
              纯前端本地计算 · 无账号、无上传、无 AI 应手 · 刷新不保留局面
            </p>
          </aside>
        </main>
      </div>
    </Transition>

    <!-- 渐进式引导与图例抽屉：桌面右侧滑出 / 移动端覆盖层，不占日常侧栏高度 -->
    <div v-if="guideOpen" class="drawer-backdrop" @click.self="closeGuide">
      <aside
        id="workspace-guide-drawer"
        class="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-drawer-title"
      >
        <div class="drawer__head">
          <h2 id="guide-drawer-title" class="drawer__title">图例、规则与快捷键</h2>
          <button
            ref="guideCloseButton"
            type="button"
            class="drawer__close"
            aria-label="关闭图例面板"
            @click="closeGuide"
          >
            关闭 <kbd>Esc</kbd>
          </button>
        </div>
        <div class="drawer__body">
          <BoardLegend
            :display-mode="activeDisplayMode"
            :rule-mode="isRule"
            :alternate-mode="isAlternate"
            :show-numbers="showNumbers"
            :mark-dead="markDead"
          />
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.studio {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  padding: 14px 18px 24px;
}

.studio__skip {
  position: absolute;
  top: -64px;
  left: 16px;
  z-index: 40;
  padding: 8px 14px;
  border-radius: var(--radius-sm);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
  box-shadow: var(--shadow-floating);
}

.studio__skip:focus {
  top: 12px;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 18px;
  align-items: start;
}

.stage,
.inspector {
  position: relative;
  min-width: 0;
}

.stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stage__board {
  min-width: 0;
}

.inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
  opacity: 1;
  transition: opacity 150ms var(--ease-standard);
}

.inspector.inspector--transitioning {
  opacity: 0;
  pointer-events: none;
}

/* 工作区切换过渡动画：淡出 150ms + 淡入 150ms = 300ms */
.workspace-fade-enter-active,
.workspace-fade-leave-active {
  transition: opacity 150ms var(--ease-standard);
}

.workspace-fade-enter-from,
.workspace-fade-leave-to {
  opacity: 0;
  visibility: hidden;
}

.workspace-fade-enter-to,
.workspace-fade-leave-from {
  opacity: 1;
  visibility: visible;
}

.notice {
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

.notice--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-weight: 600;
}

.notice--success {
  border-color: var(--color-success-border);
  border-left-color: var(--color-success);
  background: var(--color-success-soft);
  color: var(--color-success-strong);
  font-weight: 600;
}

.notice__icon {
  flex: none;
  font-size: 14px;
  line-height: 1;
}

.notice__text {
  min-width: 0;
  flex: 1;
}

.notice__dismiss {
  flex: none;
  min-width: 26px;
  min-height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
  opacity: 0.8;
  transition: all var(--duration-fast) var(--ease-standard);
}

.notice__dismiss:hover {
  background: rgb(255 255 255 / 10%);
  opacity: 1;
}

.card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.card__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.card__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.card__badge {
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.card__meta {
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.card__meta strong {
  color: var(--color-text-secondary);
  font-weight: 600;
}

.card__desc {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.45;
}

.compare-entry {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
}

.compare-entry__btn {
  display: flex;
  gap: 7px;
  align-items: center;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-standard);
}

.compare-entry__btn:hover {
  color: var(--color-info);
}

.compare-entry__icon {
  flex: none;
  font-size: 16px;
  line-height: 1;
}

.compare-entry__text {
  color: var(--color-info-text);
  font-size: 13px;
  font-weight: 650;
  flex: 1;
  text-align: left;
}

.compare-entry__hint {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-xs);
  background: rgb(255 255 255 / 15%);
  color: var(--color-info-text);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
}

.status-banner {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 9px 11px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.status-banner__main {
  color: var(--color-accent-strong);
  font-size: 14px;
  font-weight: 650;
}

.status-banner__sub {
  margin-left: auto;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.mini-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.mini-stats__cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
}

.mini-stats__label {
  color: var(--color-text-muted);
  font-size: 12px;
}

.mini-stats__value {
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.field,
.color-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field__label {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.seg__btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.seg__btn--sm {
  font-size: 12px;
  padding: 6px 6px;
}

.seg__btn:hover:not(.seg__btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.seg__btn--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.stone-dot {
  flex: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
}

.stone-dot--black {
  background: radial-gradient(circle at 34% 30%, #5c666d 0%, #24292e 54%, #101418 100%);
  border: 1px solid #090c0f;
}

.stone-dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f2ece0 62%, #cfc5b4 100%);
  border: 1px solid #8c8374;
}

.action-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.btn {
  min-height: 38px;
  padding: 7px 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.btn--danger {
  border-color: var(--color-danger-border);
  color: var(--color-danger-strong);
}

.btn--danger:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.btn--danger-solid {
  border-color: var(--color-danger-solid);
  background: var(--color-danger-solid);
  color: #fff;
  font-weight: 600;
}

.btn--danger-solid:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger);
  color: #fff;
}

.compare-cta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: flex-start;
  width: 100%;
  padding: 10px 12px;
  border: 1px dashed var(--color-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard);
}

.compare-cta:hover {
  border-style: solid;
  border-color: var(--color-info);
  background: rgb(78 197 181 / 20%);
}

.compare-cta__title {
  color: var(--color-info-text);
  font-size: 13px;
  font-weight: 650;
}

.compare-cta__desc {
  display: flex;
  gap: 4px;
  align-items: center;
  color: var(--color-text-muted);
  font-size: 11.5px;
}

.compare-cta__desc kbd {
  padding: 2px 5px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
}

.confirm-wrapper {
  max-height: 0;
  overflow: hidden;
  transition: max-height var(--duration-normal) var(--ease-standard);
}

.confirm-wrapper--expanded {
  max-height: 150px;
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px 12px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
}

.confirm__text {
  color: var(--color-danger-strong);
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.45;
  margin: 0;
}

.confirm__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

/* 棋子质感可视化卡片：直观展示玉质 / 云子 / 素面差异 */
.stone-styles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.style-chip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  padding: 8px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-muted);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.style-chip:hover:not(.style-chip--active) {
  border-color: var(--color-border-strong);
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.style-chip--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.style-chip__preview {
  display: inline-flex;
  align-items: center;
}

.style-chip__stone {
  width: 16px;
  height: 16px;
  border-radius: 50%;
}

.style-chip__stone + .style-chip__stone {
  margin-left: -4px;
}

.style-chip__stone--jade-b {
  background: radial-gradient(circle at 31% 27%, #535f64 0%, #1d2429 62%, #0c1114 100%);
  border: 1px solid #0a0f12;
}

.style-chip__stone--jade-w {
  background: radial-gradient(circle at 31% 26%, #ffffff 0%, #ece5d7 74%, #cfc8b9 100%);
  border: 1px solid #a8aeae;
}

.style-chip__stone--yunzi-b {
  background: radial-gradient(circle at 35% 31%, #45463f 0%, #1d1d19 76%, #121210 100%);
  border: 1px solid #0e0e0c;
}

.style-chip__stone--yunzi-w {
  background: radial-gradient(circle at 35% 31%, #fffcf4 0%, #e4d9c3 80%, #d2c4aa 100%);
  border: 1px solid #a89a82;
}

.style-chip__stone--plain-b {
  background: var(--color-stone-black);
  border: 1px solid var(--color-stone-black-edge);
}

.style-chip__stone--plain-w {
  background: var(--color-stone-white);
  border: 1px solid var(--color-stone-white-edge);
}

.style-chip__name {
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.switch {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 38px;
  padding: 7px 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard);
}

.switch:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
}

.switch__label {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 600;
}

.switch__track {
  flex: none;
  width: 38px;
  height: 21px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--color-border-strong);
  transition: background-color var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__track {
  background: var(--color-accent);
}

.switch__thumb {
  display: block;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--color-text);
  transition: transform var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__thumb {
  transform: translateX(17px);
  background: var(--color-accent-text);
}


/* 高级设置卡片：可折叠收缩动画 */
.advanced__toggle {
  display: flex;
  gap: 8px;
  align-items: center;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: none;
}

.advanced__toggle-icon {
  flex: none;
  font-size: 12px;
  color: var(--color-text-muted);
  font-weight: 500;
}

.advanced__item-count {
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 500;
}

.advanced__body {
  display: flex;
  flex-direction: column;
  gap: 11px;
  max-height: 500px;
  overflow: hidden;
  transition: max-height var(--duration-normal) var(--ease-standard);
}

.advanced__body--collapsed {
  max-height: 0;
}
.inspector__footnote {
  padding: 2px 4px;
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.5;
  text-align: center;
}

/* 图例与快捷键抽屉 */
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  justify-content: flex-end;
  background: rgb(6 9 13 / 64%);
  backdrop-filter: blur(4px);
}

.drawer {
  display: flex;
  flex-direction: column;
  width: min(400px, 92vw);
  height: 100%;
  border-left: 1px solid var(--color-border-strong);
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
}

.drawer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--color-border);
}

.drawer__title {
  color: var(--color-text);
  font-size: 14.5px;
  font-weight: 650;
}

.drawer__close {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.drawer__close:hover {
  border-color: var(--color-accent-border);
  color: var(--color-accent-strong);
}

.drawer__body {
  flex: 1 1 0;
  overflow-y: auto;
  padding: 16px;
}

@media (max-width: 960px) {
  .studio {
    padding: 10px 12px 24px;
  }

  .workspace {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

@media (min-width: 961px) and (max-height: 619px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* 桌面一屏工作区：棋盘完整锁在视口中，右侧检视栏独立滚动 */
@media (min-width: 961px) and (min-height: 620px) {
  .studio {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
    gap: 12px;
    padding: 12px 18px 14px;
    overflow: hidden;
  }

  .studio--study {
    grid-template-rows: minmax(0, 1fr);
  }

  .workspace {
    grid-template-columns: minmax(0, 1fr) minmax(332px, 376px);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    align-items: stretch;
  }

  .stage {
    min-height: 0;
  }

  .stage__board {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 0;
    min-height: 0;
  }

  .stage__board > :first-child {
    grid-row: 1;
    grid-column: 1;
    min-width: 0;
    min-height: 0;
  }

  .inspector {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--color-border-strong) transparent;
  }
}
.advanced__body--collapsed {
  max-height: 0 !important;
}

</style>
