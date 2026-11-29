import { describe, expect, it } from 'vitest';

import { formatCoordinate } from './board';
import {
  STUDY_LESSONS,
  STUDY_LESSON_DEFINITIONS,
  compileStudyLesson,
  getCheckpointDemoMove,
  parseCoordinate,
  type StudyLessonDefinition,
} from './study';

describe('parseCoordinate', () => {
  it('正确解析四角与星位坐标（跳过 I 列）', () => {
    expect(parseCoordinate('A19')).toBe(0);
    expect(parseCoordinate('T19')).toBe(18);
    expect(parseCoordinate('A1')).toBe(342);
    expect(parseCoordinate('T1')).toBe(360);
    expect(parseCoordinate('K10')).toBe(9 * 19 + 9);
    expect(formatCoordinate(parseCoordinate('Q16'))).toBe('Q16');
  });

  it('拒绝非法坐标与字母 I', () => {
    expect(() => parseCoordinate('I10')).toThrow(RangeError);
    expect(() => parseCoordinate('U10')).toThrow(RangeError);
    expect(() => parseCoordinate('A20')).toThrow(RangeError);
    expect(() => parseCoordinate('A0')).toThrow(RangeError);
  });
});

describe('内置原创研习棋例校验', () => {
  it('内置 3 个 19 路原创棋例，覆盖布局方向、连接/断点、厚薄/取舍三大主题', () => {
    expect(STUDY_LESSONS).toHaveLength(3);
    expect(STUDY_LESSONS.map((item) => item.theme)).toEqual([
      'direction',
      'connection',
      'thickness',
    ]);
    for (const lesson of STUDY_LESSONS) {
      expect(lesson.sourceLabel).toContain('原创');
      expect(lesson.moves.length).toBeGreaterThanOrEqual(8);
      expect(lesson.snapshots).toHaveLength(lesson.moves.length + 1);
      expect(lesson.checkpoints.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('全部着法经既有规则引擎编译合法，且每步快照不可变', () => {
    for (const definition of STUDY_LESSON_DEFINITIONS) {
      const compiled = compileStudyLesson(definition);
      expect(Object.isFrozen(compiled)).toBe(true);
      expect(Object.isFrozen(compiled.snapshots)).toBe(true);
      expect(compiled.snapshots[0]?.actionCount).toBe(0);
      expect(compiled.snapshots[compiled.moves.length]?.actionCount).toBe(compiled.moves.length);
    }
  });

  it('至少一个棋例包含真实合法提子（棋子从盘面消失、手数清空、提子计数递增）', () => {
    const captureLessons = STUDY_LESSONS.filter((lesson) => lesson.totalCaptures > 0);
    expect(captureLessons.length).toBeGreaterThanOrEqual(1);

    const connectionLesson = STUDY_LESSONS.find((lesson) => lesson.id === 'connection-and-cut');
    expect(connectionLesson).toBeDefined();
    expect(connectionLesson!.totalCaptures).toBe(1);

    // 第 9 手黑 F16 提掉第 4 手白 E16
    const beforeCapture = connectionLesson!.snapshots[8]!;
    const afterCapture = connectionLesson!.snapshots[9]!;
    const e16 = parseCoordinate('E16');
    const f16 = parseCoordinate('F16');

    expect(beforeCapture.board[e16]).toBe('white');
    expect(beforeCapture.numbers[e16]).toBe(4);
    expect(afterCapture.board[e16]).toBeNull();
    expect(afterCapture.numbers[e16]).toBeNull();
    expect(afterCapture.board[f16]).toBe('black');
    expect(afterCapture.numbers[f16]).toBe(9);
    expect(afterCapture.captures).toEqual({ black: 1, white: 0 });
  });

  it('研习点提问与线索不泄露示范着坐标，讲解包含棋形与棋势两项原创说明', () => {
    for (const lesson of STUDY_LESSONS) {
      for (const checkpoint of lesson.checkpoints) {
        const demo = getCheckpointDemoMove(lesson, checkpoint);
        expect(checkpoint.title).not.toContain(demo.coordinate);
        expect(checkpoint.question).not.toContain(demo.coordinate);
        expect(checkpoint.observationCue).not.toContain(demo.coordinate);
        expect(checkpoint.explanation.shape.trim().length).toBeGreaterThan(10);
        expect(checkpoint.explanation.influence.trim().length).toBeGreaterThan(10);
        expect(checkpoint.explanation.caveat.trim().length).toBeGreaterThan(10);
      }
    }
  });

  it('包含非法着法（如重复占点）的棋例定义会在编译期直接抛出异常', () => {
    const invalidLesson: StudyLessonDefinition = {
      ...STUDY_LESSON_DEFINITIONS[0]!,
      id: 'invalid-duplicate',
      moveCoordinates: ['D4', 'D4'],
      checkpoints: [],
    };
    expect(() => compileStudyLesson(invalidLesson)).toThrow(/不合法/);
  });
});
