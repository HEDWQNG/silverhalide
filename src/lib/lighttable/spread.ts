/**
 * 观片台「铺开」：把托盘里的等待项自动摆到台上——随机抽 1–2 张核心放大先放，其余按面积从大到小贴边摆放，
 * 放不下就整体 × 0.88 重试，取放得最多的一轮（纯函数；随机源注入，同一序列结果确定）。
 */

import { scaleLimits } from './formats'
import { placeRange, tableHalf, type TableOrientation, type Vec2 } from './geometry'

/** 已在台上的照片 */
export interface SpreadFilm {
  id: string
  x: number
  y: number
  half: Vec2
}

/** 等待项（未缩放的毫米尺寸；无画幅者由调用方先换成 freeFrameSize） */
export interface SpreadPhoto {
  id: string
  frame: { width: number; height: number }
}

export interface SpreadPlacement {
  id: string
  scale: number
  x: number
  y: number
}

export type SpreadOutcome = 'laid' | 'rest' | 'full'

export interface SpreadResult {
  placements: SpreadPlacement[]
  outcome: SpreadOutcome
  left: number
}

export const SPREAD_MAX_ON_TABLE = 10
export const SPREAD_AREA_SHARE = 0.4
export const SPREAD_BAND_MM = 10
export const SPREAD_GAP_MM = 5
export const SPREAD_GRID_STEP_MM = 3
export const SPREAD_MIN_LONG_MM = 13
export const SPREAD_CORE_MIN_LONG_MM = 40
export const SPREAD_ATTEMPTS = 7
export const SPREAD_SHRINK = 0.88

/** 核心长边占台面短边的比例（单核 / 双核并排）与非核心的基准比例 */
const CORE_SHARE_SINGLE = 0.6
const CORE_SHARE_DUAL = 0.46
const NON_CORE_SHARE = 0.36
/** 非核心面积不超过最小核心面积的这个比例 */
const NON_CORE_AREA_CAP = 0.7
/** 抽两张核心的概率：≥ 5 张 70%，3–4 张 30% */
const DUAL_CORE_RATIO_MANY = 0.7
const DUAL_CORE_RATIO_FEW = 0.3
/** 中心随机偏移占台面宽 / 高的比例；双核错位占主核半宽的比例 */
const CENTER_JITTER = 0.04
const PAIR_STAGGER = 0.36
/** 网格评分：与已有照片的间隙封顶 30 mm，离首选点每毫米扣 0.25 */
const SCORE_CLEARANCE_CAP = 30
const SCORE_CENTER_PENALTY = 0.25
/** 贴边尝试每侧的随机偏移个数；放不下时的逐张缩放梯度 */
const SIDE_TRIES = 5
const SCALE_STEPS: readonly number[] = [1, 0.85, 0.72]
/** 贴边尝试的四个方向 */
const SIDES = ['right', 'left', 'top', 'bottom'] as const
/** 浮点容差：间隙与范围比较用 */
const EPS = 1e-9

/** 参与铺开的一张照片：尺寸基准与缩放上下限 */
interface Candidate {
  photo: SpreadPhoto
  /** 在等待项里的原顺序 */
  index: number
  core: boolean
  /** 未缩放（scale = 1）的面积 */
  area: number
  /** 未乘本轮缩小系数的目标缩放 */
  target: number
  /** 非核心长边 ≥ 13 mm、核心 ≥ 40 mm，且不低于 scaleLimits 下限 */
  minScale: number
  maxScale: number
}

/** 本轮定了尺寸的照片 */
interface Sized {
  c: Candidate
  scale: number
  /** 缩放后的面积 */
  area: number
}

