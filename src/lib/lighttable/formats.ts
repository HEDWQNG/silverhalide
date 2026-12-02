/** 观片台画幅目录与外框几何：画幅表、三种外框的标称尺寸、按图片比例自动选外框与方向并给出图片自身的上台矩形、缩放范围与吸附、照片项的外框尺寸（全部纯函数） */

import type { LighttableItem } from '../../store/lighttable'

export type FormatId =
  | '135'
  | '135_half'
  | '120_645'
  | '120_6x6'
  | '120_6x7'
  | '120_6x8'
  | '120_6x9'
  | '135_xpan'
  | '120_6x12'
  | '120_6x17'

export type FormatGroup = '135' | '120' | 'panoramic'

/** 外框类型：整条胶片 / 保留一圈边的单格 / 仅画幅 */
export type FrameKind = 'strip' | 'filed' | 'plain'

/** 片边开关：null = 自动判断；['strip','filed'] = 开；['plain'] = 关 */
export type KindFilter = readonly FrameKind[]

export interface FilmFormat {
  id: FormatId
  group: FormatGroup
  /** 界面显示名 */
  label: string
  /** 页面文案用的 [沿胶片方向 mm, 横跨胶片方向 mm] */
  gate: [number, number]
  /** 胶片总宽 mm */
  film: number
  /** 画幅横跨胶片方向 mm（算「单格」外框用） */
  across: number
  /** 画幅沿胶片方向 mm */
  along: number
  perforated: boolean
  /** 仅半格：两格并排时的画幅长度 mm */
  pair?: number
}

/** 画幅表，顺序即对话框里的顺序 */
export const FILM_FORMATS: readonly FilmFormat[] = [
  { id: '135', group: '135', label: '135', gate: [36, 24], film: 35, across: 24.3, along: 36.25, perforated: true },
  { id: '135_half', group: '135', label: '半格', gate: [18, 24], film: 35, across: 24, along: 18, perforated: true, pair: 37 },
  { id: '120_645', group: '120', label: '645', gate: [41.5, 56], film: 61, across: 56, along: 41.5, perforated: false },
  { id: '120_6x6', group: '120', label: '6×6', gate: [56, 56], film: 61, across: 56, along: 56, perforated: false },
  { id: '120_6x7', group: '120', label: '6×7', gate: [69.5, 56], film: 61, across: 56, along: 69.5, perforated: false },
  { id: '120_6x8', group: '120', label: '6×8', gate: [76, 56], film: 61, across: 56, along: 76, perforated: false },
  { id: '120_6x9', group: '120', label: '6×9', gate: [84, 56], film: 61, across: 56, along: 84, perforated: false },
  { id: '135_xpan', group: 'panoramic', label: 'XPan', gate: [65, 24], film: 35, across: 24, along: 65, perforated: true },
  { id: '120_6x12', group: 'panoramic', label: '6×12', gate: [112, 56], film: 61, across: 56, along: 112, perforated: false },
  { id: '120_6x17', group: 'panoramic', label: '6×17', gate: [168, 56], film: 61, across: 56, along: 168, perforated: false },
]

/** 画幅分组标题，顺序即对话框里的分组顺序 */
export const FORMAT_GROUPS: readonly { id: FormatGroup; label: string }[] = [
  { id: '135', label: '135' },
  { id: '120', label: '120' },
  { id: 'panoramic', label: '宽幅' },
]

/** 按 id 取画幅；未知 id 属编程错误，快速失败 */
export function getFormat(id: FormatId): FilmFormat {
  const found = FILM_FORMATS.find((f) => f.id === id)
  if (!found) throw new Error(`未知画幅：${id}`)
  return found
}

export interface FrameExtent {
  kind: FrameKind
  across: number
  along: number
}

/** 某画幅某个外框类型的标称尺寸（未旋转；paired 仅对带 pair 的画幅的 plain 生效）。只用于比例打分、容差与推算图片上台矩形，本身不是上台尺寸 */
export function frameExtent(format: FilmFormat, kind: FrameKind, paired = false): FrameExtent {
  if (kind === 'strip') {
    const n = format.perforated ? (format.along < 20 ? 0.45 : 0.85) : 1.7
    return { kind, across: format.film, along: format.along + 2 * n }
  }
  if (kind === 'filed') {
    return { kind, across: format.across + 2.2, along: format.along + 1.8 }
  }
  const along = paired && format.pair !== undefined ? format.pair : format.gate[0]
  return { kind, across: format.gate[1], along }
}

