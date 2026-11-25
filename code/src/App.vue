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
import GoBoard from './components/GoBoard.vue';
import RuleControls from './components/RuleControls.vue';
import { useFitViewport } from './composables/useFitViewport';
import { useGameSession } from './composables/useGameSession';
import { useRuleGame, type RuleOutcome } from './composables/useRuleGame';
import type { Color } from './domain/board';
import { createBoard, formatCoordinate } from './domain/board';
import { calculateInfluence, calculateMoveDelta } from './domain/influence';
import { failureMessage, turnText, type RulePhase } from './ui/rulePresentation';
import type { DisplayMode } from './ui/presentation';
import { countChangedPoints } from './ui/presentation';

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
  setMode,
  setColor,
  setDisplayMode,
  place,
  undo,
  clear,
} = useGameSession();

const rule = useRuleGame();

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

/** 一次简短的状态反馈（落子被拒等），用 aria-live 播报。 */
const notice = shallowRef('');

/** 手数开关：三种模式共用，默认关闭以保持原盘面观感。 */
const showNumbers = shallowRef(false);

const MODE_OPTIONS = [
  { value: 'free', label: '自由试摆', hint: '黑白随时切换，同色可连摆' },
  { value: 'alternate', label: '黑白轮流', hint: '空盘黑先，落子后自动换色' },
  { value: 'rule', label: '规则对局', hint: '独立盘面：自动轮流、提子、禁入、数子' },
] as const satisfies readonly { value: BoardMode; label: string; hint: string }[];

const COLOR_OPTIONS = [
  { value: 'black', label: '黑子', hint: '连续摆黑' },
  { value: 'white', label: '白子', hint: '连续摆白' },
] as const satisfies readonly { value: Color; label: string; hint: string }[];

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力', hint: '所有空点的当前偏向，叠加本手变化' },
  { value: 'delta', label: '仅本手变化', hint: '只显示这一手造成的空点偏移' },
  { value: 'hidden', label: '隐藏', hint: '只看棋子，先自己判断' },
] as const satisfies readonly { value: DisplayMode; label: string; hint: string }[];

/** 空盘（规则对局无「本手之前」时用于比较变化）。 */
const EMPTY_BOARD = createBoard([]);

/** 规则对局盘面的势力示意：与试摆共用同一套固定尺度。 */
const ruleInfluence = computed(() => calculateInfluence(rule.board.value));

/** 规则对局的本手变化：停着不改变盘面，变化自然为 0。 */
const ruleMoveDelta = computed(() =>
  calculateMoveDelta(rule.previousBoard.value ?? EMPTY_BOARD, rule.board.value),
);

/** 当前展示的盘面数据：按模式从对应会话取，绝不混用。 */
const activeBoard = computed(() => (isRule.value ? rule.board.value : board.value));
const activeNumbers = computed(() => (isRule.value ? rule.numbers.value : numbers.value));
const activeInfluence = computed(() => (isRule.value ? ruleInfluence.value : influence.value));
const activeMoveDelta = computed(() => (isRule.value ? ruleMoveDelta.value : moveDelta.value));
const activeLastMove = computed(() => (isRule.value ? rule.lastMove.value : lastMove.value));
const activeDead = computed(() =>
  isRule.value ? rule.dead.value : (EMPTY_DEAD as ReadonlySet<number>),
);

const EMPTY_DEAD: ReadonlySet<number> = new Set<number>();

/** 正在标死：只在规则对局的数子阶段。 */
const markDead = computed(() => isRule.value && rule.phase.value === 'finished');

const rulePhase = computed<RulePhase>(() => rule.phase.value);

const moveCount = computed(() => history.value.length);
const displayedMoveCount = computed(() =>
  isRule.value ? rule.actionCount.value : moveCount.value,
);

const lastMoveLabel = computed(() => {
  if (isRule.value) {
    const action = rule.lastAction.value;
    if (action === null) {
      return null;
    }
    const color = action.color === 'black' ? '黑' : '白';
    return action.index === null
      ? `${color}方停一手`
      : `${formatCoordinate(action.index)} ${color}`;
  }
  const move = lastMove.value;
  if (move === null) {
    return null;
  }
  return `${formatCoordinate(move.index)} ${move.color === 'black' ? '黑' : '白'}`;
});

