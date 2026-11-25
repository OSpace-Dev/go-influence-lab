<script setup lang="ts">
/**
 * 中国数子法面板：对局中的盘面估算与终局的确认计分。
 *
 * 关键约束：
 * - **未确认不宣布胜负**。对局中只给「按盘面几何的估算」，并明确说明它不代表
 *   实地；终局手动标死并由玩家「确认计分」后才显示结论，且结论旁永久标注
 *   由玩家确认。
 * - 死子由玩家在棋盘上标记，本面板只读不写；返回修改死子要解除冻结。
 * - 提子数只展示、不参与计分（中国规则），贴目固定 7.5 并标出。
 */

import { computed, shallowRef } from 'vue';

import {
  RULE_KOMI,
  formatPoints,
  verdictText,
  type AreaScore,
  type RulePhase,
} from '../ui/rulePresentation';

const props = defineProps<{
  phase: RulePhase;
  /** 含手动死子的数子结果。 */
  score: AreaScore;
  /** 不含死子的盘面估算。 */
  estimate: AreaScore;
  deadCount: number;
  /** 提子数，只展示。 */
  captures: Readonly<Record<'black' | 'white', number>>;
}>();

const emit = defineEmits<{
  confirm: [];
  reopen: [];
}>();

/** 估算明细默认折叠：布局时不鼓励把几何估算当输赢读。 */
const estimateOpen = shallowRef(false);

const isPlaying = computed(() => props.phase === 'playing');
const isFinished = computed(() => props.phase === 'finished');
const isConfirmed = computed(() => props.phase === 'confirmed');

function row(label: string, side: 'black' | 'white'): Readonly<{ label: string; value: string }> {
  const score = props.score[side];
  // 白方总分含贴目，明细里必须同时出现「+ 贴 7.5」，否则算式与结果对不上。
  const komiPart =
    side === 'white' ? ` + 贴 ${formatPoints(score.total - score.stones - score.territory)}` : '';
  return {
    label,
    value: `${formatPoints(score.stones)} 子 + ${formatPoints(score.territory)} 空${komiPart} = ${formatPoints(score.total)}`,
  };
}

const blackRow = computed(() => row('黑', 'black'));
const whiteRow = computed(() => row('白', 'white'));
</script>

