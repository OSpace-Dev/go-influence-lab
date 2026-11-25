/**
 * 势力示意的**呈现映射**：把领域数值翻译成 SVG 的视觉参数。
 *
 * 这里只负责「数值 → 颜色/大小/不透明度」，不改变领域计算的语义。
 * 关键约束：
 * - 固定尺度：不按当前盘面的最大值归一化，落子前后强弱可直接比较。
 * - 本手变化使用固定阈值；净值接近零**不等于**安全，用中性环单独表示。
 */

import type { InfluencePoint } from '../domain/influence';

/** 势力视图：全盘势力 / 仅本手变化 / 隐藏。 */
export type DisplayMode = 'full' | 'delta' | 'hidden';

/** 固定显示尺度：|net| 达到该值即视为该方向的最强影响。 */
export const INFLUENCE_DISPLAY_SCALE = 1.5;

/** 活动量（black + white）低于此值的空点不画任何势力标记。 */
export const INFLUENCE_ACTIVITY_MIN = 0.1;

/** |net| 低于此值视为双方接近，用中性环而非黑白填色。 */
export const NEUTRAL_NET_THRESHOLD = 0.12;

/** 本手变化的固定阈值：|delta| 低于此值不描边。 */
export const DELTA_THRESHOLD = 0.15;

/** 变化量达到「阈值 + 该值」即为最强描边。 */
export const DELTA_EMPHASIS_RANGE = 0.65;

/** 黑白填色的不透明度下限：数值很小也保持可见，避免被误读成「没有影响」。 */
const MIN_INFLUENCE_OPACITY = 0.22;

/** 单方向影响的圆心半径范围（viewBox 单位，棋盘格间距为 32）。 */
const INFLUENCE_RADIUS_MIN = 4.5;
const INFLUENCE_RADIUS_MAX = 11.5;

/** 中性环的半径（小且明显，区别于黑白大面积填色）。 */
const NEUTRAL_RADIUS_MIN = 3.5;
const NEUTRAL_RADIUS_MAX = 5;

export type InfluenceTone = 'black' | 'white' | 'neutral';

/** 一个空点的势力标记。 */
export type InfluenceMark = Readonly<{
  tone: InfluenceTone;
  /** 0..1，数值越大越强。 */
  strength: number;
  radius: number;
  opacity: number;
}>;

export type DeltaTone = 'toward-black' | 'toward-white';

/** 本手变化的描边标记。 */
export type DeltaMark = Readonly<{
  tone: DeltaTone;
  /** 0..1，数值越大描边越重。 */
  strength: number;
  strokeWidth: number;
}>;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value >= 1 ? 1 : value;
}

/**
 * 把一个空点的影响映射为标记；不需要标记时返回 `null`。
 *
 * - 双方影响都很弱（活动量低于下限）→ 不画。
 * - |net| 低于中性阈值但活动量足够 → 中性环，明确表示「接近但仍非安全」。
 * - 其余按 net 的正负着色（正黑负白），强度只取决于固定尺度下的 |net|。
 */
export function influenceMark(point: InfluencePoint): InfluenceMark | null {
  const activity = point.black + point.white;
  if (activity < INFLUENCE_ACTIVITY_MIN) {
    return null;
  }

  const magnitude = Math.abs(point.net);

  if (magnitude < NEUTRAL_NET_THRESHOLD) {
    const strength = clamp01(activity / (INFLUENCE_DISPLAY_SCALE * 2));
    return {
      tone: 'neutral',
      strength,
      radius: NEUTRAL_RADIUS_MIN + (NEUTRAL_RADIUS_MAX - NEUTRAL_RADIUS_MIN) * strength,
      opacity: MIN_INFLUENCE_OPACITY + 0.3 * strength,
    };
  }

  const strength = clamp01(magnitude / INFLUENCE_DISPLAY_SCALE);

  return {
    tone: point.net > 0 ? 'black' : 'white',
    strength,
    radius: INFLUENCE_RADIUS_MIN + (INFLUENCE_RADIUS_MAX - INFLUENCE_RADIUS_MIN) * strength,
    opacity: MIN_INFLUENCE_OPACITY + 0.58 * strength,
  };
}

/**
 * 统计本手变化越过固定阈值的空点数量，供界面给出「这一手改变了多少」的粗略提示。
 * 与 `deltaMark` 使用同一阈值，避免界面数字与棋盘描边不一致。
 */
export function countChangedPoints(moveDelta: readonly number[]): number {
  let count = 0;
  for (const delta of moveDelta) {
    if (deltaMark(delta) !== null) {
      count++;
    }
  }
  return count;
}

/**
 * 把本手变化量映射为描边；低于固定阈值返回 `null`。
 * 正值表示这一手让该点更偏黑，负值表示更偏白。
 */
export function deltaMark(delta: number): DeltaMark | null {
  if (!Number.isFinite(delta)) {
    return null;
  }

  const magnitude = Math.abs(delta);
  if (magnitude < DELTA_THRESHOLD) {
    return null;
  }

  const strength = clamp01((magnitude - DELTA_THRESHOLD) / DELTA_EMPHASIS_RANGE);

  return {
    tone: delta > 0 ? 'toward-black' : 'toward-white',
    strength,
    strokeWidth: 1.6 + 2.2 * strength,
  };
}