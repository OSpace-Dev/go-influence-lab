<script setup lang="ts">
/**
 * 19 路棋盘 SVG：网格、星位、坐标、势力层、本手变化层、棋子与交互。
 *
 * 本组件只负责「画」与「点」：棋盘数据和势力数值都由父级传入，
 * 落子意图通过 `place` 事件向上抛出，自身不改写任何棋局状态。
 */

import { computed, shallowRef, useId, useTemplateRef } from 'vue';

import { useElementSize } from '../composables/useElementSize';
import type { Board, Color, Move } from '../domain/board';
import { BOARD_SIZE, formatCoordinate } from '../domain/board';
import type { InfluencePoint } from '../domain/influence';
import { fitBoardSize } from '../ui/boardSize';
import {
  ALL_POINT_INDICES,
  BOARD_EXTENT,
  CELL_SIZE,
  columnLabels,
  gridLines,
  pointCenter,
  rowLabels,
  starPoints,
} from '../ui/boardGeometry';
import {
  deltaMark,
  influenceMark,
  type DisplayMode,
  type DeltaMark,
  type InfluenceMark,
} from '../ui/presentation';
import {
  DEFAULT_STONE_STYLE,
  STONE_COLORS,
  stoneStyleDefinition,
  type StoneFinish,
  type StoneStyle,
} from '../ui/stoneStyle';

const props = defineProps<{
  board: Board;
  influence: readonly InfluencePoint[];
  moveDelta: readonly number[];
  displayMode: DisplayMode;
  lastMove: Move | null;
  /**
   * 是否按「一屏工作区」布局：为 `true` 时棋盘同时受可用高度约束；
   * 为 `false`（窄屏/很矮视口）时只按宽度适配，由页面自然纵向滚动。
   */
  fitHeight: boolean;
  /** 现存棋子的全局手数；`showNumbers` 为 `false` 时不使用。 */
  numbers?: readonly (number | null)[];
  /** 是否在棋子上显示手数；所有模式共用同一开关。 */
  showNumbers?: boolean;
  /** 已被玩家标记为死子的交叉点（只在规则对局的计分阶段非空）。 */
  dead?: ReadonlySet<number>;
  /** 当前模式的交互说明，用于棋盘页脚提示。 */
  hint?: string;
  /** 仅供屏幕阅读器的交互说明（包含键盘操作）；缺省时用试摆文案。 */
  ariaHint?: string;
  /**
   * 进入「标记死子」交互：点击/Enter 棋子在「标死」与「取消」间切换。
   * 只为规则对局计分阶段开启，其他模式点棋子仍不做事。
   */
  markDead?: boolean;
  /**
   * 棋子外观；只影响棋子填充/描边，不改变几何、手数、记号或势力。
   * 三种模式与 A/B 试下共用父级的同一个设置，切换不动盘面。
   */
  stoneStyle?: StoneStyle;
}>();

const emit = defineEmits<{
  place: [index: number];
  /** 棋盘内右键（与「撤销一手」同义）；只在棋盘内拦截浏览器菜单。 */
  undo: [];
  /** 标记/取消整块死子（调用方负责按 `collectGroup` 扩展整块）。 */
  toggleDead: [index: number];
}>();

/** 放大倍率：1 为适应容器宽度，放大后在容器内滚动。 */
const ZOOM_MIN = 1;
const ZOOM_MAX = 2.4;
const ZOOM_STEP = 0.2;
const zoom = shallowRef(ZOOM_MIN);

/** 只读引用：仅用于点击后把键盘焦点交给棋盘，便于接着用方向键试摆。 */
const svgRef = useTemplateRef<SVGSVGElement>('board');

/**
 * 棋盘可用区：只读观测其宽高，用于把棋盘正方形适配进一屏工作区。
 * 高度只在布局确实限定高度时才有意义；自动高度下它等于上一帧的棋盘边长，
 * 结果仍然是「按宽度适配」，不会来回振荡。
 */
