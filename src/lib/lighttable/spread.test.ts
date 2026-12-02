import { describe, expect, it } from 'vitest'
import { scaleLimits } from './formats'
import { placeRange, tableHalf, type TableOrientation, type Vec2 } from './geometry'
import {
  SPREAD_AREA_SHARE,
  SPREAD_ATTEMPTS,
  SPREAD_BAND_MM,
  SPREAD_CORE_MIN_LONG_MM,
  SPREAD_GAP_MM,
  SPREAD_GRID_STEP_MM,
  SPREAD_MAX_ON_TABLE,
  SPREAD_MIN_LONG_MM,
  SPREAD_SHRINK,
  spreadPhotos,
  type SpreadFilm,
  type SpreadPhoto,
  type SpreadResult,
} from './spread'

/** 固定种子的线性同余随机源 */
const makeRand = (seed: number) => {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const FRAMES: Array<[number, number]> = [
  [36, 24],
  [24, 36],
  [56, 56],
  [38.05, 26.5],
  [168, 56],
  [36, 27],
  [26.5, 38.05],
  [35, 37.95],
  [58.2, 57.8],
  [36, 36],
]

const photos = (n: number): SpreadPhoto[] =>
  Array.from({ length: n }, (_, i) => {
    const [width, height] = FRAMES[i % FRAMES.length] ?? [36, 24]
    return { id: `p${i}`, frame: { width, height } }
  })

const films = (n: number): SpreadFilm[] =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, x: -120 + i * 12, y: 90, half: { x: 18, y: 12 } }))

/** 两张矩形照片的间隙：任一轴分离即不重叠 */
const clearance = (a: Vec2, ha: Vec2, b: Vec2, hb: Vec2): number => Math.max(Math.abs(a.x - b.x) - (ha.x + hb.x), Math.abs(a.y - b.y) - (ha.y + hb.y))

const budgetFor = (orientation: TableOrientation, fs: readonly SpreadFilm[]): number => {
  const t = tableHalf(orientation)
  const usable = (2 * t.x - 2 * SPREAD_BAND_MM) * (2 * t.y - 2 * SPREAD_BAND_MM)
  return SPREAD_AREA_SHARE * usable - fs.reduce((sum, f) => sum + 4 * f.half.x * f.half.y, 0)
}

/** 不变量 1–5：数量上限与顺序、预算、尺寸范围、位置与间距、结果类型 */
function expectInvariants(result: SpreadResult, orientation: TableOrientation, fs: readonly SpreadFilm[], ps: readonly SpreadPhoto[]): void {
  const cap = Math.min(ps.length, Math.max(0, SPREAD_MAX_ON_TABLE - fs.length))
  expect(result.placements.length).toBeLessThanOrEqual(cap)
  expect(result.left).toBe(ps.length - result.placements.length)
  // 按 photos 原顺序输出
  const order = ps.map((p) => p.id)
  const ids = result.placements.map((p) => p.id)
  expect(ids).toEqual(order.filter((id) => ids.includes(id)))
  expect(new Set(ids).size).toBe(ids.length)
  if (budgetFor(orientation, fs) <= 0) {
    expect(result.placements).toEqual([])
    expect(result.outcome).toBe('full')
    return
  }
  if (result.placements.length === 0) expect(result.outcome).toBe('full')
  else if (result.placements.length < ps.length) expect(result.outcome).toBe('rest')
  else expect(result.outcome).toBe('laid')

  const occupied = [...fs]
  let used = 0
  for (const p of result.placements) {
    const photo = ps.find((x) => x.id === p.id)
    if (!photo) throw new Error(`铺开放了不存在的照片 ${p.id}`)
    const limits = scaleLimits(photo.frame)
    expect(p.scale).toBeGreaterThanOrEqual(limits.min - 1e-9)
    expect(p.scale).toBeLessThanOrEqual(limits.max + 1e-9)
    const width = photo.frame.width * p.scale
    const height = photo.frame.height * p.scale
    expect(Math.max(width, height)).toBeGreaterThanOrEqual(SPREAD_MIN_LONG_MM - 1e-9)
    const half = { x: width / 2, y: height / 2 }
    const range = placeRange(half, orientation)
    expect(range).not.toBeNull()
    if (range) {
      expect(p.x).toBeGreaterThanOrEqual(range.min.x - 1e-9)
      expect(p.x).toBeLessThanOrEqual(range.max.x + 1e-9)
      expect(p.y).toBeGreaterThanOrEqual(range.min.y - 1e-9)
      expect(p.y).toBeLessThanOrEqual(range.max.y + 1e-9)
    }
    for (const o of occupied) expect(clearance(p, half, o, o.half)).toBeGreaterThanOrEqual(SPREAD_GAP_MM - 1e-9)
    occupied.push({ id: p.id, x: p.x, y: p.y, half })
    used += width * height
  }
  expect(used).toBeLessThanOrEqual(budgetFor(orientation, fs) + 1e-6)
}

