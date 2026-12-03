/** 观片台渲染器的纯数学：画布像素尺寸、放大镜的尺寸 / 位置 / 离屏目标、世界矩形的输出像素尺寸（不触碰 WebGL，可单测） */

import type { Vec2 } from '../geometry'

/** 设备像素比上限：画布像素 = CSS × min(dpr, 2) */
export const MAX_DPR = 2
/** 触控时放大镜上移到手指上方：先上移 R + 此值（比桌面端留的间隔小 20%） */
export const LOUPE_TOUCH_LIFT_PX = 32
/** 观片镜（放大镜）可选倍率；默认 3× 与参考站一致 */
export const LOUPE_MAGNIFICATIONS = [2, 3, 4] as const
export const LOUPE_MAGNIFICATION: number = 3
/** 放大镜尺寸按舞台宽度切换的阈值 */
const LOUPE_NARROW_WIDTH = 600
/** 宽舞台的放大镜：玻璃半径 / 环宽（CSS px） */
const LOUPE_WIDE = { radius: 102, rim: 7 }
/** 窄舞台的放大镜 */
const LOUPE_NARROW = { radius: 72, rim: 5 }

/** DPR 钳到 [1, 2]；非有限或不大于 0 的非法值回 1 */
export function clampDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) return 1
  return Math.min(dpr, MAX_DPR)
}

/** 画布像素尺寸 = CSS 尺寸 × min(dpr, 2)，向上取整；非有限或负的 CSS 尺寸给 0 */
export function canvasPixelSize(widthCss: number, heightCss: number, dpr: number): { width: number; height: number } {
  const k = clampDpr(dpr)
  const px = (css: number): number => (Number.isFinite(css) && css > 0 ? Math.ceil(css * k) : 0)
  return { width: px(widthCss), height: px(heightCss) }
}

/** 放大镜四边形边长（CSS px）= 2 × (R + Rim + Pad) */
export function loupeQuadSize(radius: number, rim: number, pad: number): number {
  return 2 * (radius + rim + pad)
}

/** 放大镜尺寸随舞台宽度切换：< 600 → { 72, 5 }，否则 { 102, 7 } */
export function loupeMetrics(stageWidth: number): { radius: number; rim: number } {
  return stageWidth < LOUPE_NARROW_WIDTH ? LOUPE_NARROW : LOUPE_WIDE
}

/** 把 v 钳到 [min, max]；区间为空（min > max）时取中点 */
function clampOrMid(v: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2
  return Math.min(max, Math.max(min, v))
}

/**
 * 放大镜中心（舞台 CSS px）：跟随指针并钳制在舞台内（四周留 R + Rim + 2，R / Rim 按舞台宽度取）；
 * 触控时先上移 R + LOUPE_TOUCH_LIFT_PX 到手指上方。舞台比镜头还小时落在舞台中心。
 */
export function loupeCenter(pointer: Vec2, stage: Vec2, touch: boolean): Vec2 {
  const { radius, rim } = loupeMetrics(stage.x)
  const margin = radius + rim + 2
  const y = touch ? pointer.y - (radius + LOUPE_TOUCH_LIFT_PX) : pointer.y
  return { x: clampOrMid(pointer.x, margin, stage.x - margin), y: clampOrMid(y, margin, stage.y - margin) }
}

/** 放大镜离屏目标：边长（设备 px）= ceil(倍率 × R × dpr)，覆盖的世界宽度（mm）= R / pxPerMm（dpr 由调用方先钳到上限） */
export function loupeTarget(
  radius: number,
  dpr: number,
  pxPerMm: number,
  magnification: number = LOUPE_MAGNIFICATION,
): { pixels: number; worldWidth: number } {
  return { pixels: Math.ceil(magnification * radius * dpr), worldWidth: radius / pxPerMm }
}

/** 世界矩形按给定比例输出的画布像素尺寸（向上取整） */
export function rectPixelSize(
  rect: { left: number; right: number; bottom: number; top: number },
  pxPerMm: number,
): { width: number; height: number } {
  return { width: Math.ceil((rect.right - rect.left) * pxPerMm), height: Math.ceil((rect.top - rect.bottom) * pxPerMm) }
}
