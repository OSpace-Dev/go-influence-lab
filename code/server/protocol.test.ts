import { describe, expect, it } from 'vitest';
import { fromGtp, makeQuery, replay, selectHumanMove, toGtp } from './protocol';

const point = (coord: string) => fromGtp(coord) as number;
const search = [{ order: 0, move: 'Q16' }];
const policy = (...entries: [number, number][]) => {
  const result = Array<number>(362).fill(-1);
  for (const [index, weight] of entries) result[index] = weight;
  return result;
};

describe('humanPolicy', () => {
  it('maps every policy index and samples proportional to legal positive mass, ignoring pass', () => {
    const empty = replay([])!;
    for (let i = 0; i < 361; i++) expect(selectHumanMove(policy([i, 1]), search, empty, () => 0)).toBe(i);
    const weights = policy([0, 0.04], [8, 0.01], [360, 0.05], [361, 0.90]);
    expect(selectHumanMove(weights, search, empty, () => 0.39)).toBe(0);
    expect(selectHumanMove(weights, search, empty, () => 0.45)).toBe(8);
    expect(selectHumanMove(weights, search, empty, () => 0.999)).toBe(360);
    expect(selectHumanMove(weights, search, replay([0])!, () => 0)).toBe(8);
  });

  it('also filters suicide and simple ko using shared rules', () => {
    const suicide = replay(['T1', 'A18', 'T2', 'B19'].map(point))!;
    expect(selectHumanMove(policy([0, 0.9], [360, 0.1], [100, 0.1]), search, suicide, () => 0)).toBe(100);
    const ko = replay(['A18', 'B18', 'B19', 'A17', 'C18', 'C17', 'T1', 'B16', 'B17'].map(point))!;
    expect(selectHumanMove(policy([point('B18'), 0.9], [100, 0.1]), search, ko, () => 0.9)).toBe(100);
  });

  it('passes when the normal search ranks it first, not from policy or lower-ranked search', () => {
    const afterPass = replay([null])!;
    const weights = policy([360, 0.1], [361, 0.9]);
    expect(selectHumanMove(weights, [{ order: 1, move: 'pass' }, ...search], afterPass, () => 0)).toBe(360);
    expect(selectHumanMove(weights, [{ order: 0, move: 'pass' }], afterPass)).toBeNull();
    expect(selectHumanMove(policy([361, 1]), search, afterPass)).toBeUndefined();
  });

  it('rejects missing, malformed, or unusable policies without falling back to strong moves', () => {
    for (const bad of [undefined, [], policy([0, NaN]), policy([0, 1.1]), policy([0, 1]), policy([0, 0])]) {
      expect(selectHumanMove(bad, search, replay([0])!)).toBeUndefined();
    }
  });
});

describe('analysis protocol and shared rules', () => {
  it('round-trips the top-origin board through GTP without I', () => {
    expect([toGtp(0), toGtp(7), toGtp(8), toGtp(342), toGtp(360), toGtp(null)])
      .toEqual(['A19', 'H19', 'J19', 'A1', 'T1', 'pass']);
    for (let i = 0; i < 361; i++) expect(fromGtp(toGtp(i))).toBe(i);
    expect(fromGtp('pass')).toBeNull();
    for (const bad of ['I19', 'U19', 'A0', 'A20', 'A01', 'resign', null, 0]) expect(fromGtp(bad)).toBeUndefined();
  });

  it('uses selected komi independently of handicap, keeping empty-board play black first', () => {
    const query = makeQuery('test', [0, null], 256, undefined, { handicap: 0, komi: 4.5 });
    expect(query).toMatchObject({ initialPlayer: 'B', moves: [['B', 'A19'], ['W', 'pass']], komi: 4.5 });
    expect(query).not.toHaveProperty('initialStones');
  });

  it('replays capture, simple ko, suicide and two-pass finish', () => {
    const ko = ['A18', 'B18', 'B19', 'A17', 'C18', 'C17', 'T1', 'B16', 'B17'].map(point);
    expect(replay(ko)?.captures.black).toBe(1);
    expect(replay([...ko, point('B18')])).toBeUndefined();
    expect(replay(['T1', 'A18', 'T2', 'B19', 'A19'].map(point))).toBeUndefined();
    expect(replay([null, null])).toBeUndefined();
    expect(replay([null, null, 0])).toBeUndefined();
    expect(replay([null, 0])?.consecutivePasses).toBe(0);
  });
});
