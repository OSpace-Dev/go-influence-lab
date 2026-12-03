/**
 * 本机棋局库列表会话：管理筛选（进行中 / 已结束 / 已归档）、分页、最近未完局提示、
 * 改名与归档/恢复（含 409 修订冲突提示与并发取消）。
 *
 * 职责边界：
 * - 只管理棋局库元信息列表，不直接写入棋局盘面快照；
 * - 当当前打开的对局保存或更新了元信息时，由调用方通过 `upsertRecord` 同步列表项，
 *   避免不必要的整页闪烁，必要时再调用 `refresh`。
 */

import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

import {
  createGamesAdapter,
  GamesApiError,
  type GameFilter,
  type GameRecord,
  type GamesAdapter,
} from '../api/gamesClient';
import { isAbortError } from '../api/katagoClient';

export const DEFAULT_LIBRARY_PAGE_SIZE = 10;

export type LibraryStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

export type LibraryError = Readonly<{
  code: string;
  message: string;
  isConflict: boolean;
}>;

export interface UseGameLibraryOptions {
  adapter?: GamesAdapter;
  pageSize?: number;
  initialFilter?: GameFilter;
  autoLoad?: boolean;
}

export type GameLibrarySession = Readonly<{
  filter: ComputedRef<GameFilter>;
  games: ComputedRef<readonly GameRecord[]>;
  total: ComputedRef<number>;
  page: ComputedRef<number>;
  pageSize: number;
  pageCount: ComputedRef<number>;
  canPrevPage: ComputedRef<boolean>;
  canNextPage: ComputedRef<boolean>;
  status: ComputedRef<LibraryStatus>;
  isUnavailable: ComputedRef<boolean>;
  error: ComputedRef<LibraryError | null>;
  mutatingGameId: ComputedRef<string | null>;
  recentActiveGame: ComputedRef<GameRecord | null>;
  load: (options?: Readonly<{ filter?: GameFilter; page?: number }>) => Promise<void>;
  refresh: () => Promise<void>;
  refreshRecentActive: () => Promise<void>;
  setFilter: (next: GameFilter) => Promise<void>;
  goToPage: (nextPage: number) => Promise<void>;
  renameGame: (record: GameRecord, nextTitle: string) => Promise<GameRecord | null>;
  setArchived: (record: GameRecord, archived: boolean) => Promise<GameRecord | null>;
  upsertRecord: (record: GameRecord) => void;
  clearError: () => void;
  cancelPending: () => void;
}>;

function matchesFilter(record: GameRecord, filter: GameFilter): boolean {
  if (filter === 'archived') {
    return record.archived;
  }
  if (record.archived) {
    return false;
  }
  const finished = record.snapshot.result === 'resigned' || record.snapshot.result === 'scored';
  return filter === 'finished' ? finished : !finished;
}

