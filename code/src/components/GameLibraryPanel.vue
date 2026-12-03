<script setup lang="ts">
/**
 * 本机棋局库面板：支持按「进行中 / 已结束 / 已归档」筛选、分页、
 * 继续/查看任一盘、内联改名、归档/恢复（可撤回），以及显式发起新局。
 *
 * 视觉原则：
 * - 延续墨影棋室设计令牌，单层卡片无嵌套套娃；
 * - 每行紧凑展示标题、状态、手数、执色、对手档位与最近更新时间；
 * - 冲突/加载异常在面板内清晰可见并可直接刷新，不静默丢错。
 */

import { nextTick, shallowRef, useTemplateRef } from 'vue';

import type { GameFilter, GameRecord } from '../api/gamesClient';
import type { LibraryError, LibraryStatus } from '../composables/useGameLibrary';
import {
  formatGameTime,
  GAME_FILTER_OPTIONS,
  gameLevelLabel,
  gameMoveCountLabel,
  gamePlayerSideLabel,
  gameStatusLabel,
  isGameFinished,
} from '../ui/gameLibraryPresentation';

const props = defineProps<{
  filter: GameFilter;
  games: readonly GameRecord[];
  total: number;
  page: number;
  pageCount: number;
  canPrevPage: boolean;
  canNextPage: boolean;
  status: LibraryStatus;
  error: LibraryError | null;
  activeGameId: string | null;
  mutatingGameId: string | null;
  loadingGameId: string | null;
}>();

const emit = defineEmits<{
  'change-filter': [filter: GameFilter];
  'change-page': [page: number];
  refresh: [];
  open: [id: string];
  rename: [record: GameRecord, title: string];
  'toggle-archive': [record: GameRecord, archived: boolean];
}>();

const editingId = shallowRef<string | null>(null);
const editingTitle = shallowRef('');
const renameInputRef = useTemplateRef<HTMLInputElement>('renameInputRef');

function startRename(record: GameRecord): void {
  editingId.value = record.id;
  editingTitle.value = record.title;
  void nextTick(() => {
    renameInputRef.value?.focus();
    renameInputRef.value?.select();
  });
}

function cancelRename(): void {
  editingId.value = null;
  editingTitle.value = '';
}

function submitRename(record: GameRecord): void {
  const trimmed = editingTitle.value.trim();
  if (trimmed === '' || trimmed === record.title) {
    cancelRename();
    return;
  }
  editingId.value = null;
  emit('rename', record, trimmed);
}

function openActionLabel(record: GameRecord): string {
  if (props.activeGameId === record.id) {
    return '当前';
  }
  return isGameFinished(record) ? '查看盘面' : '继续';
}
</script>

