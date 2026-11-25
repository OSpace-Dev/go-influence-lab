import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import { BOARD_SIZE, POINT_COUNT } from '../domain/board';
import { RULE_KOMI, failureMessage, formatPoints, verdictText } from '../ui/rulePresentation';
import { useRuleGame, type RuleGame } from './useRuleGame';

/**
 * 规则对局的组合式函数测试：在 `effectScope` 中运行，模拟组件 setup 生命周期。
 */

const scopes: ReturnType<typeof effectScope>[] = [];

function game(): RuleGame {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useRuleGame());
  if (created === undefined) {
    throw new Error('useRuleGame 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

const at = (row: number, column: number) => row * BOARD_SIZE + column;
const A19 = at(0, 0);
const B19 = at(0, 1);
const A18 = at(1, 0);
const T1 = POINT_COUNT - 1;

/** 依次落子，断言全部成功。 */
function play(game: RuleGame, ...indices: number[]): void {
  for (const index of indices) {
    const outcome = game.place(index);
    if (!outcome.ok) {
      throw new Error(`测试落子 ${index} 失败：${outcome.reason}`);
    }
  }
}

describe('初始状态', () => {
  it('空盘、黑先、对局中、无死子、无确认', () => {
    const rule = game();

    expect(rule.phase.value).toBe('playing');
    expect(rule.board.value.every((cell) => cell === null)).toBe(true);
    expect(rule.nextColor.value).toBe('black');
    expect(rule.actionCount.value).toBe(0);
    expect(rule.consecutivePasses.value).toBe(0);
    expect(rule.captures.value).toEqual({ black: 0, white: 0 });
    expect(rule.lastAction.value).toBeNull();
    expect(rule.lastMove.value).toBeNull();
    expect(rule.previousBoard.value).toBeNull();
    expect(rule.deadCount.value).toBe(0);
    expect(rule.canUndo.value).toBe(false);
    expect(rule.canPass.value).toBe(true);
    expect(rule.canMarkDead.value).toBe(false);
    expect(rule.canConfirm.value).toBe(false);
    expect(rule.canReopen.value).toBe(false);
  });

  it('数子结果以白贴 7.5 为默认，白总分已含贴目', () => {
    const rule = game();

    expect(rule.score.value.komi).toBe(RULE_KOMI);
    expect(rule.score.value.white.total).toBe(
      rule.score.value.white.stones + rule.score.value.white.territory + RULE_KOMI,
    );
  });
});

describe('落子与提子', () => {
  it('黑白自动轮流，手数只落在现存棋子上', () => {
    const rule = game();
    play(rule, B19);

    expect(rule.board.value[B19]).toBe('black');
    expect(rule.numbers.value[B19]).toBe(1);
    expect(rule.nextColor.value).toBe('white');

    play(rule, A19);
    expect(rule.board.value[A19]).toBe('white');
    expect(rule.numbers.value[A19]).toBe(2);
    expect(rule.nextColor.value).toBe('black');
    expect(rule.actionCount.value).toBe(2);
  });

  it('被提的棋子连同手数一起移除，提子数只增不改对方', () => {
    const rule = game();
    play(rule, B19, A19);
    const beforeBoard = rule.board.value;
    const beforeNumbers = rule.numbers.value;
    play(rule, A18);

    expect(rule.board.value[A19]).toBeNull();
    expect(rule.numbers.value[A19]).toBeNull();
    expect(rule.numbers.value[A18]).toBe(3);
    expect(rule.captures.value).toEqual({ black: 1, white: 0 });
    // 旧快照不被改写：撤销就是栈里上一格。
    expect(beforeBoard[A19]).toBe('white');
    expect(beforeNumbers[A19]).toBe(2);
  });

  it('占点、自杀与简单劫被拒绝，且不消耗手数、不换色', () => {
    const rule = game();
    play(rule, B19, A19, A18);

    const occupied = rule.place(B19);
    expect(occupied).toEqual({ ok: false, reason: 'occupied' });

    const suicide = rule.place(A19);
    expect(suicide.ok).toBe(false);
    if (!suicide.ok) {
      expect(['suicide', 'ko']).toContain(suicide.reason);
    }

    expect(rule.actionCount.value).toBe(3);
    expect(rule.nextColor.value).toBe('white');
  });

  it('提子后对方在别处交换一手即可回提（简单劫只禁立即复形）', () => {
    const rule = game();
    // 真实的局部劫形：黑 D19、白 C19、黑 C18、白 B18，黑 A19 提掉 C19。
    play(rule, at(0, 2), at(0, 1), at(1, 1), at(1, 0));
    play(rule, at(0, 0));
    expect(rule.board.value[at(0, 1)]).toBeNull();
    expect(rule.captures.value).toEqual({ black: 1, white: 0 });

    // 立即回提会原样复现上一局面，被禁止且不消耗手数。
    expect(rule.place(at(0, 1))).toEqual({ ok: false, reason: 'ko' });
    expect(rule.actionCount.value).toBe(5);

    play(rule, at(9, 9), at(9, 10));
    const recapture = rule.place(at(0, 1));
    expect(recapture.ok).toBe(true);
    expect(rule.board.value[at(0, 1)]).toBe('white');
    // 被提的黑子空点无旧手数残留。
    expect(rule.board.value[at(0, 0)]).toBeNull();
    expect(rule.numbers.value[at(0, 0)]).toBeNull();
  });
});

describe('停一手与终局', () => {
  it('停着占一手、不落子，下一次落子重置连续停着', () => {
    const rule = game();
    play(rule, B19);
    const board = rule.board.value;

    expect(rule.pass()).toEqual({ ok: true });
    expect(rule.board.value).toBe(board);
    expect(rule.actionCount.value).toBe(2);
    expect(rule.consecutivePasses.value).toBe(1);
    expect(rule.lastAction.value).toEqual({ color: 'white', index: null });
    expect(rule.lastMove.value).toBeNull();
    expect(rule.nextColor.value).toBe('black');

    play(rule, T1);
    expect(rule.consecutivePasses.value).toBe(0);
    expect(rule.numbers.value[T1]).toBe(3);
  });

  it('连续两次停着进入待确认，此后不能再落子或停着', () => {
    const rule = game();
    play(rule, B19, T1);

    expect(rule.pass()).toEqual({ ok: true });
    expect(rule.phase.value).toBe('playing');
    expect(rule.pass()).toEqual({ ok: true });
    expect(rule.phase.value).toBe('finished');
    expect(rule.actionCount.value).toBe(4);

    expect(rule.place(at(9, 9))).toEqual({ ok: false, reason: 'finished' });
    expect(rule.pass()).toEqual({ ok: false, reason: 'finished' });
    expect(rule.canPass.value).toBe(false);
    expect(rule.canMarkDead.value).toBe(true);
    expect(rule.canConfirm.value).toBe(true);
  });
});

describe('标记死子与确认计分', () => {
  /** 走到待确认：黑 B19、白 T1，两次停着。 */
  function finished(): RuleGame {
    const rule = game();
    play(rule, B19, T1);
    rule.pass();
    rule.pass();
    return rule;
  }

  it('对局中不能标死；待确认时按整块切换', () => {
    const rule = game();
    play(rule, B19);
    expect(rule.toggleDead(B19)).toBe(false);
    expect(rule.deadCount.value).toBe(0);

    const done = finished();
    expect(done.toggleDead(T1)).toBe(true);
    expect(done.dead.value.has(T1)).toBe(true);
    expect(done.deadCount.value).toBe(1);

    expect(done.toggleDead(T1)).toBe(true);
    expect(done.deadCount.value).toBe(0);
    // 空点不能标死。
    expect(done.toggleDead(at(9, 9))).toBe(false);
  });

  it('同一块棋子一次标死整块，而非单子', () => {
    const rule = game();
    // 黑 A19、白 T1、黑 A18：A18 与 A19 同列相邻，属于同一块（两子）。
    play(rule, A19, T1, A18);
    rule.pass();
    rule.pass();

    expect(rule.toggleDead(A18)).toBe(true);
    expect(rule.dead.value.has(A19)).toBe(true);
    expect(rule.dead.value.has(A18)).toBe(true);
    expect(rule.deadCount.value).toBe(2);
  });

  it('确认后冻结结果，返回修改死子后才可再改，修改后需重新确认', () => {
    const rule = finished();
    rule.toggleDead(T1);
    const scoreBeforeConfirm = rule.score.value;

    expect(rule.phase.value).toBe('finished');
    expect(rule.confirmScoring()).toBe(true);
    expect(rule.phase.value).toBe('confirmed');
    expect(rule.canConfirm.value).toBe(false);

    // 已确认：不能直接改死子（必须先返回修改）。
    expect(rule.toggleDead(T1)).toBe(false);
    expect(rule.score.value).toBe(scoreBeforeConfirm);

    expect(rule.reopenScoring()).toBe(true);
    expect(rule.phase.value).toBe('finished');
    expect(rule.toggleDead(T1)).toBe(true);
    expect(rule.deadCount.value).toBe(0);
    expect(rule.phase.value).toBe('finished');
    expect(rule.canConfirm.value).toBe(true);
  });

  it('计分含手动死子：标死白子后白只剩贴目', () => {
    const rule = finished();
    const withDead = (() => {
      rule.toggleDead(T1);
      return rule.score.value;
    })();

    expect(withDead.white.stones).toBe(0);
    expect(withDead.white.total).toBe(withDead.white.territory + RULE_KOMI);
    expect(withDead.black.stones).toBe(1);
    // 未标死时白方多一颗子。
    const estimate = rule.estimate.value;
    expect(estimate.white.stones).toBe(1);
    // 提子数不参与计分：双方活子 + 归属空点守恒（白总分含贴目，需先减掉）。
    expect(withDead.black.total + (withDead.white.total - withDead.komi)).toBe(
      POINT_COUNT - withDead.neutral,
    );
  });
});

describe('撤销与清盘', () => {
  it('撤销停着恢复完整快照（含提子数与轮到谁）', () => {
    const rule = game();
    play(rule, B19, A19, A18);
    const snapshot = rule.position.value;

    rule.pass();
    expect(rule.actionCount.value).toBe(4);

    rule.undo();
    expect(rule.position.value).toBe(snapshot);
    expect(rule.actionCount.value).toBe(3);
    expect(rule.consecutivePasses.value).toBe(0);
    expect(rule.captures.value).toEqual({ black: 1, white: 0 });
    expect(rule.numbers.value[A19]).toBeNull();
    expect(rule.nextColor.value).toBe('white');
  });

  it('从终局撤销回到对局，并清理死子与确认状态', () => {
    const rule = game();
    play(rule, B19, T1);
    rule.pass();
    rule.pass();
    rule.toggleDead(T1);
    rule.confirmScoring();
    expect(rule.phase.value).toBe('confirmed');
    expect(rule.deadCount.value).toBe(1);

    rule.undo();

    expect(rule.phase.value).toBe('playing');
    expect(rule.deadCount.value).toBe(0);
    expect(rule.consecutivePasses.value).toBe(1);
    expect(rule.actionCount.value).toBe(3);
    expect(rule.canPass.value).toBe(true);
  });

  it('撤销到空盘：可继续撤销的判断与状态都归位', () => {
    const rule = game();
    play(rule, B19);
    rule.undo();

    expect(rule.board.value.every((cell) => cell === null)).toBe(true);
    expect(rule.canUndo.value).toBe(false);
    expect(rule.nextColor.value).toBe('black');
    expect(rule.actionCount.value).toBe(0);

    expect(() => rule.undo()).not.toThrow();
    expect(rule.board.value.every((cell) => cell === null)).toBe(true);
  });

  it('清盘回到空盘黑先，并清掉提子、死子与确认', () => {
    const rule = game();
    play(rule, B19, A19, A18);
    rule.pass();
    rule.pass();
    rule.toggleDead(A18);
    rule.confirmScoring();

    rule.clear();

    expect(rule.phase.value).toBe('playing');
    expect(rule.board.value.every((cell) => cell === null)).toBe(true);
    expect(rule.numbers.value.every((cell) => cell === null)).toBe(true);
    expect(rule.captures.value).toEqual({ black: 0, white: 0 });
    expect(rule.deadCount.value).toBe(0);
    expect(rule.nextColor.value).toBe('black');
    expect(rule.canClear.value).toBe(false);
  });
});

describe('验收场景：提子、禁入、停着、标死、确认与撤销', () => {
  it('B19 黑 → A19 白 → A18 黑提 → A19 白禁入 → T1 白 → 两次停着 → 标死 T1 → 确认 → 撤销', () => {
    const rule = game();

    expect(rule.place(B19).ok).toBe(true);
    expect(rule.place(A19).ok).toBe(true);
    expect(rule.place(A18).ok).toBe(true);
    // 提子生效：A19 变空、白子与其手数一起消失、黑提子 +1。
    expect(rule.board.value[A19]).toBeNull();
    expect(rule.numbers.value[A19]).toBeNull();
    expect(rule.captures.value.black).toBe(1);

    // 白在 A19 立即回提被禁（自杀或简单劫），不消耗手数、不换色。
    expect(rule.place(A19).ok).toBe(false);
    expect(rule.actionCount.value).toBe(3);
    expect(rule.nextColor.value).toBe('white');

    expect(rule.place(T1).ok).toBe(true);
    expect(rule.numbers.value[T1]).toBe(4);

    expect(rule.pass().ok).toBe(true);
    expect(rule.pass().ok).toBe(true);
    expect(rule.phase.value).toBe('finished');

    expect(rule.toggleDead(T1)).toBe(true);
    expect(rule.deadCount.value).toBe(1);
    const confirmedScore = rule.score.value;

    expect(rule.confirmScoring()).toBe(true);
    expect(rule.phase.value).toBe('confirmed');
    expect(rule.score.value).toBe(confirmedScore);

    // 撤销终局最后一步（第二次停着）→ 回到对局，死子与确认清理。
    rule.undo();
    expect(rule.phase.value).toBe('playing');
    expect(rule.deadCount.value).toBe(0);
    expect(rule.consecutivePasses.value).toBe(1);
    expect(rule.board.value[T1]).toBe('white');
    expect(rule.numbers.value[T1]).toBe(4);
  });
});

describe('呈现文案', () => {
  it('失败原因分别说清，不合并成同一句', () => {
    const messages = (['invalid', 'occupied', 'suicide', 'ko', 'finished'] as const).map((reason) =>
      failureMessage(reason, A19),
    );
    expect(new Set(messages).size).toBe(5);
    expect(failureMessage('occupied', A19)).toContain('A19');
    expect(failureMessage('suicide', A19)).toContain('禁入');
    expect(failureMessage('ko', A19)).toContain('劫');
  });

  it('胜负文案只在拿到评分结果时生成，带贴目后的差距', () => {
    const rule = game();
    play(rule, B19, T1);
    rule.pass();
    rule.pass();
    rule.toggleDead(T1);
    const score = rule.score.value;

    expect(verdictText(score)).toMatch(/^(黑胜|白胜|和棋)/);
    if (score.winner !== null) {
      expect(verdictText(score)).toContain(formatPoints(score.margin));
    }
  });
});