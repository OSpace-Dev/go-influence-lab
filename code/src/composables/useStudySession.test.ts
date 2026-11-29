import { afterEach, describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import { parseCoordinate } from '../domain/study';
import { useGameSession } from './useGameSession';
import { useRuleGame } from './useRuleGame';
import { useStudySession, type StudySession } from './useStudySession';

const scopes: ReturnType<typeof effectScope>[] = [];

function createStudy(): StudySession {
  const scope = effectScope();
  scopes.push(scope);
  const created = scope.run(() => useStudySession());
  if (created === undefined) {
    throw new Error('useStudySession 未能在 effectScope 中创建');
  }
  return created;
}

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
});

describe('研习会话初始状态与主线导航', () => {
  it('默认选中第一个棋例、第 0 手、势力层默认关闭（hidden）、手数默认关闭', () => {
    const study = createStudy();

    expect(study.lesson.value.id).toBe('opening-direction');
    expect(study.step.value).toBe(0);
    expect(study.stage.value).toBe('browse');
    expect(study.displayMode.value).toBe('hidden');
    expect(study.showNumbers.value).toBe(false);
    expect(study.revealed.value).toBe(false);
    expect(study.revealedDemo.value).toBeNull();
  });

  it('支持逐手进退、手数切换、开启势力层与跳转研习点', () => {
    const study = createStudy();

    study.stepForward();
    expect(study.step.value).toBe(1);
    expect(study.displayStepNumber.value).toBe(1);

    study.stepBack();
    expect(study.step.value).toBe(0);

    study.setDisplayMode('full');
    study.toggleNumbers();
    expect(study.displayMode.value).toBe('full');
    expect(study.showNumbers.value).toBe(true);

    expect(study.jumpToCheckpoint('opening-cp-1')).toBe(true);
    expect(study.step.value).toBe(4);
    expect(study.stage.value).toBe('prompt');
    expect(study.activeCheckpoint.value?.id).toBe('opening-cp-1');
  });

  it('非研习点点击棋盘不会修改主线或报错崩溃', () => {
    const study = createStudy();
    study.goToStep(2);
    const boardBefore = study.board.value;

    expect(study.handleBoardClick(parseCoordinate('K10'))).toEqual({
      ok: false,
      reason: 'not-interactive',
    });
    expect(study.board.value).toBe(boardBefore);
  });
});

