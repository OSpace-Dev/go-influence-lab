<script setup lang="ts">
/**
 * 规则对局的控制区：阶段步骤条、轮到谁、停一手/撤销/清盘与精炼统计。
 *
 * 只负责规则对局的流程控制与读数；数子明细和确认由 `AreaScorePanel` 负责。
 */

import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import type { Color } from '../domain/board';
import { actionLabel, ruleStatsText, turnText, type RulePhase } from '../ui/rulePresentation';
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

const turnLabel = computed(() => {
  if (props.phase === 'confirmed') {
    return '计分已确认';
  }
  if (props.phase === 'finished') {
    return '数子阶段 · 标死中';
  }
  return turnText(props.nextColor);
});

const phaseSteps = computed(() => [
  { id: 'playing', label: '1. 对局落子', active: props.phase === 'playing', done: props.phase !== 'playing' },
  { id: 'finished', label: '2. 标死核对', active: props.phase === 'finished', done: props.phase === 'confirmed' },
  { id: 'confirmed', label: '3. 确认数子', active: props.phase === 'confirmed', done: false },
]);

const recentActionText = computed(() => actionLabel(props.lastAction));

const statsSrText = computed(() =>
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
    <!-- 三段式流程提示：让新手一眼理解「对局 -> 连续停着标死 -> 确认数子」 -->
    <ol class="stepper" aria-label="规则对局阶段">
      <li
        v-for="step in phaseSteps"
        :key="step.id"
        class="stepper__item"
        :class="{
          'stepper__item--active': step.active,
          'stepper__item--done': step.done,
        }"
        :aria-current="step.active ? 'step' : undefined"
      >
        {{ step.label }}
      </li>
    </ol>

    <div class="turn-banner" :class="{ 'turn-banner--scoring': isScoring }">
      <span
        v-if="isPlaying"
        class="turn-banner__dot"
        :class="`turn-banner__dot--${nextColor}`"
        aria-hidden="true"
      ></span>
      <span class="turn-banner__text">{{ turnLabel }}</span>
      <span class="turn-banner__meta">第 {{ actionCount }} 手</span>
    </div>

    <div class="actions">
      <button type="button" class="btn btn--pass" :disabled="!canPass" @click="emit('pass')">
        停一手
      </button>
      <button type="button" class="btn" :disabled="!canUndo" @click="emit('undo')">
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

    <div v-if="confirmingClear" class="confirm">
      <p class="confirm__text" role="alert">
        清空规则对局全部 {{ actionCount }} 手？这一步不能撤销。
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

    <dl class="metrics" :aria-label="statsSrText">
      <div class="metrics__item">
        <dt class="metrics__label">最近一步</dt>
        <dd class="metrics__value">{{ recentActionText }}</dd>
      </div>
      <div class="metrics__item">
        <dt class="metrics__label">提子 黑/白</dt>
        <dd class="metrics__value">{{ captures.black }} / {{ captures.white }}</dd>
      </div>
      <div class="metrics__item">
        <dt class="metrics__label">连续停着</dt>
        <dd class="metrics__value" :class="{ 'metrics__value--warn': consecutivePasses > 0 }">
          {{ consecutivePasses }} / 2
        </dd>
      </div>
    </dl>

    <p v-if="isScoring" class="rule__note">
      数子阶段不可再落子或停着；如需继续对局，点「撤销一手」即可退回。
    </p>
  </div>
</template>

<style scoped>
.rule {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stepper {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.stepper__item {
  padding: 5px 4px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  font-size: 11px;
  font-weight: 550;
  text-align: center;
  white-space: nowrap;
}

.stepper__item--done {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.stepper__item--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.turn-banner {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 9px 11px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-banner--scoring {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
}

.turn-banner__dot {
  flex: none;
  width: 15px;
  height: 15px;
  border-radius: 50%;
}

.turn-banner__dot--black {
  background: radial-gradient(circle at 34% 30%, #5c666d 0%, #24292e 54%, #101418 100%);
  border: 1px solid #090c0f;
}

.turn-banner__dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f2ece0 62%, #cfc5b4 100%);
  border: 1px solid #8c8374;
}

.turn-banner__text {
  color: var(--color-accent-strong);
  font-size: 14px;
  font-weight: 650;
}

.turn-banner--scoring .turn-banner__text {
  color: var(--color-info-text);
}

.turn-banner__meta {
  margin-left: auto;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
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
  opacity: 0.6;
}

.btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.btn--pass:hover:not(:disabled) {
  background: var(--color-info-soft);
  border-color: var(--color-info);
  color: var(--color-text);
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

.rule__note {
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.48;
}
</style>
