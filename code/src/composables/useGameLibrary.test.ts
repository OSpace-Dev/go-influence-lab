import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import {
  GamesApiError,
  type GameFilter,
  type GameRecord,
  type GamesAdapter,
} from '../api/gamesClient';
import { useGameLibrary, type GameLibrarySession, type UseGameLibraryOptions } from './useGameLibrary';

function makeRecord(id: string, overrides: Partial<GameRecord> = {}): GameRecord {
  return {
    id,
    revision: 1,
    title: `棋局 ${id}`,
    archived: false,
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:05:00.000Z',
    playerColor: 'black',
    level: 'practice',
    snapshot: { moves: [60], dead: [], result: null },
    ...overrides,
  };
}

function createMemoryGamesAdapter(initial: GameRecord[]) {
  const store = new Map<string, GameRecord>(initial.map((r) => [r.id, r]));
  let forceConflictOnce = false;

  const adapter: GamesAdapter = {
    async listGames({ filter, limit, offset }) {
      const filtered = [...store.values()].filter((record) => {
        if (filter === 'archived') return record.archived;
        if (record.archived) return false;
        const finished = record.snapshot.result === 'resigned' || record.snapshot.result === 'scored';
        return filter === 'finished' ? finished : !finished;
      });
      return {
        games: filtered.slice(offset, offset + limit),
        total: filtered.length,
      };
    },
    async createGame({ playerColor, level }) {
      const id = `g-${store.size + 1}`;
      const record = makeRecord(id, {
        revision: 0,
        playerColor,
        level,
        snapshot: { moves: [], dead: [], result: null },
      });
      store.set(id, record);
      return record;
    },
    async getGame(id) {
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '不存在', { httpStatus: 404 });
      }
      return found;
    },
    async saveSnapshot(id, revision, snapshot) {
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '不存在', { httpStatus: 404 });
      }
      if (found.revision !== revision) {
        throw new GamesApiError('REVISION_CONFLICT', '修订冲突', { httpStatus: 409, isConflict: true });
      }
      const next: GameRecord = { ...found, revision: found.revision + 1, snapshot };
      store.set(id, next);
      return next;
    },
    async patchGame(id, input) {
      if (forceConflictOnce) {
        forceConflictOnce = false;
        throw new GamesApiError('REVISION_CONFLICT', '其他标签已修改', { httpStatus: 409, isConflict: true });
      }
      const found = store.get(id);
      if (!found) {
        throw new GamesApiError('GAME_NOT_FOUND', '不存在', { httpStatus: 404 });
      }
      if (found.revision !== input.revision) {
        throw new GamesApiError('REVISION_CONFLICT', '修订冲突', { httpStatus: 409, isConflict: true });
      }
      const next: GameRecord = {
        ...found,
        revision: found.revision + 1,
        title: input.title ?? found.title,
        archived: input.archived ?? found.archived,
      };
      store.set(id, next);
      return next;
    },
  };

  return {
    adapter,
    store,
    triggerConflictOnce() {
      forceConflictOnce = true;
    },
  };
}

const scopes: ReturnType<typeof effectScope>[] = [];

function createLibrary(options: UseGameLibraryOptions): GameLibrarySession {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useGameLibrary(options));
  if (created === undefined) {
    throw new Error('useGameLibrary 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

describe('useGameLibrary 筛选、分页、改名与归档/恢复', () => {
  it('按进行中 / 已结束 / 已归档筛选并支持分页', async () => {
    const fake = createMemoryGamesAdapter([
      makeRecord('a1'),
      makeRecord('a2'),
      makeRecord('a3'),
      makeRecord('f1', { snapshot: { moves: [60], dead: [], result: 'resigned' } }),
      makeRecord('ar1', { archived: true }),
    ]);

    const lib = createLibrary({ adapter: fake.adapter, pageSize: 2, autoLoad: false });
    await lib.load();

    expect(lib.filter.value).toBe('active');
    expect(lib.total.value).toBe(3);
    expect(lib.pageCount.value).toBe(2);
    expect(lib.games.value.map((g) => g.id)).toEqual(['a1', 'a2']);
    expect(lib.recentActiveGame.value?.id).toBe('a1');

    await lib.goToPage(2);
    expect(lib.page.value).toBe(2);
    expect(lib.games.value.map((g) => g.id)).toEqual(['a3']);

    await lib.setFilter('finished' satisfies GameFilter);
    expect(lib.page.value).toBe(1);
    expect(lib.games.value.map((g) => g.id)).toEqual(['f1']);

    await lib.setFilter('archived' satisfies GameFilter);
    expect(lib.games.value.map((g) => g.id)).toEqual(['ar1']);
  });

  it('改名与归档/恢复更新修订号并自动同步筛选桶；409 冲突展示可见错误', async () => {
    const fake = createMemoryGamesAdapter([makeRecord('a1'), makeRecord('a2')]);
    const lib = createLibrary({ adapter: fake.adapter, pageSize: 10, autoLoad: false });
    await lib.load();

    const renamed = await lib.renameGame(lib.games.value[0]!, '星位定式练习');
    expect(renamed?.title).toBe('星位定式练习');
    expect(renamed?.revision).toBe(2);
    expect(lib.games.value[0]?.title).toBe('星位定式练习');

    // 归档后从 active 列表移出，可在 archived 桶恢复
    const archived = await lib.setArchived(lib.games.value[0]!, true);
    expect(archived?.archived).toBe(true);
    expect(lib.games.value.map((g) => g.id)).toEqual(['a2']);

    await lib.setFilter('archived');
    expect(lib.games.value.map((g) => g.id)).toEqual(['a1']);

    // 触发 409 冲突
    fake.triggerConflictOnce();
    const failed = await lib.setArchived(lib.games.value[0]!, false);
    expect(failed).toBeNull();
    expect(lib.error.value?.isConflict).toBe(true);

    // 正常恢复
    const restored = await lib.setArchived(lib.games.value[0]!, false);
    expect(restored?.archived).toBe(false);
    expect(lib.games.value).toHaveLength(0);
  });
});
