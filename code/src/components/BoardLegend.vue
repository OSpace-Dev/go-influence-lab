<script setup lang="ts">
/**
 * 图例：说明势力层的颜色约定、本手变化描边、最近落子标记与免责声明。
 *
 * 图例本身不含状态；它只描述当前视图里可能出现的记号，并按模式调整规则说明，
 * 避免在规则对局里声称「不判提子」这类矛盾文案。
 */

import { computed } from 'vue';

import type { DisplayMode } from '../ui/presentation';

const props = defineProps<{
  displayMode: DisplayMode;
  /** 当前是否为规则对局（提子/禁入生效）。 */
  ruleMode: boolean;
  /** 是否显示手数。 */
  showNumbers: boolean;
  /** 是否处于可标记死子的数子阶段。 */
  markDead: boolean;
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
        <span><strong>偏黑的空点</strong>：蓝色实心小菱形，越大、颜色越明显，黑方影响越强。</span>
      </li>
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--white" aria-hidden="true"></span>
        <span><strong>偏白的空点</strong>：青绿色空心小菱形，越大、颜色越明显，白方影响越强。</span>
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
          <strong>最近落子</strong>：棋子中心的小点；<strong>显示手数时改为外圈</strong>，不遮住数字。
          <template v-if="displayMode === 'delta'">本视图只显示这一手造成的空点偏移。</template>
        </span>
      </li>
      <li v-if="showNumbers" class="legend__item">
        <span class="legend__swatch legend__swatch--number" aria-hidden="true">7</span>
        <span>
          <strong>手数</strong>：只标在现存棋子上；被提的棋子连同旧手数一起消失，
          停着不占点但占一手。不是棋谱回放。
        </span>
      </li>
      <li v-if="markDead" class="legend__item">
        <span class="legend__swatch legend__swatch--dead" aria-hidden="true"></span>
        <span>
          <strong>已标死</strong>：棋子变淡并打叉。点击棋子按整块切换，再点一次取消。
        </span>
      </li>
    </ul>

    <div class="legend__notes">
      <p class="legend__note">
        <strong>势力示意，非地盘、非胜率，不判断死活。</strong>
        颜色面积不能给着法打分，净值接近零也不等于安全。
      </p>
      <p v-if="ruleMode" class="legend__note">
        <strong>规则对局。</strong>
        自动轮流，生效项：提子、禁占点、禁自杀、简单劫（不判全局同形）；不判死活、双活。
        数子按中国规则估算，白贴 7.5，结果由玩家标死并确认。
      </p>
      <p v-else class="legend__note">
        <strong>试摆，不判提子、禁入或打劫。</strong>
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

.legend__swatch--black,
.legend__swatch--white {
  display: grid;
  place-items: center;
  border-radius: 5px;
  background: var(--color-wood);
}

.legend__swatch--black::before,
.legend__swatch--white::before {
  width: 9px;
  height: 9px;
  transform: rotate(45deg);
  content: '';
}

.legend__swatch--black::before {
  background: var(--color-influence-black);
}

.legend__swatch--white::before {
  border: 1.5px solid var(--color-influence-white);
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

.legend__swatch--number {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-stone-black-edge);
  background: var(--color-stone-black);
  color: #fdfaf3;
  font-size: 11px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.legend__swatch--dead {
  position: relative;
  border: 1px solid var(--color-line-strong);
  background: var(--color-surface-muted);
  opacity: 0.75;
}

.legend__swatch--dead::before,
.legend__swatch--dead::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 16px;
  height: 2.4px;
  background: #8c3b28;
  border-radius: 1px;
  content: '';
}

.legend__swatch--dead::before {
  transform: translate(-50%, -50%) rotate(45deg);
}

.legend__swatch--dead::after {
  transform: translate(-50%, -50%) rotate(-45deg);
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