import {
  aiRuleSetup, DEFAULT_AI_SETUP, gameTurnColor, HANDICAP_OPTIONS, historyScoringReason,
  initialGameColor, KOMI_OPTIONS, type AiGameSetup,
} from '../src/domain/aiGameRules';
import { BOARD_SIZE, POINT_COUNT, type Color } from '../src/domain/board';
import { createRulePosition, playRuleAction, type RulePosition } from '../src/domain/rules';

export type Move = number | null;
export const LEVELS = ['beginner', 'practice', 'advanced', 'challenge', 'fast', 'standard'] as const;
export type Level = typeof LEVELS[number];
export type HumanLevel = 'beginner' | 'practice' | 'advanced';
const HUMAN_PROFILES = { beginner: 'rank_15k', practice: 'rank_8k', advanced: 'rank_2k' } as const;
export const VISITS: Readonly<Record<Level, number>> = {
  beginner: 64, practice: 64, advanced: 64, challenge: 256, fast: 128, standard: 256,
};
export const MAX_MOVES = 1000;
export const aiSetupSchema = {
  type: 'object', required: ['handicap', 'komi'], additionalProperties: false,
  properties: { handicap: { enum: HANDICAP_OPTIONS }, komi: { enum: KOMI_OPTIONS } },
};

export function isHumanLevel(level: Level): level is HumanLevel {
  return Object.hasOwn(HUMAN_PROFILES, level);
}
const columns = 'ABCDEFGHJKLMNOPQRST';

export function toGtp(move: Move): string {
  if (move === null) return 'pass';
  return columns.charAt(move % BOARD_SIZE) + (BOARD_SIZE - Math.floor(move / BOARD_SIZE));
}

export function fromGtp(value: unknown): Move | undefined {
  if (value === 'pass') return null;
  if (typeof value !== 'string' || !/^[A-HJ-T](?:[1-9]|1[0-9])$/.test(value)) return undefined;
  return (BOARD_SIZE - Number(value.slice(1))) * BOARD_SIZE + columns.indexOf(value.charAt(0));
}

export function replayHistory(moves: readonly Move[], setup?: AiGameSetup, aiColor?: Color): RulePosition | undefined {
  let position = createRulePosition(aiRuleSetup(setup));
  for (const [ply, move] of moves.entries()) {
    if (historyScoringReason(moves, setup, aiColor, ply) !== null) return undefined;
    const result = playRuleAction(position, move);
    if (!result.ok) return undefined;
    position = result.position;
  }
  return position;
}

export function replay(moves: readonly Move[], setup?: AiGameSetup, aiColor?: Color): RulePosition | undefined {
  if (historyScoringReason(moves, setup, aiColor) !== null) return undefined;
  return replayHistory(moves, setup, aiColor);
}

const gtpColor = (color: Color) => color === 'black' ? 'B' : 'W';

export function makeQuery(id: string, moves: readonly Move[], visits: number, humanLevel?: HumanLevel,
  setup: AiGameSetup = DEFAULT_AI_SETUP) {
  return {
    id,
    initialPlayer: gtpColor(initialGameColor(setup)),
    ...(setup.handicap === 0 ? {} : {
      initialStones: aiRuleSetup(setup).black.map((point) => ['B', toGtp(point)]),
      // Match local scoring: selected komi is the only white compensation.
      whiteHandicapBonus: '0',
    }),
    moves: moves.map((move, i) => [gtpColor(gameTurnColor(setup, i)), toGtp(move)]),
    rules: 'chinese',
    komi: setup.komi,
    boardXSize: BOARD_SIZE,
    boardYSize: BOARD_SIZE,
    analyzeTurns: [moves.length],
    maxVisits: visits,
    ...(humanLevel === undefined ? {} : {
      includePolicy: true,
      overrideSettings: { humanSLProfile: HUMAN_PROFILES[humanLevel], ignorePreRootHistory: false },
    }),
  };
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function selectMove(infos: unknown, position: RulePosition): Move | undefined {
  if (!Array.isArray(infos) || infos.length > POINT_COUNT + 1) return undefined;
  let first: Move | undefined;
  let order = Infinity;
  for (const info of infos) {
    const candidate = object(info);
    const rank = candidate?.order;
    if (typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 0 || rank >= order) continue;
    const move = fromGtp(candidate?.move);
    if (move === undefined || !playRuleAction(position, move).ok) continue;
    order = rank;
    first = move;
  }
  return first;
}

// KataGo Analysis Engine reports A19..T1 in top-origin row-major order,
// followed by pass. -1 denotes an illegal move under the engine's rules.
export function selectHumanMove(policy: unknown, infos: unknown, position: RulePosition,
  rng: () => number = Math.random): Move | undefined {
  if (!Array.isArray(policy) || policy.length !== POINT_COUNT + 1 ||
      !Array.isArray(infos) || infos.length > POINT_COUNT + 1) return undefined;
  for (const weight of policy) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight > 1) {
      return undefined;
    }
  }
  const top = infos.map(object).find((info) => info?.order === 0);
  // Follow official pass guidance: pass only when the normal search recommends it.
  if (top?.move === 'pass' && policy[POINT_COUNT] >= 0 && playRuleAction(position, null).ok &&
      policy.some((weight) => weight > 0)) return null;

  const choices: { move: number; weight: number }[] = [];
  let total = 0;
  for (let move = 0; move < POINT_COUNT; move++) {
    const weight: number = policy[move];
    if (weight <= 0 || !playRuleAction(position, move).ok) continue;
    total += weight;
    choices.push({ move, weight });
  }
  if (total === 0) return undefined;
  let remaining = rng() * total;
  for (const { move, weight } of choices) {
    if (remaining < weight) return move;
    remaining -= weight;
  }
  return choices.at(-1)?.move; // Floating-point roundoff at the upper boundary.
}
