/**
 * 是否启用「一屏工作区」布局：只有宽高都够用的视口才把棋盘锁在一屏内，
 * 其余情况（窄屏、很矮的视口）回退成普通纵向滚动，避免控件够不着。
 *
 * 阈值与 App.vue 里的回退媒体查询保持一致（961px / 620px）。
 */

import { onBeforeUnmount, onMounted, shallowRef, type ShallowRef } from 'vue';

const FIT_VIEWPORT_QUERY = '(min-width: 961px) and (min-height: 620px)';

export function useFitViewport(): ShallowRef<boolean> {
  const query =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(FIT_VIEWPORT_QUERY)
      : null;

  // 同步取初始值，避免首帧先按自然滚动排版再跳回一屏工作区。
  const enabled = shallowRef(query?.matches ?? false);

  function sync(event: MediaQueryListEvent): void {
    enabled.value = event.matches;
  }

  onMounted(() => {
    query?.addEventListener('change', sync);
  });

  onBeforeUnmount(() => {
    query?.removeEventListener('change', sync);
  });

  return enabled;
}