/** 块里的一张：相对块中心的偏移 */
interface BlockMember {
  half: Vec2
  offset: Vec2
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** 把随机源的输出归一到 [0, 1)：越界或 NaN 一律按 0 */
function unit(rand: () => number): number {
  const r = rand()
  return Number.isFinite(r) ? clamp(r, 0, 0.999999) : 0
}

/** 从 n 个里随机取一个下标 */
function pick(rand: () => number, n: number): number {
  return Math.floor(unit(rand) * n)
}

/** 两张矩形照片的间隙：任一轴分离的距离（负数即重叠） */
function clearance(a: Vec2, ha: Vec2, b: Vec2, hb: Vec2): number {
  return Math.max(Math.abs(a.x - b.x) - (ha.x + hb.x), Math.abs(a.y - b.y) - (ha.y + hb.y))
}

const scaleOf = (c: Candidate, scale: number): number => clamp(scale, c.minScale, c.maxScale)

const halfOf = (c: Candidate, scale: number): Vec2 => ({ x: (c.photo.frame.width * scale) / 2, y: (c.photo.frame.height * scale) / 2 })

/**
 * 决定谁当核心、各自的权重与目标缩放（与轮次无关）。
 * 外框尺寸为 0 的照片无法参与，直接剔除。
 */
function describe(chosen: readonly SpreadPhoto[], shortSide: number, rand: () => number): Candidate[] {
  const n = chosen.length
  const dual = n >= 5 ? unit(rand) < DUAL_CORE_RATIO_MANY : n >= 3 && unit(rand) < DUAL_CORE_RATIO_FEW
  const first = pick(rand, n)
  let second = -1
  if (dual) {
    second = pick(rand, n - 1)
    if (second >= first) second += 1
  }
  const isCore = chosen.map((_, i) => i === first || i === second)
  const weights = chosen.map((_, i) => {
    if (!isCore[i]) return 0.05 + 0.3 * Math.pow(unit(rand), 1.6)
    return i === first ? 1 : 0.65 + 0.2 * unit(rand)
  })
  const nonCoreMax = Math.max(1, ...weights.filter((_, i) => !isCore[i]))
  const candidates: Candidate[] = []
  chosen.forEach((photo, i) => {
    const long = Math.max(photo.frame.width, photo.frame.height)
    if (!(long > 0)) return
    const limits = scaleLimits(photo.frame)
    const core = isCore[i]
    const share = core ? (dual ? CORE_SHARE_DUAL : CORE_SHARE_SINGLE) : NON_CORE_SHARE
    // 非核心按权重在基准的 60%–100% 之间变化
    const sizeFactor = core ? 1 : 0.6 + (0.4 * weights[i]) / nonCoreMax
    const minLong = core ? SPREAD_CORE_MIN_LONG_MM : SPREAD_MIN_LONG_MM
    candidates.push({
      photo,
      index: i,
      core,
      area: photo.frame.width * photo.frame.height,
      target: (share * shortSide * sizeFactor) / long,
      minScale: Math.max(limits.min, minLong / long),
      maxScale: limits.max,
    })
  })
  return candidates
}

/** 某一轮的尺寸：核心目标 × 系数（不低于 40 mm）；非核心目标 × 系数，缩到 13 mm 以下的本轮不放 */
function sizeRound(candidates: readonly Candidate[], factor: number): Sized[] {
  const coreScale = new Map<Candidate, number>()
  let minCoreArea = Number.POSITIVE_INFINITY
  for (const c of candidates) {
    if (!c.core) continue
    const scale = scaleOf(c, c.target * factor)
    coreScale.set(c, scale)
    minCoreArea = Math.min(minCoreArea, c.area * scale * scale)
  }
  const sized: Sized[] = []
  for (const c of candidates) {
    if (c.core) {
      const scale = coreScale.get(c) ?? c.minScale
      sized.push({ c, scale, area: c.area * scale * scale })
      continue
    }
    const raw = c.target * factor
    if (raw < c.minScale) continue
    // 非核心面积不超过最小核心面积的 0.7
    const cap = Math.sqrt((NON_CORE_AREA_CAP * minCoreArea) / c.area)
    const scale = scaleOf(c, Math.min(raw, cap))
    sized.push({ c, scale, area: c.area * scale * scale })
  }
  return sized
}

/** 块中心放在 c 时，各成员都在可放范围内且与所有已放照片间距 ≥ 5 mm */
function blockFits(members: readonly BlockMember[], c: Vec2, occupied: readonly SpreadFilm[]): boolean {
  for (const m of members) {
    const p = { x: c.x + m.offset.x, y: c.y + m.offset.y }
    for (const o of occupied) {
      if (clearance(p, m.half, o, o.half) < SPREAD_GAP_MM - EPS) return false
    }
  }
  return true
}

/** 块与所有已放照片的最小间隙（没有已放照片时为 Infinity） */
function minClearance(members: readonly BlockMember[], c: Vec2, occupied: readonly SpreadFilm[]): number {
  let best = Number.POSITIVE_INFINITY
  for (const m of members) {
    const p = { x: c.x + m.offset.x, y: c.y + m.offset.y }
    for (const o of occupied) best = Math.min(best, clearance(p, m.half, o, o.half))
  }
  return best
}

/**
 * 为一个块（单张或并排的双核）找位置：先用加了随机偏移的中心点，
 * 不行就以 3 mm 步长网格扫描，取得分最高（间隙大、离首选点近）的格点。
 */
function findBlockSpot(members: readonly BlockMember[], occupied: readonly SpreadFilm[], orientation: TableOrientation, t: Vec2, rand: () => number): Vec2 | null {
  // 各成员可放范围的交集（换算到块中心）
  let minX = Number.NEGATIVE_INFINITY
  let maxX = Number.POSITIVE_INFINITY
  let minY = Number.NEGATIVE_INFINITY
  let maxY = Number.POSITIVE_INFINITY
  for (const m of members) {
    const range = placeRange(m.half, orientation)
    if (!range) return null
    minX = Math.max(minX, range.min.x - m.offset.x)
    maxX = Math.min(maxX, range.max.x - m.offset.x)
    minY = Math.max(minY, range.min.y - m.offset.y)
    maxY = Math.min(maxY, range.max.y - m.offset.y)
  }
  if (minX > maxX || minY > maxY) return null
  const preferred = {
    x: (2 * unit(rand) - 1) * CENTER_JITTER * 2 * t.x,
    y: (2 * unit(rand) - 1) * CENTER_JITTER * 2 * t.y,
  }
  const start = { x: clamp(preferred.x, minX, maxX), y: clamp(preferred.y, minY, maxY) }
  if (blockFits(members, start, occupied)) return start
  let best: Vec2 | null = null
  let bestScore = Number.NEGATIVE_INFINITY
  const cols = Math.floor((maxX - minX) / SPREAD_GRID_STEP_MM)
  const rows = Math.floor((maxY - minY) / SPREAD_GRID_STEP_MM)
  for (let r = 0; r <= rows; r++) {
    const y = Math.min(minY + r * SPREAD_GRID_STEP_MM, maxY)
    for (let c = 0; c <= cols; c++) {
      const p = { x: Math.min(minX + c * SPREAD_GRID_STEP_MM, maxX), y }
      if (!blockFits(members, p, occupied)) continue
      const score = Math.min(SCORE_CLEARANCE_CAP, minClearance(members, p, occupied)) - SCORE_CENTER_PENALTY * Math.hypot(p.x - start.x, p.y - start.y)
      if (score > bestScore) {
        best = p
        bestScore = score
      }
    }
  }
  return best
}

/** 贴边：在已放照片的四侧外扩（半宽 + 5）处各试几个随机偏移，取第一个放得下的 */
function findSideSpot(half: Vec2, occupied: readonly SpreadFilm[], orientation: TableOrientation, rand: () => number): Vec2 | null {
  const range = placeRange(half, orientation)
  if (!range) return null
  const inside = (p: Vec2): boolean =>
    p.x >= range.min.x - EPS && p.x <= range.max.x + EPS && p.y >= range.min.y - EPS && p.y <= range.max.y + EPS
  const free = (p: Vec2): boolean => occupied.every((o) => clearance(p, half, o, o.half) >= SPREAD_GAP_MM - EPS)
  for (const o of occupied) {
    const pushX = o.half.x + SPREAD_GAP_MM + half.x
    const pushY = o.half.y + SPREAD_GAP_MM + half.y
    for (const side of SIDES) {
      for (let k = 0; k < SIDE_TRIES; k++) {
        const jitter = 2 * unit(rand) - 1
        const p =
          side === 'right'
            ? { x: o.x + pushX, y: o.y + jitter * (o.half.y + half.y) }
            : side === 'left'
              ? { x: o.x - pushX, y: o.y + jitter * (o.half.y + half.y) }
              : side === 'top'
                ? { x: o.x + jitter * (o.half.x + half.x), y: o.y + pushY }
                : { x: o.x + jitter * (o.half.x + half.x), y: o.y - pushY }
        if (inside(p) && free(p)) return p
      }
    }
  }
  return null
}

/** 本轮的摆放：核心先放（双核并排作一块），非核心按面积从大到小贴边；放不下按梯度缩小重试，总面积超预算则不放 */
function layOut(sized: readonly Sized[], films: readonly SpreadFilm[], orientation: TableOrientation, t: Vec2, budget: number, rand: () => number): SpreadPlacement[] {
  const occupied: SpreadFilm[] = [...films]
  const placed: Array<Sized & Vec2> = []
  let used = 0

  const commit = (s: Sized, scale: number, pos: Vec2): void => {
    const area = s.c.area * scale * scale
    occupied.push({ id: s.c.photo.id, x: pos.x, y: pos.y, half: halfOf(s.c, scale) })
    placed.push({ ...s, scale, x: pos.x, y: pos.y })
    used += area
  }

  /** 单张：按梯度缩放，先用贴边（非核心）再网格搜索 */
  const placeSingle = (s: Sized, preferSide: boolean): boolean => {
    let lastScale = Number.NaN
    for (const step of SCALE_STEPS) {
      const scale = scaleOf(s.c, s.scale * step)
      if (scale === lastScale) continue
      lastScale = scale
      if (used + s.c.area * scale * scale > budget + EPS) continue
      const half = halfOf(s.c, scale)
      const pos = (preferSide ? findSideSpot(half, occupied, orientation, rand) : null) ?? findBlockSpot([{ half, offset: { x: 0, y: 0 } }], occupied, orientation, t, rand)
      if (!pos) continue
      commit(s, scale, pos)
      return true
    }
    return false
  }

  const cores = sized.filter((s) => s.c.core)
  if (cores.length === 2 && used + cores[0].area + cores[1].area <= budget + EPS) {
    const [a, b] = cores
    const ha = halfOf(a.c, a.scale)
    const hb = halfOf(b.c, b.scale)
    // 横向台面左右排、纵向台面上下排，间距 5 mm；次核沿另一轴随机错位 ≤ 主核半宽的 36%
    const stagger = (2 * unit(rand) - 1) * PAIR_STAGGER
    const members: BlockMember[] =
      orientation === 'landscape'
        ? [
            { half: ha, offset: { x: -(ha.x + SPREAD_GAP_MM / 2), y: 0 } },
            { half: hb, offset: { x: hb.x + SPREAD_GAP_MM / 2, y: stagger * ha.y } },
          ]
        : [
            { half: ha, offset: { x: 0, y: -(ha.y + SPREAD_GAP_MM / 2) } },
            { half: hb, offset: { x: stagger * ha.x, y: hb.y + SPREAD_GAP_MM / 2 } },
          ]
    const center = findBlockSpot(members, occupied, orientation, t, rand)
    if (center) {
      commit(a, a.scale, { x: center.x + members[0].offset.x, y: center.y + members[0].offset.y })
      commit(b, b.scale, { x: center.x + members[1].offset.x, y: center.y + members[1].offset.y })
    }
  }
  // 并排放不下（或只有一个核心）时各自单独放
  const laidIds = new Set(placed.map((p) => p.c.photo.id))
  for (const c of cores) {
    if (!laidIds.has(c.c.photo.id)) placeSingle(c, false)
  }

  // 非核心按面积从大到小（并列保持原顺序）
  const others = sized.filter((s) => !s.c.core).sort((p, q) => q.area - p.area)
  for (const s of others) placeSingle(s, true)

  // 按 photos 的原顺序输出
  return [...placed]
    .sort((p, q) => p.c.index - q.c.index)
    .map((p) => ({ id: p.c.photo.id, scale: p.scale, x: p.x, y: p.y }))
}

export function spreadPhotos(input: {
  orientation: TableOrientation
  films: readonly SpreadFilm[]
  photos: readonly SpreadPhoto[]
  rand: () => number
}): SpreadResult {
  const { orientation, films, photos, rand } = input
  const none: SpreadResult = { placements: [], outcome: 'full', left: photos.length }
  const capacity = SPREAD_MAX_ON_TABLE - films.length
  if (!photos.length || capacity <= 0) return none
  const chosen = photos.slice(0, capacity)
  const t = tableHalf(orientation)
  const usable = (2 * t.x - 2 * SPREAD_BAND_MM) * (2 * t.y - 2 * SPREAD_BAND_MM)
  const occupied = films.reduce((sum, f) => sum + 4 * f.half.x * f.half.y, 0)
  const budget = SPREAD_AREA_SHARE * usable - occupied
  if (budget <= 0) return none
  const candidates = describe(chosen, 2 * Math.min(t.x, t.y), rand)
  if (!candidates.length) return none

  let best: SpreadPlacement[] = []
  for (let attempt = 0; attempt < SPREAD_ATTEMPTS; attempt++) {
    const placed = layOut(sizeRound(candidates, Math.pow(SPREAD_SHRINK, attempt)), films, orientation, t, budget, rand)
    if (placed.length > best.length) best = placed
    if (best.length >= chosen.length) break
  }
  const outcome: SpreadOutcome = best.length === 0 ? 'full' : best.length < photos.length ? 'rest' : 'laid'
  return { placements: best, outcome, left: photos.length - best.length }
}
