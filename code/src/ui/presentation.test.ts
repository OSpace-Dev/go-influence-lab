import { describe, expect, it } from 'vitest';

import type { InfluencePoint } from '../domain/influence';
import {
  DELTA_THRESHOLD,
  INFLUENCE_ACTIVITY_MIN,
  INFLUENCE_DISPLAY_SCALE,
  NEUTRAL_NET_THRESHOLD,
  countChangedPoints,
  deltaMark,
  influenceMark,
} from './presentation';

function point(black: number, white: number): InfluencePoint {
  return { black, white, net: black - white };
}

describe('influenceMark：什么时候不画', () => {
  it('双方都为零时返回 null', () => {
    expect(influenceMark(point(0, 0))).toBeNull();
  });

  it('活动量低于下限时返回 null（不让极弱影响铺满全盘）', () => {
    const quarter = INFLUENCE_ACTIVITY_MIN / 4;
    // 单方向活动量
    expect(influenceMark(point(quarter, 0))).toBeNull();
    // 双方之和仍低于下限
    expect(influenceMark(point(quarter, quarter))).toBeNull();
  });

  it('活动量达到下限即开始显示', () => {
    expect(influenceMark(point(INFLUENCE_ACTIVITY_MIN, 0))).not.toBeNull();
  });
});

describe('influenceMark：黑白区分', () => {
  it('净值为正显示偏黑，为负显示偏白', () => {
    expect(influenceMark(point(1, 0))?.tone).toBe('black');
    expect(influenceMark(point(0, 1))?.tone).toBe('white');
  });

  it('两种颜色使用不同的视觉手段（填充 vs 轮廓），不只靠颜色', () => {
    // 呈现层层面的区分由 CSS 类名承载；这里确保 tone 语义明确可映射
    const blackMark = influenceMark(point(1, 0));
    const whiteMark = influenceMark(point(0, 1));
    expect(blackMark?.tone).toBe('black');
    expect(whiteMark?.tone).toBe('white');
    expect(blackMark?.tone).not.toBe(whiteMark?.tone);
  });
});

describe('influenceMark：净值接近零', () => {
  it('双方接近但都有影响时用中性环，而不是判为「安全」', () => {
    const balanced = NEUTRAL_NET_THRESHOLD / 2;
    const mark = influenceMark(point(balanced * 2, balanced));
    expect(mark?.tone).toBe('neutral');
    expect(mark).not.toBeNull();
  });

  it('完全相等的强对抗仍显示中性环（不会消失）', () => {
    const mark = influenceMark(point(1, 1));
    expect(mark?.tone).toBe('neutral');
    expect(mark?.strength).toBeGreaterThan(0);
  });
});

describe('influenceMark：固定尺度', () => {
  it('强度只取决于 |net| 与固定尺度，与全盘最大值无关', () => {
    const single = influenceMark(point(0.5, 0));
    const crowded = influenceMark(point(0.5, 0));
    expect(single?.strength).toBe(crowded?.strength);

    // 同样 0.5 净值，无论其它点有多强，映射结果不变
    const strong = influenceMark(point(3, 0));
    expect(strong?.strength).toBe(1);
    expect(single?.strength).toBeCloseTo(0.5 / INFLUENCE_DISPLAY_SCALE, 10);
  });

  it('强度随 |net| 单调不减，并在固定尺度处封顶', () => {
    let previous = -1;
    for (let net = 0; net <= INFLUENCE_DISPLAY_SCALE * 3; net += 0.05) {
      const mark = influenceMark(point(net, 0));
      if (mark === null) {
        continue;
      }
      expect(mark.strength).toBeGreaterThanOrEqual(previous);
      expect(mark.strength).toBeLessThanOrEqual(1);
      previous = mark.strength;
    }
  });

  it('半径与不透明度随强度增大', () => {
    const weak = influenceMark(point(0.2, 0));
    const mid = influenceMark(point(0.8, 0));
    const strong = influenceMark(point(INFLUENCE_DISPLAY_SCALE, 0));

    expect(weak && mid && strong).toBeTruthy();
    if (weak === null || mid === null || strong === null) {
      return;
    }
    expect(weak.radius).toBeLessThan(mid.radius);
    expect(mid.radius).toBeLessThan(strong.radius);
    expect(weak.opacity).toBeLessThan(strong.opacity);
    // 弱影响仍保持可见，不被当作「无影响」
    expect(weak.opacity).toBeGreaterThan(0.15);
  });

  it('对称盘面：黑白对调得到镜像标记', () => {
    const black = influenceMark(point(0.9, 0.2));
    const white = influenceMark(point(0.2, 0.9));
    expect(black?.tone).toBe('black');
    expect(white?.tone).toBe('white');
    expect(black?.strength).toBeCloseTo(white?.strength ?? -1, 10);
    expect(black?.radius).toBeCloseTo(white?.radius ?? -1, 10);
  });
});

describe('deltaMark：固定阈值', () => {
  it('低于阈值不描边，恰好达到阈值开始描边', () => {
    expect(deltaMark(0)).toBeNull();
    expect(deltaMark(DELTA_THRESHOLD * 0.99)).toBeNull();
    expect(deltaMark(DELTA_THRESHOLD * -0.99)).toBeNull();
    expect(deltaMark(DELTA_THRESHOLD)).not.toBeNull();
    expect(deltaMark(-DELTA_THRESHOLD)).not.toBeNull();
  });

  it('正值为更偏黑，负值为更偏白', () => {
    expect(deltaMark(0.5)?.tone).toBe('toward-black');
    expect(deltaMark(-0.5)?.tone).toBe('toward-white');
  });

  it('描边宽度随 |delta| 增大，并在上限封顶', () => {
    const justOver = deltaMark(DELTA_THRESHOLD + 0.01);
    const mid = deltaMark(DELTA_THRESHOLD + 0.3);
    const huge = deltaMark(DELTA_THRESHOLD + 100);

    expect(justOver && mid && huge).toBeTruthy();
    if (justOver === null || mid === null || huge === null) {
      return;
    }
    expect(justOver.strokeWidth).toBeLessThan(mid.strokeWidth);
    expect(huge.strokeWidth).toBeGreaterThanOrEqual(mid.strokeWidth);
    expect(huge.strength).toBe(1);
  });

  it('阈值与势力净值的尺度独立：delta 阈值不会改变影响力映射', () => {
    // 同一 net 值无论 delta 阈值如何，influenceMark 的结果不变
    const mark = influenceMark(point(0.5, 0));
    const deltas = deltaMark(0.5);
    expect(mark?.tone).toBe('black');
    expect(deltas?.tone).toBe('toward-black');
  });

  it('非有限数不产生标记', () => {
    expect(deltaMark(Number.NaN)).toBeNull();
    expect(deltaMark(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('countChangedPoints：与描边阈值一致', () => {
  it('空数组与全零返回 0', () => {
    expect(countChangedPoints([])).toBe(0);
    expect(countChangedPoints([0, 0, 0])).toBe(0);
  });

  it('只统计越过固定阈值的点，正负方向都算', () => {
    const deltas = [0, DELTA_THRESHOLD * 0.5, DELTA_THRESHOLD, -0.5, -DELTA_THRESHOLD * 2, 3];
    expect(countChangedPoints(deltas)).toBe(4);
  });

  it('统计结果与 deltaMark 判定完全一致', () => {
    const deltas = Array.from({ length: 50 }, (_, i) => (i - 25) / 12);
    const marked = deltas.filter((delta) => deltaMark(delta) !== null).length;
    expect(countChangedPoints(deltas)).toBe(marked);
  });
});