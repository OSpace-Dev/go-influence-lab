<script setup lang="ts">
/**
 * 人机对局工作区：独立于试摆/黑白轮流/规则对局/棋谱研习的人机会话。
 *
 * 复用现有组件与视觉体系：
 * - `GoBoard`：棋盘渲染、缩放、手数、势力示意层、终局标死交互；
 * - `ForceBalancePanel`：与 AI 无关的几何势力示意读数；
 * - `AreaScorePanel`：连续两次停着后的手动标死与中国数子（不把 AI 预测当终局裁决）。
 *
 * 交互原则：
 * - 状态清晰可见：初始化 / 轮到你 / KataGo 思考中 / 可重试 / 引擎不可用 / 已结束；
 * - AI 思考或未就绪时锁定棋盘，不显示幽灵预落子，防止重复落子；
 * - 悔棋始终退回上一玩家决策点（AI 先手第 1 手后不可悔）；
 * - 退出工作区时自动中止在途请求，返回原工作区并保留原盘面。
 */

import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue';

import type { AiLevel } from '../api/katagoClient';
import { useAiGame } from '../composables/useAiGame';
import type { Color } from '../domain/board';
import { createBoard, formatCoordinate } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import {
  AI_LEVEL_OPTIONS,
  getAiLevelOption,
  isAiLevelAvailable,
} from '../ui/aiLevels';
import { summarizeInfluence } from '../ui/influenceSummary';
import { countChangedPoints, type DisplayMode } from '../ui/presentation';
import { actionLabel, failureMessage } from '../ui/rulePresentation';
import type { StoneStyle } from '../ui/stoneStyle';
import AreaScorePanel from './AreaScorePanel.vue';
import ForceBalancePanel from './ForceBalancePanel.vue';
import GoBoard from './GoBoard.vue';

const props = defineProps<{
  fitHeight: boolean;
  stoneStyle: StoneStyle;
  /** 返回按钮上的上下文标签（例如「自由试摆」「黑白轮流」「规则对局」）。 */
  returnLabel: string;
}>();

const emit = defineEmits<{
  exit: [];
}>();

const ai = useAiGame();

const boardRef = useTemplateRef<InstanceType<typeof GoBoard>>('boardRef');
void nextTick(() => boardRef.value?.focusBoard());

onBeforeUnmount(() => {
  ai.cancelPending();
});

const EMPTY_BOARD = createBoard([]);

/** 势力图层与手数：独立于主工作区，默认全盘势力、关闭手数。 */
const displayMode = shallowRef<DisplayMode>('full');
const showNumbers = shallowRef(false);

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const COLOR_OPTIONS = [
  { value: 'black', label: '我执黑先' },
  { value: 'white', label: '我执白后' },
] as const satisfies readonly { value: Color; label: string }[];

/** 认输 / 换边重开 / 切换棋力重开二次确认，避免误触清空正在进行的棋局。 */
const pendingConfirm = shallowRef<
  | null
  | { kind: 'resign' }
  | { kind: 'restart'; nextColor: Color; nextLevel: AiLevel }
>(null);
const confirmPrimaryRef = useTemplateRef<HTMLButtonElement>('confirmPrimaryRef');

const currentLevelOption = computed(() => getAiLevelOption(ai.level.value));
const isEngineReady = computed(() => ai.engineStatus.value === 'ready');
const showHumanUnavailableHint = computed(
  () => isEngineReady.value && !ai.humanReady.value,
);

function isLevelOptionDisabled(optionLevel: AiLevel): boolean {
  return isEngineReady.value && !isAiLevelAvailable(optionLevel, ai.humanReady.value);
}

/** 本地交互提示（例如非法点提示、进入数子提示）。 */
const localNotice = shallowRef('');
const localNoticeIsError = shallowRef(false);

function setLocalNotice(text: string, isError = false): void {
  localNotice.value = text;
  localNoticeIsError.value = isError;
}

function clearLocalNotice(): void {
  localNotice.value = '';
  localNoticeIsError.value = false;
}

