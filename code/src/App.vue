<script setup lang="ts">
/**
 * 应用外壳：管理执子颜色、显示视图与落子历史，向下派发派生值。
 *
 * 状态唯一来源是 `useGameSession` 里的落子历史；本组件只做选择与确认等
 * 界面决策，不改写棋盘数据，也不做任何规则裁定。
 */

import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';

import BoardLegend from './components/BoardLegend.vue';
import GoBoard from './components/GoBoard.vue';
import { useGameSession } from './composables/useGameSession';
import type { Color } from './domain/board';
import { formatCoordinate } from './domain/board';
import type { DisplayMode } from './ui/presentation';
import { countChangedPoints } from './ui/presentation';

const {
  currentColor,
  displayMode,
  history,
  board,
  influence,
  lastMove,
  moveDelta,
  canUndo,
  canClear,
  setColor,
  setDisplayMode,
  place,
  undo,
  clear,
} = useGameSession();

/** 清盘的二次确认状态，避免误触丢失整盘试摆。 */
const confirmingClear = shallowRef(false);

/** 确认框里的主按钮：打开时把焦点移过去，便于键盘操作。 */
const confirmButton = useTemplateRef<HTMLButtonElement>('confirmButton');

/** 一次简短的状态反馈（落子被拒等），用 aria-live 播报。 */
const notice = shallowRef('');

const COLOR_OPTIONS = [
  { value: 'black', label: '黑子', hint: '连续摆黑' },
  { value: 'white', label: '白子', hint: '连续摆白' },
] as const satisfies readonly { value: Color; label: string; hint: string }[];

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力', hint: '所有空点的当前偏向，叠加本手变化' },
  { value: 'delta', label: '仅本手变化', hint: '只显示这一手造成的空点偏移' },
  { value: 'hidden', label: '隐藏', hint: '只看棋子，先自己判断' },
] as const satisfies readonly { value: DisplayMode; label: string; hint: string }[];

const moveCount = computed(() => history.value.length);

const lastMoveLabel = computed(() => {
  const move = lastMove.value;
  if (move === null) {
    return null;
  }
  return `${formatCoordinate(move.index)} ${move.color === 'black' ? '黑' : '白'}`;
});

const colorLabel = computed(() => (currentColor.value === 'black' ? '黑子' : '白子'));

const displayLabel = computed(
  () => DISPLAY_OPTIONS.find((option) => option.value === displayMode.value)?.label ?? '',
);

/** 本手变化中受影响（越过固定阈值）的空点数量，用于给出「这一手改变了多少」的粗略提示。 */
const changedPointCount = computed(() => {
  if (displayMode.value === 'hidden' || lastMove.value === null) {
    return 0;
  }
  return countChangedPoints(moveDelta.value);
});

function onPlace(index: number): void {
  const outcome = place(index);
  if (outcome === 'ignored') {
    const color = board.value[index] ?? null;
    notice.value =
      color === null
        ? `${formatCoordinate(index)} 无法落子。`
        : `${formatCoordinate(index)} 已有${color === 'black' ? '黑' : '白'}子，不能覆盖。`;
    return;
  }
  notice.value = `已在 ${formatCoordinate(index)} 落下${colorLabel.value}。`;
}

function onUndo(): void {
  if (!canUndo.value) {
    return;
  }
  undo();
  notice.value = '已撤销上一手。';
}

function requestClear(): void {
  if (!canClear.value) {
    return;
  }
  confirmingClear.value = true;
  void nextTick(() => confirmButton.value?.focus());
}

function cancelClear(): void {
  confirmingClear.value = false;
}

function confirmClear(): void {
  if (!canClear.value) {
    confirmingClear.value = false;
    return;
  }
  clear();
  confirmingClear.value = false;
  notice.value = '棋盘已清空。';
}

function onColorChange(color: Color): void {
  setColor(color);
  notice.value = `现在落${color === 'black' ? '黑' : '白'}子。`;
}

function onDisplayChange(mode: DisplayMode): void {
  setDisplayMode(mode);
  notice.value = `显示：${DISPLAY_OPTIONS.find((option) => option.value === mode)?.label ?? ''}。`;
}

