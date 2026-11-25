/**
 * 棋盘基础模型：19 路交叉点、落子历史与坐标。
 *
 * 约定：
 * - `index` 为行优先序号 0..360：0 = A19（左上），18 = T19，342 = A1，360 = T1（右下）。
 *   行号 `Math.floor(index / 19)` 从 0（第 19 行／盘上最上方）递增到 18（第 1 行）。
 * - 坐标列字母跳过 I：A B C D E F G H J K L M N O P Q R S T。
 * - 全部返回值不可变（`Object.freeze`），任何更新都返回新数组，不修改入参。
 */

/** 棋盘路数。 */
export const BOARD_SIZE = 19;

/** 交叉点总数（19 × 19 = 361）。 */
export const POINT_COUNT = 361;

/** 棋子颜色。 */
export type Color = 'black' | 'white';

/** 一步落子：交叉点序号 + 颜色。 */
export type Move = Readonly<{ index: number; color: Color }>;

/** 棋盘：按 index 排列的颜色数组，空点为 null。 */
export type Board = readonly (Color | null)[];

/** 列字母，跳过 I。 */
const COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

/** index 是否为 0..360 内的整数。 */
function isValidIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < POINT_COUNT;
}

/** 运行时颜色校验（类型之外的防御，用于校验外部数据）。 */
function isValidColor(color: unknown): color is Color {
  return color === 'black' || color === 'white';
}

/**
 * 由已校验的落子历史构建棋盘。
 *
 * 历史必须合法：
 * - `index` 为 0..360 的整数；
 * - 同一交叉点最多出现一次（不可覆盖、不可重复）；
 * - `color` 为 'black' 或 'white'。
 *
 * 非法历史会抛出错误而不是静默修正：`RangeError`（越界、非整数、重复落子）
 * 或 `TypeError`（颜色非法）。调用方应先通过 `placeMove` 校验再追加历史，
 * 使历史始终合法。
 */
export function createBoard(moves: readonly Move[]): Board {
  const board: (Color | null)[] = new Array<Color | null>(POINT_COUNT).fill(null);

  let position = 0;
  for (const move of moves) {
    const i = position++;

    if (!isValidColor(move.color)) {
      throw new TypeError(`第 ${i} 步的颜色非法：${String(move.color)}`);
    }
    if (!isValidIndex(move.index)) {
      throw new RangeError(`第 ${i} 步的交叉点越界或非整数：${String(move.index)}`);
    }
    if (board[move.index] !== null) {
      throw new RangeError(`第 ${i} 步重复落在已占交叉点：${String(move.index)}`);
    }

    board[move.index] = move.color;
  }

  return Object.freeze(board);
}

/**
 * 追加一步落子，返回新的历史数组。
 *
 * 越界、非整数、已被历史占用的交叉点，或（运行时）非法颜色，一律
 * 返回**同一引用**，既不修改入参也不抛错，便于界面直接忽略无效点击。
 * 成功时返回包含新数组的冻结副本，原数组不变。
 */
export function placeMove(
  moves: readonly Move[],
  index: number,
  color: Color,
): readonly Move[] {
  if (!isValidIndex(index) || !isValidColor(color)) {
    return moves;
  }
  if (isOccupied(moves, index)) {
    return moves;
  }

  return Object.freeze([...moves, Object.freeze({ index, color })]);
}

/** 历史中该交叉点是否已有棋子。 */
function isOccupied(moves: readonly Move[], index: number): boolean {
  for (const move of moves) {
    if (move.index === index) {
      return true;
    }
  }
  return false;
}

/**
 * 把 index 格式化为棋盘坐标，如 0 → "A19"、360 → "T1"。
 *
 * index 不是 0..360 的整数时抛出 `RangeError`。
 */
export function formatCoordinate(index: number): string {
  if (!isValidIndex(index)) {
    throw new RangeError(`交叉点越界或非整数：${String(index)}`);
  }

  const row = Math.floor(index / BOARD_SIZE);
  const column = index % BOARD_SIZE;

  return `${COLUMN_LETTERS[column]}${BOARD_SIZE - row}`;
}