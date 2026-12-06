<script setup lang="ts">
/**
 * 19 路棋盘 SVG：网格、星位、坐标、势力层、本手变化层、棋子与幽灵预落子交互。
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
  GRID_END,
  GRID_START,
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
  type StoneHighlight,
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
  /** 当前即将落下的颜色：用于空点悬停幽灵棋子预览，降低误落色失误。 */
  nextColor?: Color;
  /** 现存棋子的全局手数；`showNumbers` 为 `false` 时不使用。 */
  numbers?: readonly (number | null)[];
  /** 是否在棋子上显示手数；所有模式共用同一开关。 */
  showNumbers?: boolean;
  /** 已被玩家标记为死子的交叉点（只在规则对局的计分阶段非空）。 */
  dead?: ReadonlySet<number>;
  /** 当前模式的交互说明，用于棋盘状态栏。 */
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
  /**
   * 只读展示：为 `true` 时不显示幽灵预落子（这在回放里会被误读成「可以落子」）。
   * 点击仍会抛 `place`，由父级用自己的文案解释为什么现在不能落子。
   */
  readOnly?: boolean;
  /**
   * 指导建议的交叉点：只画一个虚线环，**不参与交互**。
   * 建议点已被占用或序号非法时不画（避免画在一个有子的点上误导玩家）。
   */
  suggestion?: number | null;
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
 * `scroll` 容器本身带 2px 木框边框，适配边长时需扣掉边框占位，
 * 避免 `svg` 刚好等于外盒宽高而被边框挤出 4px 滚动条。
 */
const frameRef = useTemplateRef<HTMLDivElement>('frame');
const frameSize = useElementSize(frameRef);
const BOARD_SCROLL_BORDER = 4;

const STONE_RADIUS = 13.7;
const HIT_RADIUS = CELL_SIZE / 2;
const GRID_SPAN = GRID_END - GRID_START;

/**
 * 渐变与图案 id 前缀：用 `useId()` 生成唯一前缀，避免 `<defs>` 互相覆盖。
 */
const gradientIdPrefix = useId();
const woodGradientId = `${gradientIdPrefix}-wood-surface`;
const woodGrainId = `${gradientIdPrefix}-wood-grain`;
const woodVignetteId = `${gradientIdPrefix}-wood-vignette`;
const stoneShadowId = `${gradientIdPrefix}-stone-shadow`;

const stoneStyleDef = computed(() =>
  stoneStyleDefinition(props.stoneStyle ?? DEFAULT_STONE_STYLE),
);

const stoneShadowOpacity = computed(() => stoneStyleDef.value.shadowOpacity);

type StoneGradient = Readonly<{
  color: Color;
  id: string;
  finish: StoneFinish & { gradient: NonNullable<StoneFinish['gradient']> };
}>;

/** 需要渲染的径向渐变；素面样式没有渐变，只输出棋盘木纹与影定义。 */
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

const stoneFills = computed<Readonly<Partial<Record<Color, string>>>>(() => {
  const fills: Partial<Record<Color, string>> = {};
  for (const gradient of stoneGradients.value) {
    fills[gradient.color] = `url(#${gradient.id})`;
  }
  return fills;
});

const stoneEdges = computed<Readonly<Partial<Record<Color, string>>>>(() => {
  const edges: Partial<Record<Color, string>> = {};
  for (const gradient of stoneGradients.value) {
    edges[gradient.color] = gradient.finish.edge;
  }
  return edges;
});

function stonePaintStyle(stone: StoneView): Record<string, string> | undefined {
  const paint: Record<string, string> = {};
  const fill = stoneFills.value[stone.color];
  const edge = stoneEdges.value[stone.color];
  const edgeWidth = stoneStyleDef.value[stone.color].edgeWidth;
  if (fill !== undefined) {
    paint.fill = fill;
  }
  if (edge !== undefined) {
    paint.stroke = edge;
  }
  if (edgeWidth !== undefined) {
    paint.strokeWidth = String(edgeWidth);
  }
  return Object.keys(paint).length > 0 ? paint : undefined;
}

/** 鼠标悬停预览：只在空点或可标死棋子上出现，触屏/离开即清。 */
const hoveredIndex = shallowRef<number | null>(null);