describe('研习点：先提问 -> 预测或不猜 -> 揭示 -> 试下一手 -> 回到示范着', () => {
  it('未揭示前不泄露示范着，可选择预测点而不改动盘面', () => {
    const study = createStudy();
    study.jumpToCheckpoint('opening-cp-1');

    expect(study.revealed.value).toBe(false);
    expect(study.revealedDemo.value).toBeNull();

    const baseBoard = study.board.value;
    const guess = parseCoordinate('Q10');
    expect(study.handleBoardClick(guess)).toEqual({ ok: true, kind: 'predicted' });
    expect(study.prediction.value).toEqual({ kind: 'point', index: guess, coordinate: 'Q10' });
    // 预测仅记录候选，不改基准盘面。
    expect(study.board.value).toBe(baseBoard);
    expect(study.revealedDemo.value).toBeNull();
  });

  it('支持选择「先不猜，直接看」并揭示示范着', () => {
    const study = createStudy();
    study.jumpToCheckpoint('opening-cp-1');

    study.skipAndReveal();

    expect(study.prediction.value).toEqual({ kind: 'skip' });
    expect(study.revealed.value).toBe(true);
    expect(study.stage.value).toBe('revealed');
    expect(study.revealedDemo.value?.coordinate).toBe('F3');
    expect(study.displayStepNumber.value).toBe(5);
    expect(study.board.value[parseCoordinate('F3')]).toBe('black');
  });

  it('揭示后可从同一基准按规则试下一手，支持合法提子并拒绝已占点，回到示范不改主线', () => {
    const study = createStudy();
    expect(study.selectLesson('connection-and-cut')).toBe(true);
    expect(study.jumpToCheckpoint('connection-cp-2')).toBe(true);
    expect(study.step.value).toBe(8);

    // 揭示第 9 手示范着（黑 F16 提掉白 E16）
    expect(study.revealCheckpoint()).toBe(true);
    expect(study.revealedDemo.value?.coordinate).toBe('F16');
    const demoBoard = study.board.value;
    expect(demoBoard[parseCoordinate('E16')]).toBeNull();

    // 试下另一个合法点（如黑 K10）：从第 8 手基准落子，因此白 E16 仍留在盘上，F16 为空
    const k10 = parseCoordinate('K10');
    expect(study.handleBoardClick(k10)).toEqual({ ok: true, kind: 'trial' });
    expect(study.stage.value).toBe('trial');
    expect(study.trial.value?.coordinate).toBe('K10');
    expect(study.trial.value?.capturedCount).toBe(0);
    expect(study.board.value[k10]).toBe('black');
    expect(study.board.value[parseCoordinate('F16')]).toBeNull();
    expect(study.board.value[parseCoordinate('E16')]).toBe('white');

    // 也可以直接试下提子点 F16，规则引擎会正确识别合法提子 1 颗
    const f16 = parseCoordinate('F16');
    expect(study.handleBoardClick(f16)).toEqual({ ok: true, kind: 'trial' });
    expect(study.trial.value?.capturedCount).toBe(1);
    expect(study.board.value[parseCoordinate('E16')]).toBeNull();

    // 点击已占基准点（如 D16 黑子）会被规则引擎拒绝，且不破坏当前试下状态
    expect(study.handleBoardClick(parseCoordinate('D16'))).toEqual({
      ok: false,
      reason: 'occupied',
    });
    expect(study.trial.value?.coordinate).toBe('F16');

    // 回到示范着：清理试下、恢复示范着，主线快照毫发无损
    study.returnToDemo();
    expect(study.stage.value).toBe('revealed');
    expect(study.trial.value).toBeNull();
    expect(study.board.value).toEqual(demoBoard);
    expect(study.lesson.value.snapshots[9]?.board[k10]).toBeNull();
  });

  it('导航（进/退/跳转）与切换棋例会自动清理预测、揭示和试下瞬态', () => {
    const study = createStudy();
    study.jumpToCheckpoint('opening-cp-1');
    study.handleBoardClick(parseCoordinate('Q10'));
    study.revealCheckpoint();
    study.handleBoardClick(parseCoordinate('C14'));
    expect(study.stage.value).toBe('trial');

    // 推进到下一手：清理试下与揭示瞬态
    study.stepForward();
    expect(study.step.value).toBe(5);
    expect(study.revealed.value).toBe(false);
    expect(study.prediction.value).toBeNull();
    expect(study.trial.value).toBeNull();

    // 回到研习点再触发试下，然后切换棋例：全部瞬态清空并回到第 0 手
    study.jumpToCheckpoint('opening-cp-1');
    study.revealCheckpoint();
    study.handleBoardClick(parseCoordinate('C14'));
    expect(study.selectLesson('thickness-and-trade')).toBe(true);
    expect(study.lesson.value.id).toBe('thickness-and-trade');
    expect(study.step.value).toBe(0);
    expect(study.revealed.value).toBe(false);
    expect(study.prediction.value).toBeNull();
    expect(study.trial.value).toBeNull();
  });
});

describe('状态隔离：研习会话绝不污染原试摆与规则对局会话', () => {
  it('并行运行 useGameSession / useRuleGame / useStudySession 互不影响', () => {
    const scope = effectScope();
    scopes.push(scope);

    const bundle = scope.run(() => ({
      game: useGameSession(),
      rule: useRuleGame(),
      study: useStudySession(),
    }));
    expect(bundle).toBeDefined();
    const { game, rule, study } = bundle!;

    // 原试摆与规则对局先走几手
    game.setMode('alternate');
    game.place(parseCoordinate('D4'));
    game.place(parseCoordinate('Q16'));
    rule.place(parseCoordinate('K10'));

    const gameBoardSnapshot = [...game.board.value];
    const gameHistorySnapshot = [...game.history.value];
    const ruleBoardSnapshot = [...rule.board.value];
    const ruleActionCount = rule.actionCount.value;

    // 研习会话进行换例、跳转、预测、揭示、试下、开启势力与手数
    study.selectLesson('connection-and-cut');
    study.jumpToCheckpoint('connection-cp-2');
    study.handleBoardClick(parseCoordinate('F16'));
    study.revealCheckpoint();
    study.handleBoardClick(parseCoordinate('K10'));
    study.setDisplayMode('full');
    study.toggleNumbers();

    // 原试摆会话与规则对局会话完全保持原样
    expect([...game.board.value]).toEqual(gameBoardSnapshot);
    expect([...game.history.value]).toEqual(gameHistorySnapshot);
    expect(game.mode.value).toBe('alternate');
    expect(game.displayMode.value).toBe('full');

    expect([...rule.board.value]).toEqual(ruleBoardSnapshot);
    expect(rule.actionCount.value).toBe(ruleActionCount);
  });
});