const frameRef = useTemplateRef<HTMLDivElement>('frame');
const frameSize = useElementSize(frameRef);

const STONE_RADIUS = 13.4;
const HIT_RADIUS = CELL_SIZE / 2;

/**
 * 渐变 id 前缀：同页可能有多个棋盘实例（或未来的预览），
 * 用 `useId()` 生成唯一前缀，避免 `<defs>` 互相覆盖。
 */
const gradientIdPrefix = useId();

const stoneStyleDef = computed(() =>
  stoneStyleDefinition(props.stoneStyle ?? DEFAULT_STONE_STYLE),
);

type StoneGradient = Readonly<{
  color: Color;
  id: string;
  finish: StoneFinish & { gradient: NonNullable<StoneFinish['gradient']> };
}>;

/** 需要渲染的径向渐变；素面样式没有渐变，`<defs>` 整体不输出。 */
const stoneGradients = computed<readonly StoneGradient[]>(() => {
  const definition = stoneStyleDef.value;
  const result: StoneGradient[] = [];
  for (const color of STONE_COLORS) {
    const finish = definition[color];
    if (finish.gradient === null) {
      continue;
    }
    result.push({
      color,
      id: `${gradientIdPrefix}-stone-${color}`,
      finish: { ...finish, gradient: finish.gradient },
    });
  }
  return result;
});

/**
 * 棋子填充：有渐变时绑定 `url(#id)`，素面样式返回 `null` 交回 CSS 令牌。
 * 用内联样式而不是覆盖类名，`fill` 优先级高于 scoped CSS 的 `.stone--black` 等规则，
 * 同时保留这些选择器（以及 `.stone--dead` 的透明度、手势光标等）不变。
 */
const stoneFills = computed<Readonly<Partial<Record<Color, string>>>>(() => {
  const fills: Partial<Record<Color, string>> = {};
  for (const gradient of stoneGradients.value) {
    fills[gradient.color] = `url(#${gradient.id})`;
  }
  return fills;
});

/** 描边颜色同理：渐变样式用自己的边缘色，素面样式沿用 CSS。 */
const stoneEdges = computed<Readonly<Partial<Record<Color, string>>>>(() => {
  const edges: Partial<Record<Color, string>> = {};
  for (const gradient of stoneGradients.value) {
    edges[gradient.color] = gradient.finish.edge;
  }
  return edges;
});

/** 单个棋子的内联样式：只写填充与描边，其余表现全部留给 CSS。 */
function stonePaintStyle(stone: StoneView): Record<string, string> | undefined {
  const paint: Record<string, string> = {};
  const fill = stoneFills.value[stone.color];
  const edge = stoneEdges.value[stone.color];
  if (fill !== undefined) {
    paint.fill = fill;
  }
  if (edge !== undefined) {
    paint.stroke = edge;
  }
  return Object.keys(paint).length > 0 ? paint : undefined;
}

/** 静态几何只计算一次。 */
const LINES = gridLines();
const STARS = starPoints();
const COLUMN_LABELS = columnLabels();
const ROW_LABELS = rowLabels();
const CENTERS = ALL_POINT_INDICES.map((index) => pointCenter(index));

const CENTER_INDEX = 9 * BOARD_SIZE + 9;

/** 键盘游标：始终指向一个交叉点。 */
const cursor = shallowRef(CENTER_INDEX);

const boardSize = computed(() =>
  fitBoardSize(
    frameSize.value.width,
    props.fitHeight ? frameSize.value.height : null,
    zoom.value,
  ),
);

const canZoomIn = computed(() => zoom.value < ZOOM_MAX - 1e-6);
const canZoomOut = computed(() => zoom.value > ZOOM_MIN + 1e-6);

type StoneView = Readonly<{
  index: number;
  x: number;
  y: number;
  color: Color;
  number: number | null;
  dead: boolean;
}>;

