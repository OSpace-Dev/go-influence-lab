<script setup lang="ts">
/**
 * 工作区即时反馈条（错误 / 阶段转折 / 成功）。
 *
 * 布局契约：本组件**始终挂载**，自身不制造高度变化——由父级用固定高度的提示槽
 * （各工作区的 `.xxx-notice-slot`）包住。空文本时整条 `opacity: 0` 且不接收指针，
 * 因此提示出现、换文案、消失都不会推动棋盘，也不会溢出压到棋盘交叉点上。
 *
 * 无障碍：外层是常驻 live region（错误切换到 `role="alert"`），文本变化会被播报；
 * 视觉上单行省略，完整文案仍在 DOM 中，悬停可看 `title`。关闭按钮只在有文案时
 * 存在，空槽位里没有可聚焦元素。
 */

import { computed } from 'vue';

type NoticeTone = 'info' | 'error' | 'success';

const props = withDefaults(
  defineProps<{
    text: string;
    tone?: NoticeTone;
    showIcon?: boolean;
  }>(),
  {
    showIcon: true,
  }
);

const emit = defineEmits<{ dismiss: [] }>();

const hasText = computed(() => props.text.trim() !== '');
const tone = computed<NoticeTone>(() => props.tone ?? 'info');
const icon = computed(() =>
  tone.value === 'error' ? '🚫' : tone.value === 'success' ? '✓' : 'ℹ️',
);
</script>

<template>
  <p
    class="status-notice"
    :class="[`status-notice--${tone}`, { 'status-notice--empty': !hasText }]"
    :role="tone === 'error' ? 'alert' : 'status'"
    :aria-live="tone === 'error' ? 'assertive' : 'polite'"
    aria-atomic="true"
    :title="hasText ? text : undefined"
  >
    <span v-if="tone === 'error'" class="visually-hidden">错误：</span>
    <span v-if="showIcon" class="status-notice__icon" aria-hidden="true">{{ icon }}</span>
    <span class="status-notice__text">{{ text }}</span>
    <button
      v-if="hasText"
      type="button"
      class="status-notice__dismiss"
      aria-label="关闭提示"
      @click="emit('dismiss')"
    >
      ✕
    </button>
  </p>
</template>

<style scoped>
/*
 * 高度固定为父级提示槽（26px），单行收口：
 * - `overflow: hidden` + 文本省略号，让长文案不会溢出到棋盘上；
 * - 上下内边距与 20px 关闭按钮加起来正好落在槽内。
 */
.status-notice {
  box-sizing: border-box;
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 2px 10px;
  overflow: hidden;
  border: 1px solid var(--color-info-border);
  border-left: 3.5px solid var(--color-info);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 12px;
  font-weight: 550;
  line-height: 1.35;
  white-space: nowrap;
  transition: opacity var(--duration-fast) var(--ease-standard);
}

.status-notice--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-weight: 600;
}

.status-notice--success {
  border-color: var(--color-success-border);
  border-left-color: var(--color-success);
  background: var(--color-success-soft);
  color: var(--color-success-strong);
  font-weight: 600;
}

/* 空文本：保留槽位与 live region，只做视觉隐藏（visibility 会连带移出无障碍树）。 */
.status-notice--empty {
  opacity: 0;
  pointer-events: none;
}

.status-notice__icon {
  flex: none;
  font-size: 13px;
  line-height: 1;
}

.status-notice__text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-notice__dismiss {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  min-height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  font-size: 11.5px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.8;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    opacity var(--duration-fast) var(--ease-standard);
}

.status-notice__dismiss:hover {
  background: rgb(255 255 255 / 10%);
  opacity: 1;
}
</style>
