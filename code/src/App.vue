<script setup lang="ts">
/**
 * 应用外壳：管理模式、执子颜色、显示视图与两套独立盘面，向下派发派生值。
 *
 * 两套盘面刻意分开：
 * - `useGameSession`：自由试摆 / 黑白轮流，不裁定规则，历史即盘面。
 * - `useRuleGame`：规则对局（提子、禁入、简单劫、停着、数子），快照栈撤销。
 * 切换模式不会把试摆棋子变成对局历史，也不会反过来污染试摆盘。
 */

import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import AreaScorePanel from './components/AreaScorePanel.vue';
import BoardLegend from './components/BoardLegend.vue';
import ForceBalancePanel from './components/ForceBalancePanel.vue';
import GoBoard from './components/GoBoard.vue';
import MoveComparisonPanel from './components/MoveComparisonPanel.vue';
import RuleControls from './components/RuleControls.vue';
import { useFitViewport } from './composables/useFitViewport';
import { useGameSession } from './composables/useGameSession';
import { useMoveComparison } from './composables/useMoveComparison';
import { useRuleGame, type RuleOutcome } from './composables/useRuleGame';
import { summarizeInfluence } from './ui/influenceSummary';
import type { Color } from './domain/board';
import { createBoard, formatCoordinate } from './domain/board';
import { calculateInfluence, calculateMoveDelta } from './domain/influence';
import { failureMessage, type RulePhase } from './ui/rulePresentation';
import type { DisplayMode } from './ui/presentation';
import {
  DEFAULT_STONE_STYLE,
  STONE_STYLES,
  isStoneStyle,
  type StoneStyle,
} from './ui/stoneStyle';

/** 界面层的三种模式：规则对局使用独立会话，不与试摆共用历史。 */
type BoardMode = 'free' | 'alternate' | 'rule';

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

/**
 * 同局面 A/B 一手试下：独立于两套会话，只读锁定值并派生候选盘面，
 * 从不写入历史、轮到色或原显示设置，退出即恢复原盘。
 */
const comparison = useMoveComparison();
const isComparing = comparison.active;

const boardMode = shallowRef<BoardMode>('free');
const isRule = computed(() => boardMode.value === 'rule');
const isAlternate = computed(() => boardMode.value === 'alternate');

/**
 * 只有宽高都够用的视口才把棋盘锁在一屏内；窄屏/很矮视口自然纵向滚动，
 * 阈值与 `@media` 回退保持一致。
 */
const fitViewport = useFitViewport();

/** 清盘的二次确认状态（仅试摆模式使用；规则对局在自己的面板里确认）。 */
const confirmingClear = shallowRef(false);

/** 确认框里的主按钮：打开时把焦点移过去，便于键盘操作。 */
const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

/**
 * 一次简短的状态反馈。只有失败/需要用户在棋盘上处理的情况才升成可见 banner；
 * 普通成功步骤由界面状态本身（轮到谁、手数、按钮可用性）体现，不反复播报。
 */
const notice = shallowRef('');
const noticeTone = shallowRef<'error' | 'info'>('info');
const noticeIsError = computed(() => noticeTone.value === 'error');

function setNotice(text: string, tone: 'error' | 'info' = 'info'): void {
  notice.value = text;
  noticeTone.value = tone;
}

/** 落子被拒/状态操作无效的统一出口：可见 banner + 屏幕阅读器播报。 */
function reportProblem(text: string): void {
  setNotice(text, 'error');
}

/** 普通成功步骤：不占 banner，只清掉上一条错误。 */
function clearNotice(): void {
  if (notice.value !== '') {
    setNotice('');
  }
}

/** 手数开关：三种模式共用，默认关闭以保持原盘面观感。 */
const showNumbers = shallowRef(false);

/**
 * 棋子外观：三种模式与 A/B 试下共用同一个设置在组件级 ref 中，
 * 切换只改渲染，不重写任何会话状态；不做本地持久化。
 */
