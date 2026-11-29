<script setup lang="ts">
/**
 * 研习工作区右侧引导面板：
 * 1. 内置原创棋例选择器（3 个 19 路教学棋例，声明非第三方棋谱）；
 * 2. 进度与研习点快速跳转；
 * 3. 当前研习点交互卡：先观察提问 -> 可选一手预测或先不猜 -> 揭示示范着与原创编辑讲解
 *    （分别说明棋形与棋势，未揭示前不泄露坐标）-> 揭示后可按规则试下一手并一键回到示范着；
 * 4. 势力图层独立开关（默认关闭）与边界声明。
 */

import { computed } from 'vue';

import type { StudyCheckpoint, StudyLesson } from '../domain/study';
import type {
  StudyDemoInfo,
  StudyPrediction,
  StudyStage,
  StudyTrialState,
} from '../composables/useStudySession';
import type { DisplayMode } from '../ui/presentation';

const props = defineProps<{
  lessons: readonly StudyLesson[];
  lesson: StudyLesson;
  step: number;
  totalMoves: number;
  displayStepNumber: number;
  activeCheckpoint: StudyCheckpoint | null;
  stage: StudyStage;
  prediction: StudyPrediction;
  revealed: boolean;
  revealedDemo: StudyDemoInfo | null;
  trial: StudyTrialState | null;
  displayMode: DisplayMode;
  showNumbers: boolean;
  captures: Readonly<{ black: number; white: number }>;
}>();

const emit = defineEmits<{
  selectLesson: [lessonId: string];
  jumpToCheckpoint: [checkpointId: string];
  reveal: [];
  skipAndReveal: [];
  clearPrediction: [];
  returnToDemo: [];
  changeDisplay: [mode: DisplayMode];
  toggleNumbers: [];
}>();

