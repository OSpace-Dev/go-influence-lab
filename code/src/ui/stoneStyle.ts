/**
 * 棋子外观：三种可切换的样式与它们的配色数据。
 *
 * 这里只描述「棋子长什么样」的静态数据，不涉及盘面、手数或势力计算；
 * 由界面把选中的样式传给 `GoBoard`，由棋盘负责把数据画成 SVG 渐变与轻量表面细节。
 * 约束：
 * - 只有圆形棋子与轻量渐变/高光/底影，不引入 3D、图片或动画。
 * - 黑白保持中性或极低饱和色相，不与势力示意的墨绿/藏蓝混淆。
 * - 素面样式即原版实色，完全交给 CSS 令牌，不生成渐变。
 */

import type { Color } from '../domain/board';

/** 三种棋子样式；`jade` 为默认。 */
export type StoneStyle = 'jade' | 'yunzi' | 'plain';

/** 一个渐变色标（`offset` 取 0..1）。 */
export type StoneGradientStop = Readonly<{ offset: number; color: string }>;

/** 棋子表面的柔和主光点（仅对非素面样式提供更自然的球面过渡）。 */
export type StoneHighlight = Readonly<{
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotate: number;
  color: string;
  opacity: number;
}>;

/**
 * 单色棋子的表面：
 * - `gradient` 非空时用径向渐变（`fx`/`fy` 为焦点位置，`radius` 为半径，均取 0..1）；
 * - 为空时用 `solid` 实色（素面样式）；
 * - `highlight` 与 `rim` 可选，为玉质/云子增加温润光泽与边缘收光。
 */
export type StoneFinish = Readonly<{
  gradient: Readonly<{
    fx: number;
    fy: number;
    radius: number;
    stops: readonly StoneGradientStop[];
  }> | null;
  solid: string;
  edge: string;
  edgeWidth?: number;
  highlight?: StoneHighlight | null;
  rim?: Readonly<{ color: string; opacity: number }> | null;
}>;

export type StoneStyleDefinition = Readonly<{
  id: StoneStyle;
  label: string;
  description: string;
  /** 棋子落地轻影强度（素面更轻，玉质/云子略具立体厚度）。 */
  shadowOpacity: number;
  black: StoneFinish;
  white: StoneFinish;
}>;

/** 素面样式沿用原样式令牌，避免把既有色值复制成第二份事实来源。 */
const PLAIN_BLACK: StoneFinish = {
  gradient: null,
  solid: 'var(--color-stone-black)',
  edge: 'var(--color-stone-black-edge)',
  edgeWidth: 1,
  highlight: null,
  rim: null,
};

const PLAIN_WHITE: StoneFinish = {
  gradient: null,
  solid: 'var(--color-stone-white)',
  edge: 'var(--color-stone-white-edge)',
  edgeWidth: 1.05,
  highlight: null,
  rim: null,
};

/**
 * 温润玉质：墨玉黑带微冷青灰光泽、深墨收边；羊脂白偏温润米玉、边缘淡青灰；
 * 左上柔和漫反射加极轻内圈光感，通透而不抢眼，不与势力色混淆。
 */
const JADE: StoneStyleDefinition = {
  id: 'jade',
  label: '温润玉质',
  description: '墨玉黑润泽沉静、羊脂白温润通透；默认',
  shadowOpacity: 0.3,
  black: {
    gradient: {
      fx: 0.31,
      fy: 0.27,
      radius: 0.76,
      stops: [
        { offset: 0, color: '#535f64' },
        { offset: 0.24, color: '#343e43' },
        { offset: 0.62, color: '#1d2429' },
        { offset: 0.88, color: '#12181c' },
        { offset: 1, color: '#0c1114' },
      ],
    },
    solid: '#222a2f',
    edge: '#0a0f12',
    edgeWidth: 0.9,
    highlight: {
      cx: -3.9,
      cy: -4.4,
      rx: 4.5,
      ry: 2.7,
      rotate: -32,
      color: '#dce7ea',
      opacity: 0.16,
    },
    rim: {
      color: '#889ca3',
      opacity: 0.22,
    },
  },
  white: {
    gradient: {
      fx: 0.31,
      fy: 0.26,
      radius: 0.78,
      stops: [
        { offset: 0, color: '#ffffff' },
        { offset: 0.38, color: '#fbf7ef' },
        { offset: 0.74, color: '#ece5d7' },
        { offset: 0.92, color: '#dcd5c6' },
        { offset: 1, color: '#cfc8b9' },
      ],
    },
    solid: '#f5efe3',
    edge: '#a8aeae',
    edgeWidth: 0.95,
    highlight: {
      cx: -3.8,
      cy: -4.3,
      rx: 4.4,
      ry: 2.6,
      rotate: -32,
      color: '#ffffff',
      opacity: 0.62,
    },
    rim: {
      color: '#ffffff',
      opacity: 0.45,
    },
  },
};

