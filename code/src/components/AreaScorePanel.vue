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
 *
 * 文案克制：规则本身的必要说明只在这里出现一次，不再由侧栏其他面板复述。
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
      活子 + 单色边界空点，白贴 {{ formatPoints(RULE_KOMI) }} 点（固定）；提子数只展示，不计分。
    </p>

    <!-- 对局中：只给几何估算，折叠展示，且不宣布胜者。 -->
    <template v-if="isPlaying">
      <button
        type="button"
        class="score__toggle"
        :aria-expanded="estimateOpen"
        aria-controls="score-estimate"
        @click="estimateOpen = !estimateOpen"
      >
        {{ estimateOpen ? '收起盘面估算' : '查看盘面估算（非胜负）' }}
      </button>

      <template v-if="estimateOpen">
        <p class="score__warning score__warning--muted">
          估算只按盘面几何，<strong>不代表实地，不判断死活与胜负</strong>；只有一色棋子时全盘空区都会算给那色。
        </p>
        <dl id="score-estimate" class="score__table">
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
    </template>

    <!-- 终局未确认：请玩家标死，不能把结果当结论。 -->
    <template v-if="isFinished">
      <p class="score__warning">
        双方连续停着，请在棋盘上点击整块死子（再点取消）。
        <strong>死活与双活由你判断</strong>，确认计分后结果冻结。
      </p>
      <p class="score__status" role="status">已标死 <strong>{{ deadCount }}</strong> 子；改动后需重新确认。</p>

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
        合计：黑 {{ formatPoints(score.black.total) }}，白 {{ formatPoints(score.white.total) }}（含贴目）。
      </p>
    </template>

    <!-- 已确认：结论永久带「由玩家确认」标注。 -->
    <template v-if="isConfirmed">
      <p class="score__verdict">{{ verdictText(score) }}</p>
      <p class="score__status">结果由玩家标死并确认，非自动裁决。</p>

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
  gap: 8px;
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
  padding: 9px 11px;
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
  min-height: 36px;
  padding: 6px 11px;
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
  gap: 5px;
  margin: 0;
  padding: 8px 0;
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

.score__fineprint {
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.5;
}

.button {
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13.5px;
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