/**
 * 试下条与手数读数的**文案映射**：把会话状态翻译成棋盘旁的一行中文读数。
 *
 * 只做「状态 → 文案」，不碰规则：锚点固定、试下手数累积等语义全部由
 * `useSgfImportSession` 决定。集中在这里的原因：
 * - 手数读数有两套写法（原谱 / 试下），必须唯一来源，避免两处口径不一致；
 * - 文案要能被单元测试直接覆盖，不必挂载组件。
 */

import type { Color } from '../domain/board';

/** 手数读数：原谱进度只有这一处展示，试下期间整块交给试下条。 */
export type ProgressLabel = Readonly<{
  head: string;
  tail: string;
}>;

/**
 * 手数读数**只统计原谱**：试下期间主线导航本来就锁定了，原谱手数不变，
 * 所以试下时这一段直接隐藏，手数只由紧贴棋盘的试下条交代，两处不重叠。
 */
export function formatProgressLabel(input: { step: number; total: number }): ProgressLabel {
  return { head: `第 ${input.step} 手`, tail: `/ ${input.total} 手` };
}

/**
 * 手数播报：屏幕阅读器只需要「变了几手」，不必把整条读数念完，
 * 所以文案比视觉读数短，且由同一份状态推导，避免两边口径不一致。
 */
export function formatProgressAnnouncement(input: {
  step: number;
  total: number;
  trialActive: boolean;
  trialMoveCount: number;
}): string {
  if (!input.trialActive) {
    return `第 ${input.step} 手，共 ${input.total} 手`;
  }
  // 每落/撤一手试下都会带着数字变化，屏幕阅读器靠这一句得到反馈。
  return `试下 ${input.trialMoveCount} 手，原谱停在第 ${input.step} 手，共 ${input.total} 手`;
}

/**
 * 锚点读数：`0` 手要写成「开局」，否则容易误读成「还没定位」。
 * 坐标与颜色只在原谱真的有这一手时才写，避免出现「锚点 · 第 N 手 —」的半截文案。
 */
export function formatAnchorLabel(input: {
  anchorStep: number;
  anchorColor: Color | null;
  anchorCoordinate: string | null;
}): string {
  if (input.anchorStep === 0) {
    return '锚点 · 开局';
  }
  if (input.anchorCoordinate === null || input.anchorColor === null) {
    return `锚点 · 第 ${input.anchorStep} 手`;
  }
  const side = input.anchorColor === 'white' ? '白' : '黑';
  return `锚点 · 第 ${input.anchorStep} 手 ${side}${input.anchorCoordinate}`;
}

/** 轮次读数：紧贴棋盘，用最短的两个字交代该谁下。 */
export function formatTurnLabel(nextColor: Color): string {
  return nextColor === 'black' ? '轮到黑' : '轮到白';
}

/**
 * 进入试下的屏幕阅读器播报。
 *
 * 刻意**只依赖 active + 锚点信息**：一旦掺入 `nextColor` 或试下手数，
 * live region 就会在每落一手 / 每换一轮时重新播报同一句状态，
 * 把真正变化的手数播报（棋盘上方）盖掉。
 */
export function formatTrialEnterAnnouncement(input: {
  active: boolean;
  anchorStep: number;
  anchorColor: Color | null;
  anchorCoordinate: string | null;
}): string {
  if (!input.active) {
    return '';
  }
  const anchor = formatAnchorLabel({
    anchorStep: input.anchorStep,
    anchorColor: input.anchorColor,
    anchorCoordinate: input.anchorCoordinate,
  });
  return `已进入试下：${anchor}，原谱不改；返回原谱会丢弃全部试下变化。`;
}
