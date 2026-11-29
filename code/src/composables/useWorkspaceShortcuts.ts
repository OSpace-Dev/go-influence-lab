/**
 * 桌面工作台快捷键：为高频操作提供无干扰单键与组合键。
 *
 * 约定：
 * - 在输入框、文本域、下拉选择器或可编辑元素内不劫持快捷键。
 * - 不抢占浏览器原生带 Alt/Ctrl/Meta 的快捷键（除显式 Ctrl/Meta+Z 撤销）。
 * - 卸载时自动移除监听，遵循 composable 生命周期清理原则。
 */

import { onBeforeUnmount, onMounted } from 'vue';

export interface WorkspaceShortcutHandlers {
  /** 是否启用快捷键；传入返回 false 的 getter 可在切出原工作区（如棋谱研习）时隔离误触。 */
  enabled?: () => boolean;
  undo: () => void;
  toggleColor: () => void;
  cycleDisplay: () => void;
  toggleNumbers: () => void;
  toggleComparison: () => void;
  selectSlotA: () => void;
  selectSlotB: () => void;
  exitOrDismiss: () => void;
  toggleGuide: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function useWorkspaceShortcuts(handlers: WorkspaceShortcutHandlers): void {
  function onKeydown(event: KeyboardEvent): void {
    if (handlers.enabled && !handlers.enabled()) {
      return;
    }
    if (event.defaultPrevented || isEditableTarget(event.target)) {
      return;
    }

    const key = event.key;
    const lower = key.toLowerCase();

    // Ctrl+Z / Cmd+Z：全局撤销（不含 Shift）
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && lower === 'z') {
      event.preventDefault();
      handlers.undo();
      return;
    }

    // 其余快捷键仅响应无修饰键输入
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    switch (lower) {
      case 'escape':
        handlers.exitOrDismiss();
        return;
      case 'z':
        event.preventDefault();
        handlers.undo();
        return;
      case 'x':
        event.preventDefault();
        handlers.toggleColor();
        return;
      case 'v':
        event.preventDefault();
        handlers.cycleDisplay();
        return;
      case 'n':
        event.preventDefault();
        handlers.toggleNumbers();
        return;
      case 'c':
        event.preventDefault();
        handlers.toggleComparison();
        return;
      case 'a':
        event.preventDefault();
        handlers.selectSlotA();
        return;
      case 'b':
        event.preventDefault();
        handlers.selectSlotB();
        return;
      case '?':
        event.preventDefault();
        handlers.toggleGuide();
        return;
      default:
        return;
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
  });
}
