<script setup lang="ts">
/**
 * 比较两个落点面板：取代活跃期的试摆操作，允许快速比较同一局面、同一手颜色的两个候选落点。
 *
 * 只呈现比较状态并向上抛意图：槽位切换、清除当前槽、退出比较。
 */

import { computed, nextTick, onMounted, shallowRef } from 'vue';

import type { Color } from '../domain/board';
import { COMPARISON_HINT, slotLabel } from '../ui/comparisonPresentation';

const props = defineProps<{
  slotA: number | null;
  slotB: number | null;
  activeSlot: 'a' | 'b';
  lockColor: Color | null;
  moveCount: number;
  candidateNumber: number;
}>();

const emit = defineEmits<{
  select: [slot: 'a' | 'b'];
  clear: [];
  exit: [];
}>();

const colorLabel = computed(() => (props.lockColor === 'white' ? '白' : '黑'));

const lockText = computed(() =>
  `锁定原盘 ${props.moveCount} 手 · 试第 ${props.candidateNumber} 手${colorLabel.value}`,
);

const canClear = computed(() =>
  props.activeSlot === 'a' ? props.slotA !== null : props.slotB !== null,
);

const slots = computed(() => [
  {
    key: 'a' as const,
    label: '方案 A',
    shortKey: 'A',
    coordinate: slotLabel(props.slotA),
    filled: props.slotA !== null,
    active: props.activeSlot === 'a',
  },
  {
    key: 'b' as const,
    label: '方案 B',
    shortKey: 'B',
    coordinate: slotLabel(props.slotB),
    filled: props.slotB !== null,
    active: props.activeSlot === 'b',
  },
]);

const activeSlotButton = shallowRef<HTMLButtonElement | null>(null);

function bindSlotButton(element: unknown, active: boolean): void {
  if (active && element instanceof HTMLButtonElement) {
    activeSlotButton.value = element;
  }
}

onMounted(() => {
  void nextTick(() => activeSlotButton.value?.focus({ preventScroll: true }));
});
</script>

<template>
  <div class="compare">
    <div class="compare__head">
      <div class="compare__title-wrap">
        <span class="compare__badge">比较中</span>
        <p class="compare__title">比较两个落点</p>
      </div>
      <button type="button" class="compare__exit" @click="emit('exit')">
        回到原盘 <kbd>Esc</kbd>
      </button>
    </div>

    <div class="compare__lock">
      <span class="stone-dot" :class="`stone-dot--${lockColor ?? 'black'}`" aria-hidden="true"></span>
      <span class="compare__lock-text">{{ lockText }}</span>
    </div>

    <div class="compare__slots" role="group" aria-label="选择比较方案">
      <button
        v-for="slot in slots"
        :key="slot.key"
        :ref="(element) => bindSlotButton(element, slot.active)"
        type="button"
        class="compare__slot"
        :class="{
          'compare__slot--active': slot.active,
          'compare__slot--filled': slot.filled,
        }"
        :aria-pressed="slot.active"
        :aria-label="`方案 ${slot.shortKey}，${slot.coordinate}`"
        @click="emit('select', slot.key)"
      >
        <span class="compare__slot-top">
          <span class="compare__slot-name">{{ slot.label }}</span>
          <kbd>{{ slot.shortKey }}</kbd>
        </span>
        <span class="compare__slot-coordinate">{{ slot.coordinate }}</span>
      </button>
    </div>

    <div class="compare__actions">
      <button type="button" class="compare__clear" :disabled="!canClear" @click="emit('clear')">
        清除当前槽候选
      </button>
    </div>

    <p class="compare__note">
      {{ COMPARISON_HINT }}：点空点放置或替换候选，右键清除本槽；方框标出相对原盘的势力变化。
    </p>
  </div>
</template>

<style scoped>
.compare {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.compare__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.compare__title-wrap {
  display: flex;
  gap: 7px;
  align-items: center;
}

.compare__badge {
  padding: 2px 7px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-pill);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11px;
  font-weight: 650;
}

.compare__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
}

.compare__exit {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  flex: none;
  min-height: 30px;
  padding: 3px 9px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.compare__exit:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.compare__lock {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 11px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.compare__lock-text {
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.compare__slots {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.compare__slot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: stretch;
  min-height: 62px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-muted);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.compare__slot:hover:not(.compare__slot--active) {
  border-color: var(--color-border-strong);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
}

.compare__slot--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 1px var(--color-accent-border);
}

.compare__slot-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.compare__slot-name {
  font-size: 12px;
  font-weight: 600;
}

.compare__slot--active .compare__slot-name {
  color: var(--color-accent-strong);
}

.compare__slot-coordinate {
  color: var(--color-text-faint);
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.compare__slot--filled .compare__slot-coordinate {
  color: var(--color-text);
}

.compare__slot--active .compare__slot-coordinate {
  color: var(--color-accent-strong);
}

.compare__actions {
  display: flex;
}

.compare__clear {
  flex: 1;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.compare__clear:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.compare__clear:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.6;
}

.compare__note {
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.48;
}

.stone-dot {
  flex: none;
  width: 14px;
  height: 14px;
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
</style>
