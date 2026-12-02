/** 控制器的纯数学与文案：缩放 / 角度 / 尺寸文案、手柄光标分档、旋转吸附、照片外接矩形、双指变换的一步推算（全部无状态，便于单测） */

import { worldToScreen, type Corner, type FilmBox, type Rect, type Vec2, type ViewState } from '../geometry'

/** 「适合窗口」的判定容差：zoom < 1 + FIT_EPSILON 视为适合窗口（契约 5.2 的 0.01；5.1/5.5 写的 1.01 即 1 + FIT_EPSILON） */
export const FIT_EPSILON = 0.01
/** 相对「适合窗口」的倍率超过此值即视为「已放大」 */
export const ZOOM_FIT_EPSILON = 1 + FIT_EPSILON
export const ROTATE_QUARTER = Math.PI / 2
export const ROTATE_SNAP_WINDOW_MOUSE = 4 * (Math.PI / 180)
export const ROTATE_SNAP_WINDOW_TOUCH = 7 * (Math.PI / 180)
export const ROTATE_SHIFT_STEP = 15 * (Math.PI / 180)
/** 双指缩放：距离之比的对数变化超过此值才开始缩放（避免旋转时的抖动被当成缩放） */
export const PINCH_SCALE_THRESHOLD = 0.06

const DEG = 180 / Math.PI

export type ResizeCursor = 'ew-resize' | 'nwse-resize' | 'ns-resize' | 'nesw-resize'
export type RotateCursor = 'rotate-0' | 'rotate-1' | 'rotate-2' | 'rotate-3' | 'rotate-4' | 'rotate-5' | 'rotate-6' | 'rotate-7'

const RESIZE_CURSORS: readonly ResizeCursor[] = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']
const ROTATE_CURSORS: readonly RotateCursor[] = ['rotate-0', 'rotate-1', 'rotate-2', 'rotate-3', 'rotate-4', 'rotate-5', 'rotate-6', 'rotate-7']

/** 各角在局部坐标里的符号（x 向右、y 向上） */
const CORNER_SIGN: Record<Corner, Vec2> = { tl: { x: -1, y: 1 }, tr: { x: 1, y: 1 }, br: { x: 1, y: -1 }, bl: { x: -1, y: -1 } }

/** 缩放文案：< 1.01 → 「适合窗口」；否则一位小数加「×」 */
export function zoomLabel(zoom: number): string {
  return zoom < ZOOM_FIT_EPSILON ? '适合窗口' : `${zoom.toFixed(1)}×`
}

/** 尺寸文案「{W} × {H} mm」（一位小数） */
export function sizeLabel(frame: { width: number; height: number }): string {
  return `${frame.width.toFixed(1)} × ${frame.height.toFixed(1)} mm`
}

/** 角度文案：归一到 (−180, 180]，整数显示「N°」，否则一位小数 */
export function angleLabel(rad: number): string {
  let deg = (((rad * DEG + 180) % 360) + 360) % 360 - 180
  if (Math.abs(deg + 180) < 1e-6) deg = 180
  const rounded = Math.round(deg * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}°` : `${rounded.toFixed(1)}°`
}

/** 旋转吸附：按住 Shift 吸附到 15° 的倍数；否则离最近的 90° 倍数不到 window 时吸附过去 */
export function snapRotation(angle: number, shift: boolean, window: number): number {
  if (shift) return Math.round(angle / ROTATE_SHIFT_STEP) * ROTATE_SHIFT_STEP
  const nearest = Math.round(angle / ROTATE_QUARTER) * ROTATE_QUARTER
  return Math.abs(angle - nearest) < window ? nearest : angle
}

/** 屏幕方向角（y 向下）→ 45° 分档的下标 */
function octant(screenAngle: number): number {
  return ((Math.round(screenAngle / (Math.PI / 4)) % 8) + 8) % 8
}

/** 角点缩放的光标：按被拖角在屏幕上的方向分 4 档（ew / nwse / ns / nesw） */
export function resizeCursorFor(film: FilmBox, corner: Corner): ResizeCursor {
  const sign = CORNER_SIGN[corner]
  const cos = Math.cos(film.rotation)
  const sin = Math.sin(film.rotation)
  const dx = sign.x * film.half.x * cos - sign.y * film.half.y * sin
  const dy = sign.x * film.half.x * sin + sign.y * film.half.y * cos
  return RESIZE_CURSORS[octant(Math.atan2(-dy, dx)) % 4]
}

/** 旋转箭头光标：按角在屏幕上的方向分 8 档。angle 为照片局部坐标里角相对中心的方向角 */
export function rotateCursorFor(film: FilmBox, angle: number): RotateCursor {
  return ROTATE_CURSORS[octant(-(film.rotation + angle))]
}

/** 照片四个角在视口里的外接矩形（世界 → 屏幕 → 加舞台原点） */
export function filmViewportRect(film: FilmBox, view: ViewState, origin: Vec2): Rect {
  const cos = Math.cos(film.rotation)
  const sin = Math.sin(film.rotation)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const corner = { x: film.x + sx * film.half.x * cos - sy * film.half.y * sin, y: film.y + sx * film.half.x * sin + sy * film.half.y * cos }
      const s = worldToScreen(corner, view)
      minX = Math.min(minX, s.x + origin.x)
      minY = Math.min(minY, s.y + origin.y)
      maxX = Math.max(maxX, s.x + origin.x)
      maxY = Math.max(maxY, s.y + origin.y)
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** 两点距离与中点 */
export function pinchGeometry(a: Vec2, b: Vec2): { distance: number; midpoint: Vec2; angle: number } {
  return { distance: Math.hypot(a.x - b.x, a.y - b.y), midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, angle: Math.atan2(b.y - a.y, b.x - a.x) }
}