/** 页面文案用的尺寸串，如「36 × 24 mm」 */
export function formatSizeLabel(format: FilmFormat): string {
  return `${format.gate[0]} × ${format.gate[1]} mm`
}

export type FrameOrientation = 'landscape' | 'portrait'

/** 选定的外框类型、方向与照片上台后的矩形（图片自身矩形，mm，scale = 1） */
export interface FrameChoice {
  kind: FrameKind
  paired: boolean
  /** 打分胜出的候选方向，只用于文案 */
  orientation: FrameOrientation
  width: number
  height: number
}

export interface ChooseFrameInput {
  format: FilmFormat
  width: number
  height: number
  border: boolean
  kinds: KindFilter | null
}

const ORIENTATIONS: readonly FrameOrientation[] = ['portrait', 'landscape']

/** 候选：外框类型 × 方向 ×（带 pair 的 plain 再加配对变体），顺序即并列时的优先顺序；width / height 是标称外框，只用于打分与容差 */
interface Candidate extends FrameChoice {
  diff: number
}

function candidatesFor(format: FilmFormat, kinds: readonly FrameKind[], imgAspect: number): Candidate[] {
  const list: Candidate[] = []
  for (const kind of kinds) {
    const pairedVariants = kind === 'plain' && format.pair !== undefined ? [false, true] : [false]
    for (const orientation of ORIENTATIONS) {
      for (const paired of pairedVariants) {
        const ext = frameExtent(format, kind, paired)
        const width = orientation === 'landscape' ? ext.along : ext.across
        const height = orientation === 'landscape' ? ext.across : ext.along
        list.push({ kind, paired, orientation, width, height, diff: Math.abs(Math.log((imgAspect * height) / width)) })
      }
    }
  }
  return list
}

/** 默认（`kinds` 为 null）只按画幅开口摆放，不猜片边；用户手动打开片边时才用 strip / filed 两个候选 */
const DEFAULT_KINDS: readonly FrameKind[] = ['plain']

/**
 * 上台矩形 = 图片自身矩形（无留白、不裁切）：图片等比缩放到贴住所选候选的标称外框——
 * plain 取画幅两条边各自比例的较小者（图片贴住一条边或两边）；filed / strip 的短边 = 外框横跨尺寸（across + 2.2 / 胶片总宽）。
 * 图片尺寸非正或非有限时为 0 × 0。
 */
function imageRectFor(format: FilmFormat, candidate: Candidate, width: number, height: number): { width: number; height: number } {
  // (> 0) 挡住 0 / 负数 / NaN；再单独挡 ±Infinity（它穿过 (> 0) 后会让 k = 0、Infinity × 0 = NaN）
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return { width: 0, height: 0 }
  const ext = frameExtent(format, candidate.kind, candidate.paired)
  let k: number
  if (candidate.kind === 'plain') {
    const gateWidth = candidate.orientation === 'landscape' ? ext.along : ext.across
    const gateHeight = candidate.orientation === 'landscape' ? ext.across : ext.along
    k = Math.min(gateWidth / width, gateHeight / height)
  } else {
    k = ext.across / Math.min(width, height)
  }
  return { width: width * k, height: height * k }
}

/**
 * 选出外框类型与横竖方向，返回照片上台后的矩形（图片自身矩形，mm，scale = 1）。
 *
 * **不自动判断片边**（用户要求）：`kinds` 为 null 时只用 `plain`，不读暗边、不按比例猜；
 * 用户在菜单里打开片边（`kinds = ['strip','filed']`）时，才在这两种里取比例最贴合的一种。
 * 方向仍跟随图片宽高比（竖图竖放），界面上没有单独的横竖选择。
 */
export function chooseFrame(input: ChooseFrameInput): FrameChoice {
  const { format, width, height, kinds } = input
  const allowed = kinds !== null && kinds.length ? kinds : DEFAULT_KINDS
  const candidates = candidatesFor(format, allowed, width / height)
  let best = candidates[0]
  for (const c of candidates) {
    if (c.diff < best.diff) best = c
  }
  const rect = imageRectFor(format, best, width, height)
  return { kind: best.kind, paired: best.paired, orientation: best.orientation, width: rect.width, height: rect.height }
}

