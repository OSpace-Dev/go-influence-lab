import { formatCoordinate } from '../domain/board';

/**
 * 比较两个落点面板的纯文案：只做「数值 → 字符串」，不读写状态。
 *
 * 面板与测试共用同一套措辞，避免在模板里堆条件表达式，也保证
 * 「未试」等固定说法只出现一处。
 */

/** 候选点的显示文案；未试时为「未试」。 */
export function slotLabel(index: number | null): string {
  return index === null ? '未试' : formatCoordinate(index);
}

/** 面板固定提示：说清比较基准（同一局面的同色两候选），替代按钮下的重复说明。 */
export const COMPARISON_HINT = '同一局面，同色的两个候选落点';