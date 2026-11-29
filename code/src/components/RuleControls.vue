<script setup lang="ts">
/**
 * 规则对局的控制区：轮到谁、停一手/撤销/清盘的入口与局面读数。
 *
 * 只负责规则对局的按钮与读数；数子明细和确认由 `AreaScorePanel` 负责，
 * 棋盘与右键撤销由父级统一派发，避免两处各写一份守卫。
 */

import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import type { Color } from '../domain/board';
import { ruleStatsText, turnText, type RulePhase } from '../ui/rulePresentation';
import type { RuleAction } from '../domain/rules';

const props = defineProps<{
  nextColor: Color;
  actionCount: number;
  consecutivePasses: number;
  captures: Readonly<Record<Color, number>>;
  phase: RulePhase;
  lastAction: RuleAction | null;
  canUndo: boolean;
  canPass: boolean;
  canClear: boolean;
}>();

const emit = defineEmits<{
  pass: [];
  undo: [];
  clear: [];
}>();

const confirmingClear = shallowRef(false);
const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

const isPlaying = computed(() => props.phase === 'playing');
const isScoring = computed(() => props.phase !== 'playing');

const turnLabel = computed(() => (isPlaying.value ? turnText(props.nextColor) : '已进入数子'));

/** 手数、最近一步、提子与连续停着压成一行，不再占一张多行读数表。 */
const statsText = computed(() =>
  ruleStatsText({
    actionCount: props.actionCount,
    lastAction: props.lastAction,
    captures: props.captures,
    consecutivePasses: props.consecutivePasses,
  }),
);

function requestClear(): void {
  if (!props.canClear) {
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
  if (!props.canClear) {
    return;
  }
  emit('clear');
}

// 对局被清空/撤销后确认条不应残留。
watch(
  () => props.canClear,
  (value) => {
    if (!value) {
      confirmingClear.value = false;
    }
  },
);
</script>

<template>
  <div class="rule">
    <p class="turn-badge">
      <span class="turn-badge__dot" :class="`turn-badge__dot--${nextColor}`" aria-hidden="true"></span>
      <span class="turn-badge__text">{{ turnLabel }}</span>
    </p>

    <div class="actions">
      <button type="button" class="button" :disabled="!canPass" @click="emit('pass')">
        停一手
      </button>
      <button type="button" class="button" :disabled="!canUndo" @click="emit('undo')">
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
        清空规则对局全部 {{ actionCount }} 手？这一步不能撤销。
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

    <p class="stats">{{ statsText }}</p>

    <p v-if="isScoring" class="rule__note">数子阶段不能再落子或停着：撤销上一手即可继续对局。</p>
  </div>
</template>

<style scoped>
/*
 * 规则控件只负责「轮到谁 + 停一手/撤销/清盘 + 一行读数」；
 * 标题、模式与板面说明由父级面板给出，这里不再重复。
 */
.rule {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.rule__note {
  padding: 7px 10px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-xs);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.48;
}

.turn-badge {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 11px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-badge__dot {
  flex: none;
  width: 15px;
  height: 15px;
  border-radius: 50%;
}

.turn-badge__dot--black {
  background: radial-gradient(circle at 34% 30%, #4d565b 0%, #23282c 52%, #111518 100%);
  border: 1px solid #0b0e10;
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 28%);
}

.turn-badge__dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f5efe2 58%, #dcd3c1 100%);
  border: 1px solid var(--color-stone-white-edge);
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 14%);
}

.turn-badge__text {
  color: var(--color-accent-strong);
  font-size: 14.5px;
  font-weight: 650;
}

/* 三个操作并排；侧栏更窄时自然换行，仍有足够的点击高度。 */
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.actions .button {
  flex: 1 1 6em;
  min-height: 38px;
}

.button {
  padding: 7px 11px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13px;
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
  border-color: var(--color-line);
  color: var(--color-text-faint);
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
  line-height: 1.5;
}

.confirm__actions {
  display: flex;
  gap: 8px;
}

.confirm__actions .button {
  flex: 1;
}

.stats {
  color: var(--color-text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
</style>