const hoverCenter = computed(() => {
  const index = hoveredIndex.value;
  if (index === null) {
    return null;
  }
  // 只读展示不画幽灵预落子：否则会让人以为这里可以直接落子。
  if (props.readOnly === true && props.markDead !== true) {
    return null;
  }
  const hasStone = (props.board[index] ?? null) !== null;
  if (props.markDead === true) {
    return hasStone ? (CENTERS[index] ?? null) : null;
  }
  return hasStone ? null : (CENTERS[index] ?? null);
});

const ghostColor = computed<Color>(() => props.nextColor ?? 'black');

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
    Math.max(0, frameSize.value.width - BOARD_SCROLL_BORDER),
    props.fitHeight ? Math.max(0, frameSize.value.height - BOARD_SCROLL_BORDER) : null,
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
  highlight: StoneHighlight | null;
  rim: Readonly<{ color: string; opacity: number }> | null;
}>;

const stones = computed<readonly StoneView[]>(() => {
  const definition = stoneStyleDef.value;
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
    const finish = definition[color];
    result.push({
      index,
      x: center.x,
      y: center.y,
      color,
      number: props.showNumbers === true ? (props.numbers?.[index] ?? null) : null,
      dead: props.dead?.has(index) === true,
      highlight: finish.highlight ?? null,
      rim: finish.rim ?? null,
    });
  }
  return result;
});

const hasDeadStones = computed(() => stones.value.some((stone) => stone.dead));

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

const lastMoveRing = computed(() => {
  const move = props.lastMove;
  return (
    props.showNumbers === true &&
    move !== null &&
    (props.numbers?.[move.index] ?? null) !== null
  );
});

/**
 * 指导建议点：只提示「引擎推荐这里」，画成虚线环；
 * 空点才有意义，被占用（或序号非法）时直接不画。
 */
const suggestionCenter = computed(() => {
  const index = props.suggestion ?? null;
  if (index === null || (props.board[index] ?? null) !== null) {
    return null;
  }
  return CENTERS[index] ?? null;
});

function formatPointStatus(index: number): string {
  const coordinate = formatCoordinate(index);
  const color = props.board[index] ?? null;
  const suffix =
    props.markDead === true && color !== null
      ? props.dead?.has(index) === true
        ? ' · 已标死'
        : ' · 活棋'
      : '';
  if (color === 'black') {
    return `${coordinate} 黑子${suffix}`;
  }
  if (color === 'white') {
    return `${coordinate} 白子${suffix}`;
  }
  return `${coordinate} 空点`;
}

/** 键盘游标状态（供屏幕阅读器播报）。 */
const cursorStatus = computed(() => formatPointStatus(cursor.value));

/** 底部坐标栏优先显示鼠标悬停点，离开后回到键盘游标点。 */
const livePointStatus = computed(() => {
  const index = hoveredIndex.value ?? cursor.value;
  return formatPointStatus(index);
});

const livePointLabel = computed(() => (hoveredIndex.value !== null ? '指针' : '焦点'));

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
  event.preventDefault();
  svgRef.value?.focus({ preventScroll: true });
  emit('undo');
}

function onPointClick(index: number): void {
  svgRef.value?.focus({ preventScroll: true });
  if (props.markDead === true && (props.board[index] ?? null) !== null) {
    cursor.value = index;
    emit('toggleDead', index);
    return;
  }
  placeAt(index);
}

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

function onPointEnter(index: number): void {
  hoveredIndex.value = index;
}

function onBoardLeave(): void {
  hoveredIndex.value = null;
}

const zoomLabel = computed(() => `${Math.round(zoom.value * 100)}%`);

/**
 * 把键盘焦点交给棋盘：工作区进入、退出试下或切换视图后由父级调用，
 * 让方向键 / Enter 可以立刻接着用，不必先 Tab 找棋盘。
 */
function focusBoard(): void {
  svgRef.value?.focus({ preventScroll: true });
}

