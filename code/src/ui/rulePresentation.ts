/**
 * 规则对局的**呈现映射**：把领域里的失败原因、行动、数子结果翻译成中文文案。
 *
 * 关键约束：
 * - 失败原因必须直观：占点、自杀、简单劫分别说清，不合并成「无法落子」。
 * - 终局胜负只有在玩家**确认计分**后才可以作为结论展示；未确认时本模块
 *   不提供胜负文案，调用方也不应自行拼一个。
 * - 数子采用中国规则（活子 + 单色边界空点），白方贴目由调用方固定传入。
 */

import { formatCoordinate } from '../domain/board';
import type { RuleAction } from '../domain/rules';
import { calculateAreaScore } from '../domain/scoring';
import type { Color } from '../domain/board';

/** 规则对局固定贴目：白贴 7.5 点（首版不可调，界面需标注）。 */
export { DEFAULT_KOMI as RULE_KOMI } from '../domain/scoring';

/** 对局阶段：进行中 / 连续两次停着待确认 / 已确认计分。 */
export type RulePhase = 'playing' | 'finished' | 'confirmed';

/** 落子被拒的原因，与 `playRuleAction` 的失败原因一致。 */
export type RuleFailureReason = 'invalid' | 'occupied' | 'suicide' | 'ko' | 'finished';

/** 数子结果类型（来自领域函数，避免在界面层重复声明形状）。 */
export type AreaScore = ReturnType<typeof calculateAreaScore>;

const COLOR_TEXT: Readonly<Record<Color, string>> = Object.freeze({
  black: '黑',
  white: '白',
});

/** 把 index 安全地格式化为坐标；非法序号退化成可读的原始值。 */
function coordinateText(index: number): string {
  try {
    return formatCoordinate(index);
  } catch {
    return `序号 ${String(index)}`;
  }
}

/**
 * 失败原因的完整提示（带坐标）。
 *
 * 规则说明写在文案里，避免用户只看到「禁入」却不知道能怎么走。
 */
export function failureMessage(
  reason: RuleFailureReason,
  index: number | null = null,
): string {
  switch (reason) {
    case 'invalid':
      return index === null
        ? '这不是有效的一手。'
        : `${coordinateText(index)} 不是有效交叉点。`;
    case 'occupied':
      return `${coordinateText(index ?? 0)} 已有棋子，不能覆盖。`;
    case 'suicide':
      return `禁入：在 ${coordinateText(index ?? 0)} 落子会让整块棋无气（自杀）。`;
    case 'ko':
      return `禁入：简单劫，${coordinateText(index ?? 0)} 不能立即回提，请先在别处落子。`;
    case 'finished':
      return '已进入数子：连续两次停着后不能再落子。可撤销或进入计分。';
  }
}

/** 一步行动的简短标签，用于「最近一步」「撤销了什么」。 */
export function actionLabel(action: RuleAction | null): string {
  if (action === null) {
    return '尚未行动';
  }
  const color = COLOR_TEXT[action.color];
  return action.index === null
    ? `${color}方停一手`
    : `${coordinateText(action.index)} ${color}子`;
}

/** 轮到谁（短语形式）。 */
export function turnText(color: Color): string {
  return `轮到${COLOR_TEXT[color]}`;
}

/** 规则对局单行读数所需的原始数值，全部由调用方从会话读取。 */
export type RuleStatsInput = Readonly<{
  actionCount: number;
  lastAction: RuleAction | null;
  captures: Readonly<Record<Color, number>>;
  consecutivePasses: number;
}>;

/**
 * 规则对局的紧凑读数：手数（含停着）、最近一步、提子、连续停着合成一行，
 * 省掉侧栏的多行表格。已标死子数由数子面板负责，不在这里重复。
 */
export function ruleStatsText(input: RuleStatsInput): string {
  return [
    `${input.actionCount} 手（含停着）`,
    `最近 ${actionLabel(input.lastAction)}`,
    `提子 黑 ${input.captures.black} / 白 ${input.captures.white}`,
    `连续停着 ${input.consecutivePasses}`,
  ].join(' · ');
}

/** 计分值显示：整数不带小数点，半目保留一位。 */
export function formatPoints(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * 已确认后的胜负文案。**调用方必须保证已确认**，未确认时不要展示结论。
 */
export function verdictText(score: AreaScore): string {
  if (score.winner === null) {
    return `和棋（${formatPoints(score.black.total)} 比 ${formatPoints(score.white.total)}）`;
  }
  const winner = COLOR_TEXT[score.winner];
  return `${winner}胜 ${formatPoints(score.margin)} 点`;
}