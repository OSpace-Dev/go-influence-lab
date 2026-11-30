<script setup lang="ts">
/**
 * 导入棋谱的「试下」控制条：紧贴棋盘**上方**（回放工具栏之前）。
 *
 * 位置理由：棋盘的宽度自适应会把工具栏与这里顶进首屏，手机 390px 宽的
 * 初始视口也能一眼看到；放在棋盘下方会落到折叠线下，等于没有入口。
 *
 * 读数（常驻，不再重复在侧栏出现）：轮次、锚点手数与坐标、已试下手数。
 * 播报分工：每手的手数变化由回放工具栏的 `aria-live` 负责；
 * 这里只播报一次「刚进入试下」这件事件。
 * 动作优先级：
 * 1. 返回原谱：丢弃试下变化回到原谱同手——主要动作，最醒目；
 * 2. 撤销一手：高频且可逆，按钮更大、更容易点（棋盘右键同义）；
 * 3. 清空：次要动作，做成弱化按钮，避免与「撤销一手」混淆。
 *
 * 焦点约定：退出试下（返回原谱 / 清空后仍在试下）时，焦点不能丢到 body。
 * 这里把「返回原谱」按钮在退出后重新渲染为「从第 N 手试下」入口，
 * 所以模板上用同一个 DOM 节点承载两者位置，`focusEntry()` 始终有地方可去。
 */

import { computed, useTemplateRef } from 'vue';

import type { Color } from '../domain/board';
import { formatAnchorLabel, formatTrialEnterAnnouncement, formatTurnLabel } from '../ui/trialPresentation';

const props = defineProps<{
  /** 是否正处于试下（锚点已固定）。 */
  active: boolean;
  /** 锚点手数（0 = 开局）。 */
  anchorStep: number;
  /** 锚点那一手在原谱中的坐标与颜色；锚点为 0 或未试下时为 null。 */
  anchorCoordinate: string | null;
  anchorColor: Color | null;
  /** 已试下的手数。 */
  trialMoveCount: number;
  /** 未试下时的原谱当前手数，用于入口文案。 */
  step: number;
  /** 即将落下的一方。 */
  nextColor: Color;
  canStartTrial: boolean;
}>();

const emit = defineEmits<{
  start: [];
  undo: [];
  clear: [];
  returnToRecord: [];
}>();

const turnLabel = computed(() => formatTurnLabel(props.nextColor));

/** 入口按钮（未试下）与主行动（已试下）共用这个节点，退出时焦点恢复有地方可去。 */
const primaryRef = useTemplateRef<HTMLButtonElement>('primaryRef');

function focusEntry(): void {
  primaryRef.value?.focus({ preventScroll: false });
}

defineExpose({ focusEntry });

const anchorLabel = computed(() =>
  formatAnchorLabel({
    anchorStep: props.anchorStep,
    anchorColor: props.anchorColor,
    anchorCoordinate: props.anchorCoordinate,
  }),
);

/**
 * 只在「刚进入试下」时播报一次。
 * 不依赖 `nextColor` / `trialMoveCount`：那两项每手都会变，
 * 会让 live region 把同一句状态反复念一遍。
 */
const enterAnnouncement = computed(() =>
  formatTrialEnterAnnouncement({
    active: props.active,
    anchorStep: props.anchorStep,
    anchorColor: props.anchorColor,
    anchorCoordinate: props.anchorCoordinate,
  }),
);
</script>

