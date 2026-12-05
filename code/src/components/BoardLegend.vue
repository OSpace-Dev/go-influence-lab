<script setup lang="ts">
/**
 * 图例与快捷操作参考：说明势力层记号、本手变化描边、最近落子标记与当前模式规则边界。
 *
 * 保持纯展示、无状态；由父级在侧栏或指南抽屉中按需展示。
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

const AB_COMPARE_STEPS = [
  { step: 1, desc: '在自由试摆或黑白轮流模式下，点"🔀 比较两个落点"或按 C 键' },
  { step: 2, desc: '锁定当前盘面和下一手颜色，在 A、B 两个槽各试一个同色候选落点' },
  { step: 3, desc: '点 A / B 在两个方案间快速切换，实时对比势力变化' },
  { step: 4, desc: '按 Z 或右键清除当前槽候选，或点"清除当前槽候选"' },
  { step: 5, desc: '完成比较后，按 Esc 或点"回到原盘"返回原盘面' },
] as const;

const SHORTCUTS = [
  { keys: ['右键', 'Z'], label: '撤销一手（对比中清除当前槽）' },
  { keys: ['X'], label: '自由试摆下切换黑/白子' },
  { keys: ['V'], label: '循环切换势力视图（全盘 / 仅变化 / 隐藏）' },
  { keys: ['N'], label: '切换棋子手数显示' },
  { keys: ['C'], label: '进入或退出「比较两个落点」（A / B 键切槽）' },
  { keys: ['方向键'], label: '棋盘内移动游标，Enter/空格落子，Home 回天元' },
] as const;
</script>

<template>
  <section class="legend" aria-label="图例与操作说明">
    <div class="legend__group">
      <h3 class="legend__heading">盘面记号</h3>
      <ul class="legend__list">
        <li v-if="showsInfluence" class="legend__item">
          <span class="legend__swatch legend__swatch--black" aria-hidden="true"></span>
          <span><strong>偏黑空点</strong>：蓝色实心菱形，越大表示黑方影响越强。</span>
        </li>
        <li v-if="showsInfluence" class="legend__item">
          <span class="legend__swatch legend__swatch--white" aria-hidden="true"></span>
          <span><strong>偏白空点</strong>：青绿空心菱形，越大表示白方影响越强。</span>
        </li>
        <li v-if="showsInfluence" class="legend__item">
          <span class="legend__swatch legend__swatch--neutral" aria-hidden="true"></span>
          <span><strong>虚线小环</strong>：双方影响接近，仍属于焦灼交界，非安全地带。</span>
        </li>
        <li v-if="showsDelta" class="legend__item">
          <span class="legend__swatch legend__swatch--delta-black" aria-hidden="true"></span>
          <span><strong>深色方框</strong>：本手落下后，该空点势力更偏向黑方。</span>
        </li>
        <li v-if="showsDelta" class="legend__item">
          <span class="legend__swatch legend__swatch--delta-white" aria-hidden="true"></span>
          <span><strong>浅色方框</strong>：本手落下后，该空点势力更偏向白方。</span>
        </li>
        <li v-if="displayMode === 'hidden'" class="legend__item">
          <span class="legend__swatch legend__swatch--off" aria-hidden="true"></span>
          <span>势力与变化层已隐藏，仅呈现棋子与最近一手。</span>
        </li>
        <li class="legend__item">
          <span class="legend__swatch legend__swatch--last" aria-hidden="true"></span>
          <span><strong>最近落子</strong>：棋子中心小点；开启手数时自动改为外圈。</span>
        </li>
        <li v-if="showNumbers" class="legend__item">
          <span class="legend__swatch legend__swatch--number" aria-hidden="true">7</span>
          <span><strong>手数</strong>：只标在现存棋子上，提子不残留；停着占手数不占点。</span>
        </li>
        <li v-if="markDead" class="legend__item">
          <span class="legend__swatch legend__swatch--dead" aria-hidden="true"></span>
          <span><strong>已标死</strong>：点击棋子按整块切换死子，再点取消。</span>
        </li>
      </ul>
    </div>

    <div class="legend__group legend__group--ab-compare" aria-labelledby="ab-compare-heading">
      <h3 class="legend__heading legend__heading--highlight" id="ab-compare-heading">
        <span class="legend__badge">✨ 新手推荐</span>
        🔀 比较两个落点
      </h3>
      <p class="legend__note legend__note--intro"><strong>场景</strong>：同一局面想比较同色的两个候选落点</p>
      <ol class="legend__ab-steps">
        <li v-for="item in AB_COMPARE_STEPS" :key="item.step" class="legend__ab-step">
          <span class="legend__ab-step-num">{{ item.step }}</span>
          <span class="legend__ab-step-desc">{{ item.desc }}</span>
        </li>
      </ol>
      <div class="legend__ab-tips">
        <p class="legend__tip"><strong>快捷键</strong>：C 进入 / A B 切槽 / Z 撤销 / Esc 返回</p>
        <p class="legend__tip"><strong>提示</strong>：原盘不受影响，比较数据不保存。</p>
      </div>
    </div>

    <div class="legend__group">
      <h3 class="legend__heading">当前模式规则</h3>
      <p v-if="ruleMode" class="legend__note">
        规则对局自动轮流：提子、禁占点、禁自杀、简单劫生效；不判死活与双活，数子按中国规则、白贴 7.5，
        由玩家手动标死并确认。
      </p>
      <p v-else-if="alternateMode" class="legend__note">
        黑白轮流自动换色：提子、禁占点、禁自杀、简单劫生效；不判死活、不数子、不判全局同形。
      </p>
      <p v-else class="legend__note">
        自由试摆可随时切换黑白或同色连摆，不判提子、禁入或打劫，适合拆解布局变化。
      </p>
      <p class="legend__caveat">
        声明：所有势力标记仅为固定尺度示意，<strong>非地盘、非胜率，不判断死活</strong>。
      </p>
    </div>

    <div class="legend__group">
      <h3 class="legend__heading">桌面快捷键</h3>
      <ul class="legend__shortcuts">
        <li v-for="item in SHORTCUTS" :key="item.label" class="legend__shortcut">
          <span class="legend__keys">
            <kbd v-for="k in item.keys" :key="k">{{ k }}</kbd>
          </span>
          <span class="legend__shortcut-desc">{{ item.label }}</span>
        </li>
      </ul>
      <p class="legend__shortcuts-note">💡 其他按键可长按图例右上"?"查看。</p>
    </div>
  </section>
</template>

<style scoped>
.legend {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.legend__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.legend__heading {
  color: var(--color-text-muted);
  font-size: 11.5px;
  font-weight: 650;
  letter-spacing: 0.05em;
  text-transform: uppercase;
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
  color: var(--color-text-secondary);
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
  box-shadow: inset 0 0 0 1px rgb(0 0 0 / 22%);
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
  border: 1.7px solid var(--color-influence-white);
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
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
}

.legend__swatch--last {
  position: relative;
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f5efe2 58%, #dcd3c1 100%);
  border: 1px solid #998f7e;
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
  border: 1px solid #090c0f;
  background: radial-gradient(circle at 34% 30%, #5c666d 0%, #24292e 54%, #101418 100%);
  color: #fdfaf3;
  font-size: 11px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  box-shadow: none;
}

.legend__swatch--dead {
  position: relative;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-elevated);
  box-shadow: none;
}

.legend__swatch--dead::before,
.legend__swatch--dead::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 13px;
  height: 2.2px;
  background: var(--color-danger);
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
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.52;
}

.legend__caveat {
  padding: 8px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 12px;
  line-height: 1.48;
}

.legend__shortcuts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.legend__shortcut {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.legend__keys {
  display: inline-flex;
  gap: 4px;
  flex: none;
  min-width: 72px;
}

.legend__shortcut-desc {
  line-height: 1.4;
}

/* 比较两个落点专项章节 */
.legend__group--ab-compare {
  padding: 10px 10px;
  border: 1px solid var(--color-info-border, #d0e8f2);
  border-radius: var(--radius-xs);
  background: var(--color-info-soft, #f0f8fc);
}

.legend__heading--highlight {
  color: var(--color-info-strong, #0066cc);
  display: flex;
  align-items: center;
  gap: 6px;
}

.legend__badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 6px;
  border-radius: 3px;
  background: var(--color-warning-soft, #fff3cd);
  color: var(--color-warning-strong, #856404);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}

.legend__note--intro {
  margin: 2px 0 8px 0;
  color: var(--color-text-secondary);
  font-size: 12.5px;
}

.legend__ab-steps {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.legend__ab-step {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.48;
}

.legend__ab-step-num {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--color-info-strong, #0066cc);
  color: white;
  font-size: 11px;
  font-weight: 650;
  line-height: 1;
}

.legend__ab-step-desc {
  flex: 1;
  padding-top: 2px;
}

.legend__ab-tips {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--color-info-border, #d0e8f2);
}

.legend__tip {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.4;
  margin: 0;
}

.legend__tip strong {
  color: var(--color-text);
  font-weight: 600;
}

.legend__shortcuts-note {
  color: var(--color-text-muted);
  font-size: 11.5px;
  margin-top: 6px;
  margin-bottom: 0;
  font-style: italic;
}
</style>
