import { describe, expect, it } from 'vitest';

import { BOARD_SIZE } from '../domain/board';
import { useSgfImportSession, type SgfFileInput } from './useSgfImportSession';

/** 构造一个只实现最小接口的「本地文件」，避免依赖真实 File/Blob。 */
function makeFile(name: string, text: string): SgfFileInput {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    arrayBuffer: async () => bytes.buffer.slice(0, bytes.byteLength) as ArrayBuffer,
  };
}

function makeBrokenFile(name: string): SgfFileInput {
  return {
    name,
    arrayBuffer: async () => {
      throw new Error('磁盘读取错误');
    },
  };
}

const SIMPLE = '(;SZ[19]PB[甲]PW[乙];B[pd];W[dp];B[qp])';
const OTHER = '(;SZ[19]PB[丙]PW[丁];B[dd];W[pp])';

/** 测试用坐标换算：列字母跳过 I，行号从下往上数（19 在上）。 */
const COLUMNS = 'ABCDEFGHJKLMNOPQRST';

function indexOf(coordinate: string): number {
  const column = COLUMNS.indexOf(coordinate[0]!.toUpperCase());
  const row = Number(coordinate.slice(1));
  return (BOARD_SIZE - row) * BOARD_SIZE + column;
}


describe('useSgfImportSession：导入与回放', () => {
  it('初始为空：record 为 null，盘面为空盘', async () => {
    const session = useSgfImportSession();
    expect(session.record.value).toBeNull();
    expect(session.totalMoves.value).toBe(0);
    expect(session.board.value.every((cell) => cell === null)).toBe(true);
    expect(session.canStepBack.value).toBe(false);
    expect(session.canStepForward.value).toBe(false);
  });

  it('导入成功后从第 0 手开始，可逐手进退到终局', async () => {
    const session = useSgfImportSession();
    expect(await session.loadFile(makeFile('a.sgf', SIMPLE))).toBe(true);

    expect(session.fileName.value).toBe('a.sgf');
    expect(session.error.value).toBeNull();
    expect(session.totalMoves.value).toBe(3);
    expect(session.step.value).toBe(0);

    session.stepForward();
    expect(session.step.value).toBe(1);
    expect(session.lastMove.value).not.toBeNull();
    // 第一手 Q16 上有黑子
    expect(session.board.value.filter((c) => c === 'black')).toHaveLength(1);

    session.goToStep(99);
    expect(session.step.value).toBe(3);
    expect(session.canStepForward.value).toBe(false);
    expect(session.stepForward()).toBeUndefined();
    expect(session.step.value).toBe(3);

    session.stepBack();
    expect(session.step.value).toBe(2);
    session.goToStep(-5);
    expect(session.step.value).toBe(0);
    expect(session.canStepBack.value).toBe(false);
  });

  it('本手批注只在这一手出现，纯文本原样返回', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('c.sgf', '(;SZ[19];B[pd]C[含 <b>标记</b> 的批注];W[dp])'));

    expect(session.currentComment.value).toBeNull();
    session.stepForward();
    expect(session.currentComment.value).toBe('含 <b>标记</b> 的批注');
    session.stepForward();
    expect(session.currentComment.value).toBeNull();
  });

  it('moveDelta 在初局为零，推进后有变化', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('d.sgf', SIMPLE));

    expect(session.moveDelta.value.every((value) => value === 0)).toBe(true);
    session.stepForward();
    expect(session.moveDelta.value.some((value) => value !== 0)).toBe(true);
  });
});

