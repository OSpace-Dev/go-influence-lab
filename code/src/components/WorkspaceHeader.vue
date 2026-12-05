<script setup lang="ts">
/**
 * 顶部工作区导航栏：品牌标识、三模式主导航（带边界说明）、核心边界声明与指南抽屉入口。
 *
 * 职责聚焦：把高层的「模式选择」与「非地盘/非胜率声明」收敛进单行紧凑顶栏，
 * 释放下方纵深空间给 19 路棋盘本身。
 */

import { computed, useTemplateRef } from 'vue';

export type WorkspaceMode = 'free' | 'alternate' | 'rule';

const props = defineProps<{
  mode: WorkspaceMode;
  guideOpen: boolean;
  studyActive?: boolean;
  aiActive?: boolean;
}>();

const emit = defineEmits<{
  'update:mode': [mode: WorkspaceMode];
  toggleGuide: [];
  openStudy: [];
  openAi: [];
  /** 返回主界面：主工作区（含其盘面与模式）原样保留，随时可再进来。 */
  openHome: [];
}>();

const MODE_OPTIONS = [
  {
    value: 'free',
    label: '🎯 自由探索',
    caption: '随心换色 · 无规则限制',
    title: '自由探索：黑白随时切换，同色可连摆，不判提子/禁入/打劫',
  },
  {
    value: 'alternate',
    label: '⚫⚪ 对弈练习',
    caption: '自动换色 · 规则生效',
    title: '对弈练习：空盘黑先、自动换色；提子、禁入、简单劫生效，不数子',
  },
  {
    value: 'rule',
    label: '📋 完整对局',
    caption: '独立盘面 · 停着数子',
    title: '完整对局：独立盘面，自动轮流、提子、禁入、简单劫、停着与标死数子',
  },
] as const satisfies readonly {
  value: WorkspaceMode;
  label: string;
  caption: string;
  title: string;
}[];

const modeSummary = computed(() => {
  if (props.mode === 'rule') {
    return '规则对局：提子 / 禁入 / 简单劫 / 中国数子（不判死活）';
  }
  if (props.mode === 'alternate') {
    return '黑白轮流：提子 / 禁入 / 简单劫生效（不判死活与全局同形）';
  }
  return '自由试摆：不判提子、禁入与打劫，适合快速拆解布局';
});

/** 研习或人机工作区返回后由 `App` 把焦点交回对应入口按钮，避免焦点掉到 body。 */
const studyTriggerRef = useTemplateRef<HTMLButtonElement>('studyTriggerRef');
const aiTriggerRef = useTemplateRef<HTMLButtonElement>('aiTriggerRef');

function focusStudyTrigger(): void {
  studyTriggerRef.value?.focus({ preventScroll: false });
}

function focusAiTrigger(): void {
  aiTriggerRef.value?.focus({ preventScroll: false });
}

defineExpose({ focusStudyTrigger, focusAiTrigger });
</script>