defineExpose({ focusBoard });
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
          @pointerleave="onBoardLeave"
        >
          <defs>
            <linearGradient :id="woodGradientId" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#f3daa8" />
              <stop offset="48%" stop-color="#e5c387" />
              <stop offset="100%" stop-color="#d4ac6e" />
            </linearGradient>

            <radialGradient :id="woodVignetteId" cx="46%" cy="42%" r="72%">
              <stop offset="0%" stop-color="#fff9ea" stop-opacity="0.24" />
              <stop offset="68%" stop-color="#e3c189" stop-opacity="0" />
              <stop offset="100%" stop-color="#6b461f" stop-opacity="0.18" />
            </radialGradient>

            <pattern :id="woodGrainId" width="72" height="664" patternUnits="userSpaceOnUse">
              <path
                d="M7 0 C9 180 5 440 8 664 M19 0 C17 210 21 430 18 664 M34 0 C37 200 32 450 35 664 M51 0 C49 230 54 470 50 664 M64 0 C66 190 62 460 65 664"
                fill="none"
                stroke="#8c6234"
                stroke-width="1.15"
                stroke-opacity="0.065"
              />
              <path
                d="M13 0 C12 220 15 440 13 664 M42 0 C44 210 40 460 43 664 M58 0 C56 240 60 470 57 664"
                fill="none"
                stroke="#fff4db"
                stroke-width="0.9"
                stroke-opacity="0.08"
              />
            </pattern>

            <radialGradient :id="stoneShadowId" cx="46%" cy="46%" r="54%">
              <stop offset="0%" stop-color="#2c1d0f" stop-opacity="0.88" />
              <stop offset="62%" stop-color="#2c1d0f" stop-opacity="0.46" />
              <stop offset="86%" stop-color="#2c1d0f" stop-opacity="0.14" />
              <stop offset="100%" stop-color="#2c1d0f" stop-opacity="0" />
            </radialGradient>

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

          <!-- 木板基底 + 木纹 + 光影暗角 + 细内收边 -->
          <rect
            class="board__wood"
            x="0"
            y="0"
            :width="BOARD_EXTENT"
            :height="BOARD_EXTENT"
            rx="12"
            :fill="`url(#${woodGradientId})`"
          />
          <rect
            x="0"
            y="0"
            :width="BOARD_EXTENT"
            :height="BOARD_EXTENT"
            rx="12"
            :fill="`url(#${woodGrainId})`"
            aria-hidden="true"
          />
          <rect
            x="0"
            y="0"
            :width="BOARD_EXTENT"
            :height="BOARD_EXTENT"
            rx="12"
            :fill="`url(#${woodVignetteId})`"
            aria-hidden="true"
          />
          <rect
            class="board__bevel"
            x="2.5"
            y="2.5"
            :width="BOARD_EXTENT - 5"
            :height="BOARD_EXTENT - 5"
            rx="10"
            aria-hidden="true"
          />

          <!-- 网格与加粗外框 -->
          <g class="board__grid" aria-hidden="true">
            <line
              v-for="line in LINES"
              :key="line.key"
              :x1="line.x1"
              :y1="line.y1"
              :x2="line.x2"
              :y2="line.y2"
            />
            <rect
              class="board__outer-border"
              :x="GRID_START"
              :y="GRID_START"
              :width="GRID_SPAN"
              :height="GRID_SPAN"
            />
          </g>

          <!-- 星位 -->
          <g class="board__stars" aria-hidden="true">
            <circle
              v-for="(star, starIndex) in STARS"
              :key="`star-${starIndex}`"
              :cx="star.x"
              :cy="star.y"
              r="3.5"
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

          <!-- 全盘势力 -->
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

          <!-- 本手变化描边 -->
          <g v-if="deltaViews.length > 0" class="delta" aria-hidden="true">
            <rect
              v-for="view in deltaViews"
              :key="`delta-${view.index}`"
              :x="view.x - 11"
              :y="view.y - 11"
              width="22"
              height="22"
              rx="5.5"
              :class="`delta__mark delta__mark--${view.mark.tone}`"
              :stroke-width="view.mark.strokeWidth"
            />
          </g>

          <!-- 悬停幽灵预落子（显示下一手执子色）或标死虚线环 -->
          <g v-if="hoverCenter !== null" class="hover-target" aria-hidden="true">
            <circle
              v-if="markDead"
              :cx="hoverCenter.x"
              :cy="hoverCenter.y"
              :r="STONE_RADIUS + 2.4"
              class="hover-target__dead-ring"
            />
            <template v-else>
              <circle
                :cx="hoverCenter.x"
                :cy="hoverCenter.y"
                :r="STONE_RADIUS - 0.6"
                :class="`hover-target__ghost hover-target__ghost--${ghostColor}`"
              />
              <circle
                :cx="hoverCenter.x"
                :cy="hoverCenter.y"
                r="2.2"
                :class="`hover-target__dot hover-target__dot--${ghostColor}`"
              />
            </template>
          </g>

          <!-- 棋子落地轻影 -->
          <g v-if="stones.length > 0" class="stone-shadows" aria-hidden="true">
            <ellipse
              v-for="stone in stones"
              :key="`shadow-${stone.index}`"
              :cx="stone.x + 1.5"
              :cy="stone.y + 2.1"
              :rx="STONE_RADIUS + 0.9"
              :ry="STONE_RADIUS + 0.5"
              :fill="`url(#${stoneShadowId})`"
              :opacity="stone.dead ? stoneShadowOpacity * 0.35 : stoneShadowOpacity"
            />
          </g>

          <!-- 棋子本体 -->
          <g class="stones">
            <g
              v-for="stone in stones"
              :key="`stone-${stone.index}`"
              :class="{ 'stone-group--dead': stone.dead }"
            >
              <circle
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
              <circle
                v-if="stone.rim !== null"
                :cx="stone.x"
                :cy="stone.y"
                :r="STONE_RADIUS - 0.95"
                class="stone__rim"
                :stroke="stone.rim.color"
                :stroke-opacity="stone.rim.opacity"
              />
              <ellipse
                v-if="stone.highlight !== null"
                :cx="stone.x + stone.highlight.cx"
                :cy="stone.y + stone.highlight.cy"
                :rx="stone.highlight.rx"
                :ry="stone.highlight.ry"
                :fill="stone.highlight.color"
                :fill-opacity="stone.highlight.opacity"
                :transform="`rotate(${stone.highlight.rotate} ${stone.x + stone.highlight.cx} ${stone.y + stone.highlight.cy})`"
                class="stone__highlight"
              />
            </g>
          </g>

          <!-- 死子标记 -->
          <g v-if="hasDeadStones" class="dead-marks" aria-hidden="true">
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

          <!-- 手数 -->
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
                {
                  'numbers__text--dead': stone.dead,
                  'numbers__text--three-digits': (stone.number ?? 0) >= 100,
                },
              ]"
            >
              {{ stone.number }}
            </text>
          </g>

          <!-- 指导建议点：虚线环 + 中心点，仅作提示（点击仍由下面的热区正常落子） -->
          <g v-if="suggestionCenter !== null" class="suggestion-mark" aria-hidden="true">
            <circle
              :cx="suggestionCenter.x"
              :cy="suggestionCenter.y"
              :r="STONE_RADIUS + 3.8"
              class="suggestion-mark__ring"
            />
            <circle
              :cx="suggestionCenter.x"
              :cy="suggestionCenter.y"
              r="2.6"
              class="suggestion-mark__dot"
            />
          </g>

          <!-- 最近落子标记 -->
          <g v-if="lastMoveCenter !== null" class="last-move" aria-hidden="true">
            <circle
              v-if="lastMoveRing"
              :cx="lastMoveCenter.x"
              :cy="lastMoveCenter.y"
              :r="STONE_RADIUS + 2.3"
              class="last-move__ring"
            />
            <circle
              v-else
              :cx="lastMoveCenter.x"
              :cy="lastMoveCenter.y"
              r="4.5"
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

          <!-- 点击热区 -->
          <g class="hit-area">
            <rect
              v-for="index in ALL_POINT_INDICES"
              :key="`hit-${index}`"
              :x="(CENTERS[index]?.x ?? 0) - HIT_RADIUS"
              :y="(CENTERS[index]?.y ?? 0) - HIT_RADIUS"
              :width="HIT_RADIUS * 2"
              :height="HIT_RADIUS * 2"
              class="hit-area__cell"
              @pointerenter="onPointEnter(index)"
              @click="onPointClick(index)"
            />
          </g>
        </svg>
      </div>
    </div>

    <div class="board-bar">
      <div class="board-bar__status">
        <span class="board-bar__coord">
          <span class="board-bar__coord-label">{{ livePointLabel }}</span>
          <strong class="board-bar__coord-value">{{ livePointStatus }}</strong>
        </span>
        <span class="board-bar__sep" aria-hidden="true"></span>
        <p class="board-bar__hint">
          {{ hint ?? '点击交叉点落子，右键撤销一手。' }}
        </p>
      </div>

      <div class="zoom" role="group" aria-label="棋盘缩放">
        <button
          type="button"
          class="zoom__button"
          :disabled="!canZoomOut"
          aria-label="缩小棋盘"
          @click="zoomOut"
        >
          <svg class="zoom__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 8h9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
          </svg>
        </button>
        <span class="zoom__label" aria-hidden="true">{{ zoomLabel }}</span>
        <button
          type="button"
          class="zoom__button"
          :disabled="!canZoomIn"
          aria-label="放大棋盘"
          @click="zoomIn"
        >
          <svg class="zoom__icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
          </svg>
        </button>
        <button
          type="button"
          class="zoom__button zoom__button--reset"
          :disabled="zoom === ZOOM_MIN"
          aria-label="恢复适应宽度"
          @click="resetZoom"
        >
          适应
        </button>
      </div>
    </div>

    <p class="visually-hidden" role="status" aria-live="polite">焦点：{{ cursorStatus }}。</p>
  </div>
