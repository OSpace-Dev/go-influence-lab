/**
 * 棋盘尺寸适配：把「可用宽高 + 放大倍率」换算成棋盘正方形的边像素。
 *
 * 关键约束（默认 100% 必须完整适配容器，不出现内部滚动条）：
 * - 取可用宽度与可用高度的较小值，且**向下取整**。容器宽度常是分数像素
 *   （如 541.578125），若四舍五入到 542 就会多出 0.42px，触发棋盘容器
 *   的横向滚动条——那只是亚像素溢出，不是真的放不下。
 * - **不设下限**：容器真的比 240 还窄时必须继续缩小，否则下限本身就会
 *   制造溢出，与「默认完整适配」的目标直接冲突。
 * - 只有主动放大（倍率 > 1）时才可能超出容器，此时由棋盘自己的内部容器
 *   滚动，不用 `overflow: hidden` 裁掉棋盘。
 */

/** 适配尺寸上限：超宽屏上避免棋盘大到一屏放不下侧板。 */
export const BOARD_FIT_MAX = 760;

/** 首帧读不到容器尺寸时的占位边长，避免布局跳动。 */
export const BOARD_FIT_PLACEHOLDER = 320;

function positiveOrNull(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * 计算棋盘边长（整数像素）。
 *
 * @param availableWidth 容器可用宽度（通常为分数像素）。
 * @param availableHeight 容器可用高度；`null`（**显式**）表示不按高度限制。
 *   窄屏或过矮视口只按宽度适配、由页面自然纵向滚动；此时若不传 `null`，
 *   容器高度会由上一帧的棋盘高度决定，视口缩小再放大就可能自我锁死在很小的尺寸。
 * @param zoom 放大倍率，1 为适应容器。
 */
export function fitBoardSize(
  availableWidth: number,
  availableHeight: number | null,
  zoom: number,
): number {
  const width = positiveOrNull(availableWidth) ?? BOARD_FIT_PLACEHOLDER;
  const height = positiveOrNull(availableHeight);
  const fit = height === null ? width : Math.min(width, height);
  const base = Math.min(BOARD_FIT_MAX, fit);
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;

  return Math.floor(base * safeZoom);
}