<template>
  <section class="trial-bar" :class="{ 'trial-bar--active': active }" aria-label="试下控制">
    <div class="trial-bar__state">
      <span class="trial-bar__turn">
        <span class="trial-bar__dot" :class="`trial-bar__dot--${nextColor}`" aria-hidden="true"></span>
        {{ turnLabel }}
      </span>

      <template v-if="active">
        <span class="trial-bar__chip">{{ anchorLabel }}</span>
        <span class="trial-bar__chip trial-bar__chip--count">试下 {{ trialMoveCount }} 手</span>
      </template>
      <span v-else class="trial-bar__note">本地临时变化 · 不写回棋谱</span>

      <p class="visually-hidden" role="status">{{ enterAnnouncement }}</p>
    </div>

    <div class="trial-bar__actions">
      <!--
        主行动始终占据同一个 DOM 节点：试下时是「返回原谱」，否则是「从第 N 手试下」入口。
        这样退出试下后焦点可以稳稳回到入口，而不需要重新定位。
      -->
      <button
        ref="primaryRef"
        type="button"
        class="trial-btn trial-btn--primary"
        :disabled="!active && !canStartTrial"
        :title="
          active
            ? `丢弃全部试下变化，回到原谱第 ${anchorStep} 手`
            : `以第 ${step} 手为锚点试自己的下法，原谱记录不被修改`
        "
        @click="active ? emit('returnToRecord') : emit('start')"
      >
        {{ active ? '返回原谱' : `从第 ${step} 手试下` }}
      </button>

      <template v-if="active">
        <button
          type="button"
          class="trial-btn trial-btn--undo"
          :disabled="trialMoveCount === 0"
          title="撤销最近一手试下（右键棋盘同义）"
          @click="emit('undo')"
        >
          <svg class="trial-btn__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M5.2 4.2 2.4 7l2.8 2.8M3 7h6.4a3.6 3.6 0 1 1 0 7.2H7.2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          撤销一手
        </button>
        <button
          type="button"
          class="trial-btn trial-btn--ghost"
          :disabled="trialMoveCount === 0"
          title="清空全部试下手，仍停在锚点"
          @click="emit('clear')"
        >
          清空
        </button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.trial-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  /* 桌面矮屏时棋盘会压缩，但这条不能被挤掉：入口与关键动作必须永远完整 */
  flex: none;
  padding: 7px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

/* 试下是本地临时状态：用青玉左侧条标出，与「原谱」区分但不抢棋盘的视觉重心 */
.trial-bar--active {
  border-color: var(--color-info-border);
  border-left: 3px solid var(--color-info);
  background: var(--color-surface);
}

.trial-bar__state {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  align-items: center;
  min-width: 0;
}

.trial-bar__turn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 650;
  white-space: nowrap;
}

.trial-bar__dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
}

.trial-bar__dot--black {
  background: radial-gradient(circle at 34% 30%, #5c666d 0%, #24292e 54%, #101418 100%);
  border: 1px solid #090c0f;
}

.trial-bar__dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f2ece0 62%, #cfc5b4 100%);
  border: 1px solid #8c8374;
}

.trial-bar__chip {
  padding: 2px 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.trial-bar__chip--count {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-variant-numeric: tabular-nums;
}

.trial-bar__note {
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.4;
}

.trial-bar__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-left: auto;
}

.trial-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 7px 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.trial-btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.trial-btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

/* 返回原谱 / 试下入口：唯一的主行动，始终最醒目 */
.trial-btn--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.trial-btn--primary:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}

/* 撤销：高频可逆动作，比普通按钮更粗更强，但弱于主行动 */
.trial-btn--undo {
  color: var(--color-text);
}

/* 清空：次要动作，弱化成文字按钮 */
.trial-btn--ghost {
  padding: 7px 8px;
  border-color: transparent;
  background: transparent;
  color: var(--color-text-muted);
  font-weight: 550;
}

.trial-btn--ghost:hover:not(:disabled) {
  border-color: transparent;
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.trial-btn--ghost:disabled {
  border-color: transparent;
  background: transparent;
}

.trial-btn__icon {
  flex: none;
  width: 14px;
  height: 14px;
}

/* 手机：主行动独占一行、其余平分，全部满足 44px 触控高度且不横向溢出 */
@media (max-width: 560px) {
  .trial-bar {
    gap: 8px;
    padding: 8px;
  }

  .trial-bar__actions {
    width: 100%;
    margin-left: 0;
  }

  .trial-btn {
    min-height: 44px;
  }

  /* 主行动独占一整行，保证 390px 宽下也能一眼识别 */
  .trial-btn--primary {
    flex: 1 1 100%;
  }

  .trial-btn--undo {
    flex: 1 1 auto;
  }

  .trial-btn--ghost {
    flex: 0 0 auto;
  }
}
</style>