describe('useSgfImportSession：错误与状态隔离', () => {
  it('语法错误不改变既有棋谱与手数', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    session.goToStep(2);

    const beforeBoard = [...session.board.value];
    const beforeStep = session.step.value;
    const beforeRecord = session.record.value;

    const ok = await session.loadFile(makeFile('bad.sgf', '(;SZ[19];B[pd]'));
    expect(ok).toBe(false);
    expect(session.error.value).toContain('SGF 语法错误');

    // 现场完好：同一 record 引用、同一手数、同一盘面
    expect(session.record.value).toBe(beforeRecord);
    expect(session.step.value).toBe(beforeStep);
    expect([...session.board.value]).toEqual(beforeBoard);
    expect(session.fileName.value).toBe('ok.sgf');
  });

  it('非法着法不改变既有棋谱，并说明手数与坐标', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    const beforeRecord = session.record.value;

    const ok = await session.loadFile(makeFile('dup.sgf', '(;SZ[19];B[pd];W[pd])'));
    expect(ok).toBe(false);
    expect(session.error.value).toContain('第 2 手');
    expect(session.record.value).toBe(beforeRecord);
  });

  it('读取文件本身失败时报错且不改状态', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    const beforeRecord = session.record.value;

    expect(await session.loadFile(makeBrokenFile('disk.sgf'))).toBe(false);
    expect(session.error.value).toContain('磁盘读取错误');
    expect(session.record.value).toBe(beforeRecord);
  });

  it('非 19 路棋盘显式拒绝', async () => {
    const session = useSgfImportSession();
    expect(await session.loadFile(makeFile('13.sgf', '(;SZ[13];B[pd])'))).toBe(false);
    expect(session.error.value).toContain('19 路');
    expect(session.record.value).toBeNull();
  });

  it('成功导入会清空上一次的错误', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('bad.sgf', '(;SZ[13];B[pd])'));
    expect(session.error.value).not.toBeNull();

    expect(await session.loadFile(makeFile('good.sgf', OTHER))).toBe(true);
    expect(session.error.value).toBeNull();
    expect(session.totalMoves.value).toBe(2);
  });

  it('clearImport 回到空状态，不影响后续再次导入', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    session.goToStep(3);

    session.clearImport();
    expect(session.record.value).toBeNull();
    expect(session.step.value).toBe(0);
    expect(session.fileName.value).toBeNull();

    expect(await session.loadFile(makeFile('ok2.sgf', OTHER))).toBe(true);
    expect(session.totalMoves.value).toBe(2);
  });

  it('加载中 loading 为 true，结束后复位', async () => {
    const session = useSgfImportSession();
    expect(session.loading.value).toBe(false);
    const pending = session.loadFile(makeFile('ok.sgf', SIMPLE));
    expect(session.loading.value).toBe(true);
    await pending;
    expect(session.loading.value).toBe(false);
  });
});

describe('useSgfImportSession：显示开关独立于棋谱数据', () => {  it('导入默认全盘势力，与内置棋例默认隐藏区分开', async () => {
    const session = useSgfImportSession();
    // 未导入时就是全盘势力，导入后不需要用户找开关。
    expect(session.displayMode.value).toBe('full');

    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    expect(session.displayMode.value).toBe('full');
    expect(session.showNumbers.value).toBe(false);
  });

  it('势力与手数开关只影响展示，不动盘面或手数', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    session.goToStep(2);
    const beforeBoard = [...session.board.value];
    const beforeStep = session.step.value;

    session.setDisplayMode('delta');
    session.toggleNumbers();
    expect(session.displayMode.value).toBe('delta');
    expect(session.showNumbers.value).toBe(true);

    session.setDisplayMode('hidden');
    expect(session.displayMode.value).toBe('hidden');
    expect(session.step.value).toBe(beforeStep);
    expect([...session.board.value]).toEqual(beforeBoard);
  });

  it('clearImport 把势力视图复位回全盘势力', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('ok.sgf', SIMPLE));
    session.setDisplayMode('hidden');
    expect(session.displayMode.value).toBe('hidden');

    session.clearImport();
    expect(session.displayMode.value).toBe('full');
    expect(session.record.value).toBeNull();
  });
});