export function useGameLibrary(options: UseGameLibraryOptions = {}): GameLibrarySession {
  const adapter = options.adapter ?? createGamesAdapter();
  const pageSize = Math.max(1, options.pageSize ?? DEFAULT_LIBRARY_PAGE_SIZE);

  const filterState = shallowRef<GameFilter>(options.initialFilter ?? 'active');
  const pageState = shallowRef(1);
  const gamesState = shallowRef<readonly GameRecord[]>([]);
  const totalState = shallowRef(0);
  const statusState = shallowRef<LibraryStatus>('idle');
  const errorState = shallowRef<LibraryError | null>(null);
  const mutatingGameIdState = shallowRef<string | null>(null);
  const recentActiveGameState = shallowRef<GameRecord | null>(null);

  let loadController: AbortController | null = null;
  let recentController: AbortController | null = null;
  let loadToken = 0;

  const filter = computed(() => filterState.value);
  const games = computed(() => gamesState.value);
  const total = computed(() => totalState.value);
  const page = computed(() => pageState.value);
  const pageCount = computed(() => Math.max(1, Math.ceil(totalState.value / pageSize)));
  const canPrevPage = computed(() => pageState.value > 1 && statusState.value !== 'loading');
  const canNextPage = computed(
    () => pageState.value < pageCount.value && statusState.value !== 'loading',
  );
  const status = computed(() => statusState.value);
  const isUnavailable = computed(() => statusState.value === 'unavailable');
  const error = computed(() => errorState.value);
  const mutatingGameId = computed(() => mutatingGameIdState.value);
  const recentActiveGame = computed(() => recentActiveGameState.value);

  function abortLoad(): void {
    if (loadController !== null) {
      loadController.abort();
      loadController = null;
    }
  }

  function abortRecent(): void {
    if (recentController !== null) {
      recentController.abort();
      recentController = null;
    }
  }

  function cancelPending(): void {
    loadToken += 1;
    abortLoad();
    abortRecent();
  }

  async function refreshRecentActive(): Promise<void> {
    abortRecent();
    const controller = new AbortController();
    recentController = controller;
    try {
      const result = await adapter.listGames(
        { filter: 'active', limit: 1, offset: 0 },
        controller.signal,
      );
      if (controller.signal.aborted || recentController !== controller) {
        return;
      }
      recentController = null;
      recentActiveGameState.value = result.games[0] ?? null;
    } catch (cause) {
      if (controller.signal.aborted || isAbortError(cause)) {
        return;
      }
      recentController = null;
      if (cause instanceof GamesApiError && cause.unavailable) {
        recentActiveGameState.value = null;
      }
    }
  }

  async function load(
    loadOptions?: Readonly<{ filter?: GameFilter; page?: number }>,
  ): Promise<void> {
    const nextFilter = loadOptions?.filter ?? filterState.value;
    const nextPage = Math.max(1, loadOptions?.page ?? pageState.value);

    filterState.value = nextFilter;
    pageState.value = nextPage;

    abortLoad();
    const token = ++loadToken;
    const controller = new AbortController();
    loadController = controller;
    statusState.value = 'loading';
    errorState.value = null;

    try {
      const offset = (nextPage - 1) * pageSize;
      const result = await adapter.listGames(
        { filter: nextFilter, limit: pageSize, offset },
        controller.signal,
      );

      if (token !== loadToken || controller.signal.aborted) {
        return;
      }
      loadController = null;

      // 若当前页因归档/结束变空且存在上一页，自动退回末页。
      if (result.games.length === 0 && result.total > 0 && nextPage > 1) {
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
        if (lastPage < nextPage) {
          await load({ filter: nextFilter, page: lastPage });
          return;
        }
      }

      gamesState.value = result.games;
      totalState.value = result.total;
      statusState.value = 'ready';
      errorState.value = null;

      if (nextFilter === 'active' && nextPage === 1) {
        recentActiveGameState.value = result.games[0] ?? null;
      }
    } catch (cause) {
      if (token !== loadToken || controller.signal.aborted || isAbortError(cause)) {
        return;
      }
      loadController = null;
      if (cause instanceof GamesApiError) {
        statusState.value = cause.unavailable ? 'unavailable' : 'error';
        errorState.value = {
          code: cause.code,
          message: cause.message,
          isConflict: cause.isConflict,
        };
      } else {
        statusState.value = 'error';
        errorState.value = {
          code: 'UNKNOWN_ERROR',
          message: '读取棋局库失败，请稍后重试。',
          isConflict: false,
        };
      }
    }
  }

  async function refresh(): Promise<void> {
    await load({ filter: filterState.value, page: pageState.value });
  }

  async function setFilter(next: GameFilter): Promise<void> {
    if (next === filterState.value && statusState.value === 'ready') {
      return;
    }
    await load({ filter: next, page: 1 });
  }

  async function goToPage(nextPage: number): Promise<void> {
    const clamped = Math.min(Math.max(1, nextPage), pageCount.value);
    if (clamped === pageState.value && statusState.value === 'ready') {
      return;
    }
    await load({ filter: filterState.value, page: clamped });
  }

  function upsertRecord(record: GameRecord): void {
    const matchesCurrent = matchesFilter(record, filterState.value);
    const index = gamesState.value.findIndex((item) => item.id === record.id);

    if (matchesCurrent) {
      if (index >= 0) {
        const next = [...gamesState.value];
        next[index] = record;
        gamesState.value = Object.freeze(next);
      } else if (pageState.value === 1) {
        gamesState.value = Object.freeze([record, ...gamesState.value].slice(0, pageSize));
        totalState.value += 1;
      }
    } else if (index >= 0) {
      gamesState.value = Object.freeze(gamesState.value.filter((item) => item.id !== record.id));
      totalState.value = Math.max(0, totalState.value - 1);
    }

    if (matchesFilter(record, 'active')) {
      recentActiveGameState.value = record;
    } else if (recentActiveGameState.value?.id === record.id) {
      recentActiveGameState.value = null;
      void refreshRecentActive();
    }
  }

  async function renameGame(record: GameRecord, nextTitle: string): Promise<GameRecord | null> {
    const trimmed = nextTitle.trim();
    if (trimmed === '' || trimmed === record.title) {
      return null;
    }

    mutatingGameIdState.value = record.id;
    errorState.value = null;
    try {
      const updated = await adapter.patchGame(record.id, {
        revision: record.revision,
        title: trimmed,
      });
      upsertRecord(updated);
      return updated;
    } catch (cause) {
      if (cause instanceof GamesApiError) {
        errorState.value = {
          code: cause.code,
          message: cause.isConflict
            ? '这盘棋已在其他标签页更新，改名未保存；请刷新列表后再试。'
            : cause.message,
          isConflict: cause.isConflict,
        };
      } else {
        errorState.value = {
          code: 'UNKNOWN_ERROR',
          message: '修改棋局名称失败，请稍后重试。',
          isConflict: false,
        };
      }
      return null;
    } finally {
      if (mutatingGameIdState.value === record.id) {
        mutatingGameIdState.value = null;
      }
    }
  }

  async function setArchived(record: GameRecord, archived: boolean): Promise<GameRecord | null> {
    mutatingGameIdState.value = record.id;
    errorState.value = null;
    try {
      const updated = await adapter.patchGame(record.id, {
        revision: record.revision,
        archived,
      });
      upsertRecord(updated);
      // 归档/恢复会跨筛选桶移动记录，重新拉取当前页以保持分页总数和排序准确。
      await refresh();
      if (filterState.value !== 'active') {
        void refreshRecentActive();
      }
      return updated;
    } catch (cause) {
      if (cause instanceof GamesApiError) {
        errorState.value = {
          code: cause.code,
          message: cause.isConflict
            ? '这盘棋已在其他标签页更新，归档状态未改动；请刷新列表后再试。'
            : cause.message,
          isConflict: cause.isConflict,
        };
      } else {
        errorState.value = {
          code: 'UNKNOWN_ERROR',
          message: archived ? '归档棋局失败，请稍后重试。' : '恢复棋局失败，请稍后重试。',
          isConflict: false,
        };
      }
      return null;
    } finally {
      if (mutatingGameIdState.value === record.id) {
        mutatingGameIdState.value = null;
      }
    }
  }

  function clearError(): void {
    errorState.value = null;
  }

  onScopeDispose(() => {
    cancelPending();
  });

  if (options.autoLoad !== false) {
    void load();
  }

  return {
    filter,
    games,
    total,
    page,
    pageSize,
    pageCount,
    canPrevPage,
    canNextPage,
    status,
    isUnavailable,
    error,
    mutatingGameId,
    recentActiveGame,
    load,
    refresh,
    refreshRecentActive,
    setFilter,
    goToPage,
    renameGame,
    setArchived,
    upsertRecord,
    clearError,
    cancelPending,
  };
}
