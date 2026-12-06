<script setup lang="ts">
/**
 * 人机对局棋局库模态对话框：
 * - 原生 <dialog> 实现完整键盘与焦点管理（Esc 关闭、焦点陷阱）
 * - 承载 GameLibraryPanel 的筛选、分页、改名、归档等全部功能
 * - 打开时自动聚焦列表，关闭时焦点返还给开启按钮
 * - 只读浏览不影响当前打开的活动棋局或引擎状态
 */

import { nextTick, useTemplateRef, watch } from 'vue';

import type { GameFilter, GameRecord } from '../api/gamesClient';
import type { LibraryError, LibraryStatus } from '../composables/useGameLibrary';
import GameLibraryPanel from './GameLibraryPanel.vue';

const props = defineProps<{
  isOpen: boolean;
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
  loadError: string;
  triggerRef?: HTMLElement | null;
}>();

const emit = defineEmits<{
  close: [];
  'change-filter': [filter: GameFilter];
  'change-page': [page: number];
  refresh: [];
  open: [id: string];
  rename: [record: GameRecord, title: string];
  'toggle-archive': [record: GameRecord, archived: boolean];
}>();

const dialogRef = useTemplateRef<HTMLDialogElement>('dialogRef');
const closeRef = useTemplateRef<HTMLButtonElement>('closeRef');

watch(
  () => props.isOpen,
  async (isOpen) => {
    if (isOpen) {
      await nextTick();
      dialogRef.value?.showModal();
      await nextTick();
      // 打开后聚焦关闭按钮，然后让用户 Tab 进入列表
      closeRef.value?.focus();
    } else {
      dialogRef.value?.close();
    }
  },
);

function onDialogClose(): void {
  emit('close');
  // 关闭后焦点返还给触发按钮
  if (props.triggerRef) {
    props.triggerRef.focus({ preventScroll: true });
  }
}

// 阻止 dialog 的默认 Escape 处理，让 emit 触发状态更新
function onDialogCancel(evt: Event): void {
  evt.preventDefault();
  emit('close');
}


</script>

<template>
  <dialog
    ref="dialogRef"
    class="library-dialog"
    aria-labelledby="game-library-heading"
    @close="onDialogClose"
    @cancel="onDialogCancel"
  >
    <div class="library-dialog__overlay" @click="emit('close')"></div>

    <div class="library-dialog__container" role="document">
      <div class="library-dialog__head">
        <h2 id="game-library-heading" class="library-dialog__title">棋局库</h2>
        <button
          ref="closeRef"
          type="button"
          class="library-dialog__close"
          title="关闭棋局库（Esc 快捷键）"
          aria-label="关闭"
          @click="emit('close')"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="M5 5l10 10M15 5l-10 10"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>

      <div class="library-dialog__body">
        <p v-if="loadError" role="alert">{{ loadError }}</p>
        <GameLibraryPanel
          :filter="filter"
          :games="games"
          :total="total"
          :page="page"
          :page-count="pageCount"
          :can-prev-page="canPrevPage"
          :can-next-page="canNextPage"
          :status="status"
          :error="error"
          :active-game-id="activeGameId"
          :mutating-game-id="mutatingGameId"
          :loading-game-id="loadingGameId"
          @change-filter="emit('change-filter', $event)"
          @change-page="emit('change-page', $event)"
          @refresh="emit('refresh')"
          @open="emit('open', $event)"
          @rename="(record, title) => emit('rename', record, title)"
          @toggle-archive="(record, archived) => emit('toggle-archive', record, archived)"
        />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.library-dialog {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  border: none;
  border-radius: 0;
  background: transparent;
  max-width: none;
  max-height: none;
  width: 100%;
  height: 100%;
}

.library-dialog::backdrop {
  background: rgb(0 0 0 / 32%);
  backdrop-filter: blur(2px);
}

.library-dialog[open] {
  display: grid;
}

.library-dialog:not([open]) {
  display: none;
}

.library-dialog__overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  cursor: pointer;
}

.library-dialog__container {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
  max-width: 580px;
  max-height: 72vh;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: 0 20px 25px -5px rgb(0 0 0 / 20%);
  overflow: hidden;
}

.library-dialog__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface-elevated);
  flex: none;
}

.library-dialog__title {
  color: var(--color-text);
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.library-dialog__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  min-width: 32px;
  min-height: 32px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.library-dialog__close:hover {
  border-color: var(--color-border-strong);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.library-dialog__close svg {
  width: 16px;
  height: 16px;
}

.library-dialog__body {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}

@media (max-width: 640px) {
  .library-dialog {
    padding: 12px;
  }

  .library-dialog__container {
    max-width: 100%;
    max-height: 85vh;
  }

  .library-dialog__head {
    padding: 12px 14px;
  }

  .library-dialog__body {
    padding: 10px;
  }
}
</style>
