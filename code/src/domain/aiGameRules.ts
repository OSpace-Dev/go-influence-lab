import { BOARD_SIZE, type Color } from './board';
import { DEFAULT_KOMI } from './scoring';

export const HANDICAP_OPTIONS = [0, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const KOMI_OPTIONS = [0.5, 4.5, 5.5, 6.5, 7.5] as const;
export type AiGameSetup = Readonly<{
  handicap: typeof HANDICAP_OPTIONS[number];
  komi: typeof KOMI_OPTIONS[number];
}>;
export type AiMoveContext = Readonly<{ setup: AiGameSetup; aiColor: Color }>;
export const DEFAULT_AI_SETUP: AiGameSetup = Object.freeze({ handicap: 0, komi: DEFAULT_KOMI });

export function isAiGameSetup(value: unknown): value is AiGameSetup {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { handicap, komi } = value as Partial<AiGameSetup>;
  return HANDICAP_OPTIONS.some((n) => n === handicap) && KOMI_OPTIONS.some((n) => n === komi);
}

export function initialGameColor(setup: AiGameSetup = DEFAULT_AI_SETUP): Color {
  return setup.handicap === 0 ? 'black' : 'white';
}

export function oppositeGameColor(color: Color): Color {
  return color === 'black' ? 'white' : 'black';
}

/** Zero-based ply (passes count, setup stones don't). */
export function gameTurnColor(setup: AiGameSetup | undefined, ply: number): Color {
  const first = initialGameColor(setup);
  return ply % 2 === 0 ? first : oppositeGameColor(first);
}

/** Standard 19×19 fixed handicap, matching KataGo fixed_handicap. */
export function aiRuleSetup(setup: AiGameSetup = DEFAULT_AI_SETUP) {
  const at = (row: number, col: number) => row * BOARD_SIZE + col;
  const n = setup.handicap;
  const black: number[] = [];
  if (n >= 2) black.push(at(3, 15), at(15, 3)); // Q16, D4
  if (n >= 3) black.push(at(3, 3)); // D16
  if (n >= 4) black.push(at(15, 15)); // Q4
  if (n >= 6) black.push(at(9, 3), at(9, 15)); // D10, Q10
  if (n >= 8) black.push(at(3, 9), at(15, 9)); // K16, K4
  if (n === 5 || n === 7 || n === 9) black.push(at(9, 9)); // K10
  return { black, nextColor: initialGameColor(setup) };
}

export type ScoringReason = 'double-pass' | 'ai-pass-streak';

/** For alternating play only. Missing plies (undefined) are not passes (null). */
export function scoringReasonAt(
  moveAtOffset: (offset: number) => number | null | undefined,
  lastColor?: Color,
  aiColor?: Color,
): ScoringReason | null {
  if (moveAtOffset(0) !== null) return null;
  if (moveAtOffset(1) === null) return 'double-pass';
  if (aiColor !== undefined && lastColor === aiColor && moveAtOffset(2) === null && moveAtOffset(4) === null) {
    return 'ai-pass-streak';
  }
  return null;
}

export function historyScoringReason(
  moves: readonly (number | null)[],
  setup?: AiGameSetup,
  aiColor?: Color,
  length = moves.length,
): ScoringReason | null {
  return scoringReasonAt((offset) => moves[length - 1 - offset], gameTurnColor(setup, length - 1),
    setup === undefined ? undefined : aiColor);
}
