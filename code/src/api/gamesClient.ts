/**
 * 本机棋局库同源 HTTP 客户端适配器：严格遵循 `/api/games` 契约并做响应校验。
 *
 * 契约：
 * - `GET /api/games?filter=active|finished|archived&limit=...&offset=...` -> `{ games: GameRecord[], total: number }`
 * - `POST /api/games` body `{ playerColor, level, setup? }` -> `201 GameRecord`
 * - `GET /api/games/:id` -> `GameRecord`
 * - `PUT /api/games/:id` body `{ revision, snapshot }` -> `GameRecord`
 * - `PATCH /api/games/:id` body `{ revision, title?, archived? }` -> `GameRecord`
 * - `409` 表示修订冲突（其他标签页已写入更新版本），不得静默覆盖。
 */

import { isAiGameSetup, type AiGameSetup } from '../domain/aiGameRules';
import { POINT_COUNT, type Color } from '../domain/board';
import { isAbortError, type AiLevel } from './katagoClient';

export type GameFilter = 'active' | 'finished' | 'archived';

export type GameResult = null | 'resigned' | 'scored';

export type GameSnapshot = Readonly<{
  moves: readonly (number | null)[];
  dead: readonly number[];
  result: GameResult;
}>;

export type GameRecord = Readonly<{
  id: string;
  revision: number;
  title: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  playerColor: Color;
  level: AiLevel;
  /** Omitted for legacy records; their history only ends on a double pass. */
  setup?: AiGameSetup;
  snapshot: GameSnapshot;
}>;

export type GameListResponse = Readonly<{
  games: readonly GameRecord[];
  total: number;
}>;

export type ListGamesParams = Readonly<{
  filter: GameFilter;
  limit: number;
  offset: number;
}>;

export type CreateGameInput = Readonly<{
  playerColor: Color;
  level: AiLevel;
  /** New clients send even the default setup; omission is reserved for legacy play. */
  setup?: AiGameSetup;
}>;

export type UpdateGameMetaInput = Readonly<{
  revision: number;
  title?: string;
  archived?: boolean;
}>;

export class GamesApiError extends Error {
  readonly code: string;
  readonly httpStatus: number | null;
  readonly isConflict: boolean;
  readonly unavailable: boolean;
  readonly retryable: boolean;

  constructor(
    code: string,
    message: string,
    options?: Readonly<{
      httpStatus?: number | null;
      isConflict?: boolean;
      unavailable?: boolean;
      retryable?: boolean;
    }>,
  ) {
    super(message);
    this.name = 'GamesApiError';
    this.code = code;
    this.httpStatus = options?.httpStatus ?? null;
    this.isConflict = options?.isConflict ?? this.httpStatus === 409;
    this.unavailable = options?.unavailable ?? false;
    this.retryable = options?.retryable ?? !this.isConflict;
  }
}

export type GamesAdapter = Readonly<{
  listGames: (params: ListGamesParams, signal?: AbortSignal) => Promise<GameListResponse>;
  createGame: (input: CreateGameInput, signal?: AbortSignal) => Promise<GameRecord>;
  getGame: (id: string, signal?: AbortSignal) => Promise<GameRecord>;
  saveSnapshot: (
    id: string,
    revision: number,
    snapshot: GameSnapshot,
    signal?: AbortSignal,
  ) => Promise<GameRecord>;
  patchGame: (
    id: string,
    input: UpdateGameMetaInput,
    signal?: AbortSignal,
  ) => Promise<GameRecord>;
}>;

const VALID_COLORS = new Set<string>(['black', 'white']);
const VALID_LEVELS = new Set<string>(['beginner', 'practice', 'advanced', 'challenge']);
const VALID_RESULTS = new Set<unknown>([null, 'resigned', 'scored']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidPointIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < POINT_COUNT;
}

function isValidMoveValue(value: unknown): value is number | null {
  return value === null || isValidPointIndex(value);
}

function parseSnapshot(value: unknown): GameSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!Array.isArray(value.moves) || !value.moves.every(isValidMoveValue)) {
    return null;
  }
  if (!Array.isArray(value.dead) || !value.dead.every(isValidPointIndex)) {
    return null;
  }
  if (!VALID_RESULTS.has(value.result)) {
    return null;
  }
  return Object.freeze({
    moves: Object.freeze([...value.moves]),
    dead: Object.freeze([...value.dead]),
    result: value.result as GameResult,
  });
}