const influence = computed(() => calculateInfluence(ai.board.value));
const moveDelta = computed(() =>
  calculateMoveDelta(ai.previousBoard.value ?? EMPTY_BOARD, ai.board.value),
);
const forceSummary = computed(() => summarizeInfluence(ai.board.value, influence.value));
const changedPointsCount = computed(() => countChangedPoints(moveDelta.value));

const markDead = computed(() => ai.canMarkDead.value);
const boardReadOnly = computed(() => ai.isBoardLocked.value && !markDead.value);

type StatusTone = 'ready' | 'thinking' | 'warning' | 'error' | 'done';

const statusBanner = computed<Readonly<{ tone: StatusTone; title: string; detail: string }>>(() => {
  if (ai.phase.value === 'resigned') {
    const loser = ai.resignedBy.value === 'black' ? '黑方' : '白方';
    const winner = ai.resignedBy.value === 'black' ? '白方（KataGo）' : '黑方（KataGo）';
    return {
      tone: 'done',
      title: '对局已结束 · 中盘认输',
      detail: `${loser}认输，${winner}中盘胜。可重新开局。`,
    };
  }

  if (ai.phase.value === 'confirmed') {
    return {
      tone: 'done',
      title: '对局已结束 · 计分已确认',
      detail: '可在右侧返回修改死子，或重新开局。',
    };
  }

  if (ai.phase.value === 'finished') {
    return {
      tone: 'done',
      title: '双方连续停着 · 标死数子',
      detail: '请在棋盘上点击死子并在右侧确认计分，不以 AI 预测作终局裁决。',
    };
  }

  if (ai.engineStatus.value === 'idle' || ai.engineStatus.value === 'checking') {
    return {
      tone: 'thinking',
      title: '正在检查本地 KataGo 服务',
      detail: '确认引擎就绪后即可开始对局。',
    };
  }

  if (ai.engineStatus.value === 'initializing') {
    return {
      tone: 'warning',
      title: 'KataGo 初始化中',
      detail: ai.errorInfo.value?.message ?? '引擎正在加载模型，请稍候点击重新检查。',
    };
  }

  if (ai.engineStatus.value === 'unavailable') {
    return {
      tone: 'error',
      title: 'KataGo 服务不可用',
      detail:
        ai.errorInfo.value?.message ??
        '当前未连接到本地 KataGo 服务（若是纯静态部署则仅支持试摆/规则/研习模式）。',
    };
  }

  if (!ai.isCurrentLevelAvailable.value) {
    return {
      tone: 'warning',
      title: `当前「${currentLevelOption.value.label}」档位不可用`,
      detail:
        ai.errorInfo.value?.message ??
        '拟人模型当前未就绪，已保留当前盘面；可重新检查服务，或重新开局改选「挑战」。',
    };
  }

  if (ai.isAiThinking.value) {
    return {
      tone: 'thinking',
      title: 'KataGo 思考中…',
      detail: '等待应手期间棋盘已锁定；可悔棋或重开以取消本次计算。',
    };
  }

  if (ai.aiTurnStatus.value === 'error') {
    return {
      tone: 'error',
      title: '应手获取失败 · 可重试',
      detail: ai.errorInfo.value?.message ?? '当前盘面已保留，可重试获取 KataGo 应手或悔棋。',
    };
  }

  if (ai.isPlayerTurn.value) {
    const sideText = ai.playerColor.value === 'black' ? '黑' : '白';
    return {
      tone: 'ready',
      title: `轮到你（执${sideText}）`,
      detail:
        ai.actionCount.value === 0
          ? '19 路空盘黑先，点击任意交叉点落子。'
          : `最近一步：${actionLabel(ai.lastAction.value)}`,
    };
  }

  return {
    tone: 'thinking',
    title: '等待 KataGo 应手',
    detail: '即将请求本地引擎计算下一手。',
  };
});

