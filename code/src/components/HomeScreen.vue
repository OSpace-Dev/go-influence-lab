<script lang="ts">
/** 主界面向外暴露的契约：入口内容（标识与去向规则在 `ui/homeNavigation`）。 */
export interface HomeEntry {
  readonly id: HomeEntryId;
  readonly label: string;
  readonly caption: string;
  readonly detail: string;
  /** 仅人机对局需要提示外部依赖。 */
  readonly tag?: string;
}
</script>

<script setup lang="ts">
/**
 * 主界面：应用打开后的第一屏，只负责一件事——让用户在四个工作区里做出选择。
 *
 * 边界（刻意保持"无状态、无副作用"）：
 * - 纯静态呈现：不渲染棋盘、不挂载任何棋局 / AI 会话，也不发起任何网络请求，
 *   因此停在这里不会连接本机 KataGo 服务。
 * - 不注册任何全局键盘监听：主界面上按 Z / X / V / N / C 等键不会触发主工作区的
 *   快捷键，也不会被本组件拦截。
 * - 去向由父级 `App` 决定（emit `select`）；本组件只负责呈现与键盘可达性。
 * - 父级把焦点交回本组件时（`focusEntry`），焦点落到来源对应的入口，
 *   避免返回主界面后焦点掉到 body。
 */

import type { HomeEntryId } from '../ui/homeNavigation';

const ENTRIES: readonly HomeEntry[] = [
  {
    id: 'trial',
    label: '试摆',
    caption: '自由摆子 · 或黑白轮流',
    detail: '自由摆子不裁定规则；切到黑白轮流则提子、禁入、简单劫生效。',
  },
  {
    id: 'duel',
    label: '双人对局',
    caption: '两人轮流 · 完整规则',
    detail: '提子、禁入、简单劫、停着与中国数子（不判死活）；两人对坐即可开下。',
  },
  {
    id: 'study',
    label: '棋谱研习',
    caption: '内置棋例 · 导入 SGF',
    detail: '逐手推进原创教学棋例，或导入本地棋谱回放、试下与对比。',
  },
  {
    id: 'ai',
    label: '人机对局',
    caption: '本机 KataGo · 可续下',
    detail: '需先在本机启动 KataGo 服务；棋局存入本机棋局库，可随时继续上局。',
    tag: '需本机服务',
  },
];

const emit = defineEmits<{
  select: [id: HomeEntryId];
}>();

/** 入口按钮引用表：`focusEntry` 需要按 id 精确交还焦点。 */
const entryRefs = new Map<HomeEntryId, HTMLButtonElement>();

function setEntryRef(id: HomeEntryId, el: unknown): void {
  if (el instanceof HTMLButtonElement) {
    entryRefs.set(id, el);
    return;
  }
  entryRefs.delete(id);
}

/** 由 `App` 在返回主界面时调用，把焦点交回来源对应的入口。 */
function focusEntry(id: HomeEntryId): void {
  entryRefs.get(id)?.focus({ preventScroll: true });
}

defineExpose({ focusEntry });
</script>