function parseGameRecord(value: unknown): GameRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    return null;
  }
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 0) {
    return null;
  }
  if (typeof value.title !== 'string') {
    return null;
  }
  if (typeof value.archived !== 'boolean') {
    return null;
  }
  if (typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string') {
    return null;
  }
  if (typeof value.playerColor !== 'string' || !VALID_COLORS.has(value.playerColor)) {
    return null;
  }
  if (typeof value.level !== 'string' || !VALID_LEVELS.has(value.level)) {
    return null;
  }
  const setup = value.setup;
  if (setup !== undefined && !isAiGameSetup(setup)) return null;
  const snapshot = parseSnapshot(value.snapshot);
  if (snapshot === null) {
    return null;
  }
  return Object.freeze({
    id: value.id,
    revision: value.revision,
    title: value.title,
    archived: value.archived,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    playerColor: value.playerColor as Color,
    level: value.level as AiLevel,
    ...(setup === undefined ? {} : { setup: Object.freeze({ handicap: setup.handicap, komi: setup.komi }) }),
    snapshot,
  });
}

function parseGameListResponse(value: unknown): GameListResponse | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!Array.isArray(value.games)) {
    return null;
  }
  if (typeof value.total !== 'number' || !Number.isInteger(value.total) || value.total < 0) {
    return null;
  }
  const games: GameRecord[] = [];
  for (const item of value.games) {
    const parsed = parseGameRecord(item);
    if (parsed === null) {
      return null;
    }
    games.push(parsed);
  }
  return Object.freeze({
    games: Object.freeze(games),
    total: value.total,
  });
}