/** 照片最短边下限 mm（scaleLimits 用） */
export const MIN_SHORT_SIDE_MM = 10
/** 照片最长边上限 mm（scaleLimits 用） */
export const MAX_LONG_SIDE_MM = 190
/** 无画幅的「自由」照片长边 mm */
export const FREE_LONG_SIDE_MM = 36
/** 吸附到 1 的容差 */
const SNAP_TO_ONE = 0.04

/** 没有画幅的「自由」照片：长边固定 36 mm 的外框尺寸；尺寸非正（0 / 负数）或非有限时返回 0 × 0 */
export function freeFrameSize(width: number, height: number): { width: number; height: number } {
  // 不能只看 max(width, height) > 0：freeFrameSize(-3, 2) 会给出 −54 × 36；Infinity 则让 k = 0、Infinity × 0 = NaN
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return { width: 0, height: 0 }
  const long = Math.max(width, height)
  const k = FREE_LONG_SIDE_MM / long
  return { width: width * k, height: height * k }
}

/** 照片缩放范围：最短边 ≥ 10 mm、最长边 ≤ 190 mm；零尺寸或负尺寸外框锁死 scale = 1（不产生 Infinity） */
export function scaleLimits(frame: { width: number; height: number }): { min: number; max: number } {
  const short = Math.min(frame.width, frame.height)
  const long = Math.max(frame.width, frame.height)
  if (!(short > 0) || !(long > 0)) return { min: 1, max: 1 }
  const max = MAX_LONG_SIDE_MM / long
  return { min: Math.min(MIN_SHORT_SIDE_MM / short, max), max }
}

/**
 * 把缩放值钳进范围；离 1 不到 0.04、或从 previous 的一侧跨过 1 时吸附回 1（1 不在范围内时不吸附）。
 * 非有限的输入回落到 previous（previous 也非有限则为 1）。
 */
export function snapScale(scale: number, previous: number, limits: { min: number; max: number }): number {
  const clamped = Math.min(limits.max, Math.max(limits.min, scale))
  if (!Number.isFinite(clamped)) return Number.isFinite(previous) ? previous : 1
  if (limits.min > 1 || limits.max < 1) return clamped
  if (Math.abs(clamped - 1) < SNAP_TO_ONE) return 1
  const crossed = (previous < 1 && clamped > 1) || (previous > 1 && clamped < 1)
  return crossed ? 1 : clamped
}

/** 未缩放（scale = 1）的上台矩形：有画幅 → chooseFrame 给出的图片自身矩形；无画幅 → freeFrameSize */
export function baseFrameOf(item: LighttableItem): { width: number; height: number } {
  return item.format
    ? chooseFrame({ format: getFormat(item.format), width: item.pxWidth, height: item.pxHeight, border: item.border, kinds: item.kinds })
    : freeFrameSize(item.pxWidth, item.pxHeight)
}

/**
 * 照片项的毫米尺寸：有画幅 → chooseFrame 的结果；无画幅（无论是否 free）→ freeFrameSize；再乘 scale。
 * 供控制器、渲染器、铺开与持久化恢复共用（store 原样转发）。
 */
export function frameOf(item: LighttableItem): { width: number; height: number } {
  const base = baseFrameOf(item)
  return { width: base.width * item.scale, height: base.height * item.scale }
}

/**
 * 照片的无障碍标题「{文件名} · {画幅名}[ · 片边]」：无障碍列表项与全部播报共用。
 * 片边按当前外框类型：整条 → 「片边」，单格 → 「片边 · 单格」，仅画幅 → 不加；无画幅时只有文件名。
 */
export function itemCaption(item: LighttableItem): string {
  const parts: string[] = [item.name]
  if (item.format) {
    parts.push(getFormat(item.format).label)
    const kind = chooseFrame({ format: getFormat(item.format), width: item.pxWidth, height: item.pxHeight, border: item.border, kinds: item.kinds }).kind
    if (kind === 'strip') parts.push('片边')
    else if (kind === 'filed') parts.push('片边 · 单格')
  }
  return parts.join(' · ')
}