<template>
  <main class="home" aria-labelledby="home-title">
    <div class="home__inner">
      <header class="home__hero">
        <span class="home__mark" aria-hidden="true">
          <svg class="home__mark-svg" viewBox="0 0 28 28">
            <rect x="1" y="1" width="26" height="26" rx="7" class="home__mark-board" />
            <path d="M9 5v18M19 5v18M5 9h18M5 19h18" class="home__mark-grid" />
            <circle cx="9.5" cy="9.5" r="4.2" class="home__mark-black" />
            <circle cx="18.5" cy="18.5" r="4.2" class="home__mark-white" />
          </svg>
        </span>
        <h1 id="home-title" class="home__title">手·势</h1>
        <p class="home__tagline">19 路围棋布局台 · 选一个工作区开始</p>
      </header>

      <section class="home__entries" aria-labelledby="home-entries-heading">
        <div class="home__entries-head">
          <span class="home__entries-rule" aria-hidden="true"></span>
          <h2 id="home-entries-heading" class="home__entries-title">选择工作区</h2>
          <span class="home__entries-rule" aria-hidden="true"></span>
        </div>

        <ul class="home__grid">
          <li v-for="entry in ENTRIES" :key="entry.id" class="home__cell">
            <button
              :ref="(el) => { setEntryRef(entry.id, el); }"
              type="button"
              class="home-card"
              @click="emit('select', entry.id)"
            >
              <span class="home-card__head">
                <span class="home-card__icon" aria-hidden="true">
                  <svg
                    v-if="entry.id === 'trial'"
                    class="home-card__glyph"
                    viewBox="0 0 18 18"
                  >
                    <path
                      d="M2.6 6.6h12.8M2.6 11.4h12.8M6.6 2.6v12.8M11.4 2.6v12.8"
                      class="home-card__grid"
                    />
                    <circle cx="9" cy="9" r="2.6" class="home-card__stone" />
                  </svg>
                  <svg
                    v-else-if="entry.id === 'duel'"
                    class="home-card__glyph"
                    viewBox="0 0 18 18"
                  >
                    <circle cx="6.6" cy="6.6" r="3.1" class="home-card__stone" />
                    <circle cx="11.4" cy="11.4" r="3.1" class="home-card__stone-outline" />
                  </svg>
                  <svg
                    v-else-if="entry.id === 'study'"
                    class="home-card__glyph"
                    viewBox="0 0 18 18"
                  >
                    <path
                      d="M3.2 4.2A1.7 1.7 0 0 1 4.9 2.5h3.5a2.3 2.3 0 0 1 2.3 2.3v10.2a1.7 1.7 0 0 0-1.7-1.7H4.9a1.7 1.7 0 0 1-1.7-1.7V4.2Z"
                      class="home-card__line"
                    />
                    <path
                      d="M14.8 4.2a1.7 1.7 0 0 0-1.7-1.7H9.6a2.3 2.3 0 0 0-2.3 2.3v10.2a1.7 1.7 0 0 1 1.7-1.7h4.1a1.7 1.7 0 0 0 1.7-1.7V4.2Z"
                      class="home-card__line"
                    />
                  </svg>
                  <svg v-else class="home-card__glyph" viewBox="0 0 18 18">
                    <rect
                      x="2.8"
                      y="3.8"
                      width="12.4"
                      height="10.4"
                      rx="2.4"
                      class="home-card__line"
                    />
                    <circle cx="6.8" cy="9" r="1.2" class="home-card__stone" />
                    <circle cx="11.2" cy="9" r="1.2" class="home-card__stone" />
                    <path
                      d="M9 1.9v1.9M6.2 14.2v1.6M11.8 14.2v1.6"
                      class="home-card__line home-card__line--round"
                    />
                  </svg>
                </span>

                <span class="home-card__heading">
                  <span class="home-card__label">{{ entry.label }}</span>
                  <span class="home-card__caption">{{ entry.caption }}</span>
                </span>

                <span v-if="entry.tag" class="home-card__tag">{{ entry.tag }}</span>
              </span>

              <span class="home-card__detail">{{ entry.detail }}</span>

              <span class="home-card__enter" aria-hidden="true">
                进入
                <span class="home-card__arrow">→</span>
              </span>
            </button>
          </li>
        </ul>
      </section>

      <footer class="home__foot">
        <p class="home__foot-line">试摆、双人对局与棋谱研习均为纯前端本地计算</p>
        <p class="home__foot-line home__foot-line--faint">
          势力示意，非地盘、非胜率，不判断死活
        </p>
      </footer>
    </div>
  </main>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.home__inner {
  display: flex;
  flex-direction: column;
  gap: 22px;
  width: 100%;
  max-width: 880px;
  /* 有富余高度时垂直居中；内容超高时自动退回顶部，不会裁掉第一行。 */
  margin: auto;
  padding: 20px 4px;
}

