/**
 * 「推荐一手」的 H 快捷键：**按键判定**集中在这里，界面只负责接线。
 *
 * 产品边界（改之前先读）：
 * - 快捷键与侧栏「推荐一手」按钮是**同一个动作**：只向本机 KataGo 问一手，
 *   不落子、不停着、不存档、不移动焦点。
 * - 只在真的能请求建议时才消费这次按键（`canRequest`）；不能请求时原样放行，
 *   不 `preventDefault`，不改变焦点与滚动。
 * - 明确退让：输入框/文本域/下拉框/可编辑元素、输入法组字中、键盘自动重复、
 *   任何修饰键（Ctrl/Meta/Alt/Shift）、已被别人处理过的按键，以及工作区失效
 *   （离开了人机对局、棋盘库对话框打开）都不响应。
 * - 判定写成不依赖 DOM 的纯函数，便于在 node 环境下回归这些「不该触发」的分支。
 */

/** 界面上显示的键帽文字。 */
export const SUGGESTION_SHORTCUT_LABEL = 'H';

/** 真正接受的按键名（`KeyboardEvent.key`，小写、无修饰键）。 */
const SUGGESTION_SHORTCUT_KEY = 'h';

/**
 * `aria-keyshortcuts` 的取值：按 WAI-ARIA 规则要写成"实际会按下的字符"，
 * 也就是无修饰的 `h`（大写 H 需要按住 Shift，而 Shift 组合在本快捷键里是被拒的）。
 */
export const SUGGESTION_SHORTCUT_ARIA = SUGGESTION_SHORTCUT_KEY;

/** 只描述判定需要的字段；`KeyboardEvent` 天然满足，测试里可以传普通对象。 */
export interface SuggestionShortcutEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  readonly isComposing?: boolean;
  /** 旧字段：输入法组字时部分浏览器只给 229。 */
  readonly keyCode?: number;
  readonly target?: unknown;
}

export interface SuggestionShortcutOptions {
  /** 工作区当前是否接收该快捷键（离开人机对局、棋局库对话框打开时为 `false`）。 */
  readonly enabled: boolean;
  /** 现在是否真能请求建议（未结束、轮到玩家、引擎就绪、没有保存/冲突锁）。 */
  readonly canRequest: boolean;
  /** 与侧栏按钮共用的请求动作。 */
  readonly request: () => void;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * 焦点是否在会吃掉普通字符的控件里。
 *
 * 用鸭子类型而不是 `instanceof HTMLElement`：判定要在没有 DOM 的环境（单测）里可跑，
 * 而且跨 iframe/自定义元素时也不需要真实构造函数。
 */
/** 只取用得上的成员；用可选属性表示「可能不是元素」。 */
interface EditableTargetLike {
  readonly tagName?: unknown;
  readonly isContentEditable?: unknown;
  readonly getAttribute?: (name: string) => string | null;
}

export function isEditableShortcutTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) {
    return false;
  }
  const element = target as EditableTargetLike;
  if (typeof element.tagName === 'string' && EDITABLE_TAGS.has(element.tagName.toUpperCase())) {
    return true;
  }
  if (element.isContentEditable === true) {
    return true;
  }
  // `role="textbox"` 的自绘输入框（画布棋盘之外的文本控件）同样不该被劫持。
  // 必须通过 `element.getAttribute(...)` 调用：真实 DOM 的 getAttribute 依赖 this，
  // 先取出方法再单独调用会抛 "Illegal invocation"。
  if (typeof element.getAttribute === 'function') {
    const role = element.getAttribute('role');
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox') {
      return true;
    }
  }
  return false;
}

/** 这次按键是否就是无修饰的 `h`（不含退让条件，供组合的 `handle` 与测试使用）。 */
export function isSuggestionShortcutKey(event: SuggestionShortcutEvent): boolean {
  return typeof event.key === 'string' && event.key.toLowerCase() === SUGGESTION_SHORTCUT_KEY;
}

/**
 * 是否应当为这次按键执行「推荐一手」。
 *
 * `true` 时调用方应 `preventDefault()`（这个键已被本快捷键消费）；
 * `false` 时一律放行，包括「本来该触发但当前不能请求建议」的情况。
 */
export function handleSuggestionShortcut(
  event: SuggestionShortcutEvent,
  options: SuggestionShortcutOptions,
): boolean {
  if (!options.enabled || !options.canRequest) {
    return false;
  }
  if (event.defaultPrevented) {
    return false;
  }
  // 长按自动重复只算一次：否则会连续打断并重发请求。
  if (event.repeat) {
    return false;
  }
  // 修饰键一律不抢：Ctrl/Meta/Alt/Shift 组合留给浏览器与系统。
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return false;
  }
  // 输入法组字中按下的 h 属于组字，不是快捷键。
  if (event.isComposing === true || event.keyCode === 229) {
    return false;
  }
  if (isEditableShortcutTarget(event.target)) {
    return false;
  }
  if (!isSuggestionShortcutKey(event)) {
    return false;
  }
  options.request();
  return true;
}
