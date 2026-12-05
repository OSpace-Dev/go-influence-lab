<script setup lang="ts">
/**
 * 双方势力面板：常驻侧栏的势力汇总读数，与棋盘上的菱形标记同源。
 *
 * 关键约束：
 * - 只读呈现 `summarizeInfluence` 结果，不写会话状态；三种模式与 A/B 试下共用。
 * - 默认展开，可本地收起；收起状态只影响本面板，不影响盘面或显示设置。
 * - 守住「示意非地盘/非胜率」声明，不使用「领先/胜率/胜负」等词。
 */

import { computed, onMounted, shallowRef } from 'vue';

import { influenceBarLabel, sideSummaryText, type InfluenceSummary } from '../ui/influenceSummary';

const props = defineProps<{
  summary: InfluenceSummary;
  /** 棋盘上的势力层是否被「隐藏」；隐藏时读数仍按同一模型计算。 */
  layerHidden: boolean;
  /** 相比上一手越过阈值的空点数量（来自 countChangedPoints），提供直接的因果反馈。 */
  changedPoints?: number;
}>();

const collapsed = shallowRef(false);

/** 从 localStorage 读取折叠状态，初始化后始终跟踪 */
onMounted(() => {
  const stored = localStorage.getItem('forceSummary.collapsed');
  if (stored === 'true') {
    collapsed.value = true;
  }
});

/** 状态变化时持久化 */
function toggleCollapsed(): void {
  collapsed.value = !collapsed.value;
  localStorage.setItem('forceSummary.collapsed', String(collapsed.value));
}

const blackPercent = computed(() => Math.round(props.summary.black.share * 100));
const whitePercent = computed(() => (props.summary.hasInfluence ? 100 - blackPercent.value : 0));

const rows = computed(() => [
  {
    key: 'black' as const,
    label: '黑方势力',
    stones: props.summary.black.stones,
    points: props.summary.black.points,
    percent: blackPercent.value,
    srText: sideSummaryText(props.summary.black),
  },
  {
    key: 'white' as const,
    label: '白方势力',
    stones: props.summary.white.stones,
    points: props.summary.white.points,
    percent: whitePercent.value,
    srText: sideSummaryText(props.summary.white),
  },
]);

const barSegments = computed(() => {
  if (!props.summary.hasInfluence) {
    return [];
  }
  return [
    { key: 'black' as const, width: `${blackPercent.value}%` },
    { key: 'white' as const, width: `${whitePercent.value}%` },
  ];
});

const barLabel = computed(() => influenceBarLabel(props.summary));

const collapsedDigest = computed(() => {
  if (!props.summary.hasInfluence) {
    return `${props.summary.stones} 子`;
  }
  return `黑 ${blackPercent.value}% · 白 ${whitePercent.value}%`;
});

const metaText = computed(() =>
  props.summary.hasInfluence
    ? `标记空点 ${props.summary.markedPoints}（双方接近 ${props.summary.neutralPoints}）· 盘上 ${props.summary.stones} 子`
    : `盘上 ${props.summary.stones} 子，暂无势力标记`,
);

const emptyText = computed(() =>
  props.summary.stones === 0
    ? '空盘待落子：点击任意星位或交叉点，即可实时观察势力扩散与变化。'
    : '当前周围空点暂无明显偏向，继续落子后显示势力示意。',
);
</script>

