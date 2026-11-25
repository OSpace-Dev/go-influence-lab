import { describe, expect, it } from 'vitest';

import { BOARD_FIT_MAX, BOARD_FIT_PLACEHOLDER, fitBoardSize } from './boardSize';

describe('默认适配（100%）', () => {
  it('分数像素容器向下取整，不超过可用宽度', () => {
    // 首轮试用反馈里复现的容器宽度，四舍五入会得到 542 并产生横条。
    const width = 541.578125;
    const size = fitBoardSize(width, 700, 1);

    expect(size).toBe(541);
    expect(size).toBeLessThanOrEqual(width);
  });

  it('高度受限时按高度取正方形，且不超过可用高度', () => {
    const height = 612.4;
    const size = fitBoardSize(900, height, 1);

    expect(size).toBe(612);
    expect(size).toBeLessThanOrEqual(height);
  });

  it('宽高都不会被超出：任意分数尺寸下都完整放得下', () => {
    for (const [width, height] of [
      [541.578125, 700.9],
      [733.33, 611.99],
      [400.5, 400.5],
      [960, 1080],
    ] as const) {
      const size = fitBoardSize(width, height, 1);
      expect(size).toBeLessThanOrEqual(Math.min(width, height));
      expect(Number.isInteger(size)).toBe(true);
    }
  });

  it('不按高度限制（自然滚动）时只按宽度适配', () => {
    const width = 343.5;
    const size = fitBoardSize(width, null, 1);

    expect(size).toBe(343);
    expect(size).toBeLessThanOrEqual(width);
  });

  it('容器小于旧下限时继续缩小，不制造溢出', () => {
    expect(fitBoardSize(120, 120, 1)).toBe(120);
    expect(fitBoardSize(239.5, null, 1)).toBe(239);
  });

  it('过大容器被上限封顶', () => {
    expect(fitBoardSize(2000, 2000, 1)).toBe(BOARD_FIT_MAX);
  });

  it('首帧没有尺寸时使用占位边长', () => {
    expect(fitBoardSize(0, 0, 1)).toBe(BOARD_FIT_PLACEHOLDER);
  });
});

describe('放大', () => {
  it('放大后按倍率缩放并向下取整', () => {
    expect(fitBoardSize(541.578125, null, 1.2)).toBe(649);
    expect(fitBoardSize(600, 600, 2)).toBe(1200);
  });

  it('倍率异常时按 100% 处理', () => {
    expect(fitBoardSize(541.578125, 600, Number.NaN)).toBe(541);
    expect(fitBoardSize(541.578125, 600, 0)).toBe(541);
  });
});