const boardHint = computed(() => {
  if (markDead.value) {
    return '数子阶段：点击棋子按整块标记或取消死子，完成后在右侧确认计分。';
  }
  if (ai.phase.value === 'confirmed' || ai.phase.value === 'resigned') {
    return '本局已结束：可点击「重新开局」开始新一盘。';
  }
  if (ai.engineStatus.value !== 'ready') {
    return '本地 KataGo 服务尚未就绪，棋盘暂不可落子。';
  }
  if (!ai.isCurrentLevelAvailable.value) {
    return `当前「${currentLevelOption.value.label}」档位不可用，盘面已保留；可重新检查服务或重新开局改选「挑战」。`;
  }
  if (ai.isAiThinking.value) {
    return 'KataGo 思考中，棋盘已锁定；右键或点「悔棋」可取消本次计算并退回上一决策点。';
  }
  if (ai.aiTurnStatus.value === 'error') {
    return 'KataGo 应手中断：当前盘面已保留，请点击「重试应手」或「悔棋」。';
  }
  return '人机对局：左键落子，右键悔棋到你上一手之前；两停后手动标死数子。';
});

const boardAriaHint = computed(() => {
  if (markDead.value) {
    return '人机对局数子阶段：用方向键移动焦点，Enter 或空格切换整块死子。';
  }
  if (ai.isBoardLocked.value) {
    return '人机对局当前棋盘已锁定，等待 KataGo 应手或引擎就绪。';
  }
  return '人机对局：用方向键移动焦点，Enter 或空格落子，右键悔棋到上一玩家决策点。';
});

const playerSideLabel = computed(() => (ai.playerColor.value === 'black' ? '黑' : '白'));
const recentActionText = computed(() => actionLabel(ai.lastAction.value));

function onBoardPlace(index: number): void {
  if (markDead.value) {
    return;
  }
  const outcome = ai.place(index);
  if (!outcome.ok) {
    if (outcome.reason === 'locked') {
      setLocalNotice('KataGo 正在思考或当前未轮到你，棋盘已锁定。', true);
      return;
    }
    if (outcome.reason === 'engine-unavailable') {
      setLocalNotice('本地 KataGo 服务未就绪，暂时无法落子。', true);
      return;
    }
    if (outcome.reason === 'level-unavailable') {
      setLocalNotice(
        `当前「${currentLevelOption.value.label}」档位依赖的拟人模型未就绪，请重新检查服务或重新开局改选「挑战」。`,
        true,
      );
      return;
    }
    if (outcome.reason === 'resigned') {
      setLocalNotice('本局已认输结束，请重新开局。', true);
      return;
    }
    setLocalNotice(failureMessage(outcome.reason, index), true);
    return;
  }
  pendingConfirm.value = null;
  clearLocalNotice();
}

function onPass(): void {
  const outcome = ai.pass();
  if (!outcome.ok) {
    if (outcome.reason === 'locked') {
      setLocalNotice('当前轮到 KataGo，暂不可停一手。', true);
      return;
    }
    if (outcome.reason === 'engine-unavailable') {
      setLocalNotice('本地 KataGo 服务未就绪，暂不可停一手。', true);
      return;
    }
    if (outcome.reason === 'level-unavailable') {
      setLocalNotice(
        `当前「${currentLevelOption.value.label}」档位依赖的拟人模型未就绪，暂不可停一手。`,
        true,
      );
      return;
    }
    if (outcome.reason === 'resigned') {
      setLocalNotice('本局已认输结束，请重新开局。', true);
      return;
    }
    setLocalNotice(failureMessage(outcome.reason), true);
    return;
  }
  pendingConfirm.value = null;
  if (ai.phase.value === 'finished') {
    setLocalNotice('双方已连续停着，进入数子阶段：请在棋盘上点击死子并在右侧确认计分。', false);
    return;
  }
  clearLocalNotice();
}

function onUndo(): void {
  if (!ai.canUndo.value) {
    if (ai.playerColor.value === 'white' && ai.actionCount.value <= 1) {
      setLocalNotice('AI 执黑先手第 1 手之前尚无你的落子，无法悔棋。', false);
    }
    return;
  }
  ai.undo();
  pendingConfirm.value = null;
  clearLocalNotice();
}