</template>

<style scoped>
.board-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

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
  border: 2px solid var(--color-wood-frame);
  border-radius: var(--radius-lg);
  background: var(--color-wood-rim);
  box-shadow: var(--shadow-board);
  -webkit-overflow-scrolling: touch;
}

.board-panel--fit-height .board-panel__scroll {
  flex: 0 1 auto;
  align-self: center;
  width: fit-content;
  max-width: 100%;
  max-height: 100%;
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
  outline: 3px solid var(--color-focus-ring);
  outline-offset: -3px;
}

.board__wood {
  fill: var(--color-wood);
}

.board__bevel {
  fill: none;
  stroke: rgb(255 247 228 / 46%);
  stroke-width: 1.4;
}

.board__grid line {
  stroke: var(--color-grid);
  stroke-width: 0.92;
  stroke-linecap: square;
}

.board__outer-border {
  fill: none;
  stroke: var(--color-grid-outer);
  stroke-width: 1.6;
}

.board__stars circle {
  fill: var(--color-grid-outer);
}

.board__labels text {
  fill: var(--color-board-label);
  font-family: var(--font-sans);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  opacity: 0.92;
}

.influence__dot--black {
  fill: var(--color-influence-black);
}

.influence__dot--white {
  fill: none;
  stroke: var(--color-influence-white);
  stroke-width: 2.05;
  stroke-linejoin: round;
}