.home__hero {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  text-align: center;
}

.home__mark {
  width: 54px;
  height: 54px;
  border-radius: 14px;
  box-shadow: var(--shadow-floating);
}

.home__mark-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.home__mark-board {
  fill: var(--color-wood);
  stroke: var(--color-wood-frame);
  stroke-width: 1.2;
}

.home__mark-grid {
  stroke: var(--color-grid);
  stroke-width: 0.95;
  stroke-opacity: 0.6;
}

.home__mark-black {
  fill: #1b2025;
  stroke: #090c0f;
  stroke-width: 0.7;
}

.home__mark-white {
  fill: #fcfaf2;
  stroke: #9e9382;
  stroke-width: 0.8;
}

.home__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 0.14em;
  line-height: 1.2;
  text-indent: 0.14em;
}

.home__tagline {
  color: var(--color-text-muted);
  font-size: 13px;
  line-height: 1.5;
}

.home__entries {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.home__entries-head {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: center;
}

.home__entries-title {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 650;
  letter-spacing: 0.18em;
  white-space: nowrap;
}

.home__entries-rule {
  width: min(120px, 18vw);
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    var(--color-border-strong) 100%
  );
}

.home__entries-rule:last-child {
  background: linear-gradient(
    90deg,
    var(--color-border-strong) 0%,
    transparent 100%
  );
}

.home__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.home__cell {
  display: flex;
  min-width: 0;
}

.home-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  min-height: 132px;
  padding: 14px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: linear-gradient(
    180deg,
    var(--color-surface-elevated) 0%,
    var(--color-surface) 100%
  );
  box-shadow: var(--shadow-control);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-standard),
    background-color var(--duration-fast) var(--ease-standard),
    transform var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}

.home-card:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  box-shadow: var(--shadow-card);
  transform: translateY(-2px);
}

.home-card:active {
  transform: translateY(0);
}

.home-card__head {
  display: flex;
  gap: 10px;
  align-items: center;
}

.home-card__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--color-accent-border);
  border-radius: 9px;
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.home-card__glyph {
  width: 18px;
  height: 18px;
}

.home-card__line {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.45;
  stroke-linejoin: round;
}

.home-card__line--round {
  stroke-linecap: round;
}

.home-card__grid {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.3;
  stroke-linecap: round;
  opacity: 0.5;
}

.home-card__stone {
  fill: currentColor;
}

.home-card__stone-outline {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}

.home-card__heading {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.home-card__label {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.25;
}

.home-card__caption {
  color: var(--color-text-muted);
  font-size: 11.5px;
  font-weight: 550;
  line-height: 1.4;
}

.home-card__tag {
  flex: none;
  align-self: flex-start;
  padding: 2px 7px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-pill);
  background: var(--color-info-soft);
  color: var(--color-info-text);
  font-size: 10.5px;
  font-weight: 650;
  white-space: nowrap;
}

.home-card__detail {
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.55;
}

.home-card__enter {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  margin-top: auto;
  color: var(--color-text-faint);
  font-size: 11.5px;
  font-weight: 650;
  letter-spacing: 0.04em;
  transition: color var(--duration-fast) var(--ease-standard);
}

.home-card__arrow {
  font-size: 12px;
  line-height: 1;
  transition: transform var(--duration-fast) var(--ease-standard);
}

.home-card:hover .home-card__enter {
  color: var(--color-accent-strong);
}

.home-card:hover .home-card__arrow {
  transform: translateX(3px);
}

.home__foot {
  display: flex;
  flex-direction: column;
  gap: 3px;
  align-items: center;
  text-align: center;
}

.home__foot-line {
  color: var(--color-text-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.home__foot-line--faint {
  color: var(--color-text-faint);
}

@media (max-width: 720px) {
  .home__inner {
    gap: 18px;
    padding: 8px 2px 4px;
  }

  .home__grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .home__title {
    font-size: 26px;
  }
}
</style>
