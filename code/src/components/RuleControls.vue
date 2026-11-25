<script setup lang="ts">
/**
 * 规则对局的控制区：轮到谁、停一手/撤销/清盘的入口与局面读数。
 *
 * 只负责规则对局的按钮与读数；数子明细和确认由 `AreaScorePanel` 负责，
 * 棋盘与右键撤销由父级统一派发，避免两处各写一份守卫。
 */

import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import type { Color } from '../domain/board';
import { actionLabel, turnText, type RulePhase } from '../ui/rulePresentation';
import type { RuleAction } from '../domain/rules';

const props = defineProps<{
  nextColor: Color;
  actionCount: number;
  consecutivePasses: number;
  captures: Readonly<Record<Color, number>>;
  phase: RulePhase;
  deadCount: number;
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
const lastActionText = computed(() => actionLabel(props.lastAction));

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
  <section class="rule" aria-labelledby="rule-heading">
    <h2 id="rule-heading" class="rule__title">规则对局</h2>
    <p class="rule__hint">
      空盘黑先，自动换色；按四邻提子，禁占点、禁自杀，简单劫只禁止立即回提（不判全局同形）。
      <strong>与试摆板各自独立摆盘。</strong>
    </p>

    <p class="turn-badge">
      <span class="turn-badge__dot" :class="`turn-badge__dot--${nextColor}`" aria-hidden="true"></span>
      <span class="turn-badge__text">{{ turnLabel }}</span>
    </p>

    <div class="actions actions--stacked">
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

    <dl class="status">
      <div class="status__row">
        <dt class="status__label">手数（含停着）</dt>
        <dd class="status__value">{{ actionCount }}</dd>
      </div>
      <div class="status__row">
        <dt class="status__label">最近一步</dt>
        <dd class="status__value">{{ lastActionText }}</dd>
      </div>
      <div class="status__row">
        <dt class="status__label">提子 黑 / 白</dt>
        <dd class="status__value">{{ captures.black }} / {{ captures.white }}</dd>
      </div>
      <div class="status__row">
        <dt class="status__label">连续停着</dt>
        <dd class="status__value">{{ consecutivePasses }}</dd>
      </div>
      <div v-if="isScoring" class="status__row">
        <dt class="status__label">已标死</dt>
        <dd class="status__value">{{ deadCount }} 子</dd>
      </div>
    </dl>

    <p v-if="isScoring" class="rule__note">
      数子阶段不能再落子或停着：撤销上一手即可继续对局。
    </p>
  </section>
</template>

<style scoped>
.rule {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rule__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.rule__hint {
  color: var(--color-text-faint);
  font-size: 12.5px;
  line-height: 1.5;
}

.rule__hint strong {
  color: var(--color-text-muted);
  font-weight: 600;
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
}

.actions {
  display: flex;
  gap: 8px;
}

.actions--stacked {
  flex-wrap: wrap;
}

.actions--stacked .button {
  flex: 1 1 8em;
  min-height: 44px;
}

.button {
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

.confirm__actions .button {
  flex: 1;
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
</style>