describe('spreadPhotos 常量', () => {
  it('调参常量集中在文件顶部', () => {
    expect(SPREAD_MAX_ON_TABLE).toBe(10)
    expect(SPREAD_AREA_SHARE).toBe(0.4)
    expect(SPREAD_BAND_MM).toBe(10)
    expect(SPREAD_GAP_MM).toBe(5)
    expect(SPREAD_GRID_STEP_MM).toBe(3)
    expect(SPREAD_MIN_LONG_MM).toBe(13)
    expect(SPREAD_CORE_MIN_LONG_MM).toBe(40)
    expect(SPREAD_ATTEMPTS).toBe(7)
    expect(SPREAD_SHRINK).toBe(0.88)
  })
})

describe('spreadPhotos 铺开', () => {
  it('0 张：没有可放的', () => {
    const r = spreadPhotos({ orientation: 'landscape', films: [], photos: [], rand: makeRand(1) })
    expect(r).toEqual({ placements: [], outcome: 'full', left: 0 })
  })

  it('1 张：作为核心放大到台面短边附近，落在台面中间附近', () => {
    const r = spreadPhotos({ orientation: 'landscape', films: [], photos: photos(1), rand: makeRand(2) })
    expectInvariants(r, 'landscape', [], photos(1))
    expect(r.outcome).toBe('laid')
    const [p] = r.placements
    // 36 × 24 的单核：长边目标 0.6 × 210 = 126 mm，远在 190 mm 上限内
    expect(p.scale * 36).toBeCloseTo(126, 0)
    expect(Math.abs(p.x)).toBeLessThan(0.04 * 297 + 1)
    expect(Math.abs(p.y)).toBeLessThan(0.04 * 210 + 1)
  })

  it('5 张：至少一张核心 ≥ 40 mm，其余 ≥ 13 mm；两个方向都满足不变量', () => {
    for (const orientation of ['landscape', 'portrait'] as const) {
      const r = spreadPhotos({ orientation, films: [], photos: photos(5), rand: makeRand(3) })
      expectInvariants(r, orientation, [], photos(5))
      expect(r.outcome).toBe('laid')
      const longs = r.placements.map((p) => {
        const photo = photos(5).find((x) => x.id === p.id)
        return photo ? Math.max(photo.frame.width, photo.frame.height) * p.scale : 0
      })
      expect(Math.max(...longs)).toBeGreaterThanOrEqual(SPREAD_CORE_MIN_LONG_MM)
    }
  })

  it('12 张：台上最多 10 张，其余留着（rest）', () => {
    const ps = photos(12)
    const r = spreadPhotos({ orientation: 'landscape', films: [], photos: ps, rand: makeRand(4) })
    expectInvariants(r, 'landscape', [], ps)
    expect(r.placements).toHaveLength(10)
    expect(r.outcome).toBe('rest')
    expect(r.left).toBe(2)
  })

  it('台上已有 8 张：本次最多 2 张；已有 10 张则一张都不放', () => {
    const ps = photos(4)
    const r = spreadPhotos({ orientation: 'landscape', films: films(8), photos: ps, rand: makeRand(5) })
    expectInvariants(r, 'landscape', films(8), ps)
    expect(r.placements.length).toBeLessThanOrEqual(2)
    const full = spreadPhotos({ orientation: 'landscape', films: films(10), photos: ps, rand: makeRand(5) })
    expect(full).toEqual({ placements: [], outcome: 'full', left: 4 })
  })

  it('预算耗尽：台上已占面积超过 0.4 × 可用面积时一张都不放', () => {
    const big: SpreadFilm[] = [
      { id: 'b1', x: -70, y: 50, half: { x: 75, y: 50 } },
      { id: 'b2', x: 70, y: 50, half: { x: 75, y: 50 } },
      { id: 'b3', x: -70, y: -50, half: { x: 75, y: 50 } },
      { id: 'b4', x: 70, y: -50, half: { x: 75, y: 50 } },
      { id: 'b5', x: 0, y: 0, half: { x: 75, y: 50 } },
    ]
    expect(budgetFor('landscape', big)).toBeLessThan(0)
    const r = spreadPhotos({ orientation: 'landscape', films: big, photos: photos(3), rand: makeRand(6) })
    expect(r).toEqual({ placements: [], outcome: 'full', left: 3 })
  })

  it('预算紧张时部分放置：其余留着（rest）', () => {
    // 已占 2 × 112 × 88.6 ≈ 19846 mm²，剩约 1200 mm² 预算；4 张同为 36 × 24：
    // 核心最小 40 mm ≈ 1067 mm² 只在最后一轮经缩放梯度塞得下、塞下后剩余不够任何非核心；非核心单独最多放 3 张 → 必为 rest
    const fs: SpreadFilm[] = [
      { id: 'a', x: -60, y: 55, half: { x: 56, y: 44.3 } },
      { id: 'b', x: 60, y: -55, half: { x: 56, y: 44.3 } },
    ]
    const budget = budgetFor('landscape', fs)
    expect(budget).toBeGreaterThan(1100)
    expect(budget).toBeLessThan(1300)
    const ps: SpreadPhoto[] = Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, frame: { width: 36, height: 24 } }))
    const r = spreadPhotos({ orientation: 'landscape', films: fs, photos: ps, rand: makeRand(7) })
    expectInvariants(r, 'landscape', fs, ps)
    expect(r.outcome).toBe('rest')
    expect(r.placements.length).toBeGreaterThanOrEqual(1)
    expect(r.placements.length).toBeLessThanOrEqual(3)
  })

  it('确定性：同一随机序列得到同一结果', () => {
    const ps = photos(7)
    const a = spreadPhotos({ orientation: 'landscape', films: films(2), photos: ps, rand: makeRand(42) })
    const b = spreadPhotos({ orientation: 'landscape', films: films(2), photos: ps, rand: makeRand(42) })
    expect(a).toEqual(b)
    const c = spreadPhotos({ orientation: 'landscape', films: films(2), photos: ps, rand: makeRand(43) })
    expect(a.placements.length).toBeGreaterThan(0)
    // 不同种子不一定不同，但至少不能是全部种子都一样：这里只断言都能跑出合法结果
    expectInvariants(c, 'landscape', films(2), ps)
  })

  it('对任意随机序列都不违反预算与间距：多种子 × 多场景扫描', () => {
    const scenarios: Array<[TableOrientation, SpreadFilm[], number]> = [
      ['landscape', [], 3],
      ['landscape', [], 6],
      ['landscape', [], 10],
      ['portrait', [], 5],
      ['landscape', films(4), 6],
      ['portrait', films(7), 5],
    ]
    for (const [orientation, fs, n] of scenarios) {
      const ps = photos(n)
      for (let seed = 1; seed <= 25; seed++) {
        const r = spreadPhotos({ orientation, films: fs, photos: ps, rand: makeRand(seed) })
        expectInvariants(r, orientation, fs, ps)
      }
    }
  })

  it('极端随机源（恒 0、恒 1、NaN）也不崩溃且满足不变量', () => {
    const ps = photos(5)
    const sources: Array<() => number> = [() => 0, () => 1, () => Number.NaN, () => 0.999999]
    for (const rand of sources) {
      const r = spreadPhotos({ orientation: 'landscape', films: [], photos: ps, rand })
      expectInvariants(r, 'landscape', [], ps)
      expect(r.placements.length).toBeGreaterThan(0)
    }
  })

  it('双核概率：≥ 5 张约 70%、3–4 张约 30%（统计 200 个种子）', () => {
    // 小种子的 LCG 首个输出挤在 0.236–0.314，先用乘法散列打散；首个随机值正是「是否双核」的抽样
    const hashedRand = (seed: number) => {
      let s = Math.imul(seed, 2654435761) >>> 0
      return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0
        return s / 4294967296
      }
    }
    /** 核心目标长边：单核 0.6 × 210、双核 0.46 × 210（本轮缩小系数 × 0.88^k）；非核心目标 ≤ 0.36 × 210，不会撞上这两个值 */
    const coreCount = (r: SpreadResult, ps: readonly SpreadPhoto[]): number => {
      const longs = r.placements.map((p) => {
        const photo = ps.find((x) => x.id === p.id)
        return photo ? Math.max(photo.frame.width, photo.frame.height) * p.scale : 0
      })
      for (let k = 0; k < SPREAD_ATTEMPTS; k++) {
        const f = Math.pow(SPREAD_SHRINK, k)
        const dual = longs.filter((v) => Math.abs(v - 0.46 * 210 * f) < 0.05).length
        if (dual >= 2) return 2
        if (longs.some((v) => Math.abs(v - 0.6 * 210 * f) < 0.05)) return 1
      }
      return 0
    }
    for (const [n, lo, hi] of [
      [5, 0.6, 0.8],
      [3, 0.2, 0.4],
    ] as const) {
      const ps = photos(n)
      let dual = 0
      const seeds = 200
      for (let seed = 1; seed <= seeds; seed++) {
        const r = spreadPhotos({ orientation: 'landscape', films: [], photos: ps, rand: hashedRand(seed) })
        expectInvariants(r, 'landscape', [], ps)
        expect(r.outcome).toBe('laid')
        if (coreCount(r, ps) === 2) dual++
      }
      const ratio = dual / seeds
      expect(ratio).toBeGreaterThanOrEqual(lo)
      expect(ratio).toBeLessThanOrEqual(hi)
    }
  })

  it('外框异常（0 尺寸）的照片被跳过，不影响其它照片', () => {
    const zero: SpreadPhoto = { id: 'zero', frame: { width: 0, height: 0 } }
    const ok: SpreadPhoto = { id: 'ok', frame: { width: 36, height: 24 } }
    const r = spreadPhotos({ orientation: 'landscape', films: [], photos: [zero, ok], rand: makeRand(9) })
    expect(r.placements.map((p) => p.id)).toEqual(['ok'])
    expect(r.outcome).toBe('rest')
    expect(r.left).toBe(1)
    // 只有异常照片时一张都不放
    const only = spreadPhotos({ orientation: 'landscape', films: [], photos: [zero], rand: makeRand(9) })
    expect(only).toEqual({ placements: [], outcome: 'full', left: 1 })
  })
})
