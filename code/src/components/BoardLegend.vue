<script setup lang="ts">
/**
 * 图例：说明势力层的颜色约定、本手变化描边、最近落子标记与免责声明。
 *
 * 图例本身不含状态；它只描述当前视图里可能出现的记号。
 */

import { computed } from 'vue';

import type { DisplayMode } from '../ui/presentation';

const props = defineProps<{
  displayMode: DisplayMode;
}>();

const showsInfluence = computed(() => props.displayMode === 'full');
const showsDelta = computed(() => props.displayMode !== 'hidden');
</script>

<template>
  <section class="legend" aria-labelledby="legend-title">
    <h2 id="legend-title" class="legend__title">怎么看这张图</h2>

    <ul class="legend__list">
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--black" aria-hidden="true"></span>
        <span><strong>偏黑的空点</strong>：实心深色圆斑，越深越大表示黑方影响越强。</span>
      </li>
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--white" aria-hidden="true"></span>
        <span><strong>偏白的空点</strong>：白色空心圆环，越粗越大表示白方影响越强。</span>
      </li>
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--neutral" aria-hidden="true"></span>
        <span>
          <strong>虚线小环</strong>：双方影响接近。<strong>这不是安全地带</strong>，只说明这里暂时势均。
        </span>
      </li>
      <li v-if="showsDelta" class="legend__item">
        <span class="legend__swatch legend__swatch--delta-black" aria-hidden="true"></span>
        <span><strong>深色方框</strong>：本手之后这个空点更偏黑。</span>
      </li>
      <li v-if="showsDelta" class="legend__item">
        <span class="legend__swatch legend__swatch--delta-white" aria-hidden="true"></span>
        <span><strong>浅色方框</strong>：本手之后这个空点更偏白。</span>
      </li>
      <li v-if="displayMode === 'hidden'" class="legend__item">
        <span class="legend__swatch legend__swatch--off" aria-hidden="true"></span>
        <span>势力与变化已隐藏，只显示棋子和最近落子。</span>
      </li>
      <li class="legend__item">
        <span class="legend__swatch legend__swatch--last" aria-hidden="true"></span>
        <span>
          <strong>最近落子</strong>：棋子中心的小点。
          <template v-if="displayMode === 'delta'">本视图只显示这一手造成的空点偏移。</template>
        </span>
      </li>
    </ul>

    <div class="legend__notes">
      <p class="legend__note">
        <strong>势力示意，非地盘、非胜率，不判断死活。</strong>
        颜色面积不能给着法打分，净值接近零也不等于安全。
      </p>
      <p class="legend__note">
        <strong>自由试摆，不判提子、禁入或打劫。</strong>
        黑白可随时切换、同色可连摆，棋子不会因规则被提掉。
      </p>
    </div>
  </section>
</template>

<style scoped>
.legend {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.legend__title {
  color: var(--color-text);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.legend__list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.legend__item {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  color: var(--color-text-muted);
  font-size: 13.5px;
  line-height: 1.5;
}

.legend__item strong {
  color: var(--color-text);
  font-weight: 600;
}

.legend__swatch {
  flex: none;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 50%;
}

.legend__swatch--black {
  border: 1px solid var(--color-wood);
  background: var(--color-stone-black);
}

.legend__swatch--white {
  border: 2.5px solid #fffdf7;
  background: var(--color-wood);
}

.legend__swatch--neutral {
  border: 1.6px dashed #7b6647;
  background: var(--color-wood);
}

.legend__swatch--delta-black,
.legend__swatch--delta-white {
  border-radius: 5px;
  background: var(--color-wood);
}

.legend__swatch--delta-black {
  border: 3px solid #1c1815;
}

.legend__swatch--delta-white {
  border: 3px solid #fffdf7;
  box-shadow: inset 0 0 0 1px rgb(28 24 21 / 45%);
}

.legend__swatch--off {
  border-radius: 5px;
  background: var(--color-surface-muted);
}

.legend__swatch--last {
  position: relative;
  background: var(--color-stone-white);
  border: 1px solid var(--color-stone-white-edge);
}

.legend__swatch--last::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 7px;
  height: 7px;
  background: var(--color-stone-black);
  border-radius: 50%;
  transform: translate(-50%, -50%);
  content: '';
}

.legend__notes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--color-line);
}

.legend__note {
  color: var(--color-text-muted);
  font-size: 13px;
  line-height: 1.55;
}

.legend__note strong {
  color: var(--color-accent-strong);
  font-weight: 600;
}
</style>