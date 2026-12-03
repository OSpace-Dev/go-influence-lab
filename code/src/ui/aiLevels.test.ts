import { describe, expect, it } from 'vitest';

import {
  AI_LEVEL_OPTIONS,
  defaultAiLevel,
  getAiLevelOption,
  isAiLevelAvailable,
  isHumanLevel,
} from './aiLevels';

describe('aiLevels', () => {
  it('四档棋力按「入门、练习、进阶、挑战」定义且附带简短说明', () => {
    expect(AI_LEVEL_OPTIONS.map((item) => [item.value, item.label])).toEqual([
      ['beginner', '入门'],
      ['practice', '练习'],
      ['advanced', '进阶'],
      ['challenge', '挑战'],
    ]);

    for (const option of AI_LEVEL_OPTIONS) {
      expect(option.description.trim().length).toBeGreaterThan(0);
      expect(option.label).not.toMatch(/fast|standard|快速|标准|段|级|kyu|dan/i);
      expect(option.description).not.toMatch(/段|级|kyu|dan/i);
    }
  });

  it('humanReady 为 false 时仅挑战可用，默认档位在练习与挑战间切换', () => {
    expect(defaultAiLevel(true)).toBe('practice');
    expect(defaultAiLevel(false)).toBe('challenge');

    expect(isHumanLevel('beginner')).toBe(true);
    expect(isHumanLevel('practice')).toBe(true);
    expect(isHumanLevel('advanced')).toBe(true);
    expect(isHumanLevel('challenge')).toBe(false);

    expect(isAiLevelAvailable('beginner', false)).toBe(false);
    expect(isAiLevelAvailable('practice', false)).toBe(false);
    expect(isAiLevelAvailable('advanced', false)).toBe(false);
    expect(isAiLevelAvailable('challenge', false)).toBe(true);

    expect(isAiLevelAvailable('beginner', true)).toBe(true);
    expect(isAiLevelAvailable('practice', true)).toBe(true);
    expect(isAiLevelAvailable('advanced', true)).toBe(true);
    expect(isAiLevelAvailable('challenge', true)).toBe(true);

    expect(getAiLevelOption('practice').label).toBe('练习');
  });
});
