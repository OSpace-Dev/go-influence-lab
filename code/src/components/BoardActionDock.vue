<script setup lang="ts">
/**
 * 棋盘上方快捷操控条（Action Dock）：将最高频的「选子/轮次、撤销、比较两个落点、势力视图、手数」
 * 直接贴近棋盘主视区，减少桌面端在棋盘与右侧栏之间的往返移动，也提升移动端单手可达性。
 */

import { computed } from 'vue';

import type { Color } from '../domain/board';
import type { DisplayMode } from '../ui/presentation';
import type { RulePhase } from '../ui/rulePresentation';

const props = defineProps<{
  mode: 'free' | 'alternate' | 'rule';
  currentColor: Color;
  displayMode: DisplayMode;
  showNumbers: boolean;
  canUndo: boolean;
  canPass: boolean;
  isComparing: boolean;
  activeSlot: 'a' | 'b';
  rulePhase: RulePhase;
  moveCount: number;
}>();

const emit = defineEmits<{
  changeColor: [color: Color];
  changeDisplay: [mode: DisplayMode];
  toggleNumbers: [];
  undo: [];
  pass: [];
  toggleCompare: [];
  selectSlot: [slot: 'a' | 'b'];
}>();

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const isFree = computed(() => props.mode === 'free');
const isRule = computed(() => props.mode === 'rule');

const turnText = computed(() => {
  if (isRule.value && props.rulePhase === 'finished') {
    return '标死中';
  }
  if (isRule.value && props.rulePhase === 'confirmed') {
    return '已确认';
  }
  return props.currentColor === 'black' ? '轮到黑' : '轮到白';
});

const undoLabel = computed(() => (props.isComparing ? '清除本槽' : '撤销'));
</script>

<template>
  <div class="dock" role="toolbar" aria-label="棋盘快捷操作">
    <!-- 左段：执子/轮次 或 A/B 对比切槽 -->
    <div class="dock__group dock__group--primary">
      <template v-if="isComparing">
        <span class="dock__tag dock__tag--compare">比较中</span>
        <div class="seg" role="group" aria-label="快速切换 A/B 候选">
          <button
            type="button"
            class="seg__btn"
            :class="{ 'seg__btn--active': activeSlot === 'a' }"
            :aria-pressed="activeSlot === 'a'"
            @click="emit('selectSlot', 'a')"
          >
            方案 A
          </button>
          <button
            type="button"
            class="seg__btn"
            :class="{ 'seg__btn--active': activeSlot === 'b' }"
            :aria-pressed="activeSlot === 'b'"
            @click="emit('selectSlot', 'b')"
          >
            方案 B
          </button>
        </div>
      </template>

      <template v-else-if="isFree">
        <div class="seg" role="group" aria-label="落子颜色">
          <button
            type="button"
            class="seg__btn"
            :class="{ 'seg__btn--active': currentColor === 'black' }"
            :aria-pressed="currentColor === 'black'"
            title="切换黑子 (X)"
            @click="emit('changeColor', 'black')"
          >
            <span class="stone-dot stone-dot--black" aria-hidden="true"></span>
            执黑
          </button>
          <button
            type="button"
            class="seg__btn"
            :class="{ 'seg__btn--active': currentColor === 'white' }"
            :aria-pressed="currentColor === 'white'"
            title="切换白子 (X)"
            @click="emit('changeColor', 'white')"
          >
            <span class="stone-dot stone-dot--white" aria-hidden="true"></span>
            执白
          </button>
        </div>
      </template>

      <template v-else>
        <div class="turn-pill">
          <span
            v-if="!isRule || rulePhase === 'playing'"
            class="stone-dot"
            :class="`stone-dot--${currentColor}`"
            aria-hidden="true"
          ></span>
          <span class="turn-pill__label">{{ turnText }}</span>
          <span class="turn-pill__count">{{ moveCount }}手</span>
        </div>
      </template>

      <button
        type="button"
        class="dock__btn"
        :disabled="!canUndo"
        title="撤销一手 (右键 / Z)"
        @click="emit('undo')"
      >
        <svg class="dock__icon" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M5.2 4.2 2.4 7l2.8 2.8M3 7h6.4a3.6 3.6 0 1 1 0 7.2H7.2"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>{{ undoLabel }}</span>
      </button>

      <button
        v-if="isRule"
        type="button"
        class="dock__btn dock__btn--pass"
        :disabled="!canPass"
        title="停一手（双方连续停着进入数子）"
        @click="emit('pass')"
      >
        停一手
      </button>

      <button
        v-else
        type="button"
        class="dock__btn"
        :class="{ 'dock__btn--active': isComparing }"
        :aria-pressed="isComparing"
        title="锁定当前局面，比较同色的两个候选落点 (C 键)"
        @click="emit('toggleCompare')"
      >
        {{ isComparing ? '退出比较' : '🔀 比较两个落点' }}
      </button>
    </div>

    <!-- 右段：势力图层与手数快捷切换 -->
    <div class="dock__group dock__group--view">
      <div class="seg" role="group" aria-label="势力视图">
        <button
          v-for="option in DISPLAY_OPTIONS"
          :key="option.value"
          type="button"
          class="seg__btn seg__btn--compact"
          :class="{ 'seg__btn--active': displayMode === option.value }"
          :aria-pressed="displayMode === option.value"
          title="切换势力显示层 (V)"
          @click="emit('changeDisplay', option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <button
        type="button"
        class="dock__btn"
        :class="{ 'dock__btn--active': showNumbers }"
        role="switch"
        :aria-checked="showNumbers"
        title="显示或隐藏棋子手数 (N)"
        @click="emit('toggleNumbers')"
      >
        手数
      </button>
    </div>
  </div>
</template>

<style scoped>
.dock {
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

.dock__group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.dock__tag {
  padding: 3px 8px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-pill);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11.5px;
  font-weight: 650;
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

.seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.seg__btn {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.seg__btn--compact {
  padding: 4px 9px;
  font-size: 12px;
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

.dock__btn {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 5px 10px;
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

.dock__btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.dock__btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.dock__btn--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.dock__btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.dock__btn--pass:hover:not(:disabled) {
  border-color: var(--color-info);
  background: var(--color-info-soft);
  color: var(--color-text);
}

.dock__icon {
  width: 14px;
  height: 14px;
  flex: none;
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

/*
 * 桌面一屏工作区（与 `App.vue` / `useFitViewport` 同一阈值）：操控条直接换掉棋盘高度，
 * 所以只收紧内边距与最小高度，不减少任何按钮，也不改图标尺寸。
 */
@media (min-width: 961px) and (min-height: 620px) {
  .dock {
    gap: 6px 10px;
    padding: 3px 8px;
  }

  .dock__tag {
    padding: 2px 7px;
  }

  .turn-pill {
    min-height: 28px;
    padding: 2px 9px;
  }

  .seg {
    padding: 1px;
  }

  .seg__btn {
    min-height: 26px;
    padding: 3px 9px;
  }

  .dock__btn {
    min-height: 28px;
    padding: 3px 9px;
  }
}

@media (max-width: 600px) {
  .dock {
    padding: 8px;
    gap: 8px;
  }

  .dock__group {
    width: 100%;
    justify-content: space-between;
  }

  .seg__btn,
  .dock__btn {
    min-height: 38px;
  }
}
</style>