const colorLabel = computed(() => (currentColor.value === 'black' ? '黑子' : '白子'));

/** 「黑」/「白」单字，用于「轮到黑」这类短语，避免读成「轮到黑子」。 */
const colorShortLabel = computed(() => (currentColor.value === 'black' ? '黑' : '白'));

/** 状态行与提示用的标签：轮流模式强调「轮到谁」，自由模式是「当前执子」。 */
const colorStatusLabel = computed(() => (isAlternate.value ? '轮到' : '当前执子'));

/** 轮流模式下的显眼提示；自由模式为空。 */
const turnNotice = computed(() => (isAlternate.value ? `轮到${colorShortLabel.value}` : ''));

/** 轮流模式下颜色由规则决定，按钮不再承诺「连续摆」。 */
function colorOptionHint(option: (typeof COLOR_OPTIONS)[number]): string {
  return isAlternate.value ? '轮流模式由规则决定' : option.hint;
}

const colorHint = computed(() =>
  isAlternate.value
    ? '轮流模式由规则决定，落子成功才换色。'
    : '同色可以连续摆，不自动轮流。',
);

const displayLabel = computed(
  () => DISPLAY_OPTIONS.find((option) => option.value === displayMode.value)?.label ?? '',
);

/** 本手变化中受影响（越过固定阈值）的空点数量，用于给出「这一手改变了多少」的粗略提示。 */
const changedPointCount = computed(() => {
  if (displayMode.value === 'hidden' || activeLastMove.value === null) {
    return 0;
  }
  return countChangedPoints(activeMoveDelta.value);
});

/** 顶部的规则声明随模式变化，避免在规则对局里出现「不判提子」这种矛盾文案。 */
const ruleCaveat = computed(() =>
  isRule.value
    ? '规则对局：提子、禁入、简单劫生效；不判死活、双活，数子由玩家标死并确认'
    : '试摆：自由 / 轮流均不判提子、禁入或打劫',
);

/** 棋盘与页脚的模式化交互说明。 */
const boardHint = computed(() => {
  if (markDead.value) {
    return '数子：点击棋子标记/取消整块死子（可键盘操作），确认计分后结果冻结。右键撤销上一手。';
  }
  if (isRule.value) {
    return '规则对局：点击交叉点落子，右键撤销一手（含停着），停一手按钮不计点但占手数。';
  }
  return '点击交叉点落子，右键撤销一手；键盘用方向键移动，Enter 或空格落子，Home 回到中心。';
});

/** 局面面板里的「轮到 / 当前执子」值，按模式取值。 */
const turnDisplay = computed(() => {
  if (isRule.value) {
    return rulePhase.value === 'playing' ? turnText(rule.nextColor.value) : '数子阶段';
  }
  return isAlternate.value ? turnNotice.value : colorLabel.value;
});

const boardAriaHint = computed(() =>
  markDead.value
    ? '数子阶段：用方向键移动焦点，Enter 或空格切换该棋子整块死子；右键撤销上一手。'
    : '用方向键移动焦点，Enter 或空格落子，右键撤销一手。',
);

function onPlace(index: number): void {
  if (isRule.value) {
    // 数子阶段点击棋子用于标死，由 `toggleDeadAt` 处理。
    if (markDead.value) {
      return;
    }
    onRulePlace(index);
    return;
  }
  // 落子提示必须说「刚下的颜色」：轮流模式下落子后 currentColor 已变成下一手。
  const placedColor = currentColor.value;
  const outcome = place(index);
  if (outcome === 'ignored') {
    const color = board.value[index] ?? null;
    notice.value =
      color === null
        ? `${formatCoordinate(index)} 无法落子。`
        : `${formatCoordinate(index)} 已有${color === 'black' ? '黑' : '白'}子，不能覆盖。`;
    return;
  }
  const placedLabel = placedColor === 'black' ? '黑子' : '白子';
  notice.value = isAlternate.value
    ? `已在 ${formatCoordinate(index)} 落下${placedLabel}，轮到${colorShortLabel.value}。`
    : `已在 ${formatCoordinate(index)} 落下${placedLabel}。`;
}