// 历史被清空或撤销后，确认条不应残留。
watch(canClear, (value) => {
  if (!value) {
    confirmingClear.value = false;
  }
});
</script>

<template>
  <div class="app">
    <a class="app__skip" href="#board-region">跳到棋盘</a>

    <header class="masthead">
      <h1 class="masthead__title">19 路布局试摆板</h1>
      <p class="masthead__subtitle">
        选黑白、点交叉点落子，看看这一手让哪些空点的势力示意发生变化，再撤销试别的点。
      </p>
      <ul class="masthead__caveats">
        <li class="caveat caveat--primary">势力示意，非地盘、非胜率，不判断死活</li>
        <li class="caveat">自由试摆，不判提子、禁入或打劫</li>
      </ul>
    </header>

    <main class="workspace">
      <section id="board-region" class="workspace__board" aria-labelledby="board-heading">
        <h2 id="board-heading" class="visually-hidden">棋盘</h2>
        <GoBoard
          :board="board"
          :influence="influence"
          :move-delta="moveDelta"
          :display-mode="displayMode"
          :last-move="lastMove"
          @place="onPlace"
        />
      </section>

      <aside class="workspace__side" aria-label="控制与说明">
        <section class="panel" aria-labelledby="color-heading">
          <h2 id="color-heading" class="panel__title">落子颜色</h2>
          <p class="panel__hint">同色可以连续摆，不自动轮流。</p>
          <div class="segmented" role="group" aria-labelledby="color-heading">
            <button
              v-for="option in COLOR_OPTIONS"
              :key="option.value"
              type="button"
              class="segmented__option"
              :class="{ 'segmented__option--active': currentColor === option.value }"
              :aria-pressed="currentColor === option.value"
              @click="onColorChange(option.value)"
            >
              <span class="segmented__dot" :class="`segmented__dot--${option.value}`" aria-hidden="true"></span>
              <span class="segmented__text">
                <span class="segmented__label">{{ option.label }}</span>
                <span class="segmented__hint">{{ option.hint }}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="panel" aria-labelledby="display-heading">
          <h2 id="display-heading" class="panel__title">显示</h2>
          <p class="panel__hint">先「隐藏」自己判断，再打开对照，更容易看出这一手的作用。</p>
          <div class="segmented segmented--stacked" role="group" aria-labelledby="display-heading">
            <button
              v-for="option in DISPLAY_OPTIONS"
              :key="option.value"
              type="button"
              class="segmented__option segmented__option--block"
              :class="{ 'segmented__option--active': displayMode === option.value }"
              :aria-pressed="displayMode === option.value"
              @click="onDisplayChange(option.value)"
            >
              <span class="segmented__text">
                <span class="segmented__label">{{ option.label }}</span>
                <span class="segmented__hint">{{ option.hint }}</span>
              </span>
            </button>
          </div>
        </section>

        <section class="panel" aria-labelledby="action-heading">
          <h2 id="action-heading" class="panel__title">操作</h2>
          <div class="actions">
            <button
              type="button"
              class="button"
              :disabled="!canUndo"
              @click="onUndo"
            >
              撤销一手
            </button>
            <button
              type="button"
              class="button button--danger"
              :disabled="!canClear"
              @click="requestClear"
            >
              清盘
            </button>
          </div>

          <div v-if="confirmingClear" class="confirm">
            <p class="confirm__text" role="alert">
              清空全部 {{ moveCount }} 手？这一步不能撤销。
            </p>
            <div class="confirm__actions">
              <button
                ref="confirmButton"
                type="button"
                class="button button--danger"
                @click="confirmClear"
              >
                确认清盘
              </button>
              <button type="button" class="button" @click="cancelClear">取消</button>
            </div>
          </div>

          <dl class="status">
            <div class="status__row">
              <dt class="status__label">手数</dt>
              <dd class="status__value">{{ moveCount }}</dd>
            </div>
            <div class="status__row">
              <dt class="status__label">最近一手</dt>
              <dd class="status__value">{{ lastMoveLabel ?? '尚未落子' }}</dd>
            </div>
            <div class="status__row">
              <dt class="status__label">当前执子</dt>
              <dd class="status__value">{{ colorLabel }}</dd>
            </div>
            <div class="status__row">
              <dt class="status__label">视图</dt>
              <dd class="status__value">{{ displayLabel }}</dd>
            </div>
            <div v-if="displayMode !== 'hidden'" class="status__row">
              <dt class="status__label">本手改变</dt>
              <dd class="status__value">
                {{ lastMove === null ? '尚无' : `约 ${changedPointCount} 个空点` }}
              </dd>
            </div>
          </dl>
        </section>

        <section class="panel panel--legend" aria-labelledby="legend-heading">
          <h2 id="legend-heading" class="visually-hidden">图例</h2>
          <BoardLegend :display-mode="displayMode" />
        </section>
      </aside>
    </main>

    <footer class="app__footer">
      <p class="app__footer-text">
        纯前端本地计算，无账号、无上传、无 AI 应手。刷新后不保留局面。
      </p>
    </footer>

    <p class="visually-hidden" role="status" aria-live="polite">{{ notice }}</p>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: 28px 24px 40px;
}

