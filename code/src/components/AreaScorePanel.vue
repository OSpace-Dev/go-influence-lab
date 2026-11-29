<script setup lang="ts">
/**
 * 中国数子法面板：对局中的盘面估算与终局的确认计分。
 *
 * 关键约束：
 * - 未确认不宣布胜负。对局中只给「按盘面几何的估算」，并明确说明不代表实地与胜负；
 *   终局手动标死并由玩家「确认计分」后才显示结论，且永久标注由玩家确认。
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

const estimateOpen = shallowRef(false);

const isPlaying = computed(() => props.phase === 'playing');
const isFinished = computed(() => props.phase === 'finished');
const isConfirmed = computed(() => props.phase === 'confirmed');

function row(label: string, side: 'black' | 'white'): Readonly<{ label: string; value: string }> {
  const score = props.score[side];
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
    <div class="score__head">
      <h2 id="score-heading" class="score__title">中国数子法</h2>
      <span class="score__komi">白贴 {{ formatPoints(RULE_KOMI) }}</span>
    </div>
    <p class="score__meta">
      活子 + 单色边界空点，贴目固定；提子数只展示、不计分。
    </p>

    <!-- 对局中：折叠几何估算，不宣布胜负 -->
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

    <!-- 终局未确认：请玩家标死 -->
    <template v-if="isFinished">
      <p class="score__warning">
        双方已连续停着，请在棋盘上点击整块死子（再点取消）。
        <strong>死活与双活由你判断</strong>，确认计分后结果冻结。
      </p>
      <p class="score__status" role="status">
        已标死 <strong>{{ deadCount }}</strong> 子 · 改动后需重新确认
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

      <button type="button" class="score__btn score__btn--primary" @click="emit('confirm')">
        确认计分
      </button>
      <p class="score__fineprint">
        合计：黑 {{ formatPoints(score.black.total) }}，白 {{ formatPoints(score.white.total) }}（含贴目）。
      </p>
    </template>

    <!-- 已确认：结论永久带「由玩家确认」标注 -->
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

      <button type="button" class="score__btn" @click="emit('reopen')">
        返回修改死子
      </button>
    </template>
  </section>
</template>

<style scoped>
.score {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.score__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.score__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.score__komi {
  padding: 2px 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
}

.score__meta {
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.48;
}

.score__warning {
  padding: 9px 11px;
  border: 1px solid var(--color-danger-border);
  border-left: 3px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-size: 12.5px;
  line-height: 1.5;
}

.score__warning--muted {
  border-color: var(--color-border);
  border-left-color: var(--color-border-strong);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
}

.score__warning strong {
  font-weight: 650;
}

.score__toggle {
  align-self: flex-start;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.score__toggle:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.score__status {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.score__status strong {
  color: var(--color-accent-strong);
}

.score__table {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.score__row {
  display: flex;
  gap: 10px;
  justify-content: space-between;
  align-items: baseline;
}

.score__label {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.score__value {
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.score__note {
  margin-left: 4px;
  color: var(--color-text-faint);
  font-family: var(--font-sans);
}

.score__verdict {
  padding: 10px 12px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 17px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.score__fineprint {
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.48;
}

.score__btn {
  min-height: 38px;
  padding: 8px 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.score__btn:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.score__btn--primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.score__btn--primary:hover {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}
</style>