const DISPLAY_OPTIONS = [
  { value: 'hidden', label: '关闭势力' },
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '本手变化' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const nextCheckpoint = computed<StudyCheckpoint | null>(() => {
  for (const cp of props.lesson.checkpoints) {
    if (cp.step > props.step) {
      return cp;
    }
  }
  return props.lesson.checkpoints[0] ?? null;
});

const nextCheckpointLabel = computed(() => {
  const cp = nextCheckpoint.value;
  if (cp === null) {
    return null;
  }
  return cp.step > props.step ? `跳到下一个研习点（第 ${cp.step} 手后）` : `回到首个研习点（第 ${cp.step} 手后）`;
});

const predictionSummary = computed(() => {
  const pred = props.prediction;
  if (pred === null) {
    return '尚未选择候选点：可直接点击棋盘选一手，或点「先不猜，直接揭示」。';
  }
  if (pred.kind === 'skip') {
    return '你选择了「先不猜，直接看示范着」。';
  }
  return `你的预测候选：${pred.coordinate}（不判对错，仅作观察对照）。`;
});

const demoColorLabel = computed(() =>
  props.revealedDemo?.color === 'white' ? '白' : '黑',
);

const trialColorLabel = computed(() =>
  props.trial?.color === 'white' ? '白' : '黑',
);
</script>

<template>
  <aside class="study-inspector" aria-label="研习棋例与教学引导">
    <!-- 1. 棋例选择卡片 -->
    <section class="card" aria-labelledby="study-lessons-heading">
      <div class="card__head">
        <h2 id="study-lessons-heading" class="card__title">内置原创教学棋例</h2>
        <span class="card__badge">{{ lessons.length }} 例 · 19 路</span>
      </div>

      <div class="lesson-list" role="radiogroup" aria-label="选择研习棋例">
        <button
          v-for="item in lessons"
          :key="item.id"
          type="button"
          class="lesson-item"
          :class="{ 'lesson-item--active': item.id === lesson.id }"
          role="radio"
          :aria-checked="item.id === lesson.id"
          @click="emit('selectLesson', item.id)"
        >
          <span class="lesson-item__top">
            <span class="lesson-item__theme">{{ item.themeLabel }}</span>
            <span class="lesson-item__meta">{{ item.moves.length }} 手 · {{ item.durationHint }}</span>
          </span>
          <span class="lesson-item__title">{{ item.title }}</span>
        </button>
      </div>

      <div class="lesson-meta">
        <p class="lesson-meta__summary">{{ lesson.summary }}</p>
        <p class="lesson-meta__source">
          {{ lesson.sourceLabel }} · {{ lesson.editorLabel }}
        </p>
      </div>
    </section>

    <!-- 2. 研习点导航与交互核心 -->
    <section class="card" aria-labelledby="study-guide-heading">
      <div class="card__head">
        <h2 id="study-guide-heading" class="card__title">
          {{ activeCheckpoint ? activeCheckpoint.title : '主线回放与研习点' }}
        </h2>
        <span class="card__badge">
          {{ displayStepNumber }} / {{ totalMoves }} 手
        </span>
      </div>

      <!-- 研习点快速定位 -->
      <div class="checkpoint-pills" role="group" aria-label="跳转到研习点">
        <button
          v-for="(cp, index) in lesson.checkpoints"
          :key="cp.id"
          type="button"
          class="cp-pill"
          :class="{ 'cp-pill--active': activeCheckpoint?.id === cp.id }"
          :aria-pressed="activeCheckpoint?.id === cp.id"
          @click="emit('jumpToCheckpoint', cp.id)"
        >
          研习点 {{ index + 1 }}（第 {{ cp.step }} 手后）
        </button>
      </div>

      <!-- 情况 A：普通回放浏览态 -->
      <div v-if="activeCheckpoint === null" class="browse-box">
        <p class="browse-box__text">
          当前处于主线浏览（已走 {{ step }} 手，累计提子 黑 {{ captures.black }} / 白 {{ captures.white }}）。
          可逐手进退观看上下文，或直接跳到研习点进行观察思考。
        </p>
        <button
          v-if="nextCheckpoint !== null && nextCheckpointLabel !== null"
          type="button"
          class="btn btn--accent"
          @click="emit('jumpToCheckpoint', nextCheckpoint.id)"
        >
          {{ nextCheckpointLabel }}
        </button>
      </div>

      <!-- 情况 B：处于研习点（提问 -> 揭示 -> 试下） -->
      <div v-else class="checkpoint-body">
        <div class="prompt-box">
          <span class="prompt-box__tag">观察提问 · 先看盘面</span>
          <p class="prompt-box__question">{{ activeCheckpoint.question }}</p>
          <p class="prompt-box__cue">观察线索：{{ activeCheckpoint.observationCue }}</p>
        </div>

        <!-- 尚未揭示：先预测或跳过，严禁泄露答案 -->
        <template v-if="!revealed">
          <div class="prediction-box" role="status" aria-live="polite">
            <p class="prediction-box__text">{{ predictionSummary }}</p>
            <button
              v-if="prediction?.kind === 'point'"
              type="button"
              class="link-btn"
              @click="emit('clearPrediction')"
            >
              清除所选点
            </button>
          </div>

          <div class="action-row">
            <button
              type="button"
              class="btn btn--accent"
              @click="emit('reveal')"
            >
              {{ prediction?.kind === 'point' ? `以 ${prediction.coordinate} 对照并揭示` : '揭示示范着与讲解' }}
            </button>
            <button
              type="button"
              class="btn"
              @click="emit('skipAndReveal')"
            >
              先不猜，直接看
            </button>
          </div>
        </template>

        <!-- 已揭示：展示示范着、原创编辑讲解（棋形 / 棋势分列）与试下控制 -->
        <template v-else-if="revealedDemo !== null">
          <div class="demo-banner">
            <div class="demo-banner__main">
              <span class="demo-banner__badge">示范着</span>
              <strong class="demo-banner__coord">
                第 {{ revealedDemo.stepNumber }} 手 · {{ demoColorLabel }} {{ revealedDemo.coordinate }}
              </strong>
            </div>
            <p v-if="prediction?.kind === 'point'" class="demo-banner__compare">
              你的先前候选：<strong>{{ prediction.coordinate }}</strong>
              <span v-if="prediction.index === revealedDemo.index">（与示范着同点）</span>
              <span v-else>（不同思路，可在盘上直接试下对照）</span>
            </p>
            <p v-else-if="prediction?.kind === 'skip'" class="demo-banner__compare">
              你刚才选择了先不猜，直接观察示范着。
            </p>
          </div>

          <!-- 试下状态提示卡 -->
          <div class="trial-box" :class="{ 'trial-box--active': stage === 'trial' }">
            <div class="trial-box__head">
              <span class="trial-box__title">
                {{ stage === 'trial' ? '正在查看你的试下一手' : '同基准试下一手' }}
              </span>
              <button
                v-if="stage === 'trial'"
                type="button"
                class="btn btn--sm btn--accent"
                @click="emit('returnToDemo')"
              >
                回到示范着
              </button>
            </div>
            <p v-if="trial !== null" class="trial-box__desc">
              当前试下：<strong>{{ trialColorLabel }} {{ trial.coordinate }}</strong>
              <span v-if="trial.capturedCount > 0">（合法提子 {{ trial.capturedCount }} 颗）</span>。
              可继续点击其他空点替换试下，或一键回到示范着，主线不受影响。
            </p>
            <p v-else class="trial-box__desc">
              直接点击棋盘任意合法空点，从第 {{ activeCheckpoint.step }} 手基准按规则试下一手（不改动主线）。
            </p>
          </div>

          <!-- 原创编辑讲解：分别说明棋形与棋势 -->
          <article class="explanation" aria-label="原创编辑讲解">
            <div class="explanation__header">
              <span class="explanation__tag">原创编辑讲解</span>
              <span class="explanation__note">非唯一正解 · 非 AI 评估</span>
            </div>
            <p class="explanation__summary">{{ activeCheckpoint.explanation.summary }}</p>

            <dl class="explanation__aspects">
              <div class="aspect">
                <dt class="aspect__label">棋形视角</dt>
                <dd class="aspect__text">{{ activeCheckpoint.explanation.shape }}</dd>
              </div>
              <div class="aspect">
                <dt class="aspect__label">棋势视角</dt>
                <dd class="aspect__text">{{ activeCheckpoint.explanation.influence }}</dd>
              </div>
            </dl>

            <p class="explanation__caveat">{{ activeCheckpoint.explanation.caveat }}</p>
          </article>
        </template>
      </div>
    </section>

    <!-- 3. 研习视图辅助控制（势力默认关闭 + 明确边界声明） -->
    <section class="card" aria-labelledby="study-view-heading">
      <div class="card__head">
        <h2 id="study-view-heading" class="card__title">研习显示辅助</h2>
        <span class="card__badge">势力默认关闭</span>
      </div>

      <div class="field">
        <span id="study-influence-label" class="field__label">势力示意层（可选开启）</span>
        <div class="seg" role="group" aria-labelledby="study-influence-label">
          <button
            v-for="option in DISPLAY_OPTIONS"
            :key="option.value"
            type="button"
            class="seg__btn"
            :class="{ 'seg__btn--active': displayMode === option.value }"
            :aria-pressed="displayMode === option.value"
            @click="emit('changeDisplay', option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <button
        type="button"
        class="switch"
        role="switch"
        :aria-checked="showNumbers"
        aria-labelledby="study-numbers-label"
        @click="emit('toggleNumbers')"
      >
        <span id="study-numbers-label" class="switch__label">显示棋子手数</span>
        <span class="switch__track" aria-hidden="true">
          <span class="switch__thumb"></span>
        </span>
      </button>

      <p class="study-disclaimer">
        说明：势力层仅为本工具固定半径衰减的几何模型输出，<strong>非地盘、非胜率、非棋手判断，不判断死活</strong>；建议先读棋形再按需开启。
      </p>
    </section>
  </aside>
</template>

<style scoped>
.study-inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.card__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.card__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.02em;
}

