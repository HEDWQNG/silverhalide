/** 观片台几何：坐标与视口换算、适合窗口、放置与钳制、命中测试、角点缩放与角度工具（纯函数；世界单位 mm，x 向右、y 向上） */

import { snapScale } from './formats'

/** 照片尺寸范围常量定义在 formats.ts（scaleLimits / freeFrameSize 使用），此处按契约转发导出 */
export { FREE_LONG_SIDE_MM, MAX_LONG_SIDE_MM, MIN_SHORT_SIDE_MM } from './formats'

/** 发光面半宽 / 半高（297 × 210 mm） */
export const TABLE_LANDSCAPE = { x: 148.5, y: 105 } as const
/** 铝边框宽 */
export const TABLE_FRAME_MM = 2.6
/** 「适合窗口」在边框外再留的余量 */
export const TABLE_FIT_MARGIN_MM = 5
/** 相对「适合窗口」的倍率下限 / 上限 */
export const ZOOM_MIN = 1
export const ZOOM_MAX = 8
/** 自动放置时台面四周留白 mm */
export const PLACE_MARGIN = { top: 10, right: 3, bottom: 3, left: 10 } as const
/** 与其它照片的间距 */
export const PLACE_GAP_MM = 3
/** 防重叠网格搜索步长 */
export const PLACE_STEP_MM = 2.5
/** 舞台 高/宽 > 1.1 → 竖向 */
export const TO_PORTRAIT_RATIO = 1.1
/** 已竖向时 高/宽 ≤ 0.95 → 横向 */
export const TO_LANDSCAPE_RATIO = 0.95
export const CORNER_HANDLE_MOUSE_PX = 14
export const CORNER_HANDLE_TOUCH_PX = 22
export const ROTATE_HANDLE_PX = 20
export const HIT_TOLERANCE_MM = 0.5

const TWO_PI = 2 * Math.PI

export interface Vec2 {
  x: number
  y: number
}

export type TableOrientation = 'landscape' | 'portrait'

/** 屏幕像素矩形；作内边距时 x = 左、y = 上、width = 右、height = 下 */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

export function tableHalf(orientation: TableOrientation): Vec2 {
  if (orientation === 'landscape') return { x: TABLE_LANDSCAPE.x, y: TABLE_LANDSCAPE.y }
  return { x: TABLE_LANDSCAPE.y, y: TABLE_LANDSCAPE.x }
}

/** 舞台宽高（CSS px）与当前方向 → 应有方向（带回滞，避免临界抖动） */
export function tableOrientationFor(stageWidth: number, stageHeight: number, current: TableOrientation): TableOrientation {
  const ratio = stageHeight / stageWidth
  if (current === 'landscape') return ratio > TO_PORTRAIT_RATIO ? 'portrait' : 'landscape'
  return ratio <= TO_LANDSCAPE_RATIO ? 'landscape' : 'portrait'
}

/** 横竖切换时按比例映射照片位置 */
export function remapPosition(p: Vec2, from: TableOrientation, to: TableOrientation): Vec2 {
  const a = tableHalf(from)
  const b = tableHalf(to)
  return { x: (p.x * b.x) / a.x, y: (p.y * b.y) / a.y }
}

/** 台面（发光面 + 边框 + 余量）的外廓 mm 尺寸 */
export function tableOuterSize(orientation: TableOrientation): { width: number; height: number } {
  const half = tableHalf(orientation)
  const pad = TABLE_FRAME_MM + TABLE_FIT_MARGIN_MM
  return { width: 2 * (half.x + pad), height: 2 * (half.y + pad) }
}

/** 「适合窗口」的 px/mm：外廓放进（舞台尺寸 − 四周内边距），下限 0.2 */
export function fitPxPerMm(stageWidth: number, stageHeight: number, orientation: TableOrientation, inset: Rect): number {
  const outer = tableOuterSize(orientation)
  const byWidth = (stageWidth - inset.x - inset.width) / outer.width
  const byHeight = (stageHeight - inset.y - inset.height) / outer.height
  return Math.max(0.2, Math.min(byWidth, byHeight))
}

export interface ViewState {
  /** 舞台 CSS px */
  width: number
  height: number
  /** 视口中心对应的台面坐标 mm */
  cx: number
  cy: number
  /** 当前 px/mm */
  pxPerMm: number
  orientation: TableOrientation
}