function onToggleDead(index: number): void {
  if (!markDead.value) {
    return;
  }
  const color = ai.board.value[index] ?? null;
  if (color === null) {
    setLocalNotice(`${formatCoordinate(index)} 是空点，只能标记棋子。`, true);
    return;
  }
  if (!ai.toggleDead(index)) {
    setLocalNotice('当前不能标记死子。', true);
    return;
  }
  clearLocalNotice();
}

function onConfirmScore(): void {
  if (!ai.confirmScoring()) {
    setLocalNotice('只有双方连续停着后才能确认计分。', true);
    return;
  }
  clearLocalNotice();
}

function onReopenScore(): void {
  if (!ai.reopenScoring()) {
    return;
  }
  clearLocalNotice();
}

function requestResign(): void {
  if (!ai.canResign.value) {
    return;
  }
  pendingConfirm.value = { kind: 'resign' };
  void nextTick(() => confirmPrimaryRef.value?.focus());
}

function requestRestart(
  nextColor: Color = ai.playerColor.value,
  nextLevel: AiLevel = ai.level.value,
): void {
  const effectiveLevel =
    isEngineReady.value && !isAiLevelAvailable(nextLevel, ai.humanReady.value)
      ? 'challenge'
      : nextLevel;

  // 尚未开局（空盘、进行中且未在思考）时直接切换执色或棋力，不必弹二次确认。
  if (!ai.hasStartedGame.value) {
    ai.restart({ playerColor: nextColor, level: effectiveLevel });
    pendingConfirm.value = null;
    clearLocalNotice();
    return;
  }
  pendingConfirm.value = { kind: 'restart', nextColor, nextLevel: effectiveLevel };
  void nextTick(() => confirmPrimaryRef.value?.focus());
}

function onSelectPlayerColor(color: Color): void {
  if (color === ai.playerColor.value) {
    return;
  }
  requestRestart(color, ai.level.value);
}

function onSelectLevel(nextLevel: AiLevel): void {
  if (isLevelOptionDisabled(nextLevel)) {
    return;
  }
  if (nextLevel === ai.level.value) {
    return;
  }
  // 尚未开局时直接更新准备态棋力，不中断；已开局时经二次确认再开启新局，避免误触清空棋局。
  if (!ai.hasStartedGame.value) {
    ai.setLevel(nextLevel);
    pendingConfirm.value = null;
    clearLocalNotice();
    return;
  }
  requestRestart(ai.playerColor.value, nextLevel);
}

function cancelConfirm(): void {
  pendingConfirm.value = null;
}

function applyConfirm(): void {
  const current = pendingConfirm.value;
  pendingConfirm.value = null;
  if (current === null) {
    return;
  }
  if (current.kind === 'resign') {
    ai.resign();
    clearLocalNotice();
    return;
  }
  ai.restart({ playerColor: current.nextColor, level: current.nextLevel });
  clearLocalNotice();
}

function onRetryMove(): void {
  clearLocalNotice();
  void ai.retryMove();
}

function onRetryHealth(): void {
  clearLocalNotice();
  void ai.checkHealth();
}

function onExit(): void {
  ai.cancelPending();
  emit('exit');
}

watch(
  () => ai.phase.value,
  (nextPhase, prevPhase) => {
    if (nextPhase === 'finished' && prevPhase === 'playing') {
      setLocalNotice('双方已连续停着，进入数子阶段：请在棋盘上点击死子并在右侧确认计分。', false);
    }
  },
);
</script>