<template>
  <section class="balance" aria-labelledby="balance-heading">
    <div class="balance__head">
      <div class="balance__title-group">
        <h2 id="balance-heading" class="balance__title">双方势力</h2>
        <span v-if="collapsed" class="balance__digest">{{ collapsedDigest }}</span>
        <span
          v-else-if="(changedPoints ?? 0) > 0"
          class="balance__delta-chip"
          title="本手使这些空点的势力净值变化超过阈值"
        >
          本手影响 {{ changedPoints }} 点
        </span>
      </div>
      <button
        type="button"
        class="balance__toggle"
        :aria-expanded="!collapsed"
        aria-controls="balance-body"
        @click="toggleCollapsed"
      >
        {{ collapsed ? '展开' : '收起' }}
      </button>
    </div>

    <div
      id="balance-body"
      class="balance__body"
      :class="{ 'balance__body--collapsed': collapsed }"
    >
      <template v-if="barSegments.length > 0">
        <div class="balance__bar" role="img" :aria-label="barLabel">
          <span
            v-for="segment in barSegments"
            :key="segment.key"
            class="balance__bar-segment"
            :class="`balance__bar-segment--${segment.key}`"
            :style="{ width: segment.width }"
          ></span>
        </div>

        <dl class="balance__cards">
          <div
            v-for="row in rows"
            :key="row.key"
            class="balance__card"
            :class="`balance__card--${row.key}`"
          >
            <dt class="balance__card-head">
              <span class="balance__dot" :class="`balance__dot--${row.key}`" aria-hidden="true"></span>
              <span class="balance__card-name">{{ row.label }}</span>
              <span class="balance__share">{{ row.percent }}%</span>
            </dt>
            <dd class="balance__card-metrics" :aria-label="row.srText">
              <span><strong>{{ row.stones }}</strong> 子</span>
              <span class="balance__metric-sep" aria-hidden="true">·</span>
              <span><strong>{{ row.points }}</strong> 势力点</span>
            </dd>
          </div>
        </dl>
      </template>

      <p v-else class="balance__empty">{{ emptyText }}</p>

      <p class="balance__meta">{{ metaText }}</p>
      <p v-if="layerHidden" class="balance__alert">
        棋盘势力层当前已隐藏，此处读数仍按同一模型实时计算。
      </p>
      <p class="balance__disclaimer">
        势力示意按固定尺度累计，<strong>非地盘、非胜率，不判断死活</strong>。
      </p>
    </div>
  </section>
</template>

<style scoped>
.balance {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.balance__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.balance__title-group {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}

.balance__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.balance__digest {
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.balance__delta-chip {
  padding: 2px 7px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-pill);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.balance__toggle {
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.balance__toggle:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.balance__body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  max-height: var(--balance-height-expanded, 500px);
  overflow: hidden;
  transition: max-height var(--duration-normal) var(--ease-standard);
}

.balance__body--collapsed {
  max-height: 0;
}

.balance__bar {
  display: flex;
  gap: 2px;
  width: 100%;
  height: 8px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
}

.balance__bar-segment {
  transition: width var(--duration-normal) var(--ease-standard);
}

.balance__bar-segment--black {
  background: var(--color-influence-black-ui);
}

.balance__bar-segment--white {
  background: var(--color-influence-white-ui);
}

.balance__cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.balance__card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
}

.balance__card--black {
  border-top: 2px solid var(--color-influence-black-ui);
}

.balance__card--white {
  border-top: 2px solid var(--color-influence-white-ui);
}

.balance__card-head {
  display: flex;
  gap: 6px;
  align-items: center;
}

.balance__dot {
  flex: none;
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
}

.balance__dot--black {
  background: var(--color-influence-black-ui);
}

.balance__dot--white {
  border: 1.6px solid var(--color-influence-white-ui);
}

.balance__card-name {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.balance__share {
  margin-left: auto;
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.balance__card-metrics {
  display: flex;
  gap: 5px;
  align-items: baseline;
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.balance__card-metrics strong {
  color: var(--color-text-secondary);
  font-weight: 650;
}

.balance__metric-sep {
  color: var(--color-text-faint);
}

.balance__empty {
  padding: 10px 11px;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}

.balance__meta {
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.balance__alert {
  padding: 7px 9px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 12px;
  line-height: 1.45;
}

.balance__disclaimer {
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.45;
}

.balance__disclaimer strong {
  color: var(--color-text-muted);
  font-weight: 600;
}
</style>