export function screenToWorld(p: Vec2, view: ViewState): Vec2 {
  return { x: view.cx + (p.x - view.width / 2) / view.pxPerMm, y: view.cy - (p.y - view.height / 2) / view.pxPerMm }
}

export function worldToScreen(p: Vec2, view: ViewState): Vec2 {
  return { x: view.width / 2 + (p.x - view.cx) * view.pxPerMm, y: view.height / 2 - (p.y - view.cy) * view.pxPerMm }
}

/** 以屏幕点 anchor 为锚缩放：anchor 下的台面坐标缩放前后不变；新 px/mm 先钳到 [fit × 1, fit × 8] */
export function zoomAt(view: ViewState, anchor: Vec2, factor: number, fit: number): ViewState {
  const pxPerMm = clamp(view.pxPerMm * factor, fit * ZOOM_MIN, fit * ZOOM_MAX)
  const world = screenToWorld(anchor, view)
  return {
    ...view,
    pxPerMm,
    cx: world.x - (anchor.x - view.width / 2) / pxPerMm,
    cy: world.y + (anchor.y - view.height / 2) / pxPerMm,
  }
}

/**
 * 平移钳制：可用区比台面大时在可用区居中；否则台面外廓最多拖到内边距边界。
 * 内边距矩形 inset：x = 左、y = 上、width = 右、height = 下（屏幕像素）。
 */
export function clampViewCenter(view: ViewState, inset: Rect): ViewState {
  const outer = tableOuterSize(view.orientation)
  const px = view.pxPerMm
  const ox = outer.width / 2
  const oy = outer.height / 2
  const availW = view.width - inset.x - inset.width
  const availH = view.height - inset.y - inset.height
  let cx: number
  let cy: number
  if (availW >= 2 * ox * px) {
    // 可用区比台面宽：台面中心落到可用区中心（屏幕 x 向右 = 世界 x 向右）
    cx = (inset.width - inset.x) / (2 * px)
  } else {
    // 左缘最多拖到左内边距、右缘最多拖到右内边距
    cx = clamp(view.cx, -ox + (view.width / 2 - inset.x) / px, ox - (view.width / 2 - inset.width) / px)
  }
  if (availH >= 2 * oy * px) {
    // 屏幕 y 向下 = 世界 y 向上，故符号与 x 相反
    cy = (inset.y - inset.height) / (2 * px)
  } else {
    // 上缘（世界 +oy）最多拖到上内边距、下缘（世界 −oy）最多拖到下内边距
    cy = clamp(view.cy, -oy + (view.height / 2 - inset.height) / px, oy - (view.height / 2 - inset.y) / px)
  }
  return cx === view.cx && cy === view.cy ? view : { ...view, cx, cy }
}

/** 把照片完全留在发光面内（照片比台面大时居中） */
export function clampToTable(center: Vec2, half: Vec2, orientation: TableOrientation): Vec2 {
  const t = tableHalf(orientation)
  return {
    x: clamp(center.x, Math.min(0, -t.x + half.x), Math.max(0, t.x - half.x)),
    y: clamp(center.y, Math.min(0, -t.y + half.y), Math.max(0, t.y - half.y)),
  }
}

/** 自动放置的可放范围（中心点）；照片大于范围时返回 null */
export function placeRange(half: Vec2, orientation: TableOrientation): { min: Vec2; max: Vec2 } | null {
  const t = tableHalf(orientation)
  const min = { x: -t.x + PLACE_MARGIN.left + half.x, y: -t.y + PLACE_MARGIN.bottom + half.y }
  const max = { x: t.x - PLACE_MARGIN.right - half.x, y: t.y - PLACE_MARGIN.top - half.y }
  return min.x > max.x || min.y > max.y ? null : { min, max }
}

export interface PlacedFilm {
  x: number
  y: number
  half: Vec2
}

/** 两张照片（按未旋转外接矩形）间距是否小于 gap */
function overlaps(a: Vec2, halfA: Vec2, b: Vec2, halfB: Vec2, gap: number): boolean {
  return Math.abs(a.x - b.x) < halfA.x + gap + halfB.x && Math.abs(a.y - b.y) < halfA.y + gap + halfB.y
}