<template>
  <section class="score" aria-labelledby="score-heading">
    <h2 id="score-heading" class="score__title">中国数子法</h2>
    <p class="score__meta">
      活子 + 单色边界空点；白贴 {{ formatPoints(RULE_KOMI) }} 点（固定，不可调）；
      提子数只展示，不计分。
    </p>

    <!-- 对局中：只给几何估算，折叠展示，且不宣布胜者。 -->
    <template v-if="isPlaying">
      <p class="score__warning score__warning--muted">
        布局中的估算只按盘面几何计算，<strong>不代表实地，也不判断死活与胜负</strong>。
        只有一色棋子时，全盘空区会被算给那一色，这仅用于核对数字。
      </p>
      <button
        type="button"
        class="score__toggle"
        :aria-expanded="estimateOpen"
        aria-controls="score-estimate"
        @click="estimateOpen = !estimateOpen"
      >
        {{ estimateOpen ? '收起盘面估算' : '查看盘面估算（非胜负）' }}
      </button>

      <dl v-if="estimateOpen" id="score-estimate" class="score__table">
        <div class="score__row">
          <dt class="score__label">黑</dt>
          <dd class="score__value">
            {{ formatPoints(estimate.black.stones) }} 子 +
            {{ formatPoints(estimate.black.territory) }} 空 =
            {{ formatPoints(estimate.black.total) }}
          </dd>
        </div>
        <div class="score__row">
          <dt class="score__label">白</dt>
          <dd class="score__value">
            {{ formatPoints(estimate.white.stones) }} 子 +
            {{ formatPoints(estimate.white.territory) }} 空 +
            贴 {{ formatPoints(estimate.komi) }} =
            {{ formatPoints(estimate.white.total) }}
          </dd>
        </div>
        <div class="score__row">
          <dt class="score__label">未归属空点</dt>
          <dd class="score__value">{{ estimate.neutral }}</dd>
        </div>
      </dl>
    </template>

    <!-- 终局未确认：请玩家标死，不能把结果当结论。 -->
    <template v-if="isFinished">
      <p class="score__warning">
        双方连续停着，进入数子。请先在棋盘上点击整块死子（可再次点击取消），
        <strong>本工具不自动判断死活、双活等棋形</strong>。确认后结果将冻结。
      </p>
      <p class="score__status" role="status">
        已标死 <strong>{{ deadCount }}</strong> 子；修改死子后需要重新确认。
      </p>

      <dl class="score__table">
        <div class="score__row">
          <dt class="score__label">黑</dt>
          <dd class="score__value">{{ blackRow.value }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">白</dt>
          <dd class="score__value">{{ whiteRow.value }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">未归属空点</dt>
          <dd class="score__value">{{ score.neutral }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">白提子 / 黑提子</dt>
          <dd class="score__value">
            {{ captures.white }} / {{ captures.black }}<span class="score__note">（不计分）</span>
          </dd>
        </div>
      </dl>

      <button type="button" class="button button--primary" @click="emit('confirm')">
        确认计分
      </button>
      <p class="score__fineprint">
        合计：黑 {{ formatPoints(score.black.total) }}，白
        {{ formatPoints(score.white.total) }}（含贴目）。确认即以上述数字为准。
      </p>
    </template>

    <!-- 已确认：结论永久带「由玩家确认」标注。 -->
    <template v-if="isConfirmed">
      <p class="score__verdict">{{ verdictText(score) }}</p>
      <p class="score__confirmed-tag">
        结果由玩家手动标死并确认，非自动裁决；不判死活、双活等特殊棋形。
      </p>

      <dl class="score__table">
        <div class="score__row">
          <dt class="score__label">黑</dt>
          <dd class="score__value">{{ blackRow.value }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">白</dt>
          <dd class="score__value">{{ whiteRow.value }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">贴目</dt>
          <dd class="score__value">{{ formatPoints(score.komi) }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">未归属空点</dt>
          <dd class="score__value">{{ score.neutral }}</dd>
        </div>
        <div class="score__row">
          <dt class="score__label">白提子 / 黑提子</dt>
          <dd class="score__value">
            {{ captures.white }} / {{ captures.black }}<span class="score__note">（不计分）</span>
          </dd>
        </div>
      </dl>

      <button type="button" class="button" @click="emit('reopen')">
        返回修改死子
      </button>
    </template>
  </section>
</template>

<style scoped>
.score {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.score__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.score__meta {
  color: var(--color-text-faint);
  font-size: 12.5px;
  line-height: 1.5;
}

.score__warning {
  padding: 10px 12px;
  border: 1px solid #d8a99b;
  border-radius: var(--radius-sm);
  background: #faf0ec;
  color: #6f3527;
  font-size: 13px;
  line-height: 1.55;
}

.score__warning--muted {
  border-color: var(--color-line-strong);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
}

.score__warning strong {
  font-weight: 650;
}

.score__toggle {
  align-self: flex-start;
  min-height: 38px;
  padding: 7px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 13px;
  cursor: pointer;
}

.score__toggle:hover {
  border-color: var(--color-accent);
  color: var(--color-accent-strong);
}

.score__status {
  color: var(--color-text-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.score__table {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 10px 0;
  border-top: 1px solid var(--color-line);
  border-bottom: 1px solid var(--color-line);
}

.score__row {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  align-items: baseline;
}

.score__label {
  color: var(--color-text-faint);
  font-size: 12.5px;
}

.score__value {
  margin: 0;
  color: var(--color-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.score__note {
  margin-left: 4px;
  color: var(--color-text-faint);
}

.score__verdict {
  color: var(--color-text);
  font-size: 18px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.score__confirmed-tag {
  padding: 8px 12px;
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.5;
}

.score__fineprint {
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.5;
}

.button {
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.button:hover {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.button--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: #fffdf8;
  font-weight: 600;
}

.button--primary:hover {
  background: var(--color-accent-strong);
  color: #fffdf8;
}
</style>