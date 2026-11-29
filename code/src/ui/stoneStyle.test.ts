import { describe, expect, it } from 'vitest';

import {
  DEFAULT_STONE_STYLE,
  STONE_STYLES,
  isStoneStyle,
  stoneStyleDefinition,
} from './stoneStyle';

describe('stoneStyle：样式清单', () => {
  it('三种样式齐全，默认是 jade 且在最前', () => {
    expect(STONE_STYLES.map((style) => style.id)).toEqual(['jade', 'yunzi', 'plain']);
    expect(DEFAULT_STONE_STYLE).toBe('jade');
    expect(STONE_STYLES[0]?.id).toBe(DEFAULT_STONE_STYLE);
  });

  it('每种样式都有 label 与非空说明，供侧栏选择器使用', () => {
    for (const style of STONE_STYLES) {
      expect(style.label.length).toBeGreaterThan(0);
      expect(style.description.length).toBeGreaterThan(0);
    }
  });
});

describe('stoneStyle：填充方式', () => {
  it('玉质与云子都用径向渐变，素面不生成渐变', () => {
    expect(stoneStyleDefinition('jade').black.gradient).not.toBeNull();
    expect(stoneStyleDefinition('jade').white.gradient).not.toBeNull();
    expect(stoneStyleDefinition('yunzi').black.gradient).not.toBeNull();
    expect(stoneStyleDefinition('yunzi').white.gradient).not.toBeNull();
    expect(stoneStyleDefinition('plain').black.gradient).toBeNull();
    expect(stoneStyleDefinition('plain').white.gradient).toBeNull();
  });

  it('渐变始终从亮到暗，保证圆面有体积感而不反转', () => {
    for (const style of STONE_STYLES) {
      for (const color of ['black', 'white'] as const) {
        const gradient = style[color].gradient;
        if (gradient === null) {
          continue;
        }
        expect(gradient.stops.length).toBeGreaterThanOrEqual(2);
        const offsets = gradient.stops.map((stop) => stop.offset);
        expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
        expect(gradient.stops[gradient.stops.length - 1]?.color).not.toBe(gradient.stops[0]?.color);
      }
    }
  });

  it('黑白棋子表面与描边不同色，轮廓在暖木底上可辨', () => {
    for (const style of STONE_STYLES) {
      expect(style.black.solid).not.toBe(style.black.edge);
      expect(style.white.solid).not.toBe(style.white.edge);
      expect(style.black.solid).not.toBe(style.white.solid);
    }
  });

  it('素面样式沿用原样式令牌，不复制色值', () => {
    expect(stoneStyleDefinition('plain').black.solid).toBe('var(--color-stone-black)');
    expect(stoneStyleDefinition('plain').white.solid).toBe('var(--color-stone-white)');
  });

  it('玉质与云子提供受控的柔光与收边配置，素面保持极简无高光', () => {
    for (const id of ['jade', 'yunzi'] as const) {
      const style = stoneStyleDefinition(id);
      expect(style.shadowOpacity).toBeGreaterThan(0);
      expect(style.shadowOpacity).toBeLessThanOrEqual(0.4);
      for (const color of ['black', 'white'] as const) {
        const finish = style[color];
        expect(finish.highlight).not.toBeNull();
        expect(finish.highlight?.opacity ?? 0).toBeGreaterThan(0);
        expect(finish.highlight?.opacity ?? 1).toBeLessThan(0.8);
        expect(finish.rim).not.toBeNull();
      }
    }
    const plain = stoneStyleDefinition('plain');
    expect(plain.black.highlight).toBeNull();
    expect(plain.white.highlight).toBeNull();
    expect(plain.black.rim).toBeNull();
    expect(plain.white.rim).toBeNull();
    expect(plain.shadowOpacity).toBeLessThan(stoneStyleDefinition('jade').shadowOpacity);
  });
});

describe('stoneStyle：取值校验与回落', () => {
  it('isStoneStyle 只接受三个已知 id', () => {
    expect(isStoneStyle('jade')).toBe(true);
    expect(isStoneStyle('yunzi')).toBe(true);
    expect(isStoneStyle('plain')).toBe(true);
    expect(isStoneStyle('marble')).toBe(false);
    expect(isStoneStyle(undefined)).toBe(false);
    expect(isStoneStyle(null)).toBe(false);
  });

  it('未知值回落到默认样式，界面仍然可用', () => {
    expect(stoneStyleDefinition('marble').id).toBe(DEFAULT_STONE_STYLE);
    expect(stoneStyleDefinition(undefined).id).toBe(DEFAULT_STONE_STYLE);
    expect(stoneStyleDefinition('yunzi').id).toBe('yunzi');
  });
});