/**
 * 自动放置：首选点不与其它照片（按未旋转外接矩形 + 3 mm 间距）重叠就用；
 * 否则以 2.5 mm 步长网格扫描，取离首选点最近的无冲突格点；都没有则返回钳制后的首选点。
 */
export function findPlacement(half: Vec2, preferred: Vec2, others: readonly PlacedFilm[], orientation: TableOrientation): Vec2 {
  const range = placeRange(half, orientation)
  if (!range) return clampToTable(preferred, half, orientation)
  const start = { x: clamp(preferred.x, range.min.x, range.max.x), y: clamp(preferred.y, range.min.y, range.max.y) }
  const free = (p: Vec2): boolean => !others.some((o) => overlaps(p, half, o, o.half, PLACE_GAP_MM))
  if (free(start)) return start
  let best: Vec2 | null = null
  let bestDist = Number.POSITIVE_INFINITY
  const cols = Math.floor((range.max.x - range.min.x) / PLACE_STEP_MM)
  const rows = Math.floor((range.max.y - range.min.y) / PLACE_STEP_MM)
  for (let r = 0; r <= rows; r++) {
    const y = Math.min(range.min.y + r * PLACE_STEP_MM, range.max.y)
    for (let c = 0; c <= cols; c++) {
      const p = { x: Math.min(range.min.x + c * PLACE_STEP_MM, range.max.x), y }
      if (!free(p)) continue
      const d = Math.hypot(p.x - start.x, p.y - start.y)
      if (d < bestDist) {
        best = p
        bestDist = d
      }
    }
  }
  return best ?? start
}

export interface FilmBox {
  x: number
  y: number
  /** 弧度，逆时针为正 */
  rotation: number
  half: Vec2
}

/** 世界坐标点 → 照片局部坐标（未旋转、以中心为原点） */
export function toLocal(p: Vec2, film: FilmBox): Vec2 {
  const dx = p.x - film.x
  const dy = p.y - film.y
  const cos = Math.cos(film.rotation)
  const sin = Math.sin(film.rotation)
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
}

/** 局部坐标点 → 世界坐标 */
function toWorld(p: Vec2, film: FilmBox): Vec2 {
  const cos = Math.cos(film.rotation)
  const sin = Math.sin(film.rotation)
  return { x: film.x + p.x * cos - p.y * sin, y: film.y + p.x * sin + p.y * cos }
}

/** 自顶向下（数组末尾优先）返回第一张命中的照片；容差 0.5 mm */
export function hitTest(p: Vec2, films: readonly FilmBox[]): FilmBox | null {
  for (let i = films.length - 1; i >= 0; i--) {
    const film = films[i]
    const local = toLocal(p, film)
    if (Math.abs(local.x) <= film.half.x + HIT_TOLERANCE_MM && Math.abs(local.y) <= film.half.y + HIT_TOLERANCE_MM) return film
  }
  return null
}

export type Corner = 'tl' | 'tr' | 'br' | 'bl'

/** 各角在局部坐标里的符号（x 向右、y 向上）：tl 左上 … br 右下 */
const CORNER_SIGN: Record<Corner, Vec2> = { tl: { x: -1, y: 1 }, tr: { x: 1, y: 1 }, br: { x: 1, y: -1 }, bl: { x: -1, y: -1 } }
const CORNERS: readonly Corner[] = ['tl', 'tr', 'br', 'bl']

const cornerLocal = (film: FilmBox, corner: Corner): Vec2 => ({ x: CORNER_SIGN[corner].x * film.half.x, y: CORNER_SIGN[corner].y * film.half.y })

/** 角点缩放手柄命中：命中半径 = min(鼠标 14 / 触控 22 px, 照片短边 × px/mm 的 1/4)，换算成 mm */
export function cornerHandleAt(p: Vec2, film: FilmBox, pxPerMm: number, touch: boolean): Corner | null {
  const shortSidePx = 2 * Math.min(film.half.x, film.half.y) * pxPerMm
  const radius = Math.min(touch ? CORNER_HANDLE_TOUCH_PX : CORNER_HANDLE_MOUSE_PX, shortSidePx / 4) / pxPerMm
  const local = toLocal(p, film)
  for (const corner of CORNERS) {
    const c = cornerLocal(film, corner)
    if (Math.hypot(local.x - c.x, local.y - c.y) <= radius) return corner
  }
  return null
}