/** 规则对局落子：失败原因直接来自规则引擎，并说清可怎么办。 */
function onRulePlace(index: number): void {
  const priorColor = rule.nextColor.value;
  const outcome = rule.place(index);
  if (!outcome.ok) {
    notice.value = failureMessage(outcome.reason, index);
    return;
  }
  const color = priorColor === 'black' ? '黑子' : '白子';
  notice.value = `已在 ${formatCoordinate(index)} 落下${color}，${turnText(rule.nextColor.value)}。`;
}

/** 停一手：连续两次后进入数子，明确提示下一步该做什么。 */
function onPass(): void {
  const priorColor = rule.nextColor.value;
  const outcome: RuleOutcome = rule.pass();
  if (!outcome.ok) {
    notice.value = failureMessage(outcome.reason);
    return;
  }
  const color = priorColor === 'black' ? '黑方' : '白方';
  notice.value =
    rule.phase.value === 'finished'
      ? `${color}停一手。双方连续停着，进入数子：请标死并确认计分。`
      : `${color}停一手，${turnText(rule.nextColor.value)}。`;
}

function onToggleDead(index: number): void {
  if (!markDead.value) {
    return;
  }
  const color = rule.board.value[index] ?? null;
  if (color === null) {
    notice.value = `${formatCoordinate(index)} 是空点，只能标记棋子。`;
    return;
  }
  const wasDead = rule.dead.value.has(index);
  if (!rule.toggleDead(index)) {
    notice.value = '当前不能标记死子。';
    return;
  }
  notice.value = wasDead
    ? `已取消 ${formatCoordinate(index)} 整块的死子标记。`
    : `已标记 ${formatCoordinate(index)} 整块为死子。`;
}

function onConfirmScore(): void {
  if (!rule.confirmScoring()) {
    notice.value = '只有双方连续停着后才能确认计分。';
    return;
  }
  notice.value = '确认计分：结果已冻结，可返回修改死子或撤销最后一步。';
}

function onReopenScore(): void {
  if (!rule.reopenScoring()) {
    return;
  }
  notice.value = '已解除冻结，可继续标记死子；修改后需重新确认计分。';
}

/** 棋盘右键与各「撤销一手」按钮共用：同样的守卫、同样的状态更新。 */
function onUndo(): void {
  if (isRule.value) {
    if (!rule.canUndo.value) {
      return;
    }
    rule.undo();
    notice.value =
      rule.phase.value === 'playing'
        ? `已撤销一步，${turnText(rule.nextColor.value)}。`
        : '已撤销最后一步，死子标记与确认状态一并清理。';
    return;
  }
  if (!canUndo.value) {
    return;
  }
  undo();
  notice.value = isAlternate.value
    ? `已撤销上一手，轮到${colorShortLabel.value}。`
    : '已撤销上一手。';
}

function onClear(): void {
  if (isRule.value) {
    if (!rule.canClear.value) {
      return;
    }
    rule.clear();
    notice.value = '规则对局已清空，空盘黑先。';
    return;
  }
  if (!canClear.value) {
    return;
  }
  clear();
  notice.value = isAlternate.value
    ? `棋盘已清空，${turnNotice.value}。`
    : '棋盘已清空。';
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
  const changing = boardMode.value !== next;
  boardMode.value = next;
  if (next !== 'rule') {
    setMode(next);
  }
  if (!changing) {
    return;
  }
  const label = MODE_OPTIONS.find((option) => option.value === next)?.label ?? '';
  if (next === 'rule') {
    notice.value = `已切到${label}，独立盘面，${turnText(rule.nextColor.value)}。`;
  } else if (next === 'alternate') {
    notice.value = `已切到${label}，${turnNotice.value}。`;
  } else {
    notice.value = `已切到${label}，当前落${colorLabel.value}。`;
  }
}

function onColorChange(color: Color): void {
  if (!setColor(color)) {
    // 轮流模式下颜色由规则决定，按钮不覆盖规则。
    notice.value = `轮流模式由规则决定落子颜色，${turnNotice.value}。`;
    return;
  }
  notice.value = `现在落${color === 'black' ? '黑' : '白'}子。`;
}

function onDisplayChange(mode: DisplayMode): void {
  setDisplayMode(mode);
  notice.value = `显示：${DISPLAY_OPTIONS.find((option) => option.value === mode)?.label ?? ''}。`;
}

