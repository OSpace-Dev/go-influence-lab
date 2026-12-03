import { BOARD_SIZE, POINT_COUNT } from '../src/domain/board';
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

export function replayHistory(moves: readonly Move[]): RulePosition | undefined {
  let position = createRulePosition();
  for (const move of moves) {
    const result = playRuleAction(position, move);
    if (!result.ok) return undefined;
    position = result.position;
  }
  return position;
}

export function replay(moves: readonly Move[]): RulePosition | undefined {
  const position = replayHistory(moves);
  return position && position.consecutivePasses < 2 ? position : undefined;
}

export function makeQuery(id: string, moves: readonly Move[], visits: number, humanLevel?: HumanLevel) {
  return {
    id,
    initialPlayer: 'B',
    moves: moves.map((move, i) => [i % 2 === 0 ? 'B' : 'W', toGtp(move)]),
    rules: 'chinese',
    komi: 7.5,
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