describe('useSgfImportSession：从第 N 手试下（本地临时变化）', () => {
  it('未导入时不能开始试下，试下视图为 null', () => {
    const session = useSgfImportSession();
    expect(session.canStartTrial.value).toBe(false);
    expect(session.trialActive.value).toBe(false);
    expect(session.trial.value).toBeNull();
    expect(session.startTrial()).toBe(false);
    expect(session.playTrialAt(0)).toEqual({ ok: false, reason: 'not-trial' });
  });

  it('从非零锚点开始：锚点手数/盘面固定，试下逐手累积且不改原记录', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(2);

    const anchorBoard = [...session.board.value];
    const anchorNumbers = [...session.numbers.value];
    const anchorLast = session.lastMove.value;
    const record = session.record.value;

    expect(session.startTrial()).toBe(true);
    expect(session.trialActive.value).toBe(true);
    expect(session.navigationLocked.value).toBe(true);
    expect(session.trial.value?.anchorStep).toBe(2);
    expect(session.trial.value?.anchorCoordinate).toBe('D4');
    expect(session.trial.value?.moves).toHaveLength(0);
    // 未落子时画面就是锚点局面
    expect([...session.board.value]).toEqual(anchorBoard);
    expect(session.displayStepNumber.value).toBe(2);

    // 第 2 手的白 D4 已在盘上 -> 占点被拒且不改盘面
    const occupied = session.playTrialAt(indexOf('D4'));
    expect(occupied).toEqual({ ok: false, reason: 'occupied' });
    expect(session.trial.value?.moves).toHaveLength(0);
    expect([...session.board.value]).toEqual(anchorBoard);

    const first = session.playTrialAt(indexOf('C3'));
    expect(first.ok).toBe(true);
    expect(first.ok && first.move.stepNumber).toBe(3);
    expect(first.ok && first.move.color).toBe('black');
    expect(session.displayStepNumber.value).toBe(3);
    // 锚点及之前的棋子、手数、last move 完全不动
    expect(anchorLast).toEqual({ index: indexOf('D4'), color: 'white' });
    expect(session.numbers.value[indexOf('D4')]).toBe(anchorNumbers[indexOf('D4')]!);
    expect(session.numbers.value[indexOf('Q16')]).toBe(anchorNumbers[indexOf('Q16')]!);
    expect(session.numbers.value[indexOf('C3')]).toBe(3);

    const second = session.playTrialAt(indexOf('C4'));
    expect(second.ok).toBe(true);
    expect(second.ok && second.move.stepNumber).toBe(4);
    expect(second.ok && second.move.color).toBe('white');
    expect(session.trial.value?.moves).toHaveLength(2);
    expect(session.lastMove.value).toEqual({ index: indexOf('C4'), color: 'white' });

    // 原记录完全未被改写
    expect(session.record.value).toBe(record);
    expect(session.step.value).toBe(2);
    expect(session.totalMoves.value).toBe(3);
    expect(record?.snapshots).toHaveLength(4);
  });

  it('撤销一手回到上一帧，可连续撤销到锚点', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(1);
    session.startTrial();

    session.playTrialAt(indexOf('C3'));
    session.playTrialAt(indexOf('C4'));
    expect(session.trial.value?.moves).toHaveLength(2);

    session.undoTrialMove();
    expect(session.trial.value?.moves).toHaveLength(1);
    expect(session.displayStepNumber.value).toBe(2);
    expect(session.board.value[indexOf('C4')]).toBeNull();
    expect(session.board.value[indexOf('C3')]).toBe('white');
    expect(session.lastMove.value).toEqual({ index: indexOf('C3'), color: 'white' });

    session.undoTrialMove();
    expect(session.trial.value?.moves).toHaveLength(0);
    expect(session.displayStepNumber.value).toBe(1);
    expect(session.board.value[indexOf('C3')]).toBeNull();

    // 再撤销是空操作，不抛错
    session.undoTrialMove();
    expect(session.trial.value?.moves).toHaveLength(0);
    expect(session.trialActive.value).toBe(true);
  });

  it('试下按规则提子，并给出这一手提掉的子数', async () => {
    // 白 D4 被黑 C4/E4/D5 围住只剩 D3 一口气，黑 D3 一手提子。
    const capture = '(;SZ[19];B[cp];W[dp];B[ep];W[pp];B[do])';
    const session = useSgfImportSession();
    expect(await session.loadFile(makeFile('cap.sgf', capture))).toBe(true);
    session.goToStep(5);
    session.startTrial();

    // 棋谱已无更多着法：执子方按第 5 手（黑）之后的快照轮次，轮到白。
    expect(session.nextColor.value).toBe('white');

    // 白先在别处落一手，再由黑提子
    expect(session.playTrialAt(indexOf('D16')).ok).toBe(true);
    const outcome = session.playTrialAt(indexOf('D3'));
    expect(outcome.ok).toBe(true);
    expect(outcome.ok && outcome.move.color).toBe('black');
    expect(outcome.ok && outcome.move.capturedCount).toBe(1);
    expect(session.board.value[indexOf('D4')]).toBeNull();
    expect(session.trial.value?.captures.black).toBe(1);
    expect(session.numbers.value[indexOf('D4')]).toBeNull();
  });

  it('非法手（自杀/占点）被拒绝，已有试下不受影响', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(0);
    session.startTrial();

    expect(session.playTrialAt(indexOf('C3')).ok).toBe(true);
    // 占点
    const occupied = session.playTrialAt(indexOf('C3'));
    expect(occupied).toEqual({ ok: false, reason: 'occupied' });
    // 越界
    expect(session.playTrialAt(-1)).toEqual({ ok: false, reason: 'invalid' });
    expect(session.trial.value?.moves).toHaveLength(1);
    expect(session.board.value[indexOf('C3')]).toBe('black');
  });

  it('清空试下仍停在锚点；回到原谱保留原记录', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(2);
    const record = session.record.value;
    const anchorBoard = [...session.board.value];

    session.startTrial();
    session.playTrialAt(indexOf('C3'));
    session.playTrialAt(indexOf('C4'));

    // 清空 = 丢掉全部试下手，锚点保持不变
    session.clearTrial();
    expect(session.trialActive.value).toBe(true);
    expect(session.trial.value?.anchorStep).toBe(2);
    expect(session.trial.value?.moves).toHaveLength(0);
    expect([...session.board.value]).toEqual(anchorBoard);
    expect(session.displayStepNumber.value).toBe(2);

    // 清空后试下仍从同一锚点起算
    const again = session.playTrialAt(indexOf('C3'));
    expect(again.ok && again.move.stepNumber).toBe(3);

    session.returnToRecord();
    expect(session.trialActive.value).toBe(false);
    expect(session.trial.value).toBeNull();
    expect(session.navigationLocked.value).toBe(false);
    expect(session.step.value).toBe(2);
    expect(session.record.value).toBe(record);
    expect([...session.board.value]).toEqual(anchorBoard);
  });

  it('试下期间主线导航会先丢弃分支（界面另停用导航按钮）', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(1);
    session.startTrial();
    session.playTrialAt(indexOf('C3'));

    session.stepForward();
    expect(session.trialActive.value).toBe(false);
    expect(session.step.value).toBe(2);
    expect(session.board.value[indexOf('C3')]).toBeNull();
  });

  it('试下使用自身那一帧的手数/势力/last move，不混入原谱批注', async () => {
    const session = useSgfImportSession();
    await session.loadFile(
      makeFile('cmt.sgf', '(;SZ[19];B[pd]C[黑的批注];W[dp]C[白的批注])'),
    );
    session.goToStep(1);
    expect(session.currentComment.value).toBe('黑的批注');

    session.startTrial();
    // 试下期间不展示「本手批注」，锚点批注单独留在 trial.anchorComment
    expect(session.currentComment.value).toBeNull();
    expect(session.trial.value?.anchorComment).toBe('黑的批注');

    // 这一帧的势力来自试下后的盘面（试下前后整盘势力快照不同）
    const beforeInfluence = session.influence.value.map((point) => point.net);
    session.playTrialAt(indexOf('Q4'));
    expect(session.influence.value.map((point) => point.net)).not.toEqual(beforeInfluence);
    expect(session.lastMove.value).toEqual({ index: indexOf('Q4'), color: 'white' });
    expect(session.displayStepNumber.value).toBe(2);
    // 原谱批注依然不被套用到试下这一手
    expect(session.currentComment.value).toBeNull();
  });

  it('导入失败保留当前试下分支；换谱成功则清理分支', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.goToStep(2);
    session.startTrial();
    session.playTrialAt(indexOf('C3'));
    const beforeBoard = [...session.board.value];

    expect(await session.loadFile(makeFile('bad.sgf', '(;SZ[19];B[pd]'))).toBe(false);
    expect(session.error.value).not.toBeNull();
    // 现场（含试下分支）完整保留
    expect(session.trialActive.value).toBe(true);
    expect(session.trial.value?.moves).toHaveLength(1);
    expect(session.step.value).toBe(2);
    expect([...session.board.value]).toEqual(beforeBoard);

    // 成功换谱：分支与手数一起重置
    expect(await session.loadFile(makeFile('other.sgf', OTHER))).toBe(true);
    expect(session.trialActive.value).toBe(false);
    expect(session.trial.value).toBeNull();
    expect(session.step.value).toBe(0);
    expect(session.totalMoves.value).toBe(2);
  });

  it('clearImport 退出导入时清理试下分支', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));
    session.startTrial();
    session.playTrialAt(indexOf('C3'));

    session.clearImport();
    expect(session.trialActive.value).toBe(false);
    expect(session.trial.value).toBeNull();
    expect(session.displayStepNumber.value).toBe(0);
  });

  it('开局（第 0 手）与终局也允许试下', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));

    // 开局：锚点为 0，锚点坐标为空
    session.goToStep(0);
    session.startTrial();
    expect(session.trial.value?.anchorStep).toBe(0);
    expect(session.trial.value?.anchorCoordinate).toBeNull();
    expect(session.trial.value?.anchorColor).toBeNull();
    // 第 1 手棋谱声明黑，执子方取声明颜色
    const opening = session.playTrialAt(indexOf('Q16'));
    expect(opening.ok && opening.move.color).toBe('black');

    // 终局：锚点为最后一手；棋谱无更多着法，按快照轮次交替（第 3 手黑，轮到白）
    session.goToStep(3);
    session.startTrial();
    expect(session.trial.value?.anchorStep).toBe(3);
    expect(session.nextColor.value).toBe('white');
    const ending = session.playTrialAt(indexOf('D16'));
    expect(ending.ok && ending.move.color).toBe('white');
    expect(session.totalMoves.value).toBe(3);
  });

  it('棋谱声明颜色与快照轮次不一致时，优先用棋谱声明颜色', async () => {
    // 第 2 手声明为黑（与本快照轮次的白不一致），导入按棋谱回放并给出警告。
    const session = useSgfImportSession();
    const ok = await session.loadFile(makeFile('odd.sgf', '(;SZ[19];B[pd];B[dp])'));
    expect(ok).toBe(true);
    expect(session.record.value?.warnings.some((w) => w.includes('轮次不符'))).toBe(true);

    // 锚点 1 之后，棋谱第 2 手声明的是黑
    session.goToStep(1);
    expect(session.nextColor.value).toBe('white');
    session.startTrial();
    expect(session.nextColor.value).toBe('black');
    const outcome = session.playTrialAt(indexOf('Q4'));
    expect(outcome.ok && outcome.move.color).toBe('black');
  });

  it('只有试下第一手沿用棋谱声明颜色，之后分支严格黑白交替', async () => {
    // 原谱第 1、2、3 手全部声明为黑（轮次不符的坏棋谱）。
    const session = useSgfImportSession();
    expect(await session.loadFile(makeFile('bb.sgf', '(;SZ[19];B[pd];B[dp];B[qp])'))).toBe(true);

    session.goToStep(1);
    session.startTrial();

    // 第一手：沿用棋谱第 2 手声明的黑
    expect(session.nextColor.value).toBe('black');
    const first = session.playTrialAt(indexOf('C3'));
    expect(first.ok && first.move.color).toBe('black');

    // 第二手：分支自己交替为白（不借原谱第 3 手声明的黑）
    expect(session.nextColor.value).toBe('white');
    const second = session.playTrialAt(indexOf('C4'));
    expect(second.ok && second.move.color).toBe('white');

    // 第三手：回到黑，依旧不看原谱（原谱已无第 4 手）
    expect(session.nextColor.value).toBe('black');
    const third = session.playTrialAt(indexOf('C5'));
    expect(third.ok && third.move.color).toBe('black');

    expect(session.trial.value?.moves.map((move) => move.color)).toEqual([
      'black',
      'white',
      'black',
    ]);
    expect(session.trial.value?.moves.map((move) => move.stepNumber)).toEqual([2, 3, 4]);
    // 原谱一字未改
    expect(session.step.value).toBe(1);
    expect(session.totalMoves.value).toBe(3);
  });

  it('试下持续保存当前锚点：多次试下/撤销后仍能回到同一手原谱', async () => {
    const session = useSgfImportSession();
    await session.loadFile(makeFile('known.sgf', SIMPLE));

    session.goToStep(2);
    session.startTrial();
    session.playTrialAt(indexOf('C3'));
    session.playTrialAt(indexOf('C4'));
    session.undoTrialMove();

    // 锚点始终是 2，不随试下手数或撤销漂移
    expect(session.trial.value?.anchorStep).toBe(2);
    expect(session.trial.value?.anchorCoordinate).toBe('D4');
    expect(session.step.value).toBe(2);
    expect(session.displayStepNumber.value).toBe(3);

    session.returnToRecord();
    expect(session.step.value).toBe(2);
    expect(session.displayStepNumber.value).toBe(2);

    // 再次试下依旧回到同一锚点
    expect(session.startTrial()).toBe(true);
    expect(session.trial.value?.anchorStep).toBe(2);
    expect(session.trial.value?.moves).toHaveLength(0);
  });
});