const stones = computed<readonly StoneView[]>(() => {
  const result: StoneView[] = [];
  for (const index of ALL_POINT_INDICES) {
    const color = props.board[index] ?? null;
    if (color === null) {
      continue;
    }
    const center = CENTERS[index];
    if (center === undefined) {
      continue;
    }
    result.push({
      index,
      x: center.x,
      y: center.y,
      color,
      number: props.showNumbers === true ? (props.numbers?.[index] ?? null) : null,
      dead: props.dead?.has(index) === true,
    });
  }
  return result;
});

type InfluenceView = Readonly<{ index: number; x: number; y: number; mark: InfluenceMark }>;

/** 全盘势力标记：只在空点上，且只在「全盘势力」显示。 */
const influenceViews = computed<readonly InfluenceView[]>(() => {
  if (props.displayMode !== 'full') {
    return [];
  }
  const result: InfluenceView[] = [];
  for (const index of ALL_POINT_INDICES) {
    if ((props.board[index] ?? null) !== null) {
      continue;
    }
    const point = props.influence[index];
    if (point === undefined) {
      continue;
    }
    const mark = influenceMark(point);
    if (mark === null) {
      continue;
    }
    const center = CENTERS[index];
    if (center === undefined) {
      continue;
    }
    result.push({ index, x: center.x, y: center.y, mark });
  }
  return result;
});

type DeltaView = Readonly<{ index: number; x: number; y: number; mark: DeltaMark }>;

/** 本手变化描边：两种势力视图都叠加，隐藏视图不叠加。 */
const deltaViews = computed<readonly DeltaView[]>(() => {
  if (props.displayMode === 'hidden') {
    return [];
  }
  const result: DeltaView[] = [];
  for (const index of ALL_POINT_INDICES) {
    if ((props.board[index] ?? null) !== null) {
      continue;
    }
    const delta = props.moveDelta[index];
    if (delta === undefined) {
      continue;
    }
    const mark = deltaMark(delta);
    if (mark === null) {
      continue;
    }
    const center = CENTERS[index];
    if (center === undefined) {
      continue;
    }
    result.push({ index, x: center.x, y: center.y, mark });
  }
  return result;
});

const cursorCenter = computed(() => CENTERS[cursor.value] ?? { x: 0, y: 0 });

const lastMoveCenter = computed(() => {
  const move = props.lastMove;
  if (move === null) {
    return null;
  }
  return CENTERS[move.index] ?? null;
});

/**
 * 最近一手标记的形状：显示手数时改用外圈，避免圆点压住棋子上的数字。
 */
const lastMoveRing = computed(() => {
  const move = props.lastMove;
  return props.showNumbers === true && move !== null && (props.numbers?.[move.index] ?? null) !== null;
});

/** 游标所在点的语义状态，供屏幕阅读器与提示文案使用。 */
const cursorStatus = computed(() => {
  const index = cursor.value;
  const coordinate = formatCoordinate(index);
  const color = props.board[index] ?? null;
  const suffix =
    props.markDead === true && color !== null
      ? props.dead?.has(index) === true
        ? '，已标死'
        : '，活棋'
      : '';
  if (color === 'black') {
    return `${coordinate}，黑子${suffix}`;
  }
  if (color === 'white') {
    return `${coordinate}，白子${suffix}`;
  }
  return `${coordinate}，空点`;
});

function setZoom(next: number): void {
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(2))));
  zoom.value = clamped;
}

function zoomIn(): void {
  setZoom(zoom.value + ZOOM_STEP);
}

function zoomOut(): void {
  setZoom(zoom.value - ZOOM_STEP);
}

function resetZoom(): void {
  setZoom(ZOOM_MIN);
}

function moveCursor(deltaRow: number, deltaColumn: number): void {
  const row = Math.floor(cursor.value / BOARD_SIZE);
  const column = cursor.value % BOARD_SIZE;
  const nextRow = Math.min(BOARD_SIZE - 1, Math.max(0, row + deltaRow));
  const nextColumn = Math.min(BOARD_SIZE - 1, Math.max(0, column + deltaColumn));
  cursor.value = nextRow * BOARD_SIZE + nextColumn;
}

