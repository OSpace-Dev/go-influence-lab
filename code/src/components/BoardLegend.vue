<script setup lang="ts">
/**
 * 图例：说明势力层的颜色约定、本手变化描边、最近落子标记与模式规则。
 *
 * 图例本身不含状态；它只描述当前视图里可能出现的记号，并按模式调整规则说明，
 * 避免在规则对局里声称「不判提子」这类矛盾文案。
 * 它由父级的原生 `details` 默认折叠，日常不占侧栏高度，因此文案可以短、按需可说清。
 */

import { computed } from 'vue';

import type { DisplayMode } from '../ui/presentation';

const props = defineProps<{
  displayMode: DisplayMode;
  /** 当前是否为规则对局（提子/禁入生效）。 */
  ruleMode: boolean;
  /** 当前是否为「黑白轮流」（同样提子/禁入生效，但不数子）。 */
  alternateMode?: boolean;
  /** 是否显示手数。 */
  showNumbers: boolean;
  /** 是否处于可标记死子的数子阶段。 */
  markDead: boolean;
}>();

const showsInfluence = computed(() => props.displayMode === 'full');
const showsDelta = computed(() => props.displayMode !== 'hidden');
</script>

<template>
  <section class="legend" aria-label="图例说明">
    <ul class="legend__list">
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--black" aria-hidden="true"></span>
        <span><strong>偏黑空点</strong>：蓝色实心菱形，越大越明显。</span>
      </li>
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--white" aria-hidden="true"></span>
        <span><strong>偏白空点</strong>：青绿空心菱形，越大越明显。</span>
      </li>
      <li v-if="showsInfluence" class="legend__item">
        <span class="legend__swatch legend__swatch--neutral" aria-hidden="true"></span>
        <span><strong>虚线小环</strong>：双方影响接近，不是安全地带。</span>
      </li>
      <li v-if="showsDelta" class="legend__item">
        <span class="legend__swatch legend__swatch--delta-black" aria-hidden="true"></span>
        <span><strong>深色方框</strong>：本手之后此处更偏黑。</span>
      </li>
      <li v-if="showsDelta" class="legend__item">
        <span class="legend__swatch legend__swatch--delta-white" aria-hidden="true"></span>
        <span><strong>浅色方框</strong>：本手之后此处更偏白。</span>
      </li>
      <li v-if="displayMode === 'hidden'" class="legend__item">
        <span class="legend__swatch legend__swatch--off" aria-hidden="true"></span>
        <span>势力与变化已隐藏，只显示棋子和最近落子。</span>
      </li>
      <li class="legend__item">
        <span class="legend__swatch legend__swatch--last" aria-hidden="true"></span>
        <span><strong>最近落子</strong>：棋子中心小点；显示手数时改为外圈。</span>
      </li>
      <li v-if="showNumbers" class="legend__item">
        <span class="legend__swatch legend__swatch--number" aria-hidden="true">7</span>
        <span><strong>手数</strong>：只标在现存棋子上，被提的棋子不残留；停着占手数不占点。</span>
      </li>
      <li v-if="markDead" class="legend__item">
        <span class="legend__swatch legend__swatch--dead" aria-hidden="true"></span>
        <span><strong>已标死</strong>：点击棋子按整块切换，再点取消。</span>
      </li>
    </ul>

    <p v-if="ruleMode" class="legend__note">
      规则对局自动轮流：提子、禁占点、禁自杀、简单劫生效；不判死活与双活，数子按中国规则、白贴 7.5，
      由玩家标死并确认。
    </p>
    <p v-else-if="alternateMode" class="legend__note">
      黑白轮流自动换色：提子、禁占点、禁自杀、简单劫生效；不判死活、不数子、不判全局同形。
    </p>
    <p v-else class="legend__note">试摆不判提子、禁入或打劫，棋子不会因规则被提掉。</p>
  </section>
</template>

<style scoped>
.legend {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.legend__list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.legend__item {
  display: flex;
  gap: 9px;
  align-items: flex-start;
  color: var(--color-text-muted);
  font-size: 12.5px;
  line-height: 1.48;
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
  box-shadow: inset 0 0 0 1px rgb(89 65 39 / 18%);
}

.legend__swatch--black,
.legend__swatch--white {
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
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
  border: 1.6px solid var(--color-influence-white);
}

.legend__swatch--neutral {
  border: 1.6px dashed var(--color-influence-neutral);
  background: var(--color-wood);
}

.legend__swatch--delta-black,
.legend__swatch--delta-white {
  border-radius: var(--radius-xs);
  background: var(--color-wood);
}

.legend__swatch--delta-black {
  border: 2.5px solid #1b1713;
}

.legend__swatch--delta-white {
  border: 2.5px solid #fffdf7;
  box-shadow: inset 0 0 0 1px rgb(28 24 21 / 48%);
}

.legend__swatch--off {
  border-radius: var(--radius-xs);
  background: var(--color-surface-muted);
}

.legend__swatch--last {
  position: relative;
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f5efe2 58%, #dcd3c1 100%);
  border: 1px solid var(--color-stone-white-edge);
  box-shadow: none;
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
  background: radial-gradient(circle at 34% 30%, #4d565b 0%, #23282c 52%, #111518 100%);
  color: #fdfaf3;
  font-size: 11px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  box-shadow: none;
}

.legend__swatch--dead {
  position: relative;
  border: 1px solid var(--color-line-strong);
  background: var(--color-surface-muted);
  opacity: 0.8;
  box-shadow: none;
}

.legend__swatch--dead::before,
.legend__swatch--dead::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 14px;
  height: 2.2px;
  background: var(--color-danger-strong);
  border-radius: 1px;
  content: '';
}

.legend__swatch--dead::before {
  transform: translate(-50%, -50%) rotate(45deg);
}

.legend__swatch--dead::after {
  transform: translate(-50%, -50%) rotate(-45deg);
}

.legend__note {
  padding-top: 8px;
  border-top: 1px solid var(--color-line-subtle);
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.5;
}
</style>