<template>
  <header class="topbar">
    <div class="topbar__brand">
      <span class="topbar__mark" aria-hidden="true">
        <svg class="topbar__mark-svg" viewBox="0 0 28 28">
          <rect x="1" y="1" width="26" height="26" rx="7" class="topbar__mark-board" />
          <path d="M9 5v18M19 5v18M5 9h18M5 19h18" class="topbar__mark-grid" />
          <circle cx="9.5" cy="9.5" r="4.2" class="topbar__mark-black" />
          <circle cx="18.5" cy="18.5" r="4.2" class="topbar__mark-white" />
        </svg>
      </span>
      <div class="topbar__identity">
        <div class="topbar__title-row">
          <h1 class="topbar__title">手·势</h1>
          <span class="topbar__edition">19 路围棋布局台</span>
        </div>
        <p class="topbar__mode-desc">{{ modeSummary }}</p>
      </div>
    </div>

    <button
      type="button"
      class="home-btn topbar__home"
      title="返回主界面（保留当前盘面与模式）"
      @click="emit('openHome')"
    >
      <svg class="home-btn__icon" viewBox="0 0 18 18" aria-hidden="true">
        <path
          d="M3 8.5 9 3.3l6 5.2"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path
          d="M4.8 7.9v6.8h8.4V7.9"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span class="home-btn__label">主界面</span>
    </button>

    <nav class="topbar__modes" aria-label="工作模式">
      <div class="mode-switch" role="group" aria-label="切换模式">
        <button
          v-for="option in MODE_OPTIONS"
          :key="option.value"
          type="button"
          class="mode-switch__btn"
          :class="{ 'mode-switch__btn--active': mode === option.value }"
          :aria-pressed="mode === option.value"
          :title="option.title"
          @click="emit('update:mode', option.value)"
        >
          <span class="mode-switch__label">{{ option.label }}</span>
          <span class="mode-switch__caption">{{ option.caption }}</span>
        </button>
      </div>
    </nav>

    <div class="topbar__right">
      <button
        ref="aiTriggerRef"
        type="button"
        class="ai-trigger"
        :class="{ 'ai-trigger--active': aiActive }"
        :aria-pressed="aiActive"
        title="进入独立的 19 路人机对局工作区（需要本地 KataGo 服务，保留当前盘面）"
        @click="emit('openAi')"
      >
        <svg class="ai-trigger__icon" viewBox="0 0 18 18" aria-hidden="true">
          <rect
            x="2.8"
            y="3.8"
            width="12.4"
            height="10.4"
            rx="2.4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
          />
          <circle cx="6.8" cy="9" r="1.2" fill="currentColor" />
          <circle cx="11.2" cy="9" r="1.2" fill="currentColor" />
          <path
            d="M9 1.9v1.9M6.2 14.2v1.6M11.8 14.2v1.6"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
          />
        </svg>
        <span class="ai-trigger__label">人机对局</span>
      </button>

      <button
        ref="studyTriggerRef"
        type="button"
        class="study-trigger"
        :class="{ 'study-trigger--active': studyActive }"
        :aria-pressed="studyActive"
        title="进入独立的 19 路原创教学棋例研习工作区（保留当前盘面）"
        @click="emit('openStudy')"
      >
        <svg class="study-trigger__icon" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M3.2 4.2A1.7 1.7 0 0 1 4.9 2.5h3.5a2.3 2.3 0 0 1 2.3 2.3v10.2a1.7 1.7 0 0 0-1.7-1.7H4.9a1.7 1.7 0 0 1-1.7-1.7V4.2Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
            stroke-linejoin="round"
          />
          <path
            d="M14.8 4.2a1.7 1.7 0 0 0-1.7-1.7H9.6a2.3 2.3 0 0 0-2.3 2.3v10.2a1.7 1.7 0 0 1 1.7-1.7h4.1a1.7 1.7 0 0 0 1.7-1.7V4.2Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.45"
            stroke-linejoin="round"
          />
        </svg>
        <span class="study-trigger__label">棋谱研习</span>
      </button>

      <span
        class="disclaimer-pill"
        title="势力层仅按固定衰减尺度示意周围影响，不代表实地目数或 AI 胜率"
      >
        <span class="disclaimer-pill__dot" aria-hidden="true"></span>
        势力示意 · 非地盘 · 非胜率 · 不判死活
      </span>

      <button
        type="button"
        class="guide-trigger"
        :class="{ 'guide-trigger--active': guideOpen }"
        :aria-expanded="guideOpen"
        aria-controls="workspace-guide-drawer"
        title="打开或关闭图例、规则与快捷键说明 (?)"
        @click="emit('toggleGuide')"
      >
        <svg class="guide-trigger__icon" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="7.2" fill="none" stroke="currentColor" stroke-width="1.5" />
          <path
            d="M7.3 7.1a1.85 1.85 0 1 1 2.8 1.58c-.62.38-1.1.77-1.1 1.42v.3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
          <circle cx="9" cy="12.7" r="0.9" fill="currentColor" />
        </svg>
        <span class="guide-trigger__label">图例与快捷键</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) auto minmax(220px, 1fr);
  gap: 12px 18px;
  align-items: center;
  padding: 10px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.topbar__brand {
  display: flex;
  gap: 11px;
  align-items: center;
  min-width: 0;
}

.topbar__mark {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  box-shadow: var(--shadow-control);
}

.topbar__mark-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.topbar__mark-board {
  fill: var(--color-wood);
  stroke: var(--color-wood-frame);
  stroke-width: 1.2;
}

.topbar__mark-grid {
  stroke: var(--color-grid);
  stroke-width: 0.95;
  stroke-opacity: 0.6;
}

.topbar__mark-black {
  fill: #1b2025;
  stroke: #090c0f;
  stroke-width: 0.7;
}

