import { randomUUID } from 'node:crypto';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { AiGameSetup } from '../src/domain/aiGameRules';
import type { Color } from '../src/domain/board';
import { ServiceError } from './errors';
import type { Move } from './protocol';

export const GAME_LEVELS = ['beginner', 'practice', 'advanced', 'challenge'] as const;
export type GameLevel = typeof GAME_LEVELS[number];
export type GameFilter = 'active' | 'finished' | 'archived';
export type GameSnapshot = { moves: Move[]; dead: number[]; result: null | 'resigned' | 'scored' };
export type GameRecord = {
  id: string; revision: number; title: string; archived: boolean;
  createdAt: string; updatedAt: string; playerColor: Color; level: GameLevel; setup?: AiGameSetup; snapshot: GameSnapshot;
};

type GameRow = {
  id: string; revision: number; title: string; archived: number;
  created_at: string; updated_at: string; player_color: Color; level: GameLevel; setup: string | null; snapshot: string;
};
type Patch = { title?: string; archived?: boolean };
const columns = 'id, revision, title, archived, created_at, updated_at, player_color, level, snapshot, setup';
const rulesVersion = 1; // 19×19, simple ko, no suicide, area scoring. NULL setup denotes legacy play.
const databaseVersion = 2;

function toRecord(row: unknown): GameRecord {
  const game = row as GameRow;
  return {
    id: game.id, revision: game.revision, title: game.title, archived: game.archived === 1,
    createdAt: game.created_at, updatedAt: game.updated_at, playerColor: game.player_color,
    level: game.level, snapshot: JSON.parse(game.snapshot) as GameSnapshot,
    ...(game.setup === null ? {} : { setup: JSON.parse(game.setup) as AiGameSetup }),
  };
}

function transaction<T>(db: DatabaseSync, mode: 'BEGIN' | 'BEGIN IMMEDIATE', run: () => T): T {
  db.exec(mode);
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // Preserve the original error if SQLite already rolled back (e.g. a full disk).
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function migrate(db: DatabaseSync): void {
  transaction(db, 'BEGIN IMMEDIATE', () => {
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version === databaseVersion) return;
    if (version !== 0 && version !== 1) throw new Error('Unsupported game database version');
    if (version === 0) db.exec(`
      CREATE TABLE games (
        id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
        title TEXT NOT NULL,
        archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        player_color TEXT NOT NULL CHECK (player_color IN ('black', 'white')),
        level TEXT NOT NULL CHECK (level IN ('beginner', 'practice', 'advanced', 'challenge')),
        rules_version INTEGER NOT NULL CHECK (rules_version = ${rulesVersion}),
        snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
        finished INTEGER GENERATED ALWAYS AS (json_extract(snapshot, '$.result') IS NOT NULL) STORED
      ) STRICT;
      CREATE INDEX games_active_finished ON games (finished, updated_at DESC, id DESC) WHERE archived = 0;
      CREATE INDEX games_archived ON games (updated_at DESC, id DESC) WHERE archived = 1;
    `);
    db.exec(`
      ALTER TABLE games ADD COLUMN setup TEXT CHECK (setup IS NULL OR json_valid(setup));
      PRAGMA user_version = ${databaseVersion};
    `);
  });
}

export class GameStore {
  readonly #db: DatabaseSync;
  readonly #find: StatementSync;
  readonly #insert: StatementSync;
  readonly #save: StatementSync;
  readonly #patch: StatementSync;
  readonly #pages: Record<GameFilter, { list: StatementSync; count: StatementSync }>;

  constructor(path: string) {
    const db = new DatabaseSync(path, { timeout: 1000 });
    this.#db = db;
    try {
      migrate(db);
      const journal = db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode;
      if (journal !== 'wal' && !(path === ':memory:' && journal === 'memory')) {
        throw new Error('Unable to enable game database journal');
      }
      db.exec('PRAGMA synchronous = FULL');
      this.#find = db.prepare(`SELECT ${columns} FROM games WHERE id = ?`);
      this.#insert = db.prepare(`INSERT INTO games (${columns}, rules_version)
        VALUES (?, 0, '未命名棋局', 0, ?, ?, ?, ?, ?, ?, ${rulesVersion}) RETURNING ${columns}`);
      this.#save = db.prepare(`UPDATE games SET snapshot = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND revision = ? RETURNING ${columns}`);
      this.#patch = db.prepare(`UPDATE games SET title = coalesce(?, title), archived = coalesce(?, archived),
        revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? RETURNING ${columns}`);
      const page = (where: string) => ({
        list: db.prepare(`SELECT ${columns} FROM games WHERE ${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`),
        count: db.prepare(`SELECT count(*) AS total FROM games WHERE ${where}`),
      });
      this.#pages = {
        active: page('archived = 0 AND finished = 0'),
        finished: page('archived = 0 AND finished = 1'),
        archived: page('archived = 1'),
      };
    } catch (error) {
      db.close();
      throw error;
    }
  }

  close(): void { this.#db.close(); }

  create(playerColor: Color, level: GameLevel, setup?: AiGameSetup): GameRecord {
    const now = new Date().toISOString();
    const snapshot: GameSnapshot = { moves: [], dead: [], result: null };
    return toRecord(this.#insert.get(randomUUID(), now, now, playerColor, level, JSON.stringify(snapshot),
      setup === undefined ? null : JSON.stringify(setup)));
  }

  get(id: string): GameRecord {
    const row = this.#find.get(id);
    if (!row) throw new ServiceError('NOT_FOUND');
    return toRecord(row);
  }

  list(filter: GameFilter, limit: number, offset: number): { games: GameRecord[]; total: number } {
    const { count, list } = this.#pages[filter];
    // Keep rows and total in the same read snapshot.
    return transaction(this.#db, 'BEGIN', () => ({
      games: list.all(limit, offset).map(toRecord), total: Number(count.get()?.total),
    }));
  }

  save(id: string, revision: number, snapshot: GameSnapshot): GameRecord {
    return this.#mutate(id, () => this.#save.get(JSON.stringify(snapshot), new Date().toISOString(), id, revision));
  }

  patch(id: string, revision: number, patch: Patch): GameRecord {
    return this.#mutate(id, () => this.#patch.get(patch.title ?? null,
      patch.archived === undefined ? null : Number(patch.archived), new Date().toISOString(), id, revision));
  }

  #mutate(id: string, update: () => unknown): GameRecord {
    return transaction(this.#db, 'BEGIN IMMEDIATE', () => {
      const row = update();
      if (row) return toRecord(row);
      if (!this.#find.get(id)) throw new ServiceError('NOT_FOUND');
      throw new ServiceError('REVISION_CONFLICT');
    });
  }
}
