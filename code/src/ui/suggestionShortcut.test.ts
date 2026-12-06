/**
 * 「推荐一手」H 快捷键的判定回归：
 *
 * - 只在**真的能请求建议**时消费按键；不能请求时原样放行（不 preventDefault）。
 * - 输入框 / 文本域 / 下拉框 / 可编辑元素 / `role="textbox"` 一律不劫持。
 * - 输入法组字（`isComposing` 与 `keyCode 229`）、键盘自动重复、任何修饰键都不触发。
 * - 已被别人处理（`defaultPrevented`）、离开工作区（`enabled: false`）时不触发。
 * - 焦点判定必须通过元素自身调用 `getAttribute`：真实 DOM 的该方法依赖 `this`，
 *   缺失绑定会抛 "Illegal invocation"（下面用意在索要 `this` 的替身锁住）。
 */

import { describe, expect, it, vi } from 'vitest';

import {
  SUGGESTION_SHORTCUT_ARIA,
  SUGGESTION_SHORTCUT_LABEL,
  handleSuggestionShortcut,
  isEditableShortcutTarget,
  isSuggestionShortcutKey,
  type SuggestionShortcutEvent,
} from './suggestionShortcut';

/** 造一个默认「可以请求」的事件；各用例只覆盖自己要验证的字段。 */
function keyEvent(overrides: Partial<SuggestionShortcutEvent> = {}): SuggestionShortcutEvent {
  return {
    key: 'h',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    isComposing: false,
    target: null,
    ...overrides,
  };
}

/** 可请求状态下的默认选项；`request` 是一个可断言的替身。 */
function enabledOptions(canRequest = true) {
  return { enabled: true, canRequest, request: vi.fn() };
}

/**
 * 模拟真实 DOM 的 `getAttribute`：必须带着元素自身做 `this` 调用。
 *
 * 浏览器里 `const f = el.getAttribute; f('role')` 会抛
 * `TypeError: Illegal invocation`，所以这里用同样的约束来锁住调用方式。
 */
function domLikeElement(
  tagName: string,
  attributes: Readonly<Record<string, string>> = {},
  isContentEditable = false,
): unknown {
  const element = {
    tagName,
    isContentEditable,
    getAttribute(this: unknown, name: string): string | null {
      if (this !== element) {
        throw new TypeError('Illegal invocation');
      }
      return attributes[name] ?? null;
    },
  };
  return element;
}

describe('isSuggestionShortcutKey', () => {
  it('接受大小写 h，拒绝其他键', () => {
    expect(isSuggestionShortcutKey(keyEvent({ key: 'h' }))).toBe(true);
    expect(isSuggestionShortcutKey(keyEvent({ key: 'H' }))).toBe(true);
    expect(isSuggestionShortcutKey(keyEvent({ key: 'g' }))).toBe(false);
    expect(isSuggestionShortcutKey(keyEvent({ key: 'Enter' }))).toBe(false);
  });

  it('键帽与 aria-keyshortcuts 是同一个无修饰字符', () => {
    expect(SUGGESTION_SHORTCUT_LABEL).toBe('H');
    expect(SUGGESTION_SHORTCUT_ARIA).toBe('h');
  });
});

describe('handleSuggestionShortcut', () => {
  it('可请求时执行一次请求并消费按键', () => {
    const options = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent(), options)).toBe(true);
    expect(options.request).toHaveBeenCalledTimes(1);
  });

  it('不能请求时不消费按键也不发请求（按钮语义一致）', () => {
    const options = enabledOptions(false);
    expect(handleSuggestionShortcut(keyEvent(), options)).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });

  it('离开工作区（enabled: false）无效', () => {
    const options = { enabled: false, canRequest: true, request: vi.fn() };
    expect(handleSuggestionShortcut(keyEvent(), options)).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });

  it('键盘自动重复只算一次', () => {
    const options = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent({ repeat: true }), options)).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });

  it('Ctrl / Meta / Alt / Shift 组合键都不触发', () => {
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
      const options = enabledOptions();
      expect(handleSuggestionShortcut(keyEvent({ [modifier]: true }), options)).toBe(false);
      expect(options.request).not.toHaveBeenCalled();
    }
  });

  it('已被别的处理器消费过的按键不重复触发', () => {
    const options = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent({ defaultPrevented: true }), options)).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });

  it('输入法组字中不触发（isComposing 与 keyCode 229）', () => {
    const composing = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent({ isComposing: true }), composing)).toBe(false);
    expect(composing.request).not.toHaveBeenCalled();

    const legacy = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent({ keyCode: 229 }), legacy)).toBe(false);
    expect(legacy.request).not.toHaveBeenCalled();
  });

  it('焦点在输入框 / 文本域 / 下拉框 / 可编辑元素内时不触发', () => {
    for (const target of [
      domLikeElement('INPUT'),
      domLikeElement('TEXTAREA'),
      domLikeElement('SELECT'),
      domLikeElement('DIV', {}, true),
    ]) {
      const options = enabledOptions();
      expect(handleSuggestionShortcut(keyEvent({ target }), options)).toBe(false);
      expect(options.request).not.toHaveBeenCalled();
    }
  });

  it('焦点在 role=textbox 的自绘输入框内时不触发', () => {
    const options = enabledOptions();
    const target = domLikeElement('DIV', { role: 'textbox' });
    expect(handleSuggestionShortcut(keyEvent({ target }), options)).toBe(false);
    expect(options.request).not.toHaveBeenCalled();
  });

  it('焦点在棋盘（role=group）上时照常触发', () => {
    const options = enabledOptions();
    const target = domLikeElement('svg', { role: 'group' });
    expect(handleSuggestionShortcut(keyEvent({ target }), options)).toBe(true);
    expect(options.request).toHaveBeenCalledTimes(1);
  });

  it('没有焦点元素（body / null）时照常触发', () => {
    const options = enabledOptions();
    expect(handleSuggestionShortcut(keyEvent({ target: undefined }), options)).toBe(true);
    expect(options.request).toHaveBeenCalledTimes(1);
  });
});

describe('isEditableShortcutTarget', () => {
  it('通过元素自身调用 getAttribute（丢失 this 会抛 Illegal invocation）', () => {
    // 若实现先取出方法再调用，这里会直接抛出 TypeError，用例失败。
    expect(isEditableShortcutTarget(domLikeElement('DIV', { role: 'textbox' }))).toBe(true);
    expect(isEditableShortcutTarget(domLikeElement('DIV', { role: 'group' }))).toBe(false);

    const element = domLikeElement('DIV', { role: 'combobox' });
    expect(() => isEditableShortcutTarget(element)).not.toThrow();
    expect(isEditableShortcutTarget(element)).toBe(true);
  });

  it('非元素目标一律视为不可编辑', () => {
    expect(isEditableShortcutTarget(null)).toBe(false);
    expect(isEditableShortcutTarget(undefined)).toBe(false);
    expect(isEditableShortcutTarget('h')).toBe(false);
    expect(isEditableShortcutTarget({})).toBe(false);
  });

  it('大小写标签与 contenteditable 都能识别', () => {
    expect(isEditableShortcutTarget(domLikeElement('input'))).toBe(true);
    expect(isEditableShortcutTarget(domLikeElement('div', {}, true))).toBe(true);
  });
});