/** 点击模式的旋转手柄：离最近角 ≤ 20 px（换算成 mm）即命中，返回该角相对中心的方向角（弧度，局部坐标） */
export function rotateHandleAt(p: Vec2, film: FilmBox, pxPerMm: number): { corner: Corner; angle: number } | null {
  const radius = ROTATE_HANDLE_PX / pxPerMm
  const local = toLocal(p, film)
  let nearest: Corner | null = null
  let nearestDist = Number.POSITIVE_INFINITY
  for (const corner of CORNERS) {
    const c = cornerLocal(film, corner)
    const d = Math.hypot(local.x - c.x, local.y - c.y)
    if (d < nearestDist) {
      nearest = corner
      nearestDist = d
    }
  }
  if (!nearest || nearestDist > radius) return null
  const c = cornerLocal(film, nearest)
  return { corner: nearest, angle: Math.atan2(c.y, c.x) }
}

/**
 * 角点缩放（投影模型，参考站实测确认）：以 corner 的对角为锚点，
 * scale = 按下时 scale × (指针沿对角线方向的投影 ÷ 按下时的投影)，钳进范围并吸附到 1 后返回新中心；锚点的世界位置不变。
 * press / pointer 为世界坐标；按下点落在手柄内即可，不必正好在角上（以按下时的投影为单位，所以按下不动时 scale 不跳变）。
 * 按下点在锚点上或越过锚点（投影 ≤ 0）、底框对角线退化时视为无效按下，原样返回。
 */
export function resizeAtCorner(input: {
  film: FilmBox
  corner: Corner
  /** scale = 1 时的宽高 */
  base: Vec2
  scaleAtPress: number
  /** 按下时的指针位置（世界坐标） */
  press: Vec2
  /** 当前指针位置（世界坐标） */
  pointer: Vec2
  limits: { min: number; max: number }
  /** 是否吸附到 1（默认 true）；自由照片传 false，只钳范围（契约 5.6 同 store） */
  snapToOne?: boolean
}): { scale: number; center: Vec2 } {
  const { film, corner, base, scaleAtPress, press, pointer, limits } = input
  const snapToOne = input.snapToOne ?? true
  const sign = CORNER_SIGN[corner]
  // 按下时的半尺寸由 base × scaleAtPress 给出；锚点（对角）与从锚点指向被拖角的对角线方向都在照片局部坐标里
  const half0 = { x: (base.x / 2) * scaleAtPress, y: (base.y / 2) * scaleAtPress }
  const anchor = { x: -sign.x * half0.x, y: -sign.y * half0.y }
  const length = Math.hypot(half0.x, half0.y)
  const dir = { x: (sign.x * half0.x) / length, y: (sign.y * half0.y) / length }
  const p0 = toLocal(press, film)
  const p1 = toLocal(pointer, film)
  const unit = (p0.x - anchor.x) * dir.x + (p0.y - anchor.y) * dir.y
  if (!(unit > 0)) return { scale: scaleAtPress, center: { x: film.x, y: film.y } }
  const projection = (p1.x - anchor.x) * dir.x + (p1.y - anchor.y) * dir.y
  // 先算比值再乘：按下未动时 projection === unit，比值精确为 1，scale 与 scaleAtPress 逐位相等（(s × u) / u 会差 1 ulp）
  const raw = scaleAtPress * (projection / unit)
  const scale = snapToOne ? snapScale(raw, scaleAtPress, limits) : Math.min(limits.max, Math.max(limits.min, raw))
  const half = { x: (base.x / 2) * scale, y: (base.y / 2) * scale }
  const centerLocal = { x: anchor.x + sign.x * half.x, y: anchor.y + sign.y * half.y }
  return { scale, center: toWorld(centerLocal, film) }
}

/** 归一到 (−π, π] */
export function normalizeAngle(a: number): number {
  let r = a % TWO_PI
  if (r <= -Math.PI) r += TWO_PI
  else if (r > Math.PI) r -= TWO_PI
  return r
}

/** 吸附到 step 的整数倍；step 非正数时原样返回 */
export function snapAngle(a: number, step: number): number {
  if (!(step > 0)) return a
  return Math.round(a / step) * step
}
