/**
 * 主界面导航语义：入口 → 目标层（纯函数，不持有任何状态）。
 *
 * 为什么要单独放一层：
 * - 主界面、主工作区顶栏、研习与人机顶栏都能进出这四层，去向规则若散落在
 *   `App.vue` 的模板事件里，就只有手点才能验证；
 * - 这里只描述「点了哪个入口该去哪一层、回主界面时焦点交给谁」，
 *   具体会话与盘面仍由 `App.vue` 及各工作区自行保留，本模块不建立也不清理任何会话。
 */

import type { WorkspaceMode } from '../components/WorkspaceHeader.vue';

/** 主界面四个入口的标识。 */
export type HomeEntryId = 'trial' | 'duel' | 'study' | 'ai';

/** 试摆的子模式：自由摆子 / 黑白轮流。 */
export type TrialMode = Exclude<WorkspaceMode, 'rule'>;

/**
 * 选中入口后的落点：
 * - `workspace`：主工作区，并指明要落到哪个模式；
 * - `study` / `ai`：两个独立工作区。
 */
export type HomeDestination =
  | Readonly<{ layer: 'workspace'; mode: WorkspaceMode }>
  | Readonly<{ layer: 'study' }>
  | Readonly<{ layer: 'ai' }>;

/**
 * 入口到落点的映射。
 *
 * - 「试摆」回到上次用过的摆子方式（`lastTrialMode`），盘面由会话原样保留：
 *   用户上次停在黑白轮流，就不该被重置成自由摆子。
 * - 「双人对局」固定落到规则对局：两者共用同一块盘面与侧栏，若沿用进入前的模式，
 *   点「双人对局」却看到自由摆子的控制面板，入口名称就失去意义。被切走的那个会话
 *   局面并不会被改动，重新选它的入口即可回到原样。
 */
export function resolveHomeEntry(entry: HomeEntryId, lastTrialMode: TrialMode): HomeDestination {
  switch (entry) {
    case 'trial':
      return { layer: 'workspace', mode: lastTrialMode };
    case 'duel':
      return { layer: 'workspace', mode: 'rule' };
    case 'study':
      return { layer: 'study' };
    case 'ai':
      return { layer: 'ai' };
  }
}

/**
 * 从主工作区返回主界面时，焦点应落回哪个入口。
 *
 * 规则对局来自「双人对局」；自由摆子与黑白轮流都来自「试摆」。
 */
export function homeEntryForMode(mode: WorkspaceMode): HomeEntryId {
  return mode === 'rule' ? 'duel' : 'trial';
}
