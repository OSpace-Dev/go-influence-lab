<script setup lang="ts">
/**
 * 指导棋建议面板（人机对局右侧栏）。
 *
 * 产品边界：
 * - **按需**：只有玩家自己点「请求建议」才会向本机 KataGo 问一手；不轮询、不预取。
 * - **只读**：本组件不落子、不停着、不保存、不消耗回合。建议点用虚线环画在棋盘上，
 *   玩家要照做就自己点那个交叉点（或自己点「停一手」）。
 * - **不承诺胜负**：只报引擎的推荐点，并明确写出「不是必胜、不讲解棋理」。
 * - **过期即作废**：局面、对局设置或棋局一变，旧建议与在途请求一起失效。
 */

import { computed, onBeforeUnmount, watch } from 'vue';

import type { AiMoveContext } from '../domain/aiGameRules';
import {
  useMoveSuggestion,
  type SuggestionEngineStatus,
  type SuggestionPhase,
} from '../composables/useMoveSuggestion';
import {
  SUGGESTION_DISCLAIMER,
  suggestionAnnouncement,
  suggestionHintText,
  suggestionMoveLabel,
} from '../ui/suggestionPresentation';

const props = defineProps<{
  /** 当前完整着手历史（含停着）。 */
  moves: readonly (number | null)[];
  /**
   * 对局上下文：`useAiGame.moveContext` 原样传入。
   * 旧档为 `undefined`（只认双停终局），此时请求不带 `setup`/`aiColor`。
   */
  context: AiMoveContext | undefined;
  /** 当前棋局 ID；换局时用它让旧建议失效。 */
  gameId: string | null;
  phase: SuggestionPhase;
  isPlayerTurn: boolean;
  /** 棋盘是否被锁住（存档冲突/保存中/引擎不可用）。 */
  boardLocked: boolean;
  engineStatus: SuggestionEngineStatus;
}>();

const emit = defineEmits<{
  /** 建议点位变化（`null` 表示没有点位：没建议、已作废，或建议的就是停一手）。 */
  'suggested-move': [move: number | null];
}>();

const { suggestion, error, blockedReason, canRequest, busy, request, dismiss } = useMoveSuggestion({
  context: () => ({
    gameId: props.gameId,
    moves: props.moves,
    context: props.context,
    phase: props.phase,
    isPlayerTurn: props.isPlayerTurn,
    boardLocked: props.boardLocked,
    engineStatus: props.engineStatus,
  }),
});

// 只把「棋盘上要画的点」交给父级；停一手与作废都传 null。
watch(
  () => suggestion.value?.move ?? null,
  (move) => emit('suggested-move', move),
  { immediate: true },
);
// 面板被隐藏/卸载（例如棋局被关掉）时要收回棋盘上的建议环，
// 否则父级会留着一个对应不上当前局面的标记。
onBeforeUnmount(() => emit('suggested-move', null));

const moveLabel = computed(() =>
  suggestion.value === null ? '' : suggestionMoveLabel(suggestion.value.move),
);
const announcement = computed(() =>
  suggestion.value === null ? '' : suggestionAnnouncement(suggestion.value.move),
);
const passNote = computed(() =>
  suggestion.value !== null && suggestion.value.move === null
    ? '要照做就自己点「停一手」—— 这个面板不会替你停着。'
    : '',
);
const hint = computed(() => suggestionHintText(blockedReason.value, error.value));
const buttonLabel = computed(() => {
  if (busy.value) {
    return 'KataGo 思考中…';
  }
  return suggestion.value === null ? '推荐一手' : '重新推荐';
});

function onRequest(): void {
  void request();
}
</script>

<template>
  <section class="suggestion-card" aria-labelledby="ai-suggestion-heading">
    <h2 id="ai-suggestion-heading" class="suggestion-card__title">KataGo 指导棋</h2>

    <button
      type="button"
      class="suggestion-btn"
      :disabled="!canRequest"
      :aria-busy="busy"
      @click="onRequest"
    >
      <span v-if="busy" class="suggestion-btn__spinner" aria-hidden="true"></span>
      {{ buttonLabel }}
    </button>

    <!-- 建议结果：出现/作废都只说这一次，不追加解说 -->
    <div v-if="suggestion !== null" class="suggestion-result">
      <strong class="suggestion-result__move">{{ moveLabel }}</strong>
      <p class="suggestion-result__disclaimer">{{ SUGGESTION_DISCLAIMER }}</p>
      <p v-if="passNote !== ''" class="suggestion-result__pass">{{ passNote }}</p>
      <button type="button" class="suggestion-result__dismiss" @click="dismiss">收起建议</button>
    </div>

    <p
      v-if="hint !== ''"
      class="suggestion-hint"
      :class="{ 'suggestion-hint--error': error !== null }"
      :role="error === null ? undefined : 'alert'"
    >
      {{ hint }}
    </p>

    <!-- 常驻 live region：建议出现与变化都会被播报 -->
    <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>
  </section>
</template>

<style scoped>
.suggestion-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.suggestion-card__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.suggestion-btn {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 8px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.suggestion-btn:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.suggestion-btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.6;
}

.suggestion-btn__spinner {
  width: 12px;
  height: 12px;
  border: 2px solid currentcolor;
  border-top-color: transparent;
  border-radius: 50%;
  animation: suggestion-spin 0.9s linear infinite;
}

@keyframes suggestion-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .suggestion-btn__spinner {
    animation-duration: 2.4s;
  }
}

.suggestion-result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--color-border-subtle);
  border-left: 3px solid #9a6cff;
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.suggestion-result__move {
  color: var(--color-text);
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.suggestion-result__disclaimer,
.suggestion-result__pass {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.suggestion-result__pass {
  color: var(--color-info-text);
}

.suggestion-result__dismiss {
  align-self: flex-start;
  min-height: 26px;
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.suggestion-result__dismiss:hover {
  border-color: var(--color-border-strong);
  color: var(--color-text);
}

.suggestion-hint {
  margin: 0;
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.5;
}

.suggestion-hint--error {
  color: var(--color-danger-strong);
}
</style>
