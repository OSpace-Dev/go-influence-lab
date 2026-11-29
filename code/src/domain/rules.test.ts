import { describe, expect, it } from 'vitest';

import { BOARD_SIZE, POINT_COUNT, createBoard } from './board';
import {
  collectGroup,
  createRulePosition,
  playFreeAction,
  playRuleAction,
  type RulePosition,
} from './rules';

const at = (row: number, column: number) => row * BOARD_SIZE + column;

function play(position: RulePosition, ...actions: (number | null)[]): RulePosition {
  for (const index of actions) {
    const result = playRuleAction(position, index);
    if (!result.ok) throw new Error(`测试落子 ${index} 失败：${result.reason}`);
    position = result.position;
  }
  return position;
}

function beforeKo(): RulePosition {
  return play(createRulePosition(), at(0, 2), at(0, 1), at(1, 1), at(1, 0));
}

describe('collectGroup', () => {
  it('只连接四邻同色棋子，不连斜点或跨边界换行', () => {
    const board = createBoard([
      { index: at(0, 18), color: 'black' },
      { index: at(0, 17), color: 'black' },
      { index: at(1, 17), color: 'black' },
      { index: at(1, 0), color: 'black' },
      { index: at(2, 16), color: 'black' },
      { index: at(1, 18), color: 'white' },
    ]);
    expect(collectGroup(board, at(0, 18)).slice().sort((a, b) => a - b)).toEqual([
      at(0, 17), at(0, 18), at(1, 17),
    ]);
    expect(collectGroup(board, at(1, 18))).toEqual([at(1, 18)]);
    for (const point of [at(0, 16), -1, POINT_COUNT, 1.5, NaN]) {
      expect(collectGroup(board, point)).toEqual([]);
    }
  });
});

