/**
 * 棋盘几何：把行优先 index 映射为 SVG 坐标，以及星位与坐标标签。
 *
 * 棋盘、势力层、棋子共用同一个 viewBox，因此缩放时不需要分别换算。
 */

import { BOARD_SIZE, POINT_COUNT, formatCoordinate } from '../domain/board';

/** 相邻交叉点的间距（viewBox 单位）。 */
export const CELL_SIZE = 32;

/** 棋盘四周留给坐标标签的空白。 */
export const BOARD_PADDING = 44;

/** 棋盘线所占的边长（18 格）。 */
const GRID_SPAN = (BOARD_SIZE - 1) * CELL_SIZE;

/** viewBox 总边长。 */
export const BOARD_EXTENT = GRID_SPAN + BOARD_PADDING * 2;

/** 棋盘线起点与终点。 */
export const GRID_START = BOARD_PADDING;
export const GRID_END = BOARD_PADDING + GRID_SPAN;

/** 坐标标签到棋盘外沿的距离。 */
const LABEL_OFFSET = 22;

/** 星位行列（0 起），19 路盘共九个。 */
const STAR_ROWS = [3, 9, 15] as const;

export type Point2D = Readonly<{ x: number; y: number }>;

/** 交叉点的行列（0 起，行从最上方开始）。 */
export function pointRowColumn(index: number): Readonly<{ row: number; column: number }> {
  return { row: Math.floor(index / BOARD_SIZE), column: index % BOARD_SIZE };
}

/** 交叉点中心坐标。 */
export function pointCenter(index: number): Point2D {
  const { row, column } = pointRowColumn(index);
  return {
    x: GRID_START + column * CELL_SIZE,
    y: GRID_START + row * CELL_SIZE,
  };
}

/** 棋盘横线（每条横线的 y 与两端 x）。 */
export type GridLine = Readonly<{ key: string; x1: number; y1: number; x2: number; y2: number }>;

/** 19 条横线 + 19 条竖线。 */
export function gridLines(): readonly GridLine[] {
  const lines: GridLine[] = [];
  for (let i = 0; i < BOARD_SIZE; i++) {
    const offset = GRID_START + i * CELL_SIZE;
    lines.push({ key: `row-${i}`, x1: GRID_START, y1: offset, x2: GRID_END, y2: offset });
    lines.push({ key: `column-${i}`, x1: offset, y1: GRID_START, x2: offset, y2: GRID_END });
  }
  return lines;
}

/** 星位中心坐标。 */
export function starPoints(): readonly Point2D[] {
  const points: Point2D[] = [];
  for (const row of STAR_ROWS) {
    for (const column of STAR_ROWS) {
      points.push(pointCenter(row * BOARD_SIZE + column));
    }
  }
  return points;
}

export type AxisLabel = Readonly<{ key: string; text: string; x: number; y: number }>;

/** 顶部与底部的列字母（跳过 I）。 */
export function columnLabels(): readonly AxisLabel[] {
  const labels: AxisLabel[] = [];
  for (let column = 0; column < BOARD_SIZE; column++) {
    // 借 formatCoordinate 取得字母，保证与领域坐标完全一致。
    const text = formatCoordinate(column).replace(/\d+$/, '');
    const x = GRID_START + column * CELL_SIZE;
    labels.push({ key: `top-${column}`, text, x, y: GRID_START - LABEL_OFFSET });
    labels.push({
      key: `bottom-${column}`,
      text,
      x,
      y: GRID_END + LABEL_OFFSET,
    });
  }
  return labels;
}

/** 左侧与右侧的行号（19 在上，1 在下）。 */
export function rowLabels(): readonly AxisLabel[] {
  const labels: AxisLabel[] = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    const text = String(BOARD_SIZE - row);
    const y = GRID_START + row * CELL_SIZE;
    labels.push({ key: `left-${row}`, text, x: GRID_START - LABEL_OFFSET, y });
    labels.push({ key: `right-${row}`, text, x: GRID_END + LABEL_OFFSET, y });
  }
  return labels;
}

/** 全部 361 个交叉点的 index（用于渲染点击/焦点目标）。 */
export const ALL_POINT_INDICES: readonly number[] = Array.from(
  { length: POINT_COUNT },
  (_, index) => index,
);