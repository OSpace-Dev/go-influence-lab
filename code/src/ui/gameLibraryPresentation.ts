/**
 * 棋局库呈现映射（纯函数，无 Vue 依赖）：
 * 把 GameRecord 格式化为中文状态、结局摘要、手数与紧凑更新时间。
 */

import type { GameFilter, GameRecord } from '../api/gamesClient';
import { gameTurnColor, historyScoringReason, oppositeGameColor } from '../domain/aiGameRules';
import { getAiLevelOption } from './aiLevels';

export const GAME_FILTER_OPTIONS = [
  { value: 'active', label: '进行中' },
  { value: 'finished', label: '已结束' },
  { value: 'archived', label: '已归档' },
] as const satisfies readonly { value: GameFilter; label: string }[];

export function isGameFinished(record: GameRecord): boolean {
  return record.snapshot.result === 'resigned' || record.snapshot.result === 'scored';
}

export function isScoringDraft(record: GameRecord): boolean {
  if (record.snapshot.result !== null) {
    return false;
  }
  return historyScoringReason(record.snapshot.moves, record.setup, oppositeGameColor(record.playerColor)) !== null;
}

export function isAiTurnInRecord(record: GameRecord): boolean {
  if (isGameFinished(record) || isScoringDraft(record)) {
    return false;
  }
  const nextColor = gameTurnColor(record.setup, record.snapshot.moves.length);
  return nextColor !== record.playerColor;
}

export function gameStatusLabel(record: GameRecord): string {
  if (record.snapshot.result === 'resigned') {
    const loser = record.playerColor === 'black' ? '黑方' : '白方';
    return `${loser}认输`;
  }
  if (record.snapshot.result === 'scored') {
    return '已确认数子';
  }
  if (isScoringDraft(record)) {
    return '待确认数子';
  }
  if (isAiTurnInRecord(record)) {
    return '待 AI 应手';
  }
  return '轮到你';
}

export function gamePlayerSideLabel(record: GameRecord): string {
  return record.playerColor === 'black' ? '执黑' : '执白';
}

export function gameLevelLabel(record: GameRecord): string {
  return getAiLevelOption(record.level).label;
}

export function gameMoveCountLabel(record: GameRecord): string {
  return `${record.snapshot.moves.length} 手`;
}

export function formatGameTime(iso: string, nowMs: number = Date.now()): string {
  const timeMs = Date.parse(iso);
  if (Number.isNaN(timeMs)) {
    return iso;
  }
  const diffSec = Math.floor((nowMs - timeMs) / 1000);
  if (diffSec < 60) {
    return '刚刚';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} 分钟前`;
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return `${diffHour} 小时前`;
  }
  const date = new Date(timeMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const nowDate = new Date(nowMs);
  const md = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.getFullYear() === nowDate.getFullYear()) {
    return md;
  }
  return `${date.getFullYear()}-${md}`;
}
