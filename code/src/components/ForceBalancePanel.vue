<script setup lang="ts">
/**
 * 双方势力面板：常驻侧栏的势力汇总读数，与棋盘上的菱形标记同源。
 *
 * 关键约束：
 * - 只读地呈现 `summarizeInfluence` 的结果，不写任何会话状态；三个模式共用同一面板。
 * - 常驻展示（默认展开），可本地收起；收起状态只影响本面板，不影响盘面或显示设置。
 * - 文案必须守住「示意非地盘」：不给胜负，不使用「领先/胜率」等词。
 */

import { computed, shallowRef } from 'vue';

import { influenceBarLabel, sideSummaryText, type InfluenceSummary } from '../ui/influenceSummary';

const props = defineProps<{
  summary: InfluenceSummary;
  /** 棋盘上的势力层是否被「隐藏」；隐藏时读数仍按同一模型计算，需要说明。 */
  layerHidden: boolean;
}>();

/** 收起状态：默认展开，让双方势力始终可见。 */
const collapsed = shallowRef(false);

const rows = computed(() => [
  {
    key: 'black' as const,
    label: '黑',
    description: sideSummaryText(props.summary.black),
    percent: Math.round(props.summary.black.share * 100),
  },
  {
    key: 'white' as const,
    label: '白',
    description: sideSummaryText(props.summary.white),
    percent: Math.round(props.summary.white.share * 100),
  },
]);

/** 条形宽度：按整数百分比给宽度，避免出现 0.4% 这种看不见的细线。 */
const barSegments = computed(() => {
  const black = Math.round(props.summary.black.share * 100);
  const white = 100 - black;
  if (!props.summary.hasInfluence) {
    return [];
  }
  return [
    { key: 'black' as const, width: `${black}%` },
    { key: 'white' as const, width: `${white}%` },
  ];
});

const barLabel = computed(() => influenceBarLabel(props.summary));

const metaText = computed(() =>
  props.summary.hasInfluence
    ? `${props.summary.markedPoints} 个空点有势力标记（双方接近 ${props.summary.neutralPoints} 个）· 盘上 ${props.summary.stones} 子`
    : `盘上 ${props.summary.stones} 子，暂无势力标记`,
);

const emptyText = computed(() =>
  props.summary.stones === 0
    ? '空盘：落子后这里显示双方势力示意。'
    : '周围空点都没有明显偏向，暂时不显示势力。',
);
</script>

<template>
  <section class="balance" aria-labelledby="balance-heading">
    <div class="balance__head">
      <h2 id="balance-heading" class="balance__title">双方势力</h2>
      <button
        type="button"
        class="balance__toggle"
        :aria-expanded="!collapsed"
        aria-controls="balance-body"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? '展开' : '收起' }}
      </button>
    </div>

    <div v-show="!collapsed" id="balance-body" class="balance__body">
      <div v-if="barSegments.length > 0" class="balance__bar" role="img" :aria-label="barLabel">
        <span
          v-for="segment in barSegments"
          :key="segment.key"
          class="balance__bar-segment"
          :class="`balance__bar-segment--${segment.key}`"
          :style="{ width: segment.width }"
        ></span>
      </div>

      <dl v-if="barSegments.length > 0" class="balance__rows">
        <div v-for="row in rows" :key="row.key" class="balance__row">
          <dt class="balance__label">
            <span class="balance__dot" :class="`balance__dot--${row.key}`" aria-hidden="true"></span>
            {{ row.label }}
          </dt>
          <dd class="balance__value">
            <span class="balance__share">{{ row.percent }}%</span>
            <span class="balance__detail">{{ row.description }}</span>
          </dd>
        </div>
      </dl>

      <p v-else class="balance__empty">{{ emptyText }}</p>

      <p class="balance__meta">{{ metaText }}</p>
      <p v-if="layerHidden" class="balance__note">
        棋盘上的势力层已隐藏，这张读数仍按同一模型计算。
      </p>
      <p class="balance__note">
        示意占比按固定尺度累计、不判断死活与地盘，也不是胜率或胜负。
      </p>
    </div>
  </section>
</template>

<style scoped>
.balance {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.balance__head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
}

.balance__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.balance__toggle {
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12.5px;
  cursor: pointer;
}

.balance__toggle:hover {
  border-color: var(--color-accent);
  color: var(--color-accent-strong);
}

.balance__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 双色条：只表示双方累计权重的比例，不表示地盘面积。 */
.balance__bar {
  display: flex;
  width: 100%;
  height: 10px;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 999px;
  background: var(--color-surface-muted);
}

.balance__bar-segment--black {
  background: var(--color-influence-black);
}

.balance__bar-segment--white {
  background: var(--color-influence-white);
}

.balance__rows {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
}

.balance__row {
  display: flex;
  gap: 10px;
  justify-content: space-between;
  align-items: baseline;
}

.balance__label {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--color-text-faint);
  font-size: 12.5px;
}

.balance__dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.balance__dot--black {
  background: var(--color-influence-black);
}

.balance__dot--white {
  border: 1.5px solid var(--color-influence-white);
}

.balance__value {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin: 0;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.balance__share {
  min-width: 3em;
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
}

.balance__detail {
  color: var(--color-text-muted);
  font-size: 12.5px;
}

.balance__empty,
.balance__meta,
.balance__note {
  color: var(--color-text-faint);
  font-size: 12.5px;
  line-height: 1.5;
}

.balance__empty {
  color: var(--color-text-muted);
}
</style>