.influence__dot--neutral {
  fill: none;
  stroke: var(--color-influence-neutral);
  stroke-width: 1.35;
  stroke-dasharray: 2.4 2.2;
}

.delta__mark {
  fill: none;
}

.delta__mark--toward-black {
  stroke: #1b1713;
}

.delta__mark--toward-white {
  stroke: #fffdf7;
  filter: drop-shadow(0 0 1.6px rgb(28 24 21 / 62%));
}

/* 幽灵预落子：半透明当前执子色 + 精细定位点，清晰提示即将落哪一色且不遮挡势力标记 */
.hover-target {
  pointer-events: none;
}

.hover-target__ghost--black {
  fill: rgb(20 24 28 / 38%);
  stroke: rgb(14 18 22 / 72%);
  stroke-width: 1.3;
}

.hover-target__ghost--white {
  fill: rgb(255 252 245 / 54%);
  stroke: rgb(96 84 68 / 72%);
  stroke-width: 1.3;
}

.hover-target__dot--black {
  fill: rgb(255 252 245 / 72%);
}

.hover-target__dot--white {
  fill: rgb(32 28 24 / 68%);
}

.hover-target__dead-ring {
  fill: rgb(228 108 92 / 14%);
  stroke: #b63d2d;
  stroke-width: 2;
  stroke-dasharray: 4 2.5;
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

.stone__rim {
  fill: none;
  stroke-width: 0.85;
  pointer-events: none;
}

.stone__highlight {
  pointer-events: none;
}

.stone-group--dead .stone__rim,
.stone-group--dead .stone__highlight {
  opacity: 0.25;
}

.last-move__dot--on-black {
  fill: #fdfaf3;
  stroke: rgb(16 14 12 / 45%);
  stroke-width: 0.8;
}

.last-move__dot--on-white {
  fill: #1f1b17;
  stroke: rgb(255 253 247 / 65%);
  stroke-width: 0.8;
}

.last-move__ring {
  fill: none;
  stroke: #d94c1a;
  stroke-width: 2.5;
}

/*
 * 指导建议点：紫色虚线环 + 中心点。
 * - 与最近落子的朱砂实线环、A/B 试下的圆角方框、势力菱点都不同形，不会混淆；
 * - 紫在榧木暖黄底上对比足够，也与黑白棋子、青玉/靛蓝势力色相区分；
 * - 只是提示，不拦截指针事件，点击照常落到 hit-area 上完成落子。
 */
.suggestion-mark {
  color: #6b3fa0;
  pointer-events: none;
}

.suggestion-mark__ring {
  fill: none;
  stroke: currentcolor;
  stroke-width: 2;
  stroke-dasharray: 3.6 2.8;
  stroke-linecap: round;
}

.suggestion-mark__dot {
  fill: currentcolor;
  opacity: 0.9;
}

.stone--dead {
  opacity: 0.42;
}

.dead-marks__line {
  stroke: #9b2616;
  stroke-width: 2.6;
  stroke-linecap: round;
}

.numbers__text {
  font-family: var(--font-sans);
  font-size: 12.5px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.numbers__text--three-digits {
  font-size: 10.5px;
}

.numbers__text--on-black {
  fill: #fdfaf3;
}

.numbers__text--on-white {
  fill: #1f1b17;
}

.numbers__text--dead {
  opacity: 0.52;
}

.cursor__ring {
  fill: none;
  stroke: #d94c1a;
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

/* 棋盘底部状态条：坐标读数 + 上下文操作提示 + 紧凑缩放 */
/*
 * 一屏工作区（`fitHeight`）下的紧凑读数条：
 * 提示文案随模式变化时长度不同，若允许换行，条高就会跳、棋盘跟着重新适配，
 * 交叉点位置也跟着移。这里固定成单行（超长省略），条高与棋盘尺寸都恒定；
 * 完整文案仍通过棋盘自己的 aria-label 与提示条 aria-live 播报。
 */
.board-panel--fit-height {
  gap: 6px;
}

.board-panel--fit-height .board-bar {
  gap: 4px 10px;
  padding: 2px 10px;
}

.board-panel--fit-height .board-bar__status {
  flex-wrap: nowrap;
}

.board-panel--fit-height .board-bar__coord {
  flex: none;
}

.board-panel--fit-height .board-bar__hint {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-panel--fit-height .zoom {
  flex: none;
}

.board-panel--fit-height .zoom__button {
  min-width: 26px;
  min-height: 26px;
  padding: 0 5px;
}

.board-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.board-bar__status {
  display: flex;
  flex: 1 1 260px;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
  min-width: 0;
}

.board-bar__coord {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
  font-size: 12.5px;
  white-space: nowrap;
}

.board-bar__coord-label {
  color: var(--color-text-faint);
  font-size: 11.5px;
}

.board-bar__coord-value {
  color: var(--color-accent-strong);
  font-family: var(--font-mono);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.board-bar__sep {
  width: 1px;
  height: 12px;
  background: var(--color-border-strong);
}

.board-bar__hint {
  color: var(--color-text-muted);
  font-size: 12.5px;
  line-height: 1.4;
}

.zoom {
  display: inline-flex;
  gap: 2px;
  align-items: center;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.zoom__label {
  min-width: 3.4em;
  padding: 0 4px;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.zoom__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  min-height: 30px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.zoom__icon {
  width: 14px;
  height: 14px;
}

.zoom__button--reset {
  margin-left: 2px;
  padding: 0 8px;
  border-left: 1px solid var(--color-border);
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}

.zoom__button:hover:not(:disabled) {
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.zoom__button:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.45;
}

@media (max-width: 600px) {
  .board-bar__sep,
  .board-bar__hint {
    display: none;
  }

  .zoom__button {
    min-width: 38px;
    min-height: 38px;
  }
}
</style>
