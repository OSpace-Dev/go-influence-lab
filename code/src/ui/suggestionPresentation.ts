/**
 * 指导棋建议的**呈现映射**：把建议落点、不可用原因和错误翻译成中文短句。
 *
 * 关键约束：
 * - 只说「本机引擎在这一手推荐哪一点」，不编造棋理讲解，也不承诺必胜。
 * - 「建议停一手」是合法建议（`null`），必须与「还没有建议」区分开。
 * - 不可用原因要能自我解释：为什么现在不给建议（不是你的回合 / 对局已结束 /
 *   引擎未就绪 / 正在保存），而不是干瘪的「不可用」。
 */

import { formatCoordinate } from '../domain/board';
import type { SuggestionBlockedReason } from '../composables/useMoveSuggestion';

/** 建议的定性说明：一条都必须与界面同时出现，避免把推荐读成「必胜」。 */
export const SUGGESTION_DISCLAIMER = '只是本机引擎对这一手的推荐，不是必胜，也不讲解棋理。';

/** 建议点位的文案：`null` 是「停一手」，不是「没建议」。 */
export function suggestionMoveLabel(move: number | null): string {
  return move === null ? '建议停一手' : `建议落子：${formatCoordinate(move)}`;
}

/** 给屏幕阅读器播报的一句（含边界说明）。 */
export function suggestionAnnouncement(move: number | null): string {
  return `${suggestionMoveLabel(move)}。${SUGGESTION_DISCLAIMER}`;
}

/** 现在不能给建议时的说明；返回空串表示「可以请求」。 */
export function blockedSuggestionText(reason: SuggestionBlockedReason | null): string {
  switch (reason) {
    case null:
      return '';
    case 'not-playing':
      return '对局已结束或已进入数子，不再给建议。';
    case 'ai-turn':
      return '现在是 KataGo 的回合，等它应手后就能请求建议。';
    case 'engine-unavailable':
      return '本地 KataGo 还未就绪，暂时无法分析；这不会影响你的棋局。';
    case 'board-locked':
      return '当前棋盘被锁住（保存中、保存失败或其他标签页已更新），先处理好存档再请求建议。';
    case 'history-too-long':
      return '这盘棋的着手数已到上限，无法再分析。';
  }
}

/** 请求失败的文案：已知错误码用更具体的话说清「可以重试」还是「与你无关」。 */
export function suggestionErrorText(code: string, message: string): string {
  switch (code) {
    case 'ENGINE_BUSY':
      return 'KataGo 正在处理另一笔请求，稍等片刻再点一次即可。';
    case 'ENGINE_TIMEOUT':
      return 'KataGo 这次分析超时了，你的棋局没有变化，可以重试。';
    case 'NETWORK_ERROR':
      return '连不上本地 KataGo 服务，请确认服务在运行后重试。';
    case 'INVALID_HISTORY':
      return '本地服务不认这盘棋的历史（可能是行棋方或对局设置不同步），建议本次不可用。';
    case 'INVALID_REQUEST':
      return '本地服务版本与界面不一致，暂时拿不到建议。';
    case 'SERVICE_UNAVAILABLE':
      return '当前可能是纯静态部署，没有本地 KataGo 服务，无法给建议。';
    default:
      return message.trim() === '' ? '这次没能取到建议，可稍后重试。' : message;
  }
}

/** 不可用提示与错误提示同时存在时只显示一条：错误更具体，优先展示。 */
export function suggestionHintText(
  reason: SuggestionBlockedReason | null,
  error: Readonly<{ code: string; message: string }> | null,
): string {
  if (error !== null) {
    return suggestionErrorText(error.code, error.message);
  }
  return blockedSuggestionText(reason);
}