const stoneStyle = shallowRef<StoneStyle>(DEFAULT_STONE_STYLE);

const STONE_STYLE_OPTIONS = STONE_STYLES.map((style) => ({
  value: style.id,
  label: style.label,
  description: style.description,
}));

/**
 * 顶部并排短标签：只保留能分清三种模式的名称，解释交给模式上下文与「图例」。
 * 完整语义可以放进 `aria-label`（鼠标提示），视觉上不再占行。
 */
const MODE_OPTIONS = [
  { value: 'free', label: '自由试摆', title: '自由试摆：黑白随时切换，同色可连摆' },
  { value: 'alternate', label: '黑白轮流', title: '黑白轮流：空盘黑先、自动换色；提子、禁入、简单劫生效' },
  { value: 'rule', label: '规则对局', title: '规则对局：独立盘面，自动轮流、提子、禁入、数子' },
] as const satisfies readonly { value: BoardMode; label: string; title: string }[];

const COLOR_OPTIONS = [
  { value: 'black', label: '黑子' },
  { value: 'white', label: '白子' },
] as const satisfies readonly { value: Color; label: string }[];

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

/** 空盘（规则对局无「本手之前」时用于比较变化）。 */
const EMPTY_BOARD = createBoard([]);

/** 规则对局盘面的势力示意：与试摆共用同一套固定尺度。 */
const ruleInfluence = computed(() => calculateInfluence(rule.board.value));

/** 规则对局的本手变化：停着不改变盘面，变化自然为 0。 */
const ruleMoveDelta = computed(() =>
  calculateMoveDelta(rule.previousBoard.value ?? EMPTY_BOARD, rule.board.value),
);

/** 当前展示的盘面数据：按模式从对应会话取；A/B 比较期间整体改用候选盘面。 */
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

/**
 * 双方的势力汇总读数：常驻显示，三种模式与 A/B 试下共用同一模型。
 * 与棋盘同源——读的是同一帧的盘面与势力数组，绝不重算。
 */
const forceSummary = computed(() => summarizeInfluence(activeBoard.value, activeInfluence.value));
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
  isRule.value ? rule.dead.value : (EMPTY_DEAD as ReadonlySet<number>),
);

const EMPTY_DEAD: ReadonlySet<number> = new Set<number>();

/** 正在标死：只在规则对局的数子阶段。 */
const markDead = computed(() => isRule.value && rule.phase.value === 'finished');

const rulePhase = computed<RulePhase>(() => rule.phase.value);

const moveCount = computed(() => history.value.length);

/** 试摆的最近一步（规则对局的读数由 `RuleControls` 自己给出）。 */
const lastMoveLabel = computed(() => {
  const move = lastMove.value;
  if (move === null) {
    return null;
  }
  return `${formatCoordinate(move.index)} ${move.color === 'black' ? '黑' : '白'}`;
});

/** 试摆的紧凑读数：手数与最近一步合成一行，不再单开局面卡。 */
const positionLine = computed(
  () => `${moveCount.value} 手 · 最近 ${lastMoveLabel.value ?? '尚未落子'}`,
);

/** 「黑」/「白」单字，用于「轮到黑」这类短语，避免读成「轮到黑子」。 */
const colorShortLabel = computed(() => (currentColor.value === 'black' ? '黑' : '白'));

/** 轮流模式下的显眼提示；自由模式为空。 */
const turnNotice = computed(() => (isAlternate.value ? `轮到${colorShortLabel.value}` : ''));

/** 顶部的规则声明随模式变化，避免在规则对局里出现「不判提子」这种矛盾文案。 */
const ruleCaveat = computed(() => {
  if (isRule.value) {
    return '规则对局：提子、禁入、简单劫生效；不判死活，数子由玩家标死确认';
  }
  if (isAlternate.value) {
    return '黑白轮流：提子、禁入、简单劫生效；不判死活，不判全局同形';
  }
  return '试摆不判提子、禁入、打劫';
});

