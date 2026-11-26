import { describe, expect, it } from 'vitest';

import { ruleStatsText, turnText, verdictText, type AreaScore } from './rulePresentation';

describe('ruleStatsText：规则对局单行读数', () => {
  it('进行中把四项读数合成一行，不显示已标死', () => {
    expect(
      ruleStatsText({
        actionCount: 3,
        lastAction: { color: 'white', index: 18 },
        captures: { black: 1, white: 2 },
        consecutivePasses: 0,
      }),
    ).toBe('3 手（含停着） · 最近 T19 白子 · 提子 黑 1 / 白 2 · 连续停着 0');
  });

  it('停着：最近一步说明停一手，连续停着计数如实给出', () => {
    const text = ruleStatsText({
      actionCount: 4,
      lastAction: { color: 'black', index: null },
      captures: { black: 0, white: 0 },
      consecutivePasses: 2,
    });
    expect(text).toBe('4 手（含停着） · 最近 黑方停一手 · 提子 黑 0 / 白 0 · 连续停着 2');
  });

  it('空盘时最近一步退化为「尚未行动」', () => {
    const text = ruleStatsText({
      actionCount: 0,
      lastAction: null,
      captures: { black: 0, white: 0 },
      consecutivePasses: 0,
    });
    expect(text).toBe('0 手（含停着） · 最近 尚未行动 · 提子 黑 0 / 白 0 · 连续停着 0');
  });
});

describe('turnText / verdictText：短语文案', () => {
  it('轮到谁用单字', () => {
    expect(turnText('black')).toBe('轮到黑');
    expect(turnText('white')).toBe('轮到白');
  });

  it('已确认的胜负文案保留整数与半目格式', () => {
    const score = {
      black: { stones: 100, territory: 20, total: 120 },
      white: { stones: 90, territory: 20, total: 117.5 },
      komi: 7.5,
      neutral: 1,
      winner: 'black',
      margin: 2.5,
    } as unknown as AreaScore;
    expect(verdictText(score)).toBe('黑胜 2.5 点');
  });
});