import { describe, expect, it } from 'vitest';

import {
  formatAnchorLabel,
  formatProgressAnnouncement,
  formatProgressLabel,
  formatTrialEnterAnnouncement,
  formatTurnLabel,
} from './trialPresentation';

describe('formatProgressLabel：手数读数只有一套口径', () => {
  it('直接给出「第 N 手 / 总手数」', () => {
    expect(formatProgressLabel({ step: 42, total: 210 })).toEqual({
      head: '第 42 手',
      tail: '/ 210 手',
    });
  });

  it('开局（第 0 手）也如实显示', () => {
    expect(formatProgressLabel({ step: 0, total: 210 })).toEqual({
      head: '第 0 手',
      tail: '/ 210 手',
    });
  });
});

describe('formatAnchorLabel：开局不能写成「第 0 手」', () => {
  it('锚点为开局时明确写「开局」', () => {
    expect(
      formatAnchorLabel({ anchorStep: 0, anchorColor: null, anchorCoordinate: null }),
    ).toBe('锚点 · 开局');
  });

  it('锚点有棋谱着法时带执子方与坐标', () => {
    expect(
      formatAnchorLabel({ anchorStep: 7, anchorColor: 'white', anchorCoordinate: 'Q16' }),
    ).toBe('锚点 · 第 7 手 白Q16');
  });

  it('坐标或颜色缺失时退回只写手数，不输出半截文案', () => {
    expect(
      formatAnchorLabel({ anchorStep: 7, anchorColor: null, anchorCoordinate: 'Q16' }),
    ).toBe('锚点 · 第 7 手');
    expect(
      formatAnchorLabel({ anchorStep: 7, anchorColor: 'black', anchorCoordinate: null }),
    ).toBe('锚点 · 第 7 手');
  });
});

describe('formatTurnLabel', () => {
  it('黑白各给一个短标签', () => {
    expect(formatTurnLabel('black')).toBe('轮到黑');
    expect(formatTurnLabel('white')).toBe('轮到白');
  });
});

describe('formatTrialEnterAnnouncement：只播报进入试下一次', () => {
  it('未试下时不播报', () => {
    expect(
      formatTrialEnterAnnouncement({
        active: false,
        anchorStep: 12,
        anchorColor: 'black',
        anchorCoordinate: 'D4',
      }),
    ).toBe('');
  });

  it('进入试下时报锚点与后果', () => {
    expect(
      formatTrialEnterAnnouncement({
        active: true,
        anchorStep: 12,
        anchorColor: 'black',
        anchorCoordinate: 'D4',
      }),
    ).toBe('已进入试下：锚点 · 第 12 手 黑D4，原谱不改；返回原谱会丢弃全部试下变化。');
  });

  it('锚点为开局时同样能播报', () => {
    expect(
      formatTrialEnterAnnouncement({
        active: true,
        anchorStep: 0,
        anchorColor: null,
        anchorCoordinate: null,
      }),
    ).toBe('已进入试下：锚点 · 开局，原谱不改；返回原谱会丢弃全部试下变化。');
  });

  /**
   * 回归护栏：播报文案不允许依赖「每手都会变」的东西。
   * 一旦掺入轮次 / 试下手数，live region 会在每落一手时重复念同一句，
   * 把真正变化的手数播报盖掉。
   */
  it('输入里没有轮次字段，同一锚点下播报恒定', () => {
    const input = {
      active: true as const,
      anchorStep: 12,
      anchorColor: 'black' as const,
      anchorCoordinate: 'D4',
    };
    const first = formatTrialEnterAnnouncement(input);
    // 同一锚点、多次调用（对应落子 / 撤销后重新渲染）必须给出完全一致的文案。
    expect(formatTrialEnterAnnouncement(input)).toBe(first);
    expect(formatTrialEnterAnnouncement({ ...input })).toBe(first);
    expect(first).not.toContain('轮到');
    expect(first).not.toContain('已试下');
  });
});

describe('formatProgressAnnouncement：屏幕阅读器只听变的那一位', () => {
  it('回放时报当前手与总手数', () => {
    expect(
      formatProgressAnnouncement({ step: 5, total: 88, trialActive: false, trialMoveCount: 0 }),
    ).toBe('第 5 手，共 88 手');
  });

  it('试下时先说试下累计，再交代原谱没动', () => {
    expect(
      formatProgressAnnouncement({ step: 5, total: 88, trialActive: true, trialMoveCount: 2 }),
    ).toBe('试下 2 手，原谱停在第 5 手，共 88 手');
  });

  it('撤销回 0 手时仍会播报（不会静音）', () => {
    expect(
      formatProgressAnnouncement({ step: 5, total: 88, trialActive: true, trialMoveCount: 0 }),
    ).toBe('试下 0 手，原谱停在第 5 手，共 88 手');
  });
});