.app__skip {
  position: absolute;
  top: -60px;
  left: 16px;
  z-index: 10;
  padding: 10px 14px;
  background: var(--color-accent);
  color: #fff;
  border-radius: var(--radius-sm);
  text-decoration: none;
}

.app__skip:focus {
  top: 12px;
}

.masthead {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.masthead__title {
  color: var(--color-text);
  font-size: 24px;
  font-weight: 650;
  letter-spacing: 0.01em;
}

.masthead__subtitle {
  max-width: 62ch;
  color: var(--color-text-muted);
  font-size: 14.5px;
  line-height: 1.6;
}

.masthead__caveats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}

.caveat {
  padding: 5px 11px;
  border: 1px solid var(--color-line-strong);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12.5px;
}

.caveat--primary {
  border-color: transparent;
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 600;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(280px, 1fr);
  gap: 24px;
  align-items: start;
}

.workspace__board {
  min-width: 0;
}

.workspace__side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.panel--legend {
  gap: 0;
}

.panel__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.panel__hint {
  color: var(--color-text-faint);
  font-size: 12.5px;
  line-height: 1.5;
}

.segmented {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.segmented__option {
  display: flex;
  gap: 10px;
  align-items: center;
  width: 100%;
  min-height: 52px;
  padding: 9px 12px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.segmented__option--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 1px var(--color-accent);
}

.segmented__dot {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
}

.segmented__dot--black {
  background: var(--color-stone-black);
}

.segmented__dot--white {
  border: 1.5px solid var(--color-stone-white-edge);
  background: var(--color-stone-white);
}

.segmented__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.segmented__label {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
}

.segmented__hint {
  color: var(--color-text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.actions {
  display: flex;
  gap: 8px;
}

.button {
  flex: 1;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.button:hover:not(:disabled) {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.button:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.6;
}

.button--danger {
  border-color: #b8553f;
  color: #8c3b28;
}

.button--danger:hover:not(:disabled) {
  border-color: #8c3b28;
  background: #f7e8e3;
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid #d8a99b;
  border-radius: var(--radius-sm);
  background: #faf0ec;
}

.confirm__text {
  color: #6f3527;
  font-size: 13px;
  line-height: 1.5;
}

.confirm__actions {
  display: flex;
  gap: 8px;
}

.status {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid var(--color-line);
}

.status__row {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  align-items: baseline;
}

.status__label {
  color: var(--color-text-faint);
  font-size: 12.5px;
}

.status__value {
  margin: 0;
  color: var(--color-text);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.app__footer {
  padding-top: 4px;
  border-top: 1px solid var(--color-line);
}

.app__footer-text {
  padding-top: 12px;
  color: var(--color-text-faint);
  font-size: 12.5px;
}

@media (max-width: 960px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .app {
    padding: 20px 16px 32px;
  }
}

@media (max-width: 520px) {
  .masthead__title {
    font-size: 20px;
  }

  .panel {
    padding: 14px;
  }
}
</style>