function onToggleNumbers(): void {
  showNumbers.value = !showNumbers.value;
  notice.value = showNumbers.value ? '已显示棋子手数。' : '已隐藏棋子手数。';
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
      <h1 class="masthead__title">19 路布局试摆板</h1>
      <p class="masthead__subtitle">
        点交叉点落子，看看这一手让哪些空点的势力示意发生变化，再撤销试别的点；棋盘上右键即撤销。
      </p>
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
          :display-mode="displayMode"
          :last-move="activeLastMove"
          :fit-height="fitViewport"
          :numbers="activeNumbers"
          :show-numbers="showNumbers"
          :dead="activeDead"
          :mark-dead="markDead"
          :hint="boardHint"
          :aria-hint="boardAriaHint"
          @place="onPlace"
          @undo="onUndo"
          @toggle-dead="onToggleDead"
        />
      </section>

      <aside class="workspace__side" aria-label="控制与说明">
        <section class="panel" aria-labelledby="mode-heading">
          <h2 id="mode-heading" class="panel__title">模式</h2>
          <div class="segmented" role="group" aria-labelledby="mode-heading">
            <button
              v-for="option in MODE_OPTIONS"
              :key="option.value"
              type="button"
              class="segmented__option"
              :class="{ 'segmented__option--active': boardMode === option.value }"
              :aria-pressed="boardMode === option.value"
              @click="onModeChange(option.value)"
            >
              <span class="segmented__text">
                <span class="segmented__label">{{ option.label }}</span>
                <span class="segmented__hint">{{ option.hint }}</span>
              </span>
            </button>
          </div>
          <p v-if="isRule" class="panel__hint">
            规则对局与试摆使用各自独立的盘面：切回试摆看到的仍是原来的试摆棋子。
          </p>
        </section>

        <!-- 规则对局：轮到谁、停一手、撤销、清盘与局面读数 -->
        <section v-if="isRule" class="panel" aria-labelledby="rule-heading">
          <RuleControls
            :next-color="rule.nextColor.value"
            :action-count="rule.actionCount.value"
            :consecutive-passes="rule.consecutivePasses.value"
            :captures="rule.captures.value"
            :phase="rulePhase"
            :dead-count="rule.deadCount.value"
            :last-action="rule.lastAction.value"
            :can-undo="rule.canUndo.value"
            :can-pass="rule.canPass.value"
            :can-clear="rule.canClear.value"
            @pass="onPass"
            @undo="onUndo"
            @clear="onClear"
          />
        </section>

        <!-- 试摆：颜色与操作 -->
        <template v-else>
          <section class="panel" aria-labelledby="color-heading">
            <h2 id="color-heading" class="panel__title">
              {{ isAlternate ? '轮到谁' : '落子颜色' }}
            </h2>
            <p class="panel__hint">{{ colorHint }}</p>
            <!-- 不设 role="status"：落子/撤销的 aria-live 通知已包含「轮到谁」，避免重复播报。 -->
            <p v-if="isAlternate" class="turn-badge">
              <span class="turn-badge__dot" :class="`turn-badge__dot--${currentColor}`" aria-hidden="true"></span>
              <span class="turn-badge__text">{{ turnNotice }}</span>
            </p>
            <div class="segmented" role="group" aria-labelledby="color-heading">
              <button
                v-for="option in COLOR_OPTIONS"
                :key="option.value"
                type="button"
                class="segmented__option"
                :class="{ 'segmented__option--active': currentColor === option.value }"
                :aria-pressed="currentColor === option.value"
                :aria-disabled="isAlternate"
                @click="onColorChange(option.value)"
              >
                <span class="segmented__dot" :class="`segmented__dot--${option.value}`" aria-hidden="true"></span>
                <span class="segmented__text">
                  <span class="segmented__label">{{ option.label }}</span>
                  <span class="segmented__hint">{{ colorOptionHint(option) }}</span>
                </span>
              </button>
            </div>
          </section>

          <section class="panel" aria-labelledby="action-heading">
            <h2 id="action-heading" class="panel__title">操作</h2>
            <div class="actions">
              <button
                type="button"
                class="button"
                :disabled="!canUndo"
                @click="onUndo"
              >
                撤销一手
              </button>
              <button
                type="button"
                class="button button--danger"
                :disabled="!canClear"
                @click="requestClear"
              >
                清盘
              </button>
            </div>

            <div v-if="confirmingClear" class="confirm">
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
          </section>
        </template>

        <!-- 中国数子：对局中折叠估算，终局标死后确认，未确认不宣布胜负 -->
        <section v-if="isRule" class="panel" aria-labelledby="score-panel-heading">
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

        <section class="panel" aria-labelledby="numbers-heading">
          <h2 id="numbers-heading" class="panel__title">手数</h2>
          <button
            type="button"
            class="switch"
            role="switch"
            :aria-checked="showNumbers"
            aria-labelledby="numbers-label"
            aria-describedby="numbers-hint"
            @click="onToggleNumbers"
          >
            <span class="switch__track" aria-hidden="true">
              <span class="switch__thumb"></span>
            </span>
            <span class="switch__text">
              <!-- 名称恒定：「显示手数」由 aria-checked 表示开关状态，不随状态改名。 -->
              <span id="numbers-label" class="switch__label">显示手数</span>
              <span id="numbers-hint" class="switch__hint">
                在交叉点的棋子上显示手数；三种模式通用，被提的棋子不残留手数。
              </span>
            </span>
          </button>
        </section>

        <section class="panel" aria-labelledby="display-heading">
          <h2 id="display-heading" class="panel__title">势力示意（独立功能）</h2>
          <p class="panel__hint">
            势力层与数子、手数无关：先「隐藏」自己判断，再打开对照。{{ isRule ? '规则对局中的势力层不参与计分。' : '' }}
          </p>
          <div class="segmented segmented--stacked" role="group" aria-labelledby="display-heading">
            <button
              v-for="option in DISPLAY_OPTIONS"
              :key="option.value"
              type="button"
              class="segmented__option segmented__option--block"
              :class="{ 'segmented__option--active': displayMode === option.value }"
              :aria-pressed="displayMode === option.value"
              @click="onDisplayChange(option.value)"
            >
              <span class="segmented__text">
                <span class="segmented__label">{{ option.label }}</span>
                <span class="segmented__hint">{{ option.hint }}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="panel" aria-labelledby="status-heading">
          <h2 id="status-heading" class="panel__title">局面</h2>
          <dl class="status">
            <div class="status__row">
              <dt class="status__label">手数{{ isRule ? '（含停着）' : '' }}</dt>
              <dd class="status__value">{{ displayedMoveCount }}</dd>
            </div>
            <div class="status__row">
              <dt class="status__label">最近一步</dt>
              <dd class="status__value">{{ lastMoveLabel ?? '尚未落子' }}</dd>
            </div>
            <div class="status__row">
              <dt class="status__label">
                {{ isRule ? '轮到' : colorStatusLabel }}
              </dt>
              <dd class="status__value">
                {{ turnDisplay }}
              </dd>
            </div>
            <div class="status__row">
              <dt class="status__label">视图</dt>
              <dd class="status__value">{{ displayLabel }}</dd>
            </div>
            <div v-if="displayMode !== 'hidden'" class="status__row">
              <dt class="status__label">本手改变</dt>
              <dd class="status__value">
                {{ activeLastMove === null ? '尚无' : `约 ${changedPointCount} 个空点` }}
              </dd>
            </div>
          </dl>
        </section>

        <section class="panel panel--legend" aria-labelledby="legend-heading">
          <h2 id="legend-heading" class="visually-hidden">图例</h2>
          <BoardLegend
            :display-mode="displayMode"
            :rule-mode="isRule"
            :show-numbers="showNumbers"
            :mark-dead="markDead"
          />
        </section>
      </aside>
    </main>

    <footer class="app__footer">
      <p class="app__footer-text">
        纯前端本地计算，无账号、无上传、无 AI 应手。刷新后不保留局面。
      </p>
    </footer>

    <p class="visually-hidden" role="status" aria-live="polite">{{ notice }}</p>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: 28px 24px 40px;
}

