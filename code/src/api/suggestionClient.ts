/**
 * 指导棋建议的数据通道：**复用** `POST /api/katago/move`，不新增接口、不扩权限，
 * 也不重复实现通信逻辑——直接调用 `createKataGoAdapter().requestMove`。
 *
 * 契约（与服务端一致）：
 * - 请求体 `{ moves, level, setup, aiColor }`，`setup` 与 `aiColor` **必须同时给出或同时缺省**；
 * - 缺省 context 表示**旧档语义**：只认双方连续停着终局，不做「机器自己连续三停」判定。
 *   旧档（`useAiGame.moveContext === undefined`）必须原样透传缺省，**不能补默认
 *   `setup`+`aiColor`**——那会把历史上机器的三次停着判成已终局，建议直接被拒。
 * - 有 context 时，`aiColor` 是**对局中 KataGo 一方的颜色**，不是这次被建议的一方：
 *   服务端只用它判断「机器自己有没有连续三停」。若把被建议的一方当作 `aiColor`，
 *   玩家自己的停着就会被算成机器的停着，历史会被误判为已终局。
 * - `level` 是**分析预算**，不是对局难度：固定用标准引擎档 `challenge`
 *   （256 visits，取引擎最高推荐点）。拟人档按策略随机采样，只适合陪练，
 *   拿它当「建议」会给出明显不是引擎首选的着法。
 * - 返回 `{ move: number | null }`：`null` 是合法的「停一手」，不是错误。
 *
 * 本模块只发一次「问一手」的请求：不落子、不停着、不写存档。
 */

import type { AiMoveContext } from '../domain/aiGameRules';
import { createKataGoAdapter, type AiLevel, type KataGoAdapter } from './katagoClient';

/** 建议使用的引擎档：标准引擎档（非拟人采样）。 */
export const SUGGESTION_LEVEL: AiLevel = 'challenge';

/** 一次建议请求的输入。`moves` 是请求那一刻的完整着手历史（含停着）。 */
export type SuggestionRequest = Readonly<{
  moves: readonly (number | null)[];
  /**
   * 对局上下文：`useAiGame.moveContext` 原样透传。
   * `undefined` = 旧档（只有双停终局），此时请求体不带 `setup`/`aiColor`。
   * 写成必填的联合类型（而不是可选属性）是为了让「旧档」在调用处显式表达。
   */
  context: AiMoveContext | undefined;
}>;

export type SuggestionPort = Readonly<{
  /** 返回建议落点；`null` 表示建议停一手。失败时抛 `KataGoApiError` 或中断错误。 */
  requestSuggestion: (request: SuggestionRequest, signal: AbortSignal) => Promise<number | null>;
}>;

export function createSuggestionPort(
  adapter: KataGoAdapter = createKataGoAdapter(),
): SuggestionPort {
  return {
    requestSuggestion: ({ moves, context }, signal) =>
      adapter.requestMove(moves, SUGGESTION_LEVEL, signal, context),
  };
}
