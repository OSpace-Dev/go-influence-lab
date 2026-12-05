/**
 * 主界面导航规则的针对性回归：
 * - Chrome 复现过的问题：从「双人对局」（规则对局）回主界面后再点「试摆」，
 *   实际仍停在规则对局。原因就是入口没有区分 `trial` 的去向。
 * - 反过来，「试摆」也不能把上次的黑白轮流重置成自由摆子。
 */

import { describe, expect, it } from 'vitest';

import { homeEntryForMode, resolveHomeEntry } from './homeNavigation';

describe('resolveHomeEntry', () => {
  it('试摆回到上次的试摆子模式，而不是规则对局', () => {
    expect(resolveHomeEntry('trial', 'free')).toEqual({ layer: 'workspace', mode: 'free' });
    expect(resolveHomeEntry('trial', 'alternate')).toEqual({
      layer: 'workspace',
      mode: 'alternate',
    });
  });

  it('双人对局固定落在规则对局', () => {
    expect(resolveHomeEntry('duel', 'free')).toEqual({ layer: 'workspace', mode: 'rule' });
    expect(resolveHomeEntry('duel', 'alternate')).toEqual({ layer: 'workspace', mode: 'rule' });
  });

  it('研习与人机落在各自独立工作区', () => {
    expect(resolveHomeEntry('study', 'free')).toEqual({ layer: 'study' });
    expect(resolveHomeEntry('ai', 'free')).toEqual({ layer: 'ai' });
  });

  it('四个入口都不落回 `rule` 之外的未定义状态', () => {
    const modes = ['free', 'alternate'] as const;
    for (const mode of modes) {
      for (const entry of ['trial', 'duel', 'study', 'ai'] as const) {
        const destination = resolveHomeEntry(entry, mode);
        expect(destination.layer).toMatch(/^(workspace|study|ai)$/);
      }
    }
  });
});

describe('homeEntryForMode', () => {
  it('规则对局对应双人对局，其余对应试摆', () => {
    expect(homeEntryForMode('rule')).toBe('duel');
    expect(homeEntryForMode('free')).toBe('trial');
    expect(homeEntryForMode('alternate')).toBe('trial');
  });

  it('与 resolveHomeEntry 往返一致（回主界面再进来回到同一层）', () => {
    // `lastTrialMode` 本来就是用户停留的试摆子模式：往返一次不应改变当前层。
    for (const mode of ['free', 'alternate', 'rule'] as const) {
      const entry = homeEntryForMode(mode);
      const lastTrialMode = mode === 'rule' ? 'free' : mode;
      expect(resolveHomeEntry(entry, lastTrialMode)).toEqual({ layer: 'workspace', mode });
    }
  });
});