.card__badge {
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.lesson-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lesson-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.lesson-item:hover:not(.lesson-item--active) {
  border-color: var(--color-border-strong);
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.lesson-item--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-text);
}

.lesson-item__top {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.lesson-item__theme {
  padding: 1px 7px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-pill);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11px;
  font-weight: 600;
}

.lesson-item--active .lesson-item__theme {
  border-color: var(--color-accent-border);
  background: rgb(224 166 75 / 18%);
  color: var(--color-accent-strong);
}

.lesson-item__meta {
  color: var(--color-text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.lesson-item__title {
  font-size: 13px;
  font-weight: 650;
  line-height: 1.35;
}

.lesson-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--color-border-subtle);
}

.lesson-meta__summary {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}

.lesson-meta__source {
  color: var(--color-text-faint);
  font-size: 11.5px;
}

.checkpoint-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cp-pill {
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.cp-pill:hover:not(.cp-pill--active) {
  border-color: var(--color-accent-border);
  color: var(--color-text);
}

.cp-pill--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.browse-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.browse-box__text {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.52;
}

.checkpoint-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.prompt-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px 12px;
  border: 1px solid var(--color-accent-border);
  border-left: 3px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.prompt-box__tag {
  color: var(--color-accent-strong);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.prompt-box__question {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.5;
}

.prompt-box__cue {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.48;
}

.prediction-box {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 9px 11px;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.prediction-box__text {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.45;
}

.link-btn {
  flex: none;
  padding: 3px 6px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-accent-strong);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.link-btn:hover {
  text-decoration: underline;
}

.action-row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 8px;
}

.btn {
  min-height: 38px;
  padding: 7px 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}

.btn--sm {
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12px;
}

.demo-banner {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 12px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
}

.demo-banner__main {
  display: flex;
  gap: 8px;
  align-items: center;
}

.demo-banner__badge {
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: var(--color-info);
  color: #0b1615;
  font-size: 11px;
  font-weight: 700;
}

.demo-banner__coord {
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 13.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.demo-banner__compare {
  color: var(--color-info-text);
  font-size: 12px;
  line-height: 1.45;
}

.trial-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.trial-box--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.trial-box__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.trial-box__title {
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 650;
}

.trial-box__desc {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.48;
}

.explanation {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
}

.explanation__header {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.explanation__tag {
  color: var(--color-accent-strong);
  font-size: 12px;
  font-weight: 700;
}

.explanation__note {
  color: var(--color-text-faint);
  font-size: 11px;
}

.explanation__summary {
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.52;
}

.explanation__aspects {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aspect {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
}

.aspect__label {
  color: var(--color-info-text);
  font-size: 11.5px;
  font-weight: 700;
}

.aspect__text {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.52;
}

.explanation__caveat {
  color: var(--color-text-muted);
  font-size: 11.5px;
  line-height: 1.48;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field__label {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.seg__btn {
  min-height: 34px;
  padding: 5px 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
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

.switch {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 38px;
  padding: 7px 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  cursor: pointer;
}

.switch:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
}

.switch__label {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 600;
}

.switch__track {
  flex: none;
  width: 38px;
  height: 21px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--color-border-strong);
  transition: background-color var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__track {
  background: var(--color-accent);
}

.switch__thumb {
  display: block;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--color-text);
  transition: transform var(--duration-fast) var(--ease-standard);
}

.switch[aria-checked='true'] .switch__thumb {
  transform: translateX(17px);
  background: var(--color-accent-text);
}

.study-disclaimer {
  padding: 8px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 11.5px;
  line-height: 1.5;
}
</style>
