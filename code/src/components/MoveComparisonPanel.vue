<script setup lang="ts">
/**
 * A/B 试下控制面板：取代活跃期的试摆操作（选色/撤销/清盘不在这里）。
 *
 * 只呈现比较状态并向上抛意图：槽位切换、清除当前槽、退出比较。
 * 原盘锁定、候选落点与变化计算都在 `useMoveComparison`；势力视图仍在
 * 「棋盘显示」区切换，避免同一件事出现两套开关。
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

/** 一行锁定读数：第几手、什么颜色，比「已锁定」更有用。 */
const lockText = computed(() =>
  `原盘 ${props.moveCount} 手 · 试第 ${props.candidateNumber} 手${colorLabel.value}`,
);

const canClear = computed(() =>
  props.activeSlot === 'a' ? props.slotA !== null : props.slotB !== null,
);

const slots = computed(() => [
  {
    key: 'a' as const,
    label: 'A',
    coordinate: slotLabel(props.slotA),
    active: props.activeSlot === 'a',
  },
  {
    key: 'b' as const,
    label: 'B',
    coordinate: slotLabel(props.slotB),
    active: props.activeSlot === 'b',
  },
]);

/**
 * 入口按钮被替换成面板后焦点会落到 body：挂载时把焦点交给当前试法，
 * 键盘用户可直接 Enter 选槽，再回棋盘用方向键。
 * v-for 里的字符串 ref 会得到数组，所以用函数 ref 只拿当前激活的那个。
 */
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
      <p class="compare__title">
        A/B 试下
        <span class="compare__hint">{{ COMPARISON_HINT }}</span>
      </p>
      <button type="button" class="compare__exit" @click="emit('exit')">回到原盘</button>
    </div>

    <div class="compare__lock">
      <span class="stone-dot" :class="`stone-dot--${lockColor ?? 'black'}`" aria-hidden="true"></span>
      <span class="compare__lock-text">{{ lockText }}</span>
    </div>

    <div class="compare__slots" role="group" aria-label="选择试下方案">
      <button
        v-for="slot in slots"
        :key="slot.key"
        :ref="(element) => bindSlotButton(element, slot.active)"
        type="button"
        class="compare__slot"
        :class="{ 'compare__slot--active': slot.active }"
        :aria-pressed="slot.active"
        :aria-label="`试法 ${slot.label}，${slot.coordinate}`"
        @click="emit('select', slot.key)"
      >
        <span class="compare__slot-name">{{ slot.label }}</span>
        <span class="compare__slot-coordinate">{{ slot.coordinate }}</span>
      </button>
    </div>

    <div class="compare__actions">
      <button type="button" class="compare__clear" :disabled="!canClear" @click="emit('clear')">
        清除本手
      </button>
    </div>

    <p class="compare__note">点空点放置或替换本手候选，右键清除本手；方框表示相对原盘的变化。</p>
  </div>
</template>

<style scoped>
.compare {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.compare__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.compare__title {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.compare__hint {
  color: var(--color-text-faint);
  font-size: 12px;
  font-weight: 500;
}

.compare__exit {
  flex: none;
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-xs);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.compare__exit:hover {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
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
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.compare__slots {
  display: flex;
  gap: 6px;
  padding: 3px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-surface-muted);
}

/* 槽位同时承载「选择」与「当前值」：坐标用等宽数字，未试时降调。 */
.compare__slot {
  display: flex;
  gap: 8px;
  flex: 1 1 0;
  align-items: baseline;
  justify-content: center;
  min-height: 40px;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}

.compare__slot:hover:not(.compare__slot--active) {
  background: rgb(255 255 255 / 55%);
  color: var(--color-text);
}

.compare__slot--active {
  border-color: var(--color-accent-border);
  background: var(--color-surface-elevated);
  box-shadow: var(--shadow-control);
}

.compare__slot-name {
  font-size: 13px;
  font-weight: 650;
}

.compare__slot--active .compare__slot-name {
  color: var(--color-accent-strong);
}

.compare__slot-coordinate {
  color: var(--color-text-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.compare__slot--active .compare__slot-coordinate {
  color: var(--color-accent-strong);
  font-weight: 650;
}

.compare__actions {
  display: flex;
}

.compare__clear {
  flex: 1;
  min-height: 36px;
  padding: 6px 12px;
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

.compare__clear:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.compare__clear:disabled {
  background: var(--color-surface-muted);
  border-color: var(--color-line);
  color: var(--color-text-faint);
  box-shadow: none;
  cursor: not-allowed;
  opacity: 0.65;
}

.compare__note {
  color: var(--color-text-faint);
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
  background: radial-gradient(circle at 34% 30%, #4d565b 0%, #23282c 52%, #111518 100%);
  border: 1px solid #0b0e10;
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 28%);
}

.stone-dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f5efe2 58%, #dcd3c1 100%);
  border: 1px solid var(--color-stone-white-edge);
  box-shadow: 0 1px 1.5px rgb(15 12 9 / 14%);
}
</style>