function placeAt(index: number): void {
  cursor.value = index;
  emit('place', index);
}

function onContextMenu(event: MouseEvent): void {
  // 只在棋盘内拦原生菜单：右键即撤销一手，空盘时什么也不做（安全）。
  event.preventDefault();
  svgRef.value?.focus({ preventScroll: true });
  emit('undo');
}

function onPointClick(index: number): void {
  // 鼠标/触屏点击后把焦点交给棋盘，后续方向键可直接继续试摆。
  svgRef.value?.focus({ preventScroll: true });
  if (props.markDead === true && (props.board[index] ?? null) !== null) {
    cursor.value = index;
    emit('toggleDead', index);
    return;
  }
  placeAt(index);
}

/** Enter/空格：标记阶段点棋子标死，其余情况落子。 */
function onActivate(index: number): void {
  if (props.markDead === true && (props.board[index] ?? null) !== null) {
    cursor.value = index;
    emit('toggleDead', index);
    return;
  }
  placeAt(index);
}

function onKeydown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'ArrowUp':
      event.preventDefault();
      moveCursor(-1, 0);
      return;
    case 'ArrowDown':
      event.preventDefault();
      moveCursor(1, 0);
      return;
    case 'ArrowLeft':
      event.preventDefault();
      moveCursor(0, -1);
      return;
    case 'ArrowRight':
      event.preventDefault();
      moveCursor(0, 1);
      return;
    case 'Enter':
    case ' ':
      event.preventDefault();
      onActivate(cursor.value);
      return;
    case 'ContextMenu':
      // 菜单键等价于右键：撤销一手（不劫持 F10 等其他浏览器快捷键）。
      event.preventDefault();
      emit('undo');
      return;
    case 'Home':
      event.preventDefault();
      cursor.value = CENTER_INDEX;
      return;
    default:
      return;
  }
}

/** 图标按钮文案（含当前倍率）。 */
const zoomLabel = computed(() => `${Math.round(zoom.value * 100)}%`);
</script>

