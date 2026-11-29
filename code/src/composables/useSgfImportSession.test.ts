import { describe, expect, it } from 'vitest';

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

describe('useSgfImportSession：显示开关独立于棋谱数据', () => {
  it('导入默认全盘势力，与内置棋例默认隐藏区分开', async () => {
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