<template>
  <section class="library" aria-labelledby="game-library-heading">
    <div class="library__head">
      <div class="library__title-row">
        <h2 id="game-library-heading" class="library__title">我的棋局</h2>
        <span class="library__count">{{ total }} 盘</span>
      </div>
      <button
        type="button"
        class="library__refresh"
        :disabled="status === 'loading'"
        @click="emit('refresh')"
      >
        {{ status === 'loading' ? '读取中…' : '刷新' }}
      </button>
    </div>

    <div class="library__tabs" role="tablist" aria-label="棋局筛选">
      <button
        v-for="option in GAME_FILTER_OPTIONS"
        :key="option.value"
        type="button"
        role="tab"
        class="library__tab"
        :class="{ 'library__tab--active': filter === option.value }"
        :aria-selected="filter === option.value"
        @click="emit('change-filter', option.value)"
      >
        {{ option.label }}
      </button>
    </div>

    <div
      v-if="error"
      class="library__alert"
      :class="{ 'library__alert--warn': error.isConflict }"
      role="alert"
    >
      <p class="library__alert-text">{{ error.message }}</p>
      <button type="button" class="library__alert-btn" @click="emit('refresh')">
        刷新列表
      </button>
    </div>

    <div v-if="status === 'unavailable'" class="library__empty">
      <p class="library__empty-title">本机棋局库服务未连接</p>
      <p class="library__empty-desc">
        当前可能是纯静态部署或服务尚未启动；试摆、规则对局与棋谱研习仍可正常使用。
      </p>
    </div>

    <div v-else-if="status === 'loading' && games.length === 0" class="library__empty">
      <p class="library__empty-title">正在读取棋局库…</p>
    </div>

    <div v-else-if="games.length === 0" class="library__empty">
      <p class="library__empty-title">
        <template v-if="filter === 'active'">暂无进行中的棋局</template>
        <template v-else-if="filter === 'finished'">暂无已结束的棋局</template>
        <template v-else>暂无已归档的棋局</template>
      </p>
      <p class="library__empty-desc">
        <template v-if="filter === 'active'">
          在上方选择执子与棋力后点击「新开一局」，每盘都会独立存档。
        </template>
        <template v-else-if="filter === 'finished'">
          认输或确认数子后的棋局会出现在这里，随时可打开查看盘面。
        </template>
        <template v-else>
          归档仅用于整理列表，不会删除棋局，随时可以恢复。
        </template>
      </p>
    </div>

    <ul v-else class="library__list">
      <li
        v-for="record in games"
        :key="record.id"
        class="game-row"
        :class="{ 'game-row--active': activeGameId === record.id }"
      >
        <div class="game-row__main">
          <form
            v-if="editingId === record.id"
            class="game-row__rename"
            @submit.prevent="submitRename(record)"
          >
            <input
              ref="renameInputRef"
              v-model="editingTitle"
              type="text"
              class="game-row__input"
              maxlength="60"
              aria-label="修改棋局名称"
              @keydown.esc.stop="cancelRename"
            />
            <button type="submit" class="row-btn row-btn--accent">保存</button>
            <button type="button" class="row-btn" @click="cancelRename">取消</button>
          </form>

          <template v-else>
            <div class="game-row__top">
              <strong class="game-row__title" :title="record.title">{{ record.title }}</strong>
              <span
                class="game-row__status"
                :class="{ 'game-row__status--done': isGameFinished(record) }"
              >
                {{ gameStatusLabel(record) }}
              </span>
            </div>

            <p class="game-row__meta">
              <span>{{ gamePlayerSideLabel(record) }}</span>
              <span>·</span>
              <span>{{ gameLevelLabel(record) }}</span>
              <span>·</span>
              <span>{{ gameMoveCountLabel(record) }}</span>
              <span>·</span>
              <span>{{ formatGameTime(record.updatedAt) }}</span>
            </p>
          </template>
        </div>

        <div v-if="editingId !== record.id" class="game-row__actions">
          <button
            type="button"
            class="row-btn"
            :class="{ 'row-btn--accent': activeGameId !== record.id }"
            :disabled="
              activeGameId === record.id ||
              loadingGameId === record.id ||
              mutatingGameId === record.id
            "
            @click="emit('open', record.id)"
          >
            {{ loadingGameId === record.id ? '载入中…' : openActionLabel(record) }}
          </button>

          <button
            type="button"
            class="row-btn"
            :disabled="mutatingGameId === record.id"
            @click="startRename(record)"
          >
            改名
          </button>

          <button
            type="button"
            class="row-btn"
            :disabled="mutatingGameId === record.id"
            @click="emit('toggle-archive', record, !record.archived)"
          >
            {{ record.archived ? '恢复' : '归档' }}
          </button>
        </div>
      </li>
    </ul>

    <nav v-if="pageCount > 1" class="library__pager" aria-label="棋局列表分页">
      <button
        type="button"
        class="row-btn"
        :disabled="!canPrevPage"
        @click="emit('change-page', page - 1)"
      >
        上一页
      </button>
      <span class="library__page-info">第 {{ page }} / {{ pageCount }} 页</span>
      <button
        type="button"
        class="row-btn"
        :disabled="!canNextPage"
        @click="emit('change-page', page + 1)"
      >
        下一页
      </button>
    </nav>
  </section>
</template>

<style scoped>
.library {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.library__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.library__title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.library__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.library__count {
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.library__refresh {
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}

.library__refresh:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  color: var(--color-accent-strong);
}

.library__refresh:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.library__tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.library__tab {
  min-height: 32px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.library__tab:hover:not(.library__tab--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.library__tab--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.library__alert {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--color-danger-border);
  border-left: 3px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
}

.library__alert--warn {
  border-color: var(--color-accent-border);
  border-left-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.library__alert-text {
  color: var(--color-danger-strong);
  font-size: 12px;
  line-height: 1.45;
}

.library__alert--warn .library__alert-text {
  color: var(--color-accent-strong);
}

.library__alert-btn {
  align-self: flex-start;
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.library__empty {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 10px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  text-align: center;
}

.library__empty-title {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 600;
}

.library__empty-desc {
  color: var(--color-text-muted);
  font-size: 11.5px;
  line-height: 1.48;
}

.library__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.game-row {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
  transition: border-color var(--duration-fast) var(--ease-standard);
}

.game-row--active {
  border-color: var(--color-accent-border);
  background: var(--color-surface-elevated);
}

.game-row__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.game-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.game-row__title {
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.game-row__status {
  flex: none;
  color: var(--color-accent-strong);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.game-row__status--done {
  color: var(--color-text-muted);
}

.game-row__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  color: var(--color-text-muted);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.game-row__rename {
  display: flex;
  gap: 6px;
  align-items: center;
}

.game-row__input {
  flex: 1 1 0;
  min-width: 0;
  min-height: 30px;
  padding: 4px 8px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg-stage);
  color: var(--color-text);
  font: inherit;
  font-size: 12.5px;
}

.game-row__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.row-btn {
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.row-btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.row-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.row-btn--accent {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.row-btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
}

.library__pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.library__page-info {
  color: var(--color-text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
</style>
