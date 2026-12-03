/**
 * 人机对局四档棋力元数据与可用性规则（纯函数，无 Vue 依赖）。
 *
 * 约定：
 * - 四档固定顺序：入门（beginner）、练习（practice）、进阶（advanced）、挑战（challenge）。
 * - 不使用旧版速度档（fast/standard）或实际认证级位/段位称呼。
 * - `beginner` / `practice` / `advanced` 依赖 Human 模型（`humanReady === true`）；
 *   `challenge` 使用标准主引擎（只要 `ready === true` 即可用）。
 * - 默认档位：Human 可用时为「练习」（practice），否则为「挑战」（challenge）。
 */

import type { AiLevel } from '../api/katagoClient';

export interface AiLevelOption {
  readonly value: AiLevel;
  readonly label: string;
  readonly description: string;
  readonly requiresHuman: boolean;
}

export const AI_LEVEL_OPTIONS: readonly AiLevelOption[] = Object.freeze([
  {
    value: 'beginner',
    label: '入门',
    description: '轻松陪练，着法温和，适合熟悉布局与基本规则。',
    requiresHuman: true,
  },
  {
    value: 'practice',
    label: '练习',
    description: '贴近常见实战节奏，适合日常对弈与思路练习。',
    requiresHuman: true,
  },
  {
    value: 'advanced',
    label: '进阶',
    description: '攻防更紧凑、抓错更敏锐，适合提升中盘计算。',
    requiresHuman: true,
  },
  {
    value: 'challenge',
    label: '挑战',
    description: '完整引擎实力，全力应对，适合高强度切磋。',
    requiresHuman: false,
  },
]);

export function getAiLevelOption(level: AiLevel): AiLevelOption {
  return AI_LEVEL_OPTIONS.find((item) => item.value === level) ?? AI_LEVEL_OPTIONS[3]!;
}

export function isHumanLevel(level: AiLevel): boolean {
  return getAiLevelOption(level).requiresHuman;
}

export function isAiLevelAvailable(level: AiLevel, humanReady: boolean): boolean {
  return !isHumanLevel(level) || humanReady;
}

export function defaultAiLevel(humanReady: boolean): AiLevel {
  return humanReady ? 'practice' : 'challenge';
}
