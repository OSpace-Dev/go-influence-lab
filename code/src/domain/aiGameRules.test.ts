import { describe, expect, it } from 'vitest';
import { aiRuleSetup, DEFAULT_AI_SETUP, historyScoringReason } from './aiGameRules';
import { createRulePosition, playRuleAction } from './rules';

const corners = [72, 288, 60, 300]; // Q16, D4, D16, Q4
const sides = [174, 186]; // D10, Q10
const otherSides = [66, 294]; // K16, K4
const center = 180;

describe('人机初局与终局规则', () => {
  it.each([
    [0, []], [2, corners.slice(0, 2)], [3, corners.slice(0, 3)], [4, corners], [5, [...corners, center]],
    [6, [...corners, ...sides]], [7, [...corners, ...sides, center]],
    [8, [...corners, ...sides, ...otherSides]], [9, [...corners, ...sides, ...otherSides, center]],
  ] as const)('固定让子 %s 对应棋盘星位，不产生手数或提子', (handicap, expected) => {
    const setup = aiRuleSetup({ handicap, komi: 7.5 });
    expect(setup.black).toEqual(expected);
    const position = createRulePosition(setup);
    expect(position.board.flatMap((color, point) => color === 'black' ? [point] : []).sort((a, b) => a - b))
      .toEqual([...expected].sort((a, b) => a - b));
    expect(position.numbers.every((n) => n === null)).toBe(true);
    expect(position).toMatchObject({
      nextColor: handicap === 0 ? 'black' : 'white', actionCount: 0, lastAction: null,
      captures: { black: 0, white: 0 }, koReference: null,
    });
    const first = playRuleAction(position, 0);
    expect(first.ok && first.position.numbers[0]).toBe(1);
  });

  it('AI 落子重置本方停着串，不将玩家三次停着或旧局当作自动终局', () => {
    const interrupted = [null, 0, null, 1, 2, 3, null, 4, null];
    expect(historyScoringReason(interrupted, DEFAULT_AI_SETUP, 'black')).toBeNull();
    const passed = [...interrupted, 5, null];
    expect(historyScoringReason(passed, DEFAULT_AI_SETUP, 'black')).toBe('ai-pass-streak');
    expect(historyScoringReason(passed, DEFAULT_AI_SETUP, 'white')).toBeNull();
    expect(historyScoringReason(passed, undefined, 'black')).toBeNull();
    expect(historyScoringReason([null, null], DEFAULT_AI_SETUP, 'white')).toBe('double-pass');
  });
});
