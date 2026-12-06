// Test-only subprocess; never copied to the production runtime.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';

const humanArg = process.argv.indexOf('-human-model');
const hasHumanModel = humanArg >= 0;
if (hasHumanModel) assert.equal(process.argv[humanArg + 1], 'verified-human.bin.gz');
if (hasHumanModel && process.argv[2] === 'crash-human') process.exit(42);

let active;
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const finish = (query, extra = {}) => {
  active = undefined;
  send({ id: query.id, turnNumber: query.moves.length, isDuringSearch: false,
    moveInfos: [{ move: 'Q16', order: 0 }], ...extra });
};

for await (const line of createInterface({ input: process.stdin })) {
  const query = JSON.parse(line);
  if (query.action === 'terminate') {
    assert.equal(query.terminateId, active.id);
    assert.notEqual(query.id, active.id);
    assert.deepEqual(query.turnNumbers, active.analyzeTurns);
    send(query);
    // ACK without a final reply on C19 forces a process recycle.
    if (active.moves[0][1] !== 'C19') {
      const stopped = active;
      setTimeout(() => finish(stopped, { moveInfos: undefined, noResults: true }), 180);
    }
    continue;
  }
  assert.equal(active, undefined, 'concurrent searches are not allowed');
  assert.deepEqual(query.analyzeTurns, [query.moves.length]);
  assert.equal(query.rules, 'chinese');
  if (query.initialStones !== undefined) {
    assert.equal(process.argv[2], 'handicap');
    assert.equal(query.komi, 4.5);
    assert.equal(query.initialPlayer, 'W');
    assert.deepEqual(query.initialStones, [['B', 'Q16'], ['B', 'D4']]);
    assert.equal(query.whiteHandicapBonus, '0');
    assert.deepEqual(query.moves, query.moves.length === 0 ? [] : [
      ['W', 'A19'], ['B', 'pass'], ['W', 'B19'], ['B', 'pass'], ['W', 'C19'],
    ]);
    finish(query, { moveInfos: [{ move: 'Q16', order: 0 }, { move: 'A1', order: 1 }] });
    continue;
  }
  assert.equal(query.komi, 7.5);
  assert.equal(query.initialPlayer, 'B');
  assert.equal(query.boardXSize, 19);
  assert.equal(query.boardYSize, 19);
  active = query;
  if (query.includePolicy === true) {
    assert.ok(hasHumanModel);
    assert.equal(query.maxVisits, 64);
    assert.deepEqual(query.overrideSettings, {
      humanSLProfile: ({ A19: 'rank_15k', B19: 'rank_8k', C19: 'rank_2k' })[query.moves[0]?.[1]] ?? 'rank_15k',
      ignorePreRootHistory: false,
    });
    if (process.argv[2] === 'hang-human') continue;
    if (process.argv[2] === 'missing-human-policy' || query.moves[0]?.[1] === 'D19') {
      finish(query);
      continue;
    }
    const humanPolicy = Array(362).fill(0);
    humanPolicy[0] = 0.20; // A19 (occupied if queried after A19)
    humanPolicy[8] = 0.05; // J19
    humanPolicy[360] = 0.15; // T1
    humanPolicy[361] = 0.60; // Must ignore unless normal search recommends pass
    finish(query, { humanPolicy });
    continue;
  }
  assert.equal(query.includePolicy, undefined);
  assert.equal(query.overrideSettings, undefined);
  assert.ok([16, 128, 256].includes(query.maxVisits));
  if (query.maxVisits === 16) {
    assert.deepEqual(query.moves, []);
    if (process.argv[2] !== 'hang-startup') finish(query);
    continue;
  }
  switch (query.moves[0]?.[1]) {
    case 'A19': {
      const sample = { id: query.id, turnNumber: query.moves.length,
        isDuringSearch: false, moveInfos: [{ move: 'B18', order: 0 }] };
      send({ ...sample, id: 'stale-id' });
      send({ ...sample, turnNumber: 0 });
      send({ ...sample, isDuringSearch: true });
      send({ id: query.id, warning: 'not terminal' });
      active = undefined;
      const final = JSON.stringify({ ...sample, moveInfos: [
        { move: 'Q16', order: 3 }, { move: 'pass', order: 2 },
        { move: 'A19', order: 0 }, { move: 'I19', order: 1 },
      ] }) + '\n';
      process.stdout.write(final.slice(0, 12));
      setTimeout(() => process.stdout.write(final.slice(12)), 10);
      break;
    }
    case 'B19': case 'C19':
      process.stderr.write('test query pending\n');
      break;
    case 'D19': process.exit(42);
    case 'E19': finish(query, { moveInfos: [{ move: 'E19', order: 0 }] }); break;
    case 'F19': process.stdout.write('x'.repeat(256 * 1024 + 1)); break;
    case 'G19': process.stdout.write('malformed\n'); break;
    case 'pass':
      assert.deepEqual(query.moves, [['B', 'pass'], ['W', 'T1']]);
      assert.equal(query.maxVisits, 256);
      finish(query);
      break;
    default: finish(query);
  }
}
