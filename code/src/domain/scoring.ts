import { BOARD_SIZE, POINT_COUNT, type Board, type Color } from './board';

export const DEFAULT_KOMI = 7.5;

type SideScore = { stones: number; territory: number; total: number };

/**
 * 按手动标记移除死子后数子，不自动判断死活，也不另计提子。
 * 空区只看相邻棋子颜色，不能可靠处理双活等特殊棋形，终局结果须由用户确认。
 */
export function calculateAreaScore(board: Board, dead: ReadonlySet<number>, komi: number): {
  black: SideScore;
  white: SideScore;
  neutral: number;
  komi: number;
  winner: Color | null;
  margin: number;
} {
  const liveBoard = Array.from({ length: POINT_COUNT }, (_, index) =>
    dead.has(index) ? null : (board[index] ?? null),
  );
  const black = { stones: 0, territory: 0, total: 0 };
  const white = { stones: 0, territory: 0, total: 0 };
  const visited = new Set<number>();
  let neutral = 0;

  for (let index = 0; index < POINT_COUNT; index++) {
    const color = liveBoard[index];
    if (color === 'black') {
      black.stones++;
    } else if (color === 'white') {
      white.stones++;
    } else if (!visited.has(index)) {
      const region = [index];
      const borders = new Set<Color>();
      visited.add(index);
      const visit = (adjacent: number) => {
        const cell = liveBoard[adjacent];
        if (cell) {
          borders.add(cell);
        } else if (!visited.has(adjacent)) {
          visited.add(adjacent);
          region.push(adjacent);
        }
      };
      for (const point of region) {
        const column = point % BOARD_SIZE;
        if (column > 0) visit(point - 1);
        if (column < BOARD_SIZE - 1) visit(point + 1);
        if (point >= BOARD_SIZE) visit(point - BOARD_SIZE);
        if (point < POINT_COUNT - BOARD_SIZE) visit(point + BOARD_SIZE);
      }
      if (borders.size === 1 && borders.has('black')) black.territory += region.length;
      else if (borders.size === 1 && borders.has('white')) white.territory += region.length;
      else neutral += region.length;
    }
  }

  black.total = black.stones + black.territory;
  white.total = white.stones + white.territory + komi;
  const difference = black.total - white.total;
  return Object.freeze({
    black: Object.freeze(black),
    white: Object.freeze(white),
    neutral,
    komi,
    winner: difference > 0 ? 'black' : difference < 0 ? 'white' : null,
    margin: Math.abs(difference),
  });
}
