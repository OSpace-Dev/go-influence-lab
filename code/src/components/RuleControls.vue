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
  gap: 8px;
}

.rule__note {
  color: var(--color-text-muted);
  font-size: 12.5px;
  line-height: 1.5;
}

.turn-badge {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 10px;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-badge__dot {
  flex: none;
  width: 16px;
  height: 16px;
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
}

/* 三个操作并排；侧栏更窄时自然换行，仍有足够的点击高度。 */
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.actions .button {
  flex: 1 1 6.5em;
  min-height: 40px;
}

.button {
  padding: 8px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13.5px;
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
  padding: 10px 12px;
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

.confirm__actions .button {
  flex: 1;
}

.stats {
  color: var(--color-text-faint);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
</style>