<template>
  <div class="board-panel" :class="{ 'board-panel--fit-height': fitHeight }">
    <div ref="frame" class="board-panel__frame">
      <div class="board-panel__scroll">
        <svg
          ref="board"
          class="board"
          :class="{ 'board--zoomed': zoom > 1 }"
          :width="boardSize"
          :height="boardSize"
          :viewBox="`0 0 ${BOARD_EXTENT} ${BOARD_EXTENT}`"
          role="group"
          :aria-label="`19 路棋盘。${ariaHint ?? '用方向键移动焦点，Enter 或空格落子，右键撤销一手。'}`"
          tabindex="0"
          @keydown="onKeydown"
          @contextmenu="onContextMenu"
        >
          <!-- 木板 -->
          <rect
            class="board__wood"
            x="0"
            y="0"
            :width="BOARD_EXTENT"
            :height="BOARD_EXTENT"
            rx="10"
          />

          <!-- 棋子材质：径向渐变（素面样式不生成）；id 带实例前缀，避免多棋盘互撞 -->
          <defs v-if="stoneGradients.length > 0">
            <radialGradient
              v-for="gradient in stoneGradients"
              :id="gradient.id"
              :key="gradient.id"
              :fx="gradient.finish.gradient.fx"
              :fy="gradient.finish.gradient.fy"
              :r="gradient.finish.gradient.radius"
              gradientUnits="objectBoundingBox"
            >
              <stop
                v-for="stop in gradient.finish.gradient.stops"
                :key="`${gradient.id}-${stop.offset}`"
                :offset="stop.offset"
                :stop-color="stop.color"
              />
            </radialGradient>
          </defs>

          <!-- 网格 -->
          <g class="board__grid" aria-hidden="true">
            <line
              v-for="line in LINES"
              :key="line.key"
              :x1="line.x1"
              :y1="line.y1"
              :x2="line.x2"
              :y2="line.y2"
            />
          </g>

          <!-- 星位 -->
          <g class="board__stars" aria-hidden="true">
            <circle
              v-for="(star, starIndex) in STARS"
              :key="`star-${starIndex}`"
              :cx="star.x"
              :cy="star.y"
              r="3.4"
            />
          </g>

          <!-- 坐标 -->
          <g class="board__labels" aria-hidden="true">
            <text
              v-for="label in COLUMN_LABELS"
              :key="label.key"
              :x="label.x"
              :y="label.y"
              text-anchor="middle"
              dominant-baseline="middle"
            >
              {{ label.text }}
            </text>
            <text
              v-for="label in ROW_LABELS"
              :key="label.key"
              :x="label.x"
              :y="label.y"
              text-anchor="middle"
              dominant-baseline="middle"
            >
              {{ label.text }}
            </text>
          </g>

          <!-- 全盘势力：有方向用小菱形；双方影响接近仍用虚线小环。 -->
          <g v-if="influenceViews.length > 0" class="influence" aria-hidden="true">
            <g
              v-for="view in influenceViews"
              :key="`influence-${view.index}`"
              :transform="`translate(${view.x} ${view.y})`"
              :opacity="view.mark.opacity"
            >
              <circle
                v-if="view.mark.tone === 'neutral'"
                :r="view.mark.radius"
                class="influence__dot influence__dot--neutral"
              />
              <path
                v-else
                :d="`M0 ${-view.mark.radius} L${view.mark.radius} 0 L0 ${view.mark.radius} L${-view.mark.radius} 0 Z`"
                :class="`influence__dot influence__dot--${view.mark.tone}`"
              />
            </g>
          </g>

          <!-- 本手变化：用比势力菱形更大的圆角方框。 -->
          <g v-if="deltaViews.length > 0" class="delta" aria-hidden="true">
            <rect
              v-for="view in deltaViews"
              :key="`delta-${view.index}`"
              :x="view.x - 11"
              :y="view.y - 11"
              width="22"
              height="22"
              rx="5"
              :class="`delta__mark delta__mark--${view.mark.tone}`"
              :stroke-width="view.mark.strokeWidth"
            />
          </g>

          <!-- 棋子（死子变淡并加叉）；填充由所选样式决定，类名与其余样式不变 -->
          <g class="stones">
            <circle
              v-for="stone in stones"
              :key="`stone-${stone.index}`"
              :cx="stone.x"
              :cy="stone.y"
              :r="STONE_RADIUS"
              :class="[
                'stone',
                `stone--${stone.color}`,
                { 'stone--dead': stone.dead },
              ]"
              :style="stonePaintStyle(stone)"
            />
          </g>

          <!-- 死子标记：整块变淡 + 明显交叉线，不只靠颜色 -->
          <g v-if="stones.some((stone) => stone.dead)" class="dead-marks" aria-hidden="true">
            <g v-for="stone in stones" :key="`dead-${stone.index}`">
              <g v-if="stone.dead">
                <line
                  :x1="stone.x - 6.4"
                  :y1="stone.y - 6.4"
                  :x2="stone.x + 6.4"
                  :y2="stone.y + 6.4"
                  class="dead-marks__line"
                />
                <line
                  :x1="stone.x - 6.4"
                  :y1="stone.y + 6.4"
                  :x2="stone.x + 6.4"
                  :y2="stone.y - 6.4"
                  class="dead-marks__line"
                />
              </g>
            </g>
          </g>

          <!-- 手数：只在现存棋子上显示，被提的棋子没有数字 -->
          <g v-if="showNumbers === true" class="numbers" aria-hidden="true">
            <text
              v-for="stone in stones"
              v-show="stone.number !== null"
              :key="`number-${stone.index}`"
              :x="stone.x"
              :y="stone.y"
              text-anchor="middle"
              dominant-baseline="central"
              :class="[
                'numbers__text',
                `numbers__text--on-${stone.color}`,
                { 'numbers__text--dead': stone.dead },
              ]"
            >
              {{ stone.number }}
            </text>
          </g>

          <!-- 最近落子标记：显示手数时用外圈，避免和数字重叠 -->
          <g v-if="lastMoveCenter !== null" class="last-move" aria-hidden="true">
            <circle
              v-if="lastMoveRing"
              :cx="lastMoveCenter.x"
              :cy="lastMoveCenter.y"
              :r="STONE_RADIUS + 2.4"
              class="last-move__ring"
            />
            <circle
              v-else
              :cx="lastMoveCenter.x"
              :cy="lastMoveCenter.y"
              r="4.6"
              :class="[
                'last-move__dot',
                lastMove?.color === 'black' ? 'last-move__dot--on-black' : 'last-move__dot--on-white',
              ]"
            />
          </g>

          <!-- 键盘游标 -->
          <g class="cursor" aria-hidden="true">
            <rect
              :x="cursorCenter.x - 15"
              :y="cursorCenter.y - 15"
              width="30"
              height="30"
              rx="6"
              class="cursor__ring"
            />
          </g>

          <!-- 点击热区：每个交叉点一个方形，点击落在最近的交叉点 -->
          <g class="hit-area">
            <rect
              v-for="index in ALL_POINT_INDICES"
              :key="`hit-${index}`"
              :x="(CENTERS[index]?.x ?? 0) - HIT_RADIUS"
              :y="(CENTERS[index]?.y ?? 0) - HIT_RADIUS"
              :width="HIT_RADIUS * 2"
              :height="HIT_RADIUS * 2"
              class="hit-area__cell"
              @click="onPointClick(index)"
            />
          </g>
        </svg>
      </div>
    </div>

    <div class="board-panel__footer">
      <p class="board-panel__hint">
        {{ hint ?? '点击交叉点落子，右键撤销一手；键盘用方向键移动，Enter 或空格落子，Home 回到中心。' }}
      </p>
      <div class="zoom">
        <span class="zoom__label" aria-hidden="true">{{ zoomLabel }}</span>
        <button
          type="button"
          class="zoom__button"
          :disabled="!canZoomOut"
          aria-label="缩小棋盘"
          @click="zoomOut"
        >
          −
        </button>
        <button
          type="button"
          class="zoom__button"
          :disabled="!canZoomIn"
          aria-label="放大棋盘"
          @click="zoomIn"
        >
          +
        </button>
        <button
          type="button"
          class="zoom__button zoom__button--wide"
          :disabled="zoom === ZOOM_MIN"
          aria-label="恢复适应宽度"
          @click="resetZoom"
        >
          适应
        </button>
      </div>
    </div>

    <p class="visually-hidden" role="status" aria-live="polite">焦点：{{ cursorStatus }}。</p>
    <p class="board-panel__grid-hint">
      当前焦点：<strong>{{ cursorStatus }}</strong>
    </p>
  </div>