<template>
  <div class="ai-shell">
    <!-- 独立人机顶栏：返回原工作区 + 边界说明 -->
    <header class="ai-topbar">
      <div class="ai-topbar__left">
        <button type="button" class="back-btn" @click="onExit">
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

        <div class="ai-topbar__title-wrap">
          <h1 class="ai-topbar__title">人机对局</h1>
          <span class="ai-topbar__sub">19 路 · KataGo 本地引擎 · 白贴 7.5</span>
        </div>
      </div>

      <span class="ai-disclaimer-pill">
        <span class="ai-disclaimer-pill__dot" aria-hidden="true"></span>
        无胜率曲线 · 两停后手动标死数子 · 刷新不保存
      </span>
    </header>

    <main class="ai-workspace">
      <!-- 左侧棋盘主舞台：人机快捷操控条 + 实时状态条 + GoBoard -->
      <section id="board-region" class="ai-stage" aria-labelledby="ai-board-heading">
        <h2 id="ai-board-heading" class="visually-hidden">人机对局棋盘区域</h2>

        <div class="ai-dock" role="toolbar" aria-label="人机对局快捷操作">
          <div class="ai-dock__group">
            <div class="turn-pill" :class="`turn-pill--${statusBanner.tone}`">
              <span
                v-if="statusBanner.tone === 'thinking'"
                class="spinner"
                aria-hidden="true"
              ></span>
              <span
                v-else-if="ai.phase.value === 'playing' && ai.engineStatus.value === 'ready'"
                class="stone-dot"
                :class="`stone-dot--${ai.nextColor.value}`"
                aria-hidden="true"
              ></span>
              <span class="turn-pill__label">{{ statusBanner.title }}</span>
              <span class="turn-pill__count">{{ ai.actionCount.value }}手</span>
            </div>

            <button
              type="button"
              class="dock-btn"
              :disabled="!ai.canUndo.value"
              title="悔棋退回到你上一手落子之前（AI 思考时将先取消本次计算）"
              @click="onUndo"
            >
              悔棋
            </button>

            <button
              type="button"
              class="dock-btn dock-btn--pass"
              :disabled="!ai.canPass.value"
              title="停一手（双方连续停着后进入手动标死数子）"
              @click="onPass"
            >
              停一手
            </button>

            <button
              v-if="ai.canRetryMove.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetryMove"
            >
              重试应手
            </button>

            <button
              v-else-if="ai.canRetryHealth.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetryHealth"
            >
              重新检查引擎
            </button>
          </div>

          <div class="ai-dock__group">
            <div class="seg" role="group" aria-label="势力视图">
              <button
                v-for="option in DISPLAY_OPTIONS"
                :key="option.value"
                type="button"
                class="seg__btn"
                :class="{ 'seg__btn--active': displayMode === option.value }"
                :aria-pressed="displayMode === option.value"
                @click="displayMode = option.value"
              >
                {{ option.label }}
              </button>
            </div>

            <button
              type="button"
              class="dock-btn"
              :class="{ 'dock-btn--active': showNumbers }"
              role="switch"
              :aria-checked="showNumbers"
              @click="showNumbers = !showNumbers"
            >
              手数
            </button>
          </div>
        </div>

        <!-- 本地交互错误 / 阶段转折提示 -->
        <p
          v-if="localNotice"
          class="ai-notice"
          :class="{ 'ai-notice--error': localNoticeIsError }"
          :role="localNoticeIsError ? 'alert' : 'status'"
          aria-live="polite"
        >
          <span>{{ localNotice }}</span>
          <button
            type="button"
            class="ai-notice__close"
            aria-label="关闭提示"
            @click="clearLocalNotice"
          >
            ✕
          </button>
        </p>

        <div class="ai-stage__board">
          <GoBoard
            ref="boardRef"
            :board="ai.board.value"
            :influence="influence"
            :move-delta="moveDelta"
            :display-mode="displayMode"
            :last-move="ai.lastMove.value"
            :next-color="ai.playerColor.value"
            :fit-height="props.fitHeight"
            :numbers="ai.numbers.value"
            :show-numbers="showNumbers"
            :dead="ai.dead.value"
            :mark-dead="markDead"
            :read-only="boardReadOnly"
            :stone-style="props.stoneStyle"
            :hint="boardHint"
            :aria-hint="boardAriaHint"
            @place="onBoardPlace"
            @undo="onUndo"
            @toggle-dead="onToggleDead"
          />
        </div>
      </section>

      <!-- 右侧控制栏：对局状态与设置 -> 数子面板 -> 势力示意 -->
      <aside class="ai-inspector" aria-label="人机对局控制与局面信息">
        <!-- 1. 对局状态与操作 -->
        <section class="card" aria-labelledby="ai-status-heading">
          <div class="card__head">
            <h2 id="ai-status-heading" class="card__title">对局状态</h2>
            <span class="card__badge">
              {{ currentLevelOption.label }} · 你执{{ playerSideLabel }}
            </span>
          </div>

          <div
            class="status-box"
            :class="`status-box--${statusBanner.tone}`"
            role="status"
            aria-live="polite"
          >
            <div class="status-box__head">
              <span
                v-if="statusBanner.tone === 'thinking'"
                class="spinner"
                aria-hidden="true"
              ></span>
              <strong class="status-box__title">{{ statusBanner.title }}</strong>
            </div>
            <p class="status-box__detail">{{ statusBanner.detail }}</p>
            <div v-if="ai.canRetryMove.value || ai.canRetryHealth.value" class="status-box__actions">
              <button
                v-if="ai.canRetryMove.value"
                type="button"
                class="btn btn--accent"
                @click="onRetryMove"
              >
                重试获取应手
              </button>
              <button
                v-if="ai.canRetryHealth.value"
                type="button"
                class="btn btn--accent"
                @click="onRetryHealth"
              >
                重新检查服务
              </button>
            </div>
          </div>

          <!-- 执色与档位设置 -->
          <div class="field">
            <span id="ai-color-label" class="field__label">执子选择（切换将开启新局）</span>
            <div class="seg seg--full" role="group" aria-labelledby="ai-color-label">
              <button
                v-for="option in COLOR_OPTIONS"
                :key="option.value"
                type="button"
                class="seg__btn"
                :class="{ 'seg__btn--active': ai.playerColor.value === option.value }"
                :aria-pressed="ai.playerColor.value === option.value"
                @click="onSelectPlayerColor(option.value)"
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

          <div class="field">
            <div class="field__head">
              <span id="ai-level-label" class="field__label">棋力档位</span>
              <span class="field__meta">
                {{ ai.hasStartedGame.value ? '切换将开启新局' : '开局前可选' }}
              </span>
            </div>
            <div class="level-grid" role="group" aria-labelledby="ai-level-label">
              <button
                v-for="option in AI_LEVEL_OPTIONS"
                :key="option.value"
                type="button"
                class="level-btn"
                :class="{ 'level-btn--active': ai.level.value === option.value }"
                :aria-pressed="ai.level.value === option.value"
                :disabled="isLevelOptionDisabled(option.value)"
                :title="
                  isLevelOptionDisabled(option.value)
                    ? `${option.label}（当前不可用：未就绪拟人模型）`
                    : `${option.label}：${option.description}`
                "
                @click="onSelectLevel(option.value)"
              >
                <span class="level-btn__name">{{ option.label }}</span>
                <span
                  v-if="isLevelOptionDisabled(option.value)"
                  class="level-btn__state"
                >
                  不可用
                </span>
              </button>
            </div>
            <p class="field__desc">{{ currentLevelOption.description }}</p>
            <p v-if="showHumanUnavailableHint" class="field__hint" role="status">
              拟人模型未就绪，当前仅「挑战」可用；入门、练习、进阶暂不可用。
            </p>
          </div>

          <!-- 对局核心操作 -->
          <div class="action-grid">
            <button
              type="button"
              class="btn btn--pass"
              :disabled="!ai.canPass.value"
              @click="onPass"
            >
              停一手
            </button>
            <button
              type="button"
              class="btn"
              :disabled="!ai.canUndo.value"
              @click="onUndo"
            >
              悔棋
            </button>
            <button
              type="button"
              class="btn btn--danger"
              :disabled="!ai.canResign.value"
              @click="requestResign"
            >
              认输
            </button>
            <button
              type="button"
              class="btn"
              :disabled="!ai.canRestart.value"
              @click="requestRestart()"
            >
              重新开局
            </button>
          </div>

          <!-- 二次确认区 -->
          <div v-if="pendingConfirm" class="confirm">
            <p class="confirm__text" role="alert">
              <template v-if="pendingConfirm.kind === 'resign'">
                确认中盘认输？本局将立即结束，无法悔棋恢复。
              </template>
              <template v-else-if="pendingConfirm.nextColor !== ai.playerColor.value">
                切换为「{{ pendingConfirm.nextColor === 'black' ? '我执黑先' : '我执白后' }}」并重新开局？当前进度将被清空。
              </template>
              <template v-else-if="pendingConfirm.nextLevel !== ai.level.value">
                切换为「{{ getAiLevelOption(pendingConfirm.nextLevel).label }}」档位并重新开局？当前进度将被清空。
              </template>
              <template v-else>
                重新开始一盘新对局？当前 {{ ai.actionCount.value }} 手进度将被清空。
              </template>
            </p>
            <div class="confirm__actions">
              <button
                ref="confirmPrimaryRef"
                type="button"
                class="btn btn--danger-solid"
                @click="applyConfirm"
              >
                {{ pendingConfirm.kind === 'resign' ? '确认认输' : '确认重开' }}
              </button>
              <button type="button" class="btn" @click="cancelConfirm">取消</button>
            </div>
          </div>

          <dl class="metrics">
            <div class="metrics__item">
              <dt class="metrics__label">最近一步</dt>
              <dd class="metrics__value">{{ recentActionText }}</dd>
            </div>
            <div class="metrics__item">
              <dt class="metrics__label">提子 黑/白</dt>
              <dd class="metrics__value">
                {{ ai.captures.value.black }} / {{ ai.captures.value.white }}
              </dd>
            </div>
            <div class="metrics__item">
              <dt class="metrics__label">连续停着</dt>
              <dd
                class="metrics__value"
                :class="{ 'metrics__value--warn': ai.consecutivePasses.value > 0 }"
              >
                {{ ai.consecutivePasses.value }} / 2
              </dd>
            </div>
          </dl>
        </section>

        <!-- 2. 中国数子面板（复用原组件；认输后不展示） -->
        <section
          v-if="ai.phase.value !== 'resigned'"
          class="card"
          aria-labelledby="ai-score-heading"
        >
          <h2 id="ai-score-heading" class="visually-hidden">中国数子</h2>
          <AreaScorePanel
            :phase="ai.rulePhase.value"
            :score="ai.score.value"
            :estimate="ai.estimate.value"
            :dead-count="ai.deadCount.value"
            :captures="ai.captures.value"
            @confirm="onConfirmScore"
            @reopen="onReopenScore"
          />
        </section>

        <!-- 3. 势力示意面板（与 AI 无关的本地几何示意） -->
        <section class="card" aria-labelledby="ai-balance-heading">
          <h2 id="ai-balance-heading" class="visually-hidden">双方势力示意</h2>
          <ForceBalancePanel
            :summary="forceSummary"
            :layer-hidden="displayMode === 'hidden'"
            :changed-points="changedPointsCount"
          />
        </section>

        <p class="ai-footnote">
          本地同源 KataGo 应手 · 势力层仅为几何示意 · 刷新页面不保留当前棋局
        </p>
      </aside>
    </main>
  </div>