.app__skip {
  position: absolute;
  top: -60px;
  left: 16px;
  z-index: 10;
  padding: 10px 14px;
  background: var(--color-accent);
  color: #fff;
  border-radius: var(--radius-sm);
  text-decoration: none;
}

.app__skip:focus {
  top: 12px;
}

.masthead {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.masthead__title {
  color: var(--color-text);
  font-size: 24px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.masthead__subtitle {
  max-width: 62ch;
  color: var(--color-text-muted);
  font-size: 14.5px;
  line-height: 1.6;
}

.masthead__caveats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}

.caveat {
  padding: 5px 11px;
  border: 1px solid var(--color-line-strong);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12.5px;
}

.caveat--primary {
  border-color: transparent;
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 600;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(300px, 1fr);
  gap: 24px;
  align-items: start;
}

.workspace__board {
  min-width: 0;
}

.workspace__side {
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  padding: 16px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.panel--legend {
  gap: 0;
}

.panel__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.panel__hint {
  color: var(--color-text-faint);
  font-size: 12.5px;
  line-height: 1.5;
}

.segmented {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.segmented__option {
  display: flex;
  gap: 10px;
  align-items: center;
  width: 100%;
  min-height: 52px;
  padding: 9px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.segmented__option--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 1px var(--color-accent);
}

.segmented__dot {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
}

.segmented__dot--black {
  background: var(--color-stone-black);
}

.segmented__dot--white {
  border: 1.5px solid var(--color-stone-white-edge);
  background: var(--color-stone-white);
}

/* 轮流模式下颜色由规则决定：按钮变淡但仍可聚焦，点击只给出解释。 */
.segmented__option[aria-disabled='true'] {
  cursor: default;
  opacity: 0.72;
}

.turn-badge {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-badge__dot {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
}

.turn-badge__dot--black {
  background: var(--color-stone-black);
}

.turn-badge__dot--white {
  border: 1.5px solid var(--color-stone-white-edge);
  background: var(--color-stone-white);
}

.turn-badge__text {
  color: var(--color-accent-strong);
  font-size: 15px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.segmented__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.segmented__label {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
}

.segmented__hint {
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.actions {
  display: flex;
  gap: 8px;
}

.button {
  flex: 1;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.button:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.button:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.6;
}

.button--danger {
  border-color: #b8553f;
  color: #8c3b28;
}

.button--danger:hover:not(:disabled) {
  border-color: #8c3b28;
  background: #f7e8e3;
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid #d8a99b;
  border-radius: var(--radius-sm);
  background: #faf0ec;
}

.confirm__text {
  color: #6f3527;
  font-size: 13px;
  line-height: 1.5;
}

.confirm__actions {
  display: flex;
  gap: 8px;
}

/* 手数开关：不用装饰动画，只保留状态差异。 */
.switch {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.switch:hover {
  border-color: var(--color-accent);
}

.switch__track {
  flex: none;
  width: 42px;
  height: 24px;
  margin-top: 2px;
  padding: 3px;
  border-radius: 999px;
  background: var(--color-line-strong);
}

.switch[aria-checked='true'] .switch__track {
  background: var(--color-accent);
}

.switch__thumb {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: 0 1px 2px rgb(41 36 31 / 25%);
}

.switch[aria-checked='true'] .switch__thumb {
  margin-left: 18px;
}

.switch__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.switch__label {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
}

.switch__hint {
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.status {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid var(--color-line);
}

.status__row {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  align-items: baseline;
}

.status__label {
  color: var(--color-text-faint);
  font-size: 12.5px;
}

.status__value {
  margin: 0;
  color: var(--color-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.app__footer {
  padding-top: 4px;
  border-top: 1px solid var(--color-line);
}

.app__footer-text {
  padding-top: 12px;
  color: var(--color-text-faint);
  font-size: 12.5px;
}

@media (max-width: 960px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .app {
    padding: 20px 16px 32px;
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
    padding: 14px;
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
    gap: 16px;
    padding: 20px 24px;
    overflow: hidden;
  }

  .masthead {
    flex: none;
  }

  .masthead__caveats {
    margin-top: 0;
  }

  /* 显式行高，棋盘列与侧板共享同一行高度；两列都给 minmax(0, …) 以便收缩。 */
  .workspace {
    grid-template-columns: minmax(0, 1.6fr) minmax(300px, 1fr);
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
  }

  .app__footer {
    flex: none;
  }

  .app__footer-text {
    padding-top: 8px;
  }
}
</style>