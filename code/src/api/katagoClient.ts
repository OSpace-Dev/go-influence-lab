/**
 * KataGo 同源 HTTP 客户端适配器：只负责与本地服务通信并做严格响应校验。
 *
 * 约定：
 * - `GET /api/katago/health` -> `{ ready: boolean, humanReady?: boolean }`（服务未就绪时可能返回 503，缺省 `humanReady` 视为 `false`）
 * - `POST /api/katago/move` -> 请求 `{ moves: (number | null)[], level: 'beginner' | 'practice' | 'advanced' | 'challenge' }`，
 *   新对局同时传 `setup` 与 `aiColor`；缺省则按旧契约处理。
 *   `aiColor` 仅用于终局判断；分析执子方由初始盘面和手顺决定（也支持玩家回合的指导）。
 *   成功 200 返回 `{ move: number | null }`，错误返回 `{ code, message }`。
 * - 支持传入自定义 `fetch` 实现，便于测试与状态竞态验证。
 */

import type { AiMoveContext } from '../domain/aiGameRules';
import { POINT_COUNT } from '../domain/board';

export type AiLevel = 'beginner' | 'practice' | 'advanced' | 'challenge';

export type KataGoHealthResult =
  | Readonly<{ status: 'ready'; humanReady: boolean }>
  | Readonly<{ status: 'initializing'; humanReady: boolean; message: string }>
  | Readonly<{ status: 'unavailable'; code: string; message: string }>;

export class KataGoApiError extends Error {
  readonly code: string;
  readonly httpStatus: number | null;
  readonly retryable: boolean;

  constructor(
    code: string,
    message: string,
    options?: Readonly<{ httpStatus?: number | null; retryable?: boolean }>,
  ) {
    super(message);
    this.name = 'KataGoApiError';
    this.code = code;
    this.httpStatus = options?.httpStatus ?? null;
    this.retryable = options?.retryable ?? true;
  }
}

export type KataGoAdapter = Readonly<{
  checkHealth: (signal?: AbortSignal) => Promise<KataGoHealthResult>;
  requestMove: (
    moves: readonly (number | null)[],
    level: AiLevel,
    signal?: AbortSignal,
    context?: AiMoveContext,
  ) => Promise<number | null>;
}>;

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
    message: message ?? 'KataGo 服务返回异常。',
  };
}

function isValidMoveValue(value: unknown): value is number | null {
  if (value === null) {
    return true;
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < POINT_COUNT;
}

function defaultErrorMessageForStatus(status: number): Readonly<{ code: string; message: string }> {
  if (status === 404 || status === 405) {
    return {
      code: 'SERVICE_UNAVAILABLE',
      message: '未检测到本地 KataGo 服务（当前可能是纯静态部署）。',
    };
  }
  if (status === 409 || status === 429) {
    return {
      code: 'ENGINE_BUSY',
      message: 'KataGo 正在处理另一笔请求，请稍后重试。',
    };
  }
  if (status === 503) {
    return {
      code: 'ENGINE_NOT_READY',
      message: 'KataGo 引擎尚未就绪，请稍后重试。',
    };
  }
  if (status === 504) {
    return {
      code: 'ENGINE_TIMEOUT',
      message: 'KataGo 思考超时，盘面已保留，可重试应手。',
    };
  }
  return {
    code: `HTTP_${status}`,
    message: `KataGo 服务请求失败（HTTP ${status}），可重试应手。`,
  };
}

export function createKataGoAdapter(
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
): KataGoAdapter {
  async function checkHealth(signal?: AbortSignal): Promise<KataGoHealthResult> {
    let response: Response;
    try {
      const init: RequestInit = {
        method: 'GET',
        headers: { Accept: 'application/json' },
      };
      if (signal !== undefined) {
        init.signal = signal;
      }
      response = await fetchImpl('/api/katago/health', init);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      return {
        status: 'unavailable',
        code: 'NETWORK_ERROR',
        message: '无法连接本地 KataGo 服务，请确认服务已启动后重试。',
      };
    }

    const body = await readJsonSafely(response);
    if (isRecord(body) && typeof body.ready === 'boolean') {
      const humanReady = body.humanReady === true;
      if (body.ready && response.ok) {
        return { status: 'ready', humanReady };
      }
      const err = extractErrorPayload(body);
      return {
        status: 'initializing',
        humanReady,
        message: err?.message ?? 'KataGo 引擎正在加载模型或初始化，请稍候重试。',
      };
    }

    if (response.status === 503) {
      const err = extractErrorPayload(body);
      return {
        status: 'initializing',
        humanReady: false,
        message: err?.message ?? 'KataGo 引擎尚未就绪，请稍候重试。',
      };
    }

    const err = extractErrorPayload(body) ?? defaultErrorMessageForStatus(response.status);
    return {
      status: 'unavailable',
      code: err.code,
      message: err.message,
    };
  }

  async function requestMove(
    moves: readonly (number | null)[],
    level: AiLevel,
    signal?: AbortSignal,
    context?: AiMoveContext,
  ): Promise<number | null> {
    let response: Response;
    try {
      const init: RequestInit = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ moves: [...moves], level, ...context }),
      };
      if (signal !== undefined) {
        init.signal = signal;
      }
      response = await fetchImpl('/api/katago/move', init);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      throw new KataGoApiError(
        'NETWORK_ERROR',
        '与本地 KataGo 服务断开连接，当前盘面已保留，可重试应手。',
      );
    }

    const body = await readJsonSafely(response);
    if (!response.ok) {
      const err = extractErrorPayload(body) ?? defaultErrorMessageForStatus(response.status);
      throw new KataGoApiError(err.code, err.message, {
        httpStatus: response.status,
        retryable: response.status !== 400,
      });
    }

    if (!isRecord(body) || !('move' in body) || !isValidMoveValue(body.move)) {
      throw new KataGoApiError(
        'INVALID_RESPONSE',
        'KataGo 返回了无法识别的着法数据，当前盘面未改动，请重试。',
        { httpStatus: response.status },
      );
    }

    return body.move;
  }

  return {
    checkHealth,
    requestMove,
  };
}