</template>

<style scoped>
.ai-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}

.ai-topbar {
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

.ai-topbar__left {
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

.ai-topbar__title-wrap {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.ai-topbar__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.ai-topbar__sub {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
}

.ai-disclaimer-pill {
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

.ai-disclaimer-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  flex: none;
}

.ai-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 368px;
  gap: 18px;
  align-items: start;
  flex: 1 1 0;
  min-height: 0;
}

.ai-stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.ai-stage__board {
  min-width: 0;
}

.ai-dock {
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

.ai-dock__group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.turn-pill {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  min-height: 34px;
  padding: 4px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-pill--thinking {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
}

.turn-pill--thinking .turn-pill__label {
  color: var(--color-info-text);
}

.turn-pill--warning {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
}

.turn-pill--error {
  border-color: var(--color-danger-border);
  background: var(--color-danger-soft);
}

.turn-pill--error .turn-pill__label {
  color: var(--color-danger-strong);
}

.turn-pill--done {
  border-color: var(--color-border-strong);
  background: var(--color-surface-elevated);
}

.turn-pill--done .turn-pill__label {
  color: var(--color-text);
}

.turn-pill__label {
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 650;
}

.turn-pill__count {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.spinner {
  flex: none;
  width: 13px;
  height: 13px;
  border: 2px solid rgb(158 230 220 / 28%);
  border-top-color: var(--color-info);
  border-radius: 50%;
  animation: ai-spin 0.85s linear infinite;
}

@keyframes ai-spin {
  to {
    transform: rotate(360deg);
  }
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

.dock-btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.dock-btn--pass:hover:not(:disabled) {
  border-color: var(--color-info);
  background: var(--color-info-soft);
  color: var(--color-text);
}

.dock-btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.dock-btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}

.ai-notice {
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

.ai-notice--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.ai-notice__close {
  flex: none;
  min-width: 26px;
  min-height: 26px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.ai-inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.card {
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
  font-size: 11.5px;
  font-weight: 600;
}

.status-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--color-accent-border);
  border-left: 3.5px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.status-box--thinking {
  border-color: var(--color-info-border);
  border-left-color: var(--color-info);
  background: var(--color-info-soft);
}

.status-box--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
}

.status-box--done {
  border-color: var(--color-border-strong);
  border-left-color: var(--color-text-secondary);
  background: var(--color-surface-elevated);
}

.status-box__head {
  display: flex;
  gap: 7px;
  align-items: center;
}

.status-box__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
}

.status-box--error .status-box__title {
  color: var(--color-danger-strong);
}

.status-box--thinking .status-box__title {
  color: var(--color-info-text);
}

.status-box__detail {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.48;
}

.status-box__actions {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field__head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
}

.field__label {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.field__meta {
  color: var(--color-text-faint);
  font-size: 11px;
  font-weight: 500;
}

.field__desc {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.45;
}

.field__hint {
  padding: 6px 9px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 11.5px;
  line-height: 1.45;
}

.level-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.level-btn {
  display: flex;
  flex-direction: column;
  gap: 1px;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 5px 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.level-btn:hover:not(:disabled):not(.level-btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.level-btn--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.level-btn:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.52;
}

.level-btn__name {
  line-height: 1.25;
}

.level-btn__state {
  font-size: 10px;
  font-weight: 500;
  line-height: 1.1;
  color: var(--color-text-faint);
}

.seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.seg--full {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.seg__btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 32px;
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
  width: 12px;
  height: 12px;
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

.action-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.btn {
  min-height: 38px;
  padding: 7px 10px;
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

.btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.btn--pass:hover:not(:disabled) {
  border-color: var(--color-info);
  background: var(--color-info-soft);
  color: var(--color-text);
}

.btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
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
}

.confirm__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metrics {
  display: grid;
  grid-template-columns: 1.3fr 1fr 0.9fr;
  gap: 6px;
}

.metrics__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
}

.metrics__label {
  color: var(--color-text-faint);
  font-size: 11px;
}

.metrics__value {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metrics__value--warn {
  color: var(--color-accent-strong);
}

.ai-footnote {
  padding: 2px 4px;
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.5;
  text-align: center;
}

@media (max-width: 960px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

@media (max-width: 720px) {
  .ai-topbar {
    gap: 8px 12px;
    padding: 9px 12px;
  }

  .back-btn {
    min-height: 44px;
    padding: 8px 12px;
  }

  .ai-disclaimer-pill {
    display: none;
  }
}

@media (max-width: 560px) {
  .ai-dock {
    padding: 8px;
    gap: 8px;
  }

  .ai-dock__group {
    width: 100%;
    justify-content: space-between;
  }

  .dock-btn,
  .seg__btn,
  .level-btn {
    min-height: 40px;
  }
}

@media (min-width: 961px) and (max-height: 619px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (min-width: 961px) and (min-height: 620px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr) minmax(344px, 392px);
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }

  .ai-stage {
    min-height: 0;
  }

  .ai-stage__board {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 0;
    min-height: 0;
  }

  .ai-stage__board > :first-child {
    grid-row: 1;
    grid-column: 1;
    min-width: 0;
    min-height: 0;
  }

  .ai-inspector {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--color-border-strong) transparent;
  }
}
</style>