.topbar__mark-white {
  fill: #fcfaf2;
  stroke: #9e9382;
  stroke-width: 0.8;
}

.topbar__identity {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

/* 品牌列右端的「主界面」入口：不挤占已被放满的右侧工具组 */
.topbar__home {
  flex: none;
  margin-left: auto;
}

.topbar__title-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.topbar__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.15;
  white-space: nowrap;
}

.topbar__edition {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.topbar__mode-desc {
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topbar__modes {
  justify-self: center;
}

.mode-switch {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.mode-switch__btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 102px;
  min-height: 40px;
  padding: 5px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.mode-switch__btn:hover:not(.mode-switch__btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.mode-switch__btn--active {
  border-color: var(--color-accent-border);
  border-bottom: 3px solid var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.mode-switch__label {
  font-size: 13px;
  font-weight: 650;
  line-height: 1.2;
}

.mode-switch__caption {
  font-size: 10.5px;
  color: var(--color-text-faint);
  line-height: 1.15;
}

.mode-switch__btn--active .mode-switch__caption {
  color: var(--color-accent-strong);
  opacity: 0.85;
}

.topbar__right {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.disclaimer-pill {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.disclaimer-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  flex: none;
}

.ai-trigger {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.ai-trigger:hover {
  border-color: var(--color-accent);
  background: rgb(224 166 75 / 22%);
  color: var(--color-text);
}

.ai-trigger--active {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
}

.ai-trigger__icon {
  width: 16px;
  height: 16px;
  flex: none;
}

.study-trigger {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-sm);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 12.5px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.study-trigger:hover {
  border-color: var(--color-info);
  background: rgb(78 197 181 / 22%);
  color: var(--color-text);
}

.study-trigger--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.study-trigger__icon {
  width: 16px;
  height: 16px;
  flex: none;
}

.guide-trigger {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  padding: 6px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.guide-trigger:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.guide-trigger--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.guide-trigger__icon {
  width: 16px;
  height: 16px;
  flex: none;
}

@media (max-width: 1360px) {
  .topbar {
    grid-template-columns: 1fr auto;
    gap: 10px 14px;
  }

  .topbar__modes {
    grid-column: 1 / -1;
    justify-self: stretch;
  }

  .mode-switch {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: 100%;
  }

  .mode-switch__btn {
    min-width: 0;
  }
}

@media (max-width: 720px) {
  .topbar {
    grid-template-columns: minmax(0, 1fr);
    padding: 10px 12px;
    gap: 10px 12px;
  }

  .topbar__brand {
    gap: 8px;
  }

  .topbar__right {
    grid-column: 1 / -1;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .disclaimer-pill {
    font-size: 11px;
  }

  .mode-switch__caption {
    display: none;
  }

  .mode-switch__btn {
    min-height: 40px;
    padding: 6px 8px;
  }
}

/*
 * 桌面一屏工作区的紧凑顶栏。
 *
 * 在这个布局里棋盘高度 = 视口高 − 顶栏 − 操控条 − 提示槽 − 棋盘读数条，
 * 顶栏每省下 10px 就直接换成棋盘 10px 边长，所以这里尽量收紧：
 * - 只减留白与字号，**不减少任何入口**（四个工作区入口、模式切换、图例都在）；
 * - 行为最明确的重复文案省略：标题下的模式摘要、模式按钮的副标题（同一信息在
 *   操控条与棋盘读数条已经常驻）；免责说明（势力示意 / 非胜率 / 不判死活）保留。
 * 阈值与 `App.vue`、`useFitViewport` 保持一致（961px / 620px）。
 */
@media (min-width: 961px) and (min-height: 620px) {
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    padding: 6px 12px;
    gap: 6px 12px;
  }

  .topbar__right {
    margin-inline-start: auto;
  }

  .topbar__mark {
    width: 28px;
    height: 28px;
    border-radius: 7px;
  }

  .topbar__mode-desc {
    display: none;
  }

  .mode-switch {
    padding: 2px;
  }

  .mode-switch__btn {
    gap: 0;
    min-height: 32px;
    padding: 4px 10px;
  }

  .mode-switch__caption {
    display: none;
  }

  .home-btn,
  .ai-trigger,
  .study-trigger,
  .guide-trigger {
    min-height: 32px;
    padding: 4px 9px;
  }

  .disclaimer-pill {
    padding: 3px 8px;
    font-size: 11px;
  }
}
</style>
