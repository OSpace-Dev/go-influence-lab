/**
 * 观测元素的内容宽度：用于在窄屏上按容器宽度计算棋盘像素尺寸，
 * 使「放大」只在容器内滚动，不撑破页面。
 *
 * 只读观测，不写任何模板 ref；ResizeObserver 在组件卸载时自动断开。
 */

import { onBeforeUnmount, onMounted, shallowRef, type Ref, type ShallowRef } from 'vue';

export function useElementWidth(target: Readonly<Ref<HTMLElement | null>>): ShallowRef<number> {
  const width = shallowRef(0);
  let observer: ResizeObserver | null = null;

  onMounted(() => {
    const element = target.value;
    if (element === null) {
      return;
    }

    width.value = element.clientWidth;

    observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      width.value = entry.contentRect.width;
    });
    observer.observe(element);
  });

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });

  return width;
}