async function readJsonSafely(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function extractErrorPayload(body: unknown): Readonly<{ code: string; message: string }> | null {
  if (!isRecord(body)) {
    return null;
  }
  const code = typeof body.code === 'string' && body.code.trim() !== '' ? body.code.trim() : null;
  const message =
    typeof body.message === 'string' && body.message.trim() !== '' ? body.message.trim() : null;
  if (code === null && message === null) {
    return null;
  }
  return {
    code: code ?? 'UNKNOWN_ERROR',
    message: message ?? '棋局库服务返回异常。',
  };
}

function buildHttpError(
  status: number,
  body: unknown,
  context: 'list' | 'create' | 'get' | 'save' | 'patch',
): GamesApiError {
  const payload = extractErrorPayload(body);

  if (status === 409) {
    return new GamesApiError(
      payload?.code ?? 'REVISION_CONFLICT',
      payload?.message ?? '这盘棋已在其他标签页更新，请重新载入后再继续，避免覆盖已保存进度。',
      { httpStatus: status, isConflict: true, retryable: false },
    );
  }

  if (status === 404 && (context === 'get' || context === 'save' || context === 'patch')) {
    return new GamesApiError(
      payload?.code ?? 'GAME_NOT_FOUND',
      payload?.message ?? '未找到该棋局记录，可能已被移除或服务不可用。',
      { httpStatus: status, unavailable: payload === null, retryable: false },
    );
  }

  if (status === 404 || status === 405) {
    return new GamesApiError(
      payload?.code ?? 'SERVICE_UNAVAILABLE',
      payload?.message ?? '未检测到本地棋局库服务（当前可能是纯静态部署）。',
      { httpStatus: status, unavailable: true, retryable: true },
    );
  }

  if (status === 400) {
    return new GamesApiError(
      payload?.code ?? 'INVALID_REQUEST',
      payload?.message ?? '提交的棋局数据未通过校验，请重新载入后重试。',
      { httpStatus: status, retryable: false },
    );
  }

  return new GamesApiError(
    payload?.code ?? `HTTP_${status}`,
    payload?.message ?? `棋局库服务请求失败（HTTP ${status}），请稍后重试。`,
    { httpStatus: status, retryable: true },
  );
}

export function createGamesAdapter(
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
): GamesAdapter {
  async function requestJson(
    url: string,
    init: RequestInit,
    context: 'list' | 'create' | 'get' | 'save' | 'patch',
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      throw new GamesApiError(
        'NETWORK_ERROR',
        '无法连接本地棋局库服务，请确认服务已启动后重试。',
        { unavailable: context === 'list', retryable: true },
      );
    }

    const body = await readJsonSafely(response);
    if (!response.ok) {
      throw buildHttpError(response.status, body, context);
    }
    if (body === null) {
      // 纯静态托管 SPA 回退可能对 /api/games 返回 200 HTML。
      throw new GamesApiError(
        'SERVICE_UNAVAILABLE',
        '未检测到本地棋局库服务（当前可能是纯静态部署）。',
        { httpStatus: response.status, unavailable: true, retryable: true },
      );
    }
    return body;
  }

  async function listGames(
    params: ListGamesParams,
    signal?: AbortSignal,
  ): Promise<GameListResponse> {
    const query = new URLSearchParams({
      filter: params.filter,
      limit: String(params.limit),
      offset: String(params.offset),
    });
    const init: RequestInit = {
      method: 'GET',
      headers: { Accept: 'application/json' },
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    const body = await requestJson(`/api/games?${query.toString()}`, init, 'list');
    const parsed = parseGameListResponse(body);
    if (parsed === null) {
      throw new GamesApiError(
        'INVALID_RESPONSE',
        '棋局列表响应格式异常，请稍后重试。',
        { retryable: true },
      );
    }
    return parsed;
  }

  async function createGame(input: CreateGameInput, signal?: AbortSignal): Promise<GameRecord> {
    const init: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        playerColor: input.playerColor,
        level: input.level,
        setup: input.setup,
      }),
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    const body = await requestJson('/api/games', init, 'create');
    const parsed = parseGameRecord(body);
    if (parsed === null) {
      throw new GamesApiError(
        'INVALID_RESPONSE',
        '新建棋局响应格式异常，请稍后重试。',
        { retryable: true },
      );
    }
    return parsed;
  }

  async function getGame(id: string, signal?: AbortSignal): Promise<GameRecord> {
    const init: RequestInit = {
      method: 'GET',
      headers: { Accept: 'application/json' },
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    const body = await requestJson(`/api/games/${encodeURIComponent(id)}`, init, 'get');
    const parsed = parseGameRecord(body);
    if (parsed === null) {
      throw new GamesApiError(
        'INVALID_RESPONSE',
        '棋局详情响应格式异常，请稍后重试。',
        { retryable: true },
      );
    }
    return parsed;
  }

  async function saveSnapshot(
    id: string,
    revision: number,
    snapshot: GameSnapshot,
    signal?: AbortSignal,
  ): Promise<GameRecord> {
    const init: RequestInit = {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        revision,
        snapshot: {
          moves: [...snapshot.moves],
          dead: [...snapshot.dead],
          result: snapshot.result,
        },
      }),
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    const body = await requestJson(`/api/games/${encodeURIComponent(id)}`, init, 'save');
    const parsed = parseGameRecord(body);
    if (parsed === null) {
      throw new GamesApiError(
        'INVALID_RESPONSE',
        '保存棋局响应格式异常，请重新载入确认最新进度。',
        { retryable: true },
      );
    }
    return parsed;
  }

  async function patchGame(
    id: string,
    input: UpdateGameMetaInput,
    signal?: AbortSignal,
  ): Promise<GameRecord> {
    const payload: Record<string, unknown> = { revision: input.revision };
    if (input.title !== undefined) {
      payload.title = input.title;
    }
    if (input.archived !== undefined) {
      payload.archived = input.archived;
    }
    const init: RequestInit = {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    };
    if (signal !== undefined) {
      init.signal = signal;
    }
    const body = await requestJson(`/api/games/${encodeURIComponent(id)}`, init, 'patch');
    const parsed = parseGameRecord(body);
    if (parsed === null) {
      throw new GamesApiError(
        'INVALID_RESPONSE',
        '更新棋局信息响应格式异常，请刷新列表。',
        { retryable: true },
      );
    }
    return parsed;
  }

  return {
    listGames,
    createGame,
    getGame,
    saveSnapshot,
    patchGame,
  };
}