describe('playRuleAction', () => {
  it('从空盘黑先，交替行动并留下可用于撤销的不可变快照', () => {
    const initial = createRulePosition();
    expect(initial).toMatchObject({
      board: Array(POINT_COUNT).fill(null), numbers: Array(POINT_COUNT).fill(null),
      nextColor: 'black', captures: { black: 0, white: 0 }, consecutivePasses: 0,
      actionCount: 0, lastAction: null,
    });
    const first = play(initial, 180);
    expect(first.board[180]).toBe('black');
    expect(first.numbers[180]).toBe(1);
    expect(first.lastAction).toEqual({ color: 'black', index: 180 });
    expect(first.nextColor).toBe('white');
    const second = play(first, 181);
    expect(second.board.slice(180, 182)).toEqual(['black', 'white']);
    expect(second.numbers.slice(180, 182)).toEqual([1, 2]);
    expect(second.nextColor).toBe('black');
    expect(first.board[181]).toBeNull();
    expect(first.numbers[181]).toBeNull();
    expect(initial.board[180]).toBeNull();
    for (const value of [second, second.board, second.numbers, second.captures, second.lastAction]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
  });

  it('拒绝非法点和占用点，不消耗手数', () => {
    const position = play(createRulePosition(), 0);
    for (const point of [-1, POINT_COUNT, 0.5, NaN, Infinity]) {
      expect(playRuleAction(position, point)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(playRuleAction(position, 0)).toEqual({ ok: false, reason: 'occupied' });
    expect(play(position, 1).numbers[1]).toBe(2);
  });

  it('先同时提掉两组再判自杀，清除提子手数且不修改旧快照', () => {
    const before = play(beforeKo(), at(2, 0), null);
    const after = play(before, at(0, 0));
    expect(after.board[at(0, 0)]).toBe('black');
    expect(after.numbers[at(0, 0)]).toBe(7);
    expect(after.captures).toEqual({ black: 2, white: 0 });
    expect(after.consecutivePasses).toBe(0);
    for (const point of [at(0, 1), at(1, 0)]) {
      expect(after.board[point]).toBeNull();
      expect(after.numbers[point]).toBeNull();
      expect(before.board[point]).toBe('white');
    }
    expect(before.numbers[at(0, 1)]).toBe(2);
    expect(before.numbers[at(1, 0)]).toBe(4);
    expect(before.captures).toEqual({ black: 0, white: 0 });
  });

  it('从多个邻点接触同一无气棋组只提一次', () => {
    const before = play(createRulePosition(), at(0, 2), at(0, 1), at(1, 2), at(1, 1),
      at(2, 1), at(1, 0), at(2, 0), null);
    const after = play(before, at(0, 0));
    expect(after.captures).toEqual({ black: 3, white: 0 });
    for (const point of [at(0, 1), at(1, 0), at(1, 1)]) {
      expect(after.board[point]).toBeNull();
      expect(after.numbers[point]).toBeNull();
    }
  });

  it('拒绝孤立自杀以及把己方棋组最后一口气填掉的自杀', () => {
    const isolated = play(createRulePosition(), at(0, 1), 180, at(1, 0));
    expect(playRuleAction(isolated, at(0, 0))).toEqual({ ok: false, reason: 'suicide' });

    const connected = play(createRulePosition(), at(0, 0), at(1, 0), 180, at(1, 1), 182, at(0, 2));
    expect(playRuleAction(connected, at(0, 1))).toEqual({ ok: false, reason: 'suicide' });
    expect(connected.board.slice(0, 3)).toEqual(['black', null, 'white']);
    expect(play(connected, 184).actionCount).toBe(7);
  });

  it('禁止立即回提；双方在别处交换后可回提，并使用新的全局手数', () => {
    const captured = play(beforeKo(), at(0, 0));
    expect(captured.captures).toEqual({ black: 1, white: 0 });
    expect(captured.board[at(1, 0)]).toBe('white');
    expect(playRuleAction(captured, at(0, 1))).toEqual({ ok: false, reason: 'ko' });
    const recaptured = play(captured, 180, 182, at(0, 1));
    expect(recaptured.board[at(0, 1)]).toBe('white');
    expect(recaptured.numbers[at(0, 1)]).toBe(8);
    expect(recaptured.board[at(0, 0)]).toBeNull();
    expect(recaptured.numbers[at(0, 0)]).toBeNull();
    expect(recaptured.captures).toEqual({ black: 1, white: 1 });
    expect(playRuleAction(recaptured, at(0, 0))).toEqual({ ok: false, reason: 'ko' });
    // UI 若从栈回到提劫后的快照，原禁止回提状态仍有效。
    expect(playRuleAction(captured, at(0, 1))).toEqual({ ok: false, reason: 'ko' });
  });

  it('只禁止立即复形：三个角劫轮流提取可回到更早的整盘局面', () => {
    const before = play(createRulePosition(),
      at(0, 2), at(0, 1), at(1, 1), at(1, 0),
      at(0, 17), at(0, 16), at(1, 18), at(1, 17),
      at(18, 2), at(18, 1), at(17, 1), at(17, 0),
    );
    const cycled = play(before,
      at(0, 0), at(0, 18), at(18, 0), at(0, 1), at(0, 17), at(18, 1),
    );
    expect(cycled.board).toEqual(before.board);
    expect(cycled.nextColor).toBe(before.nextColor);
    expect(cycled.captures).toEqual({ black: 3, white: 3 });
  });

  it('停着清除简单劫参考，不占点但计手数；下一次落子重置停着计数', () => {
    const captured = play(beforeKo(), at(0, 0));
    const passed = play(captured, null);
    expect(passed.board).toBe(captured.board);
    expect(passed.numbers).toBe(captured.numbers);
    expect(passed.captures).toBe(captured.captures);
    expect(passed).toMatchObject({
      nextColor: 'black', actionCount: 6, consecutivePasses: 1,
      lastAction: { color: 'white', index: null }, koReference: null,
    });
    const elsewhere = play(passed, 180);
    expect(elsewhere.numbers[180]).toBe(7);
    expect(elsewhere.consecutivePasses).toBe(0);
    expect(play(elsewhere, at(0, 1)).numbers[at(0, 1)]).toBe(8);
  });

  it('连续两次停着后不再接受落子或停着，单次停着的快照仍可走', () => {
    const firstPass = play(createRulePosition(), 0, null);
    const finished = play(firstPass, null);
    expect(finished).toMatchObject({
      consecutivePasses: 2, actionCount: 3, nextColor: 'white', lastAction: { color: 'black', index: null },
    });
    expect(playRuleAction(finished, null)).toEqual({ ok: false, reason: 'finished' });
    expect(playRuleAction(finished, 1)).toEqual({ ok: false, reason: 'finished' });
    expect(play(firstPass, 2).consecutivePasses).toBe(0);
  });
});

describe('playFreeAction：自由摆子不裁定规则', () => {
  it('落子按 nextColor 记录，手数递增，轮到的颜色交替', () => {
    const first = playFreeAction(createRulePosition(), at(3, 3));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.position.board[at(3, 3)]).toBe('black');
    expect(first.position.numbers[at(3, 3)]).toBe(1);
    expect(first.position.nextColor).toBe('white');
    expect(first.position.lastAction).toEqual({ color: 'black', index: at(3, 3) });

    const second = playFreeAction(first.position, at(3, 4));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.position.board[at(3, 4)]).toBe('white');
    expect(second.position.numbers[at(3, 4)]).toBe(2);
  });

  it('不提子：围住对方棋块也不会把它移除', () => {
    // 白子被黑子四面包住，自由摆子仍保留白子，提子数保持为零。
    let position = playFreeAction(createRulePosition(), at(2, 2)).ok
      ? (playFreeAction(createRulePosition(), at(2, 2)) as { ok: true; position: RulePosition }).position
      : createRulePosition();
    for (const point of [at(1, 2), at(3, 2), at(2, 1), at(2, 3)]) {
      const result = playFreeAction(position, point);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      position = result.position;
    }
    expect(position.board[at(2, 2)]).toBe('black');
    expect(position.captures).toEqual({ black: 0, white: 0 });
  });

  it('自填无气点也接受（不判自杀），但占点与越界被拒', () => {
    // 黑 A19 后落白，自由摆子允许白棋进到无气点。
    const accepted = playFreeAction(createRulePosition(), 0);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;

    expect(playFreeAction(accepted.position, 0)).toEqual({ ok: false, reason: 'occupied' });
    expect(playFreeAction(accepted.position, -1)).toEqual({ ok: false, reason: 'invalid' });
    expect(playFreeAction(accepted.position, POINT_COUNT)).toEqual({ ok: false, reason: 'invalid' });
    expect(playFreeAction(accepted.position, 1.5)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('不清空停着计数以外的规则字段：koReference 恒为 null，快照不可变', () => {
    const before = createRulePosition();
    const result = playFreeAction(before, at(9, 9));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.isFrozen(result.position)).toBe(true);
    expect(Object.isFrozen(result.position.board)).toBe(true);
    expect(result.position.koReference).toBeNull();
    expect(before.board[at(9, 9)]).toBeNull();
  });
});