/** 经典云子：哑光炭黑（微透松烟暖绿调）与暖象牙白（蛤碁石温润感），高光更收敛，手感扎实。 */
const YUNZI: StoneStyleDefinition = {
  id: 'yunzi',
  label: '经典云子',
  description: '哑光松烟黑与暖象牙白，质感厚实、少反光',
  shadowOpacity: 0.28,
  black: {
    gradient: {
      fx: 0.35,
      fy: 0.31,
      radius: 0.68,
      stops: [
        { offset: 0, color: '#45463f' },
        { offset: 0.36, color: '#2e2f2a' },
        { offset: 0.76, color: '#1d1d19' },
        { offset: 1, color: '#121210' },
      ],
    },
    solid: '#262622',
    edge: '#0e0e0c',
    edgeWidth: 0.95,
    highlight: {
      cx: -3.2,
      cy: -3.6,
      rx: 3.8,
      ry: 2.3,
      rotate: -28,
      color: '#d8dbc9',
      opacity: 0.08,
    },
    rim: {
      color: '#737668',
      opacity: 0.16,
    },
  },
  white: {
    gradient: {
      fx: 0.35,
      fy: 0.31,
      radius: 0.7,
      stops: [
        { offset: 0, color: '#fffcf4' },
        { offset: 0.44, color: '#f5eedf' },
        { offset: 0.8, color: '#e4d9c3' },
        { offset: 1, color: '#d2c4aa' },
      ],
    },
    solid: '#f1e9d8',
    edge: '#a89a82',
    edgeWidth: 1,
    highlight: {
      cx: -3.2,
      cy: -3.6,
      rx: 3.9,
      ry: 2.4,
      rotate: -28,
      color: '#fffef9',
      opacity: 0.42,
    },
    rim: {
      color: '#fffdf7',
      opacity: 0.32,
    },
  },
};

/** 素面黑白：原版实色与清晰轮廓，极简高辨识。 */
const PLAIN: StoneStyleDefinition = {
  id: 'plain',
  label: '素面黑白',
  description: '原版实色与轮廓，辨识度最高',
  shadowOpacity: 0.14,
  black: PLAIN_BLACK,
  white: PLAIN_WHITE,
};

/** 选择器顺序：默认样式在最前。 */
export const STONE_STYLES = [JADE, YUNZI, PLAIN] as const satisfies readonly StoneStyleDefinition[];

export const DEFAULT_STONE_STYLE: StoneStyle = JADE.id;

/** 棋盘渲染棋子时使用的两种颜色（与 `Color` 一致）。 */
export const STONE_COLORS = ['black', 'white'] as const satisfies readonly Color[];

/** 类型守卫：用于原生 `select` 的 `change` 事件取值。 */
export function isStoneStyle(value: unknown): value is StoneStyle {
  return STONE_STYLES.some((style) => style.id === value);
}

/**
 * 按 id 取样式定义；未知值回落到默认样式，
 * 以便持久化或外部传参失效时界面仍然可用。
 */
export function stoneStyleDefinition(id: StoneStyle | string | null | undefined): StoneStyleDefinition {
  return STONE_STYLES.find((style) => style.id === id) ?? JADE;
}