/** 棋盘下方的交互说明：键盘操作由棋盘自身的提示与 aria 说明给出，这里只说点击/右键。 */
const boardHint = computed(() => {
  if (isComparing.value) {
    return 'A/B 试下：点空点放置或替换当前槽候选，右键清除本槽。';
  }
  if (markDead.value) {
    return '数子：点击棋子标记/取消整块死子，确认计分后结果冻结。';
  }
  if (isRule.value) {
    return '规则对局：点击交叉点落子，右键撤销一手（含停着）。';
  }
  if (isAlternate.value) {
    return '黑白轮流：点击交叉点落子（提子、禁入、简单劫生效），右键撤销一手。';
  }
  return '点击交叉点落子，右键撤销一手。';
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

/**
 * 进入 A/B 试下：锁定当前盘面、原史手数与「下一手」颜色（自由模式为用户所选，
 * 轮流模式为轮到的一方）。规则对局未开放此入口。
 */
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

/** 空白点落子；比较中则放置/替换当前槽候选，绝不写入原历史。 */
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
    // 数子阶段点击棋子用于标死，由 `toggleDeadAt` 处理。
    if (markDead.value) {
      return;
    }
    onRulePlace(index);
    return;
  }
  const outcome = place(index);
  if (!outcome.ok) {
    // 轮流模式会给出提子/自杀/劫的具体原因；自由模式只有占点与越界。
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
  // 成功落子不写 banner：轮到谁、手数与最近一步已经在棋盘旁和侧栏体现。
  clearNotice();
}

/** 规则对局落子：失败原因直接来自规则引擎，并说清可怎么办。 */
function onRulePlace(index: number): void {
  const outcome = rule.place(index);
  if (!outcome.ok) {
    // 非法落子原因（占点/自杀/劫/已进入数子）保持第一眼可见。
    reportProblem(failureMessage(outcome.reason, index));
    return;
  }
  clearNotice();
}

/** 停一手：连续两次后进入数子，明确提示下一步该做什么。 */
function onPass(): void {
  const outcome: RuleOutcome = rule.pass();
  if (!outcome.ok) {
    reportProblem(failureMessage(outcome.reason));
    return;
  }
  // 进入数子是必须由玩家处理的转折，给一次可见提示；普通停着只更新界面状态。
  if (rule.phase.value === 'finished') {
    setNotice('双方连续停着，进入数子：请在棋盘上标死并确认计分。');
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
  // 死子数量在数子面板实时显示，这里不再逐步播报。
  clearNotice();
}

function onConfirmScore(): void {
  if (!rule.confirmScoring()) {
    reportProblem('只有双方连续停着后才能确认计分。');
    return;
  }
  // 结论与「由玩家确认」标注由数子面板直接显示，不重复播报。
  clearNotice();
}

function onReopenScore(): void {
  if (!rule.reopenScoring()) {
    return;
  }
  clearNotice();
}

/** 侧栏「清除本手」：只清当前试法候选，不撤销原盘。 */
function onClearCandidate(): void {
  if (comparison.clearActive()) {
    clearNotice();
  }
}

/** 棋盘右键与各「撤销一手」按钮共用：同样的守卫、同样的状态更新。比较中右键改为清除本手。 */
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

function onModeChange(next: BoardMode): void {
  if (next === boardMode.value) {
    return;
  }
  // 切到其他模式先退出比较：候选从不写历史，退出后原盘自然恢复。
  exitComparison();
  boardMode.value = next;
  if (next !== 'rule') {
    setMode(next);
  }
  // 模式与状态行本身就是反馈，切换只用 aria-pressed 与状态变化体现。
  clearNotice();
  confirmingClear.value = false;
}

function onColorChange(color: Color): void {
  if (!setColor(color)) {
    // 颜色由规则决定（防御性分支）：说明原因，不静默。
    reportProblem(`轮流模式由规则决定落子颜色，${turnNotice.value}。`);
    return;
  }
  clearNotice();
}

/** 势力视图：比较期间只改临时对比视图，原显示设置原样保留到退出之后。 */
function onDisplayChange(mode: DisplayMode): void {
  if (isComparing.value) {
    comparison.setViewMode(mode);
  } else {
    setDisplayMode(mode);
  }
  clearNotice();
}

function onToggleNumbers(): void {
  showNumbers.value = !showNumbers.value;
  clearNotice();
}

/** 原生 `select` 的取值先校验再收敛，未知值不改任何东西。 */
function onStoneStyleChange(event: Event): void {
  const value = (event.target as HTMLSelectElement | null)?.value;
  if (!isStoneStyle(value) || value === stoneStyle.value) {
    return;
  }
  stoneStyle.value = value;
  clearNotice();
}

// 盘面被清空或撤销后，确认条不应残留。
watch(
  () => (isRule.value ? rule.canClear.value : canClear.value),
  (value) => {
    if (!value) {
      confirmingClear.value = false;
    }
  },
);

// 切换模式时，试摆的撤销提示不应残留到另一套盘面。
watch(boardMode, () => {
  confirmingClear.value = false;
});
</script>

<template>
  <div class="app">
    <a class="app__skip" href="#board-region">跳到棋盘</a>

    <header class="masthead">
      <div class="masthead__brand">
        <span class="masthead__mark" aria-hidden="true">
          <svg class="masthead__mark-svg" viewBox="0 0 28 28">
            <rect x="1" y="1" width="26" height="26" rx="7" class="masthead__mark-board" />
            <path d="M9 5v18M19 5v18M5 9h18M5 19h18" class="masthead__mark-grid" />
            <circle cx="9.5" cy="9.5" r="4.2" class="masthead__mark-black" />
            <circle cx="18.5" cy="18.5" r="4.2" class="masthead__mark-white" />
          </svg>
        </span>
        <div class="masthead__heading">
          <div class="masthead__title-row">
            <h1 class="masthead__title">手·势</h1>
            <span class="masthead__edition">19 路布局试摆板</span>
          </div>
          <p class="masthead__subtitle">
            点交叉点落子，观察一手棋如何改变周围空点的势力示意；右键撤销。
          </p>
        </div>
      </div>
      <ul class="masthead__caveats">
        <li class="caveat caveat--primary">势力示意，非地盘、非胜率，不判断死活</li>
        <li class="caveat">{{ ruleCaveat }}</li>
      </ul>
    </header>

    <main class="workspace">
      <section id="board-region" class="workspace__board" aria-labelledby="board-heading">
        <h2 id="board-heading" class="visually-hidden">棋盘</h2>
        <GoBoard
          :board="activeBoard"
          :influence="activeInfluence"
          :move-delta="activeMoveDelta"
          :display-mode="activeDisplayMode"
          :last-move="activeLastMove"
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
      </section>

      <aside class="workspace__side" aria-label="控制与说明">
        <!--
          唯一的播报点（全页仅此一处 aria-live）：放在侧栏最前，窄屏单列时
          紧贴棋盘下方，非法落子原因第一眼可辨；成功步骤不写 banner。
        -->
        <p
          v-if="notice"
          class="notice"
          :class="{ 'notice--error': noticeIsError }"
          role="status"
          aria-live="polite"
        >
          {{ notice }}
        </p>

        <!-- 模式：顶部并排短标签；差别的解释写进状态行与「图例」，不在按钮下逐条重复 -->
        <section class="panel panel--compact" aria-labelledby="mode-heading">
          <h2 id="mode-heading" class="visually-hidden">模式</h2>
          <div class="tabs" role="group" aria-labelledby="mode-heading">
            <button
              v-for="option in MODE_OPTIONS"
              :key="option.value"
              type="button"
              class="tabs__option"
              :class="{ 'tabs__option--active': boardMode === option.value }"
              :aria-pressed="boardMode === option.value"
              :title="option.title"
              @click="onModeChange(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </section>

        <!-- 对局/操作：三种模式共用一块面板，读数压成一行 -->
        <section class="panel panel--compact" aria-labelledby="play-heading">
          <h2 id="play-heading" class="panel__title">{{ isRule ? '规则对局' : '对局' }}</h2>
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
            <!-- 比较中：对比控件取代选色/撤销/清盘，不在原操作上偷偷行动 -->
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
              <!-- 轮流模式：只呈现轮到谁，不再给一对禁用的颜色按钮 -->
              <div v-if="isAlternate" class="turn-line">
                <span
                  class="stone-dot"
                  :class="`stone-dot--${currentColor}`"
                  aria-hidden="true"
                ></span>
                <span class="turn-line__text">{{ turnNotice }}</span>
                <span class="turn-line__meta">{{ positionLine }}</span>
              </div>
              <p v-if="isAlternate" class="panel__note">
                提子 黑 {{ captures.black }} / 白 {{ captures.white }} · 按规则裁定，撤销可回退全盘。
              </p>
              <template v-else>
                <h3 id="color-heading" class="field__label">落子颜色</h3>
                <div class="tabs" role="group" aria-labelledby="color-heading">
                  <button
                    v-for="option in COLOR_OPTIONS"
                    :key="option.value"
                    type="button"
                    class="tabs__option"
                    :class="{ 'tabs__option--active': currentColor === option.value }"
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
                <p class="panel__note">{{ positionLine }}</p>
              </template>

              <div class="actions">
                <button type="button" class="button" :disabled="!canUndo" @click="onUndo">
                  撤销一手
                </button>                <button
                  type="button"
                  class="button button--danger"
                  :disabled="!canClear"
                  @click="requestClear"
                >
                  清盘
                </button>
              </div>

              <button
                type="button"
                class="compare-entry"
                title="锁定当前盘面与下一手颜色，A/B 各试一手；规则对局不开放"
                @click="startComparison"
              >
                A/B 试下
              </button>
            </template>
            <!-- 注：确认条只在非比较状态下出现（比较开始时已清掉）。 -->

            <div v-if="!isComparing && confirmingClear" class="confirm">
              <p class="confirm__text" role="alert">
                清空全部 {{ moveCount }} 手？这一步不能撤销。
              </p>
              <div class="confirm__actions">
                <button
                  ref="confirmButton"
                  type="button"
                  class="button button--danger"
                  @click="confirmClear"
                >
                  确认清盘
                </button>
                <button type="button" class="button" @click="cancelClear">取消</button>
              </div>
            </div>
          </template>
        </section>

        <!-- 双方势力：常驻高位（紧贴操作面板），持续展示黑白两方示意，可本地收起 -->
        <section class="panel panel--compact" aria-labelledby="balance-panel-heading">
          <h2 id="balance-panel-heading" class="visually-hidden">双方势力</h2>
          <ForceBalancePanel
            :summary="forceSummary"
            :layer-hidden="activeDisplayMode === 'hidden'"
          />
        </section>

        <!-- 中国数子：仅规则对局；对局中折叠估算，终局标死后确认，未确认不宣布胜负 -->
        <section v-if="isRule" class="panel panel--compact" aria-labelledby="score-panel-heading">
          <h2 id="score-panel-heading" class="visually-hidden">数子</h2>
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

        <!-- 棋盘显示：手数开关 + 三档势力视图，合成一块紧凑面板 -->
        <section class="panel panel--compact" aria-labelledby="display-heading">
          <h2 id="display-heading" class="panel__title">棋盘显示</h2>
          <div class="display-row">
            <h3 id="influence-heading" class="field__label">势力</h3>
            <div class="tabs" role="group" aria-labelledby="influence-heading">
              <button
                v-for="option in DISPLAY_OPTIONS"
                :key="option.value"
                type="button"
                class="tabs__option"
                :class="{ 'tabs__option--active': activeDisplayMode === option.value }"
                :aria-pressed="activeDisplayMode === option.value"
                @click="onDisplayChange(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
          <!-- 棋子外观：紧凑一行，原生 select 配合自定义下拉箭头，在窄侧栏里也不挤 -->
          <div class="display-row">
            <label class="field__label" for="stone-style">棋子</label>
            <div class="select-wrap">
              <select
                id="stone-style"
                class="select"
                :value="stoneStyle"
                @change="onStoneStyleChange"
              >
                <option
                  v-for="option in STONE_STYLE_OPTIONS"
                  :key="option.value"
                  :value="option.value"
                  :title="option.description"
                >
                  {{ option.label }}
                </option>
              </select>
              <svg class="select-wrap__chevron" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M4.5 6.5 8 10l3.5-3.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </div>
          </div>
          <!-- 名称恒定：「显示手数」由 aria-checked 表示开关状态，不随状态改名。 -->
          <button
            type="button"
            class="switch switch--inline"
            role="switch"
            :aria-checked="showNumbers"
            aria-labelledby="numbers-label"
            @click="onToggleNumbers"
          >
            <span class="switch__track" aria-hidden="true">
              <span class="switch__thumb"></span>
            </span>
            <span id="numbers-label" class="switch__label">显示手数</span>
          </button>
        </section>

        <!-- 图例默认折叠：需要时能打开，日常不占侧栏高度 -->
        <details class="legend-panel">
          <summary class="legend-panel__summary">
            <span class="legend-panel__title">图例与规则说明</span>
            <span class="legend-panel__state" aria-hidden="true"></span>
          </summary>
          <BoardLegend
            :display-mode="activeDisplayMode"
            :rule-mode="isRule"
            :alternate-mode="isAlternate"
            :show-numbers="showNumbers"
            :mark-dead="markDead"
          />
        </details>
      </aside>
    </main>

    <footer class="app__footer">
      <p class="app__footer-text">
        纯前端本地计算，无账号、无上传、无 AI 应手。刷新后不保留局面。
      </p>
    </footer>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  max-width: 1280px;
  margin: 0 auto;
  padding: 24px 24px 36px;
}

.app__skip {
  position: absolute;
  top: -64px;
  left: 16px;
  z-index: 20;
  padding: 9px 14px;
  background: var(--color-accent);
  color: #fff;
  border-radius: var(--radius-sm);
  font-size: 13.5px;
  font-weight: 600;
  text-decoration: none;
  box-shadow: var(--shadow-card);
}

.app__skip:focus {
  top: 12px;
}

.masthead {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: flex-end;
  justify-content: space-between;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--color-line);
}

