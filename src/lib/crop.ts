import type { Rect } from '../templates/types'

/** 归一化裁剪矩形（相对原图，0..1） */
export interface NormRect {
  x: number
  y: number
  w: number
  h: number
}

/** 裁剪框拖拽部位：内部移动 / 四边 / 四角 */
export type DragMode = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

/** 裁剪框最小边长（显示像素） */
export const MIN_CROP_SIZE = 32

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** 消除浮点误差导致的 0.9999999 / -1e-16 */
const snap = (v: number): number => (Math.abs(v) < 1e-9 ? 0 : Math.abs(v - 1) < 1e-9 ? 1 : v)

/** 原图按 contain 方式居中显示在容器内的矩形 */
export function fitBox(containerW: number, containerH: number, imgW: number, imgH: number): Rect {
  if (!containerW || !containerH || !imgW || !imgH) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  const scale = Math.min(containerW / imgW, containerH / imgH)
  const width = imgW * scale
  const height = imgH * scale
  return { x: (containerW - width) / 2, y: (containerH - height) / 2, width, height }
}

/** 按目标比例生成居中最大裁剪框（归一化） */
export function defaultCrop(imgW: number, imgH: number, aspect: number): NormRect {
  if (!imgW || !imgH || !aspect) return { x: 0, y: 0, w: 1, h: 1 }
  if (imgW / imgH > aspect) {
    const w = snap(Math.min(1, (aspect * imgH) / imgW))
    return { x: snap((1 - w) / 2), y: 0, w, h: 1 }
  }
  const h = snap(Math.min(1, imgW / aspect / imgH))
  return { x: 0, y: snap((1 - h) / 2), w: 1, h }
}

/** 归一化裁剪 → 原图像素 */
export function normToPixels(rect: NormRect, imgW: number, imgH: number): Rect {
  return {
    x: Math.round(rect.x * imgW),
    y: Math.round(rect.y * imgH),
    width: Math.max(1, Math.round(rect.w * imgW)),
    height: Math.max(1, Math.round(rect.h * imgH)),
  }
}

/** 原图像素 → 归一化裁剪 */
export function pixelsToNorm(rect: Rect, imgW: number, imgH: number): NormRect {
  return {
    x: rect.x / imgW,
    y: rect.y / imgH,
    w: rect.width / imgW,
    h: rect.height / imgH,
  }
}

/** 归一化裁剪框在源图上的实际宽高比（用于快捷比例高亮） */
export function cropPixelAspect(rect: NormRect, imgW: number, imgH: number): number {
  return (rect.w * imgW) / Math.max(1, rect.h * imgH)
}

/** 是否覆盖整张源图（「原始比例」） */
export function isFullCrop(rect: NormRect, epsilon = 1e-6): boolean {
  return (
    Math.abs(rect.x) <= epsilon &&
    Math.abs(rect.y) <= epsilon &&
    Math.abs(rect.w - 1) <= epsilon &&
    Math.abs(rect.h - 1) <= epsilon
  )
}

/**
 * 计算一次拖拽后的裁剪框（显示像素坐标，比例锁定为原框比例）。
 * - move：整体平移，限制在 bounds 内
 * - 边/角：以被拖部位的对侧为锚点缩放，限制在 bounds 内且不小于 minSize
 */
export function applyDrag(
  start: Rect,
  mode: DragMode,
  dx: number,
  dy: number,
  bounds: { width: number; height: number },
  minSize = MIN_CROP_SIZE,
  lockAspect = true,
): Rect {
  const w0 = start.width
  const h0 = start.height

  if (mode === 'move') {
    return {
      ...start,
      x: clamp(start.x + dx, 0, Math.max(0, bounds.width - w0)),
      y: clamp(start.y + dy, 0, Math.max(0, bounds.height - h0)),
    }
  }
  if (w0 <= 0 || h0 <= 0) return start

  const growsE = mode === 'e' || mode === 'ne' || mode === 'se'
  const growsW = mode === 'w' || mode === 'nw' || mode === 'sw'
  const growsS = mode === 's' || mode === 'se' || mode === 'sw'
  const growsN = mode === 'n' || mode === 'ne' || mode === 'nw'

  // 自由裁剪：四边/四角各自独立缩放，不锁定比例（Color Walk）
  if (!lockAspect) {
    const min = Math.min(minSize, Math.max(1, bounds.width), Math.max(1, bounds.height))
    let x = start.x
    let y = start.y
    let w = w0
    let h = h0
    if (growsE) w = clamp(w0 + dx, min, Math.max(min, bounds.width - x))
    if (growsW) {
      const right = start.x + w0
      x = clamp(start.x + dx, 0, Math.max(0, right - min))
      w = right - x
    }
    if (growsS) h = clamp(h0 + dy, min, Math.max(min, bounds.height - y))
    if (growsN) {
      const bottom = start.y + h0
      y = clamp(start.y + dy, 0, Math.max(0, bottom - min))
      h = bottom - y
    }
    return { x, y, width: w, height: h }
  }

  // 各方向的要求缩放系数，锁定比例时取拖拽主导轴
  const sx = growsE ? (w0 + dx) / w0 : growsW ? (w0 - dx) / w0 : 1
  const sy = growsS ? (h0 + dy) / h0 : growsN ? (h0 - dy) / h0 : 1
  let scale: number
  if (sx === 1) scale = sy
  else if (sy === 1) scale = sx
  else scale = Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy

  // 锚点与可用空间决定的缩放上限
  const cx = start.x + w0 / 2
  const cy = start.y + h0 / 2
  const maxW = growsE
    ? bounds.width - start.x
    : growsW
      ? start.x + w0
      : 2 * Math.min(cx, bounds.width - cx)
  const maxH = growsS
    ? bounds.height - start.y
    : growsN
      ? start.y + h0
      : 2 * Math.min(cy, bounds.height - cy)
  const minScale = Math.max(minSize / w0, minSize / h0)
  const maxScale = Math.max(minScale, Math.min(maxW / w0, maxH / h0))
  scale = clamp(scale, minScale, maxScale)

  const w1 = w0 * scale
  const h1 = h0 * scale
  const x = growsE ? start.x : growsW ? start.x + w0 - w1 : cx - w1 / 2
  const y = growsS ? start.y : growsN ? start.y + h0 - h1 : cy - h1 / 2

  return {
    x: clamp(x, 0, Math.max(0, bounds.width - w1)),
    y: clamp(y, 0, Math.max(0, bounds.height - h1)),
    width: w1,
    height: h1,
  }
}
