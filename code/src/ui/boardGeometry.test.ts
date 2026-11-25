import { describe, expect, it } from 'vitest';

import { BOARD_SIZE, POINT_COUNT, formatCoordinate } from '../domain/board';
import {
  ALL_POINT_INDICES,
  BOARD_EXTENT,
  BOARD_PADDING,
  CELL_SIZE,
  GRID_END,
  GRID_START,
  columnLabels,
  gridLines,
  pointCenter,
  pointRowColumn,
  rowLabels,
  starPoints,
} from './boardGeometry';

describe('pointRowColumn', () => {
  it('左上角为第 0 行第 0 列，右下角为第 18 行第 18 列', () => {
    expect(pointRowColumn(0)).toEqual({ row: 0, column: 0 });
    expect(pointRowColumn(POINT_COUNT - 1)).toEqual({ row: 18, column: 18 });
  });

  it('index 按行优先递增，行号与坐标一致', () => {
    for (let index = 0; index < POINT_COUNT; index++) {
      const { row, column } = pointRowColumn(index);
      expect(row * BOARD_SIZE + column).toBe(index);

      const coordinate = formatCoordinate(index);
      const expected = `${'ABCDEFGHJKLMNOPQRST'[column]}${BOARD_SIZE - row}`;
      expect(coordinate).toBe(expected);
    }
  });
});

describe('pointCenter', () => {
  it('左上角与右下角的中心落在网格起止点上', () => {
    expect(pointCenter(0)).toEqual({ x: GRID_START, y: GRID_START });
    expect(pointCenter(POINT_COUNT - 1)).toEqual({ x: GRID_END, y: GRID_END });
  });

  it('相邻交叉点间距等于 CELL_SIZE', () => {
    const origin = pointCenter(0);
    expect(pointCenter(1).x - origin.x).toBe(CELL_SIZE);
    expect(pointCenter(BOARD_SIZE).y - origin.y).toBe(CELL_SIZE);
  });

  it('所有中心都在棋盘内', () => {
    for (const index of ALL_POINT_INDICES) {
      const { x, y } = pointCenter(index);
      expect(x).toBeGreaterThanOrEqual(GRID_START);
      expect(x).toBeLessThanOrEqual(GRID_END);
      expect(y).toBeGreaterThanOrEqual(GRID_START);
      expect(y).toBeLessThanOrEqual(GRID_END);
    }
  });

  it('竖向镜像：上下翻转后 y 关于棋盘中心对称', () => {
    const top = pointCenter(0);
    const bottom = pointCenter(BOARD_SIZE * (BOARD_SIZE - 1));
    expect(top.y + bottom.y).toBe(GRID_START + GRID_END);
  });
});

describe('gridLines', () => {
  it('19 路盘共 38 条线（19 横 + 19 竖）', () => {
    const lines = gridLines();
    expect(lines).toHaveLength(BOARD_SIZE * 2);
    expect(new Set(lines.map((line) => line.key)).size).toBe(lines.length);
  });

  it('每条横线横跨网格两端，每条竖线与网格同长', () => {
    for (const line of gridLines()) {
      expect([line.x1, line.x2, line.y1, line.y2].every(Number.isFinite)).toBe(true);

      if (line.y1 === line.y2) {
        // 横线：y 固定，x 从起点到终点
        expect(line.x1).toBe(GRID_START);
        expect(line.x2).toBe(GRID_END);
        expect(line.y1).toBeGreaterThanOrEqual(GRID_START);
        expect(line.y1).toBeLessThanOrEqual(GRID_END);
        continue;
      }

      // 竖线：x 固定，y 从起点到终点
      expect(line.x1).toBe(line.x2);
      expect(line.x1).toBeGreaterThanOrEqual(GRID_START);
      expect(line.x1).toBeLessThanOrEqual(GRID_END);
      expect(line.y1).toBe(GRID_START);
      expect(line.y2).toBe(GRID_END);
    }
  });
});

describe('starPoints', () => {
  it('19 路盘有九个星位，且互不重复', () => {
    const stars = starPoints();
    expect(stars).toHaveLength(9);
    expect(new Set(stars.map((star) => `${star.x},${star.y}`)).size).toBe(9);
  });

  it('星位落在 3、9、15 行列上', () => {
    const stars = starPoints();
    const coordinates = stars.map((star) => {
      const column = (star.x - GRID_START) / CELL_SIZE;
      const row = (star.y - GRID_START) / CELL_SIZE;
      return [row, column];
    });
    for (const [row, column] of coordinates) {
      expect([3, 9, 15]).toContain(row);
      expect([3, 9, 15]).toContain(column);
    }
  });

  it('中心星位就是天元（K10）', () => {
    const center = pointCenter(9 * BOARD_SIZE + 9);
    const stars = starPoints();
    expect(stars.some((star) => star.x === center.x && star.y === center.y)).toBe(true);
  });
});

describe('坐标标签', () => {
  it('列字母跳过 I，与 formatCoordinate 一致', () => {
    const labels = columnLabels();
    // 上下各 19 个
    expect(labels).toHaveLength(BOARD_SIZE * 2);

    const topLabels = labels.filter((label) => label.key.startsWith('top-'));
    const bottomLabels = labels.filter((label) => label.key.startsWith('bottom-'));
    expect(topLabels).toHaveLength(BOARD_SIZE);
    expect(bottomLabels).toHaveLength(BOARD_SIZE);

    const letters = topLabels.map((label) => label.text);
    expect(letters).toEqual([...'ABCDEFGHJKLMNOPQRST']);
    expect(letters).not.toContain('I');
    // 上下两侧字母完全一致
    expect(bottomLabels.map((label) => label.text)).toEqual(letters);
  });

  it('行号自上而下从 19 递减到 1，左右各一列', () => {
    const labels = rowLabels();
    expect(labels).toHaveLength(BOARD_SIZE * 2);

    const leftLabels = labels.filter((label) => label.key.startsWith('left-'));
    const numbers = leftLabels.map((label) => Number(label.text));
    expect(numbers).toEqual(Array.from({ length: BOARD_SIZE }, (_, i) => BOARD_SIZE - i));
  });

  it('标签坐标在棋盘范围内且不与网格重叠', () => {
    for (const label of [...columnLabels(), ...rowLabels()]) {
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x).toBeLessThanOrEqual(BOARD_EXTENT);
      expect(label.y).toBeGreaterThanOrEqual(0);
      expect(label.y).toBeLessThanOrEqual(BOARD_EXTENT);
      const insideGrid =
        label.x > GRID_START + 1 &&
        label.x < GRID_END - 1 &&
        label.y > GRID_START + 1 &&
        label.y < GRID_END - 1;
      expect(insideGrid).toBe(false);
    }
  });
});

describe('viewBox', () => {
  it('留白围绕棋盘，线段总长等于网格跨度加两侧留白', () => {
    expect(BOARD_EXTENT).toBe(GRID_END + BOARD_PADDING);
    expect(GRID_START).toBe(BOARD_PADDING);
  });

  it('361 个交叉点的 index 集合完整', () => {
    expect(ALL_POINT_INDICES).toHaveLength(POINT_COUNT);
    expect(ALL_POINT_INDICES[0]).toBe(0);
    expect(ALL_POINT_INDICES[POINT_COUNT - 1]).toBe(POINT_COUNT - 1);
  });
});