.masthead__brand {
  display: flex;
  gap: 12px;
  align-items: center;
  min-width: 0;
}

.masthead__mark {
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  box-shadow: var(--shadow-control);
}

.masthead__mark-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.masthead__mark-board {
  fill: var(--color-wood);
  stroke: var(--color-wood-frame);
  stroke-width: 1.1;
}

.masthead__mark-grid {
  stroke: var(--color-grid);
  stroke-width: 0.9;
  stroke-opacity: 0.55;
}

.masthead__mark-black {
  fill: #20262a;
  stroke: #0c1012;
  stroke-width: 0.7;
}

.masthead__mark-white {
  fill: #fcfaf2;
  stroke: #a49a89;
  stroke-width: 0.8;
}

.masthead__heading {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.masthead__title-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
}

.masthead__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 23px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.2;
}

.masthead__edition {
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.masthead__subtitle {
  max-width: 56ch;
  color: var(--color-text-muted);
  font-size: 13.5px;
  line-height: 1.5;
}

.masthead__caveats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.caveat {
  padding: 4px 10px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.35;
}

.caveat--primary {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 600;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(316px, 380px);
  gap: 24px;
  align-items: start;
}

.workspace__board {
  min-width: 0;
}

.workspace__side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

/*
 * 定位容器：这些区域里有 `.visually-hidden` 的绝对定位标题（1px 屏幕阅读器文本）。
 * 若它们没有定位祖先，绝对定位会以 BODY 为参照，静态位置落在页面内容下方，
 * 把 `document.scrollHeight` 撑高、在锁高的桌面布局里多出纵向溢出。
 */
.workspace__board,
.workspace__side {
  position: relative;
}

.panel {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 15px 16px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.panel--compact {
  gap: 10px;
  padding: 13px 14px;
}

.panel__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

/* 只在需要时出现的短说明（模式/读数），已合并进状态行时不重复。 */
.panel__note {
  color: var(--color-text-faint);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.48;
}

/* 可见的状态反馈：只在实际有信息时出现，不占常态高度。 */
.notice {
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--color-accent-border);
  border-left: 3.5px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
}

/* 非法落子等原因用重色调，第一眼可辨认。 */
.notice--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-weight: 600;
}