</template>

<style scoped>
.board-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

/* 一屏工作区：占满父级剩余高度，棋盘只能撑到可用区域为止。 */
.board-panel--fit-height {
  height: 100%;
  min-height: 0;
}

.board-panel__frame {
  width: 100%;
  min-width: 0;
}

.board-panel--fit-height .board-panel__frame {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.board-panel__scroll {
  overflow: auto;
  overscroll-behavior: contain;
  border-radius: var(--radius-lg);
  background: var(--color-wood-deep);
  box-shadow: var(--shadow-card);
  -webkit-overflow-scrolling: touch;
}

/*
 * 滚动容器贴合棋盘自身尺寸：默认 100% 时与棋盘等大，不留木色空白带、
 * 不出现任何滚动条；只有放大到超出可用区时，`max-width/max-height`
 * 才把它截到可用区并在这个内层容器里出现滚动条（唯一的滚动点）。
 */
.board-panel--fit-height .board-panel__scroll {
  flex: 0 1 auto;
  align-self: center;
  width: fit-content;
  max-width: 100%;
  max-height: 100%;
  /* 允许收缩到可用区以内：放大时滚动条出现在这里，而不是撑破面板。 */
  min-width: 0;
  min-height: 0;
}

.board {
  display: block;
  touch-action: manipulation;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.board:focus-visible {
  outline: 3px solid var(--color-accent);
  outline-offset: -3px;
}

.board__wood {
  fill: var(--color-wood);
}

.board__grid line {
  stroke: var(--color-grid);
  stroke-width: 0.9;
  stroke-linecap: square;
}

.board__stars circle {
  fill: var(--color-grid);
}

.board__labels text {
  fill: var(--color-board-label);
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
}

.influence__dot--black {
  fill: var(--color-influence-black);
}

.influence__dot--white {
  fill: none;
  stroke: var(--color-influence-white);
  stroke-width: 2;
  stroke-linejoin: round;
}

.influence__dot--neutral {
  fill: none;
  stroke: #7b6647;
  stroke-width: 1.3;
  stroke-dasharray: 2.4 2.2;
}

.delta__mark {
  fill: none;
}

.delta__mark--toward-black {
  stroke: #1c1815;
}

/* 浅色描边在暖木底上对比偏弱，用极轻的暗投影提亮边缘（非动画装饰）。 */
.delta__mark--toward-white {
  stroke: #fffdf7;
  filter: drop-shadow(0 0 1.5px rgb(28 24 21 / 55%));
}

.stone {
  stroke-width: 1;
}

.stone--black {
  fill: var(--color-stone-black);
  stroke: var(--color-stone-black-edge);
}

.stone--white {
  fill: var(--color-stone-white);
  stroke: var(--color-stone-white-edge);
}

.last-move__dot--on-black {
  fill: #fdfaf3;
}

.last-move__dot--on-white {
  fill: #221f1c;
}

/* 显示手数时改为外圈：不与棋子上的数字抢中心位置。 */
.last-move__ring {
  fill: none;
  stroke: #c2410c;
  stroke-width: 2.6;
}

/* 死子：变淡 + 深色叉线，颜色与形状双重提示。 */
.stone--dead {
  opacity: 0.42;
}

.dead-marks__line {
  stroke: #8c3b28;
  stroke-width: 2.6;
  stroke-linecap: round;
}

.numbers__text {
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.numbers__text--on-black {
  fill: #fdfaf3;
}

.numbers__text--on-white {
  fill: #221f1c;
}

.numbers__text--dead {
  opacity: 0.5;
}

.cursor__ring {
  fill: none;
  stroke: var(--color-accent-strong);
  stroke-width: 2.4;
  stroke-dasharray: 5 3;
  opacity: 0;
}

.board:focus-visible .cursor__ring {
  opacity: 1;
}

.hit-area__cell {
  fill: transparent;
  cursor: pointer;
}

.hit-area__cell:hover {
  fill: rgb(255 255 255 / 22%);
}

.board-panel__footer {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  align-items: center;
  justify-content: space-between;
}

.board-panel__hint {
  flex: 1 1 240px;
  color: var(--color-text-faint);
  font-size: 13px;
}

.zoom {
  display: flex;
  gap: 6px;
  align-items: center;
}

.zoom__label {
  min-width: 3.2em;
  color: var(--color-text-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.zoom__button {
  min-width: 44px;
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.zoom__button--wide {
  font-size: 14px;
}

.zoom__button:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.board-panel__grid-hint {
  color: var(--color-text-faint);
  font-size: 13px;
}

.board-panel__grid-hint strong {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 520px) {
  .board-panel__hint {
    display: none;
  }
}
</style>