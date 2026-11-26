/**
 * 棋子外观：三种可切换的样式与它们的配色数据。
 *
 * 这里只描述「棋子长什么样」的静态数据，不涉及盘面、手数或势力计算；
 * 由界面把选中的样式传给 `GoBoard`，由棋盘负责把数据画成 SVG 渐变。
 * 约束：
 * - 只有圆形棋子与轻量渐变，不引入 3D、图片或动画。
 * - 黑白保持中性色相，不与势力示意的墨绿/藏蓝混淆。
 * - 素面样式即原版实色，完全交给 CSS 令牌，不生成渐变。
 */

import type { Color } from '../domain/board';

/** 三种棋子样式；`jade` 为默认。 */
export type StoneStyle = 'jade' | 'yunzi' | 'plain';

/** 一个渐变色标（`offset` 取 0..1）。 */
export type StoneGradientStop = Readonly<{ offset: number; color: string }>;

/**
 * 单色棋子的表面：
 * - `gradient` 非空时用径向渐变（`fx`/`fy` 为焦点位置，`radius` 为半径，均取 0..1）；
 * - 为空时用 `solid` 实色（素面样式）。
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
}>;

export type StoneStyleDefinition = Readonly<{
  id: StoneStyle;
  label: string;
  description: string;
  black: StoneFinish;
  white: StoneFinish;
}>;

/** 素面样式沿用原样式令牌，避免把既有色值复制成第二份事实来源。 */
const PLAIN_BLACK: StoneFinish = {
  gradient: null,
  solid: 'var(--color-stone-black)',
  edge: 'var(--color-stone-black-edge)',
};

const PLAIN_WHITE: StoneFinish = {
  gradient: null,
  solid: 'var(--color-stone-white)',
  edge: 'var(--color-stone-white-edge)',
};

/**
 * 温润玉质：墨玉走低饱和的冷青灰（明度极低，与势力示意的饱和墨绿/藏蓝区分开），
 * 羊脂白偏暖、边缘淡灰青；焦点略偏左上，形成柔光而不是清晰高光。
 */
const JADE: StoneStyleDefinition = {
  id: 'jade',
  label: '温润玉质',
  description: '墨玉黑边微青、羊脂白边淡灰青，柔光；默认',
  black: {
    gradient: {
      fx: 0.33,
      fy: 0.28,
      radius: 0.72,
      stops: [
        { offset: 0, color: '#3f484c' },
        { offset: 0.46, color: '#262e33' },
        { offset: 1, color: '#161c20' },
      ],
    },
    solid: '#262e33',
    edge: '#0e1317',
  },
  white: {
    gradient: {
      fx: 0.33,
      fy: 0.28,
      radius: 0.72,
      stops: [
        { offset: 0, color: '#fffdf7' },
        { offset: 0.52, color: '#f7f1e5' },
        { offset: 1, color: '#e4dccb' },
      ],
    },
    solid: '#f7f1e5',
    edge: '#b6bcbe',
  },
};

/** 经典云子：哑光炭黑与暖象牙白，高光更收敛，只保留一点体积感。 */
const YUNZI: StoneStyleDefinition = {
  id: 'yunzi',
  label: '经典云子',
  description: '哑光炭黑与暖象牙白，有体积但少反光',
  black: {
    gradient: {
      fx: 0.36,
      fy: 0.32,
      radius: 0.62,
      stops: [
        { offset: 0, color: '#3b3a35' },
        { offset: 0.55, color: '#282723' },
        { offset: 1, color: '#191815' },
      ],
    },
    solid: '#282723',
    edge: '#121110',
  },
  white: {
    gradient: {
      fx: 0.36,
      fy: 0.32,
      radius: 0.62,
      stops: [
        { offset: 0, color: '#fdf8ec' },
        { offset: 0.55, color: '#f1e9d8' },
        { offset: 1, color: '#ddd1b9' },
      ],
    },
    solid: '#f1e9d8',
    edge: '#b5a891',
  },
};

/** 素面黑白：原版实色与轮廓，辨识度最高。 */
const PLAIN: StoneStyleDefinition = {
  id: 'plain',
  label: '素面黑白',
  description: '原版实色与轮廓，辨识度最高',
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