/* 分段槽位容器：模式、颜色与势力视图共用一套沉稳的分段控件视觉。 */
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-surface-muted);
}

.tabs__option {
  display: inline-flex;
  gap: 6px;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-width: 4.5em;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}

.tabs__option:hover:not(.tabs__option--active) {
  background: rgb(255 255 255 / 55%);
  color: var(--color-text);
}

.tabs__option--active {
  border-color: var(--color-accent-border);
  background: var(--color-surface-elevated);
  box-shadow: var(--shadow-control);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.field__label {
  color: var(--color-text-faint);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.display-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.select-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

/* 原生下拉：保留无障碍与平台菜单，叠加精致边框与一致箭头。 */
.select {
  width: 100%;
  min-height: 38px;
  padding: 7px 34px 7px 11px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 500;
  appearance: none;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard);
}

.select:hover {
  border-color: var(--color-accent);
  background: var(--color-surface);
}

.select-wrap__chevron {
  position: absolute;
  right: 10px;
  width: 15px;
  height: 15px;
  color: var(--color-text-muted);
  pointer-events: none;
}

.stone-dot {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
}

.stone-dot--black {
  background: radial-gradient(circle at 34% 30%, #4d565b 0%, #23282c 52%, #111518 100%);
  border: 1px solid #0b0e10;
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 28%);
}

.stone-dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f5efe2 58%, #dcd3c1 100%);
  border: 1px solid var(--color-stone-white-edge);
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 14%);
}

