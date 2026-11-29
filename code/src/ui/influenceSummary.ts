/**
 * 双方势力的**汇总读数**：把逐点势力示意压成两行可对比的数字。
 *
 * 与棋盘上的菱形标记共用同一套阈值（`influenceMark`），因此「势力点」数量与
 * 棋盘上看得见的标记完全一致。仍然只是示意：
 * - 不按盘面最大值归一化，权重是固定尺度下的累计值；
 * - 只统计**空点**（棋子上不累计），被标记的空点才有资格计入「势力点」；
 * - 不判断死活、地盘或胜负，也没有任何胜负结论。
 */

import { POINT_COUNT, type Board, type Color } from '../domain/board';
import type { InfluencePoint } from '../domain/influence';
import { influenceMark } from './presentation';

/** 单方汇总：棋子数、势力点数量、这些点上的累计权重与占比。 */
export type SideSummary = Readonly<{
  color: Color;
  /** 盘上棋子数。 */
  stones: number;
  /** 有本方势力标记的空点数量（与棋盘标记一致）。 */
  points: number;
  /** 这些标记点上的本方累计权重（固定尺度，不做归一化）。 */
  weight: number;
  /** 权重占比 0..1；双方都为零时为 0。 */
  share: number;
}>;

export type InfluenceSummary = Readonly<{
  black: SideSummary;
  white: SideSummary;
  /** 双方影响接近的标记点数量（虚线小环）。 */
  neutralPoints: number;
  /** 有任意势力标记的空点总数。 */
  markedPoints: number;
  /** 盘上棋子总数。 */
  stones: number;
  /** 是否已出现任何势力标记（空盘为 `false`）。 */
  hasInfluence: boolean;
}>;

/** 占比显示：四舍五入到整数百分比。 */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) {
    return '0%';
  }
  return `${Math.round(Math.min(1, share) * 100)}%`;
}

/** 单方一行的紧凑读数：棋子数、势力点数量与示意占比。 */
export function sideSummaryText(side: SideSummary): string {
  return `${side.stones} 子 · ${side.points} 个势力点 · 示意占比 ${formatShare(side.share)}`;
}

/** 势力条的屏幕阅读器文案：只读两方示意占比，不给胜负。 */
export function influenceBarLabel(summary: InfluenceSummary): string {
  return `势力示意：黑 ${formatShare(summary.black.share)}，白 ${formatShare(summary.white.share)}`;
}

/**
 * 汇总盘面双方的势力示意。
 *
 * `influence` 必须与 `board` 由同一盘面计算（调用方从会话里成对读取），
 * 这里不重算，避免同一帧里棋盘与读数来自不同局面。
 *
 * - 棋子只计数，完全不参与势力权重（与 `calculateInfluence` 的约定一致）；
 * - 只有出现"被标记"空点的一方才计入势力点与权重，所以单色孤棋的另一方保持为 0。
 */
export function summarizeInfluence(
  board: Board,
  influence: readonly InfluencePoint[],
): InfluenceSummary {
  let blackStones = 0;
  let whiteStones = 0;
  let blackPoints = 0;
  let whitePoints = 0;
  let neutralPoints = 0;
  let blackWeight = 0;
  let whiteWeight = 0;

  for (let index = 0; index < POINT_COUNT; index++) {
    const color = board[index] ?? null;
    if (color === 'black') {
      blackStones++;
      continue;
    }
    if (color === 'white') {
      whiteStones++;
      continue;
    }

    const point = influence[index];
    if (point === undefined) {
      continue;
    }
    const mark = influenceMark(point);
    if (mark === null) {
      continue;
    }
    if (mark.tone === 'neutral') {
      neutralPoints++;
      continue;
    }
    if (mark.tone === 'black') {
      blackPoints++;
      blackWeight += point.black;
    } else {
      whitePoints++;
      whiteWeight += point.white;
    }
  }

  const totalWeight = blackWeight + whiteWeight;
  const share = (weight: number): number => (totalWeight > 0 ? weight / totalWeight : 0);
  const markedPoints = blackPoints + whitePoints + neutralPoints;

  return Object.freeze({
    black: Object.freeze({
      color: 'black',
      stones: blackStones,
      points: blackPoints,
      weight: blackWeight,
      share: share(blackWeight),
    }),
    white: Object.freeze({
      color: 'white',
      stones: whiteStones,
      points: whitePoints,
      weight: whiteWeight,
      share: share(whiteWeight),
    }),
    neutralPoints,
    markedPoints,
    stones: blackStones + whiteStones,
    hasInfluence: markedPoints > 0,
  });
}
