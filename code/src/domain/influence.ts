/**
 * 势力示意：按固定半径与距离衰减累计黑白影响，不按每步最大值归一化。
 *
 * 模型（首版，刻意保持简单可解释）：
 * - 每颗棋子对半径 5（欧氏距离）内的**空点**贡献权重 `w(d) = (1 - d / 5)^2`。
 *   `d` 为交叉点间的行列距离，`w(1) ≈ 0.64`，`w(5) = 0`（半径外不算）。
 * - 权重最大理论值为 1（`d = 0`，即棋子自身所在点），但棋子处不参与累计，恒为 0。
 * - 同一空点分别累计黑、白权重后取 `net = black - white`，尺度固定：
 *   不随盘面最大值缩放，落子前后可直接比较。
 * - 该模型不理解棋形、死活和地盘边界，仅用于示意。
 */

import { BOARD_SIZE, POINT_COUNT, type Board, type Color } from './board';

/** 影响半径（欧氏距离上界，取不到该距离）。 */
const INFLUENCE_RADIUS = 5;

/** 空点上的黑白累计影响与净值。 */
export type InfluencePoint = Readonly<{ black: number; white: number; net: number }>;

/** 空点上的累计影响（内部可变缓冲区）。 */
type Accumulator = { black: Float64Array; white: Float64Array };

/**
 * 距离衰减权重：`d` 为 0 时理论最大 1，`d >= 5` 时为 0。
 * 二次平滑衰减，保证近处强、远处迅速变弱。
 */
function decay(distance: number): number {
  if (distance >= INFLUENCE_RADIUS) {
    return 0;
  }
  const remaining = 1 - distance / INFLUENCE_RADIUS;
  return remaining * remaining;
}

/** 按 index 读取棋盘，越界或缺失视为空点。 */
function cellAt(board: Board, index: number): Color | null {
  return board[index] ?? null;
}

/** 读取累计值（缓冲区必然已初始化，`?? 0` 仅用于类型收窄）。 */
function valueAt(buffer: Float64Array, index: number): number {
  return buffer[index] ?? 0;
}

/** 累加权重。 */
function addValue(buffer: Float64Array, index: number, value: number): void {
  buffer[index] = valueAt(buffer, index) + value;
}

/** 累计每颗棋子对半径内空点的影响。 */
function accumulate(board: Board): Accumulator {
  const black = new Float64Array(POINT_COUNT);
  const white = new Float64Array(POINT_COUNT);

  for (let index = 0; index < POINT_COUNT; index++) {
    const color = cellAt(board, index);
    if (color === null) {
      continue;
    }

    const sourceRow = Math.floor(index / BOARD_SIZE);
    const sourceColumn = index % BOARD_SIZE;
    const rowStart = Math.max(0, sourceRow - INFLUENCE_RADIUS);
    const rowEnd = Math.min(BOARD_SIZE - 1, sourceRow + INFLUENCE_RADIUS);
    const columnStart = Math.max(0, sourceColumn - INFLUENCE_RADIUS);
    const columnEnd = Math.min(BOARD_SIZE - 1, sourceColumn + INFLUENCE_RADIUS);

    for (let row = rowStart; row <= rowEnd; row++) {
      for (let column = columnStart; column <= columnEnd; column++) {
        const target = row * BOARD_SIZE + column;
        // 棋子处为零：只标空点。
        if (cellAt(board, target) !== null) {
          continue;
        }

        const distance = Math.hypot(row - sourceRow, column - sourceColumn);
        const weight = decay(distance);
        if (weight === 0) {
          continue;
        }

        if (color === 'black') {
          addValue(black, target, weight);
        } else {
          addValue(white, target, weight);
        }
      }
    }
  }

  return { black, white };
}

/** 由累计缓冲区生成只读结果。 */
function toInfluencePoints({ black, white }: Accumulator): readonly InfluencePoint[] {
  const points: InfluencePoint[] = new Array<InfluencePoint>(POINT_COUNT);
  for (let index = 0; index < POINT_COUNT; index++) {
    const blackValue = valueAt(black, index);
    const whiteValue = valueAt(white, index);
    points[index] = Object.freeze({
      black: blackValue,
      white: whiteValue,
      net: blackValue - whiteValue,
    });
  }
  return Object.freeze(points);
}

/**
 * 计算整盘势力示意，结果按 board index 排列。
 * 棋子所在点恒为 `{ black: 0, white: 0, net: 0 }`；
 * 半径外的空点同样为三者皆零。
 */
export function calculateInfluence(board: Board): readonly InfluencePoint[] {
  return toInfluencePoints(accumulate(board));
}

/**
 * 比较落子前后两张棋盘的势力净值变化，按 board index 排列。
 *
 * 只比较**两步都为空**的点（刚落下的点及任何被占用的点恒为 0），
 * 返回 `after.net - before.net`，正数为偏黑、负数为偏白。
 */
export function calculateMoveDelta(before: Board, after: Board): readonly number[] {
  const beforeInfluence = accumulate(before);
  const afterInfluence = accumulate(after);
  const deltas: number[] = new Array<number>(POINT_COUNT).fill(0);

  for (let index = 0; index < POINT_COUNT; index++) {
    if (cellAt(before, index) !== null || cellAt(after, index) !== null) {
      continue;
    }
    const beforeNet = valueAt(beforeInfluence.black, index) - valueAt(beforeInfluence.white, index);
    const afterNet = valueAt(afterInfluence.black, index) - valueAt(afterInfluence.white, index);
    deltas[index] = afterNet - beforeNet;
  }

  return Object.freeze(deltas);
}