/* 轮流模式：一行给出轮到谁，右侧顺带手数与最近一步。 */
.turn-line {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 11px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-line__text {
  color: var(--color-accent-strong);
  font-size: 14.5px;
  font-weight: 650;
}

.turn-line__meta {
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.actions {
  display: flex;
  gap: 8px;
}

/* A/B 试下入口：次级探索动作，柔和边框区别于主操作。 */
.compare-entry {
  min-height: 38px;
  padding: 7px 12px;
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.compare-entry:hover {
  border-color: var(--color-accent);
  border-style: solid;
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.button {
  flex: 1;
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 550;
  box-shadow: var(--shadow-control);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.button:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.button:active:not(:disabled) {
  background: var(--color-surface-subtle);
}

.button:disabled {
  background: var(--color-surface-muted);
  color: var(--color-text-faint);
  border-color: var(--color-line);
  box-shadow: none;
  cursor: not-allowed;
  opacity: 0.65;
}

.button--danger {
  border-color: var(--color-danger-border);
  color: var(--color-danger);
}

.button--danger:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 12px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
}

.confirm__text {
  color: var(--color-danger-strong);
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.5;
}

.confirm__actions {
  display: flex;
  gap: 8px;
}

/* 手数开关：状态差异清晰，过渡克制平滑。 */
.switch {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard);
}

.switch:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface);
}

.switch__track {
  flex: none;
  width: 40px;
  height: 22px;
  margin-top: 2px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--color-line-strong);
  transition: background-color var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__track {
  background: var(--color-accent);
}

.switch__thumb {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-surface-elevated);
  box-shadow: 0 1px 2.5px rgb(31 27 23 / 28%);
  transition: transform var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__thumb {
  transform: translateX(18px);
}

.switch__label {
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
}

.switch--inline {
  align-items: center;
  min-height: 38px;
  padding: 7px 11px;
}

.switch--inline .switch__track {
  order: 2;
  margin-top: 0;
  margin-left: auto;
}

.switch--inline .switch__label {
  flex: 1;
  font-size: 13px;
}

/* 图例：原生 details，默认折叠；展开后沿用面板外观。 */
.legend-panel {
  position: relative;
  padding: 12px 14px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.legend-panel__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  list-style: none;
}

.legend-panel__summary::-webkit-details-marker {
  display: none;
}

.legend-panel__summary:hover {
  color: var(--color-text);
}

.legend-panel__state::after {
  content: '展开';
  color: var(--color-text-faint);
  font-size: 12px;
  font-weight: 500;
}

.legend-panel[open] .legend-panel__summary {
  margin-bottom: 11px;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--color-line-subtle);
  color: var(--color-text);
}

.legend-panel[open] .legend-panel__state::after {
  content: '收起';
}

.app__footer {
  padding-top: 10px;
  border-top: 1px solid var(--color-line);
}

.app__footer-text {
  color: var(--color-text-faint);
  font-size: 12px;
}

@media (max-width: 960px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .app {
    padding: 18px 16px 32px;
  }

  .masthead {
    align-items: flex-start;
  }
}

/* 很矮的视口同样回退成自然纵向滚动，保证控件够得着。 */
@media (min-width: 961px) and (max-height: 619px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 520px) {
  .masthead__title {
    font-size: 20px;
  }

  .panel {
    padding: 13px;
  }

  .tabs__option,
  .button,
  .select,
  .switch--inline {
    min-height: 42px;
  }
}
/**
 * 一屏工作区（桌面）：整页锁在视口高度内，页头/页脚各占自然高度，
 * 中间工作区吃掉剩余空间；右侧面板独立纵向滚动，棋盘随工作区尺寸适配
 * 且不跟着侧板一起滚。只在宽高都够用时启用，与 `useFitViewport` 阈值一致。
 *
 * 放在样式末尾，避免被前面同名基类规则（如 `.workspace` 的
 * `align-items: start`）按源码顺序覆盖。
 */
@media (min-width: 961px) and (min-height: 620px) {
  .app {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    height: 100vh;
    height: 100dvh;
    gap: 14px;
    padding: 16px 24px 14px;
    overflow: hidden;
  }

  .masthead {
    flex: none;
    padding-bottom: 12px;
  }

  /* 显式行高，棋盘列与侧板共享同一行高度；两列都给 minmax(0, …) 以便收缩。 */
  .workspace {
    grid-template-columns: minmax(0, 1.6fr) minmax(316px, 384px);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    align-items: stretch;
  }

  /* 棋盘列自身也是单行网格：隐藏标题绝对定位不占位，面板填满整行。 */
  .workspace__board {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }

  /* 只让棋盘面板占据这一行；隐藏标题是绝对定位，不参与排布。 */
  .workspace__board > :last-child {
    grid-row: 1;
    grid-column: 1;
    min-width: 0;
    min-height: 0;
  }

  /* 侧板独立纵向滚动，棋盘不随之移动。 */
  .workspace__side {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--color-line-strong) transparent;
  }

  .app__footer {
    flex: none;
    padding-top: 8px;
  }
}
</style>