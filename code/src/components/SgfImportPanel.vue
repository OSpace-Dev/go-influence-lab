<script setup lang="ts">
/**
 * 本地棋谱导入面板（研习工作区右侧）。
 *
 * 产品边界：
 * - **纯本地**：用 `<input type="file">` 读取用户自己选的文件，不上传、不联网、不写入任何存储；
 * - **无教学层**：导入的棋谱只回放着法与原始批注，本面板不产出任何讲解、评价或胜负判断，
 *   并显式声明「非 AI 复盘」；
 * - **失败不破坏现场**：错误只显示在本面板内，当前棋谱与盘面保持不变，可继续浏览。
 */

import { computed, useTemplateRef } from 'vue';

import type { SgfImportSession } from '../composables/useSgfImportSession';
import { recordTitle } from '../domain/sgf';

const props = defineProps<{
  session: SgfImportSession;
  /** 是否正在显示导入的棋谱（false 时显示内置棋例）。 */
  active: boolean;
}>();

const emit = defineEmits<{
  /** 用户选中了本地文件。 */
  pick: [file: File];
  /** 退出导入、回到内置棋例。 */
  exit: [];
}>();

const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
/** 未导入时的选文件按钮：退出导入后焦点回到这里，而不是掉到 body。 */
const pickButton = useTemplateRef<HTMLButtonElement>('pickButton');

function focusPick(): void {
  pickButton.value?.focus({ preventScroll: false });
}

defineExpose({ focusPick });

const record = computed(() => props.session.record.value);
const title = computed(() => (record.value === null ? null : recordTitle(record.value)));

const metaChips = computed(() => {
  const current = record.value;
  if (current === null) {
    return [];
  }
  const meta = current.metadata;
  const chips: { label: string; value: string }[] = [];

  if (meta.blackPlayer !== null) {
    chips.push({ label: '黑', value: withRank(meta.blackPlayer, meta.blackRank) });
  }
  if (meta.whitePlayer !== null) {
    chips.push({ label: '白', value: withRank(meta.whitePlayer, meta.whiteRank) });
  }
  if (meta.result !== null) {
    chips.push({ label: '结果', value: meta.result });
  }
  if (meta.date !== null) {
    chips.push({ label: '日期', value: meta.date });
  }
  if (meta.event !== null) {
    chips.push({ label: '赛事', value: meta.event });
  }
  if (meta.place !== null) {
    chips.push({ label: '地点', value: meta.place });
  }
  if (meta.handicap !== null) {
    chips.push({ label: '让子', value: String(meta.handicap) });
  }
  if (meta.komi !== null) {
    chips.push({ label: '贴目', value: String(meta.komi) });
  }
  if (meta.rules !== null) {
    chips.push({ label: '规则', value: meta.rules });
  }
  return chips;
});

const setupText = computed(() => {
  const current = record.value;
  if (current === null) {
    return null;
  }
  const { black, white } = current.setup;
  if (black.length === 0 && white.length === 0) {
    return null;
  }
  return `初局摆子：黑 ${black.length} 子 / 白 ${white.length} 子（摆子不计手数）`;
});

const firstColorText = computed(() => {
  const current = record.value;
  if (current === null) {
    return null;
  }
  return current.firstColor === 'white' ? '白先' : '黑先';
});

function withRank(player: string, rank: string | null): string {
  return rank === null ? player : `${player} ${rank}`;
}

function openPicker(): void {
  fileInput.value?.click();
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file !== undefined) {
    emit('pick', file);
  }
  // 允许重复选择同一个文件（重新触发 change）。
  input.value = '';
}
</script>

