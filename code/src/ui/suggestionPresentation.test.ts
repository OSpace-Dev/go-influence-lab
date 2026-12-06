import { describe, expect, it } from 'vitest';

import type { SuggestionBlockedReason } from '../composables/useMoveSuggestion';
import {
  SUGGESTION_DISCLAIMER,
  blockedSuggestionText,
  suggestionAnnouncement,
  suggestionErrorText,
  suggestionHintText,
  suggestionMoveLabel,
} from './suggestionPresentation';

const REASONS: readonly SuggestionBlockedReason[] = [
  'not-playing',
  'ai-turn',
  'engine-unavailable',
  'board-locked',
  'history-too-long',
];

describe('suggestionPresentation', () => {
  it('落点用棋盘坐标，停一手必须说清是「建议停一手」', () => {
    expect(suggestionMoveLabel(0)).toBe('建议落子：A19');
    expect(suggestionMoveLabel(360)).toBe('建议落子：T1');
    expect(suggestionMoveLabel(null)).toBe('建议停一手');
  });

  it('播报文案同时给出边界说明，避免被读成必胜', () => {
    const text = suggestionAnnouncement(48);
    expect(text).toContain('建议落子：');
    expect(text).toContain(SUGGESTION_DISCLAIMER);
    expect(SUGGESTION_DISCLAIMER).toContain('不是必胜');
  });

  it('每个不可用原因都有可自我解释的文案，且互不相同', () => {
    const texts = REASONS.map((reason) => blockedSuggestionText(reason));
    expect(texts.every((text) => text.trim() !== '')).toBe(true);
    expect(new Set(texts).size).toBe(REASONS.length);
    expect(blockedSuggestionText(null)).toBe('');
  });

  it('已知错误码翻译成可操作的话，未知错误保留服务端原文', () => {
    expect(suggestionErrorText('ENGINE_BUSY', 'busy')).toContain('稍等');
    expect(suggestionErrorText('ENGINE_TIMEOUT', 'timeout')).toContain('重试');
    expect(suggestionErrorText('NETWORK_ERROR', 'net')).toContain('本地 KataGo');
    expect(suggestionErrorText('SERVICE_UNAVAILABLE', 'static')).toContain('纯静态部署');
    expect(suggestionErrorText('SOMETHING_NEW', '自定义错误')).toBe('自定义错误');
    expect(suggestionErrorText('SOMETHING_NEW', '   ')).not.toBe('');
  });

  it('错误优先于不可用提示展示，但可请求时不显示任何提示', () => {
    expect(suggestionHintText(null, null)).toBe('');
    expect(suggestionHintText('ai-turn', null)).toBe(blockedSuggestionText('ai-turn'));
    expect(suggestionHintText('ai-turn', { code: 'ENGINE_BUSY', message: 'busy' })).toBe(
      suggestionErrorText('ENGINE_BUSY', 'busy'),
    );
  });
});
