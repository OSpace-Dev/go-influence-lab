/**
 * 观测元素的内容宽高：用于把棋盘正方形适配到可用空间。
 *
 * 只读观测，不写任何模板 ref；ResizeObserver 在组件卸载时自动断开。
 * 宽高都返回原始（可能是分数）像素值，取整交给 `fitBoardSize`，避免
 * 在上游提前四舍五入而多出半像素、撑出滚动条。
 */

import { onBeforeUnmount, onMounted, shallowRef, type Ref, type ShallowRef } from 'vue';

export type ElementSize = Readonly<{ width: number; height: number }>;

export function useElementSize(
  target: Readonly<Ref<HTMLElement | null>>,
): ShallowRef<ElementSize> {
  const size = shallowRef<ElementSize>({ width: 0, height: 0 });
  let observer: ResizeObserver | null = null;

  onMounted(() => {
    const element = target.value;
    if (element === null) {
      return;
    }

    size.value = { width: element.clientWidth, height: element.clientHeight };

    observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      size.value = { width: entry.contentRect.width, height: entry.contentRect.height };
    });
    observer.observe(element);
  });

  onBeforeUnmount(() => {
    observer?.disconnect();
    observer = null;
  });

  return size;
}