<template>
  <section class="card" aria-labelledby="sgf-import-heading">
    <div class="card__head">
      <h2 id="sgf-import-heading" class="card__title">本地棋谱导入</h2>
      <span class="card__badge">仅主线 · 纯本地</span>
    </div>

    <!-- 未导入：说明边界 + 选择文件 -->
    <template v-if="!active">
      <p class="import-note">
        选择自己电脑上的 <code>.sgf</code> 棋谱（19 路 <code>FF[4]</code> 或历史纯着法棋谱）。
        <strong>不上传、不联网</strong>，读取后只在本页回放主线。
      </p>

      <button
        ref="pickButton"
        type="button"
        class="btn btn--accent btn--block"
        :disabled="session.loading.value"
        @click="openPicker"
      >
        {{ session.loading.value ? '正在读取…' : '选择本地 SGF 文件' }}
      </button>

      <p class="import-boundary">
        导入的棋谱<strong>没有教学层</strong>：只回放着法与棋谱自带批注，本工具不生成讲解、评价或胜率。
        导入后默认打开<strong>全盘势力示意</strong>（固定半径几何模型，非地盘、非胜率、不判死活），
        可用棋盘上方的「全盘势力 / 仅本手变化 / 隐藏」随时切换，侧栏另有双方读数。
        回放时点棋盘下方的「从第 N 手试下」可以自己的下法接着摆（本地临时变化，不写回棋谱）。
      </p>
    </template>

    <!-- 已导入：文件名 + 元数据 + 局限声明 + 退出 -->
    <template v-else>
      <div class="file-row">
        <div class="file-row__main">
          <span class="file-row__label">当前棋谱</span>
          <strong class="file-row__name">{{ session.fileName.value ?? '未命名文件' }}</strong>
        </div>
        <button type="button" class="btn btn--sm" @click="emit('exit')">
          退出导入
        </button>
      </div>

      <div v-if="record !== null" class="sgf-meta">
        <p class="sgf-meta__title">{{ title }}</p>
        <dl v-if="metaChips.length > 0" class="sgf-meta__chips">
          <div v-for="chip in metaChips" :key="chip.label" class="meta-chip">
            <dt class="meta-chip__label">{{ chip.label }}</dt>
            <dd class="meta-chip__value">{{ chip.value }}</dd>
          </div>
        </dl>
        <p class="sgf-meta__summary">
          主线 {{ record.moves.length }} 手 · {{ firstColorText }}
          <span v-if="setupText !== null"> · {{ setupText }}</span>
        </p>
        <p class="sgf-meta__captures">
          终局提子：黑 {{ record.snapshots[record.snapshots.length - 1]!.captures.black }} /
          白 {{ record.snapshots[record.snapshots.length - 1]!.captures.white }}
        </p>
      </div>

      <!-- 局限必须显式声明，不允许静默 -->
      <ul v-if="record !== null && record.warnings.length > 0" class="sgf-warnings">
        <li v-for="warning in record.warnings" :key="warning" class="sgf-warnings__item">
          {{ warning }}
        </li>
      </ul>

      <!-- 当前手批注：纯文本，不解析 HTML。试下期间不显示本手批注，避免把原谱批注误认成对试下的点评。 -->
      <div v-if="session.currentComment.value !== null" class="sgf-comment">
        <span class="sgf-comment__tag">本手批注（棋谱原文）</span>
        <p class="sgf-comment__text">{{ session.currentComment.value }}</p>
      </div>
      <p v-else-if="session.trialActive.value" class="sgf-comment__empty">
        试下中：原谱没有针对这些试下手的批注（锚点那一手的原谱批注见右侧试下明细卡片）。
      </p>
      <p v-else-if="session.step.value > 0" class="sgf-comment__empty">
        这一手在棋谱里没有批注。
      </p>

      <button
        type="button"
        class="btn btn--block"
        :disabled="session.loading.value"
        @click="openPicker"
      >
        换一个本地文件
      </button>
    </template>

    <!-- 错误：只影响本面板，不动盘面 -->
    <p v-if="session.error.value !== null" class="import-error" role="alert">
      <strong>导入失败：</strong>{{ session.error.value }}
    </p>

    <input
      ref="fileInput"
      type="file"
      accept=".sgf,application/x-go-sgf,text/plain"
      class="visually-hidden"
      tabindex="-1"
      aria-hidden="true"
      @change="onFileChange"
    />
  </section>
</template>

<style scoped>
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
}

.import-note {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}

.import-note strong {
  color: var(--color-accent-strong);
  font-weight: 650;
}

.import-note code,
code {
  padding: 1px 4px;
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 6px 12px;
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

.btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.6;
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

.btn--block {
  width: 100%;
}

.import-boundary {
  padding: 8px 10px;
  border: 1px solid var(--color-info-border);
  border-left: 3px solid var(--color-info);
  border-radius: var(--radius-xs);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 11.5px;
  line-height: 1.5;
}

.file-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.file-row__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.file-row__label {
  color: var(--color-text-faint);
  font-size: 11px;
}

.file-row__name {
  overflow: hidden;
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sgf-meta {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sgf-meta__title {
  color: var(--color-text);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.4;
}

.sgf-meta__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.meta-chip {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  padding: 2px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
}

.meta-chip__label {
  color: var(--color-text-faint);
  font-size: 10.5px;
}

.meta-chip__value {
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
}

.sgf-meta__summary,
.sgf-meta__captures {
  color: var(--color-text-muted);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}

.sgf-warnings {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding: 9px 10px 9px 24px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  list-style: disc;
}

.sgf-warnings__item {
  color: var(--color-accent-strong);
  font-size: 11.5px;
  line-height: 1.5;
}

.sgf-comment {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
}

.sgf-comment__tag {
  color: var(--color-info-text);
  font-size: 11px;
  font-weight: 700;
}

.sgf-comment__text {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.sgf-comment__empty {
  color: var(--color-text-faint);
  font-size: 11.5px;
}

.import-error {
  padding: 9px 11px;
  border: 1px solid var(--color-danger-border);
  border-left: 3px solid var(--color-danger);
  border-radius: var(--radius-xs);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-size: 12px;
  line-height: 1.5;
}

.import-error strong {
  font-weight: 700;
}
</style>