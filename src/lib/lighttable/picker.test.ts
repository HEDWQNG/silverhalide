import { describe, expect, it } from 'vitest'
import { FILM_FORMATS, FORMAT_GROUPS } from './formats'
import { PICKER_RESERVED_HEIGHT_PX, TILE_CHROME_PX, TILE_GAP_PX, splitRows, tileScale, type TileGroup } from './picker'

/** 对话框里的三组画幅：135 / 120 / 宽幅，瓦片尺寸 = 画幅 gate（宽 × 高，mm） */
const groups: readonly TileGroup[] = FORMAT_GROUPS.map((g) => ({
  tiles: FILM_FORMATS.filter((f) => f.group === g.id).map((f) => ({ width: f.gate[0], height: f.gate[1] })),
}))

const gate = (id: string) => {
  const f = FILM_FORMATS.find((x) => x.id === id)
  if (!f) throw new Error(`未知画幅 ${id}`)
  return { width: f.gate[0], height: f.gate[1] }
}

/** 每一行的「画幅框宽 × k + 瓦片 chrome + 间距」 */
const rowWidthPx = (tiles: readonly { width: number }[], k: number) =>
  tiles.reduce((a, t) => a + t.width * k, 0) + tiles.length * TILE_CHROME_PX + (tiles.length - 1) * TILE_GAP_PX

describe('tileScale 每组一行（参考站 1440×900 与 1100×800 的对话框）', () => {
  it('横向 991×740：120 组的宽度约束胜出，k ≈ 2.51', () => {
    // 120 组 5 张宽度和 327 mm：(991 − 5·26 − 4·10) / 327 ≈ 2.511；高度约束 (740 − 192) / 56 ≈ 9.79 不绑定
    const { k, wrapped } = tileScale({ width: 991, height: 740 }, groups, 4)
    expect(wrapped).toBe(false)
    expect(k).toBeCloseTo((991 - 5 * 26 - 4 * 10) / 327, 6)
    expect(Math.abs(k - 2.51) / 2.51).toBeLessThan(0.02)
  })

  it('1100×800 下 496×640：仍是 120 组宽度约束，k ≈ 0.997（刚好不换行）', () => {
    const { k, wrapped } = tileScale({ width: 496, height: 640 }, groups, 4)
    expect(wrapped).toBe(false)
    expect(k).toBeCloseTo((496 - 5 * 26 - 4 * 10) / 327, 6)
    expect(Math.abs(k - 0.997) / 0.997).toBeLessThan(0.02)
  })

  it('高度约束按组内画幅框最大高度计算：矮对话框里 120 / 宽幅组的 56 mm 胜出', () => {
    // 991 宽时宽度约束 2.51，高度 (300 − 192) / 56 ≈ 1.93 更小
    const { k, wrapped } = tileScale({ width: 991, height: 300 }, groups, 4)
    expect(wrapped).toBe(false)
    expect(k).toBeCloseTo((300 - PICKER_RESERVED_HEIGHT_PX) / 56, 6)
  })

  it('上限 2 × pxPerMm：屏幕上 1 mm 不到半像素时瓦片不按真实比例放大', () => {
    const { k, wrapped } = tileScale({ width: 991, height: 740 }, groups, 1)
    expect(wrapped).toBe(false)
    expect(k).toBe(2)
  })

  it('单组单张：宽度约束扣除一份 chrome，不扣间距', () => {
    const { k, wrapped } = tileScale({ width: 300, height: 500 }, [{ tiles: [gate('120_6x17')] }], 4)
    expect(wrapped).toBe(false)
    expect(k).toBeCloseTo((300 - 26) / 168, 6)
  })
})

describe('splitRows 换行拆分（每行不超过 3 张，画幅框宽度之和不超过上限）', () => {
  it('135 组一行两张、120 组拆成 3 + 2、宽幅组拆成 2 + 1', () => {
    const rows = splitRows(groups)
    expect(rows.map((r) => r.tiles.map((t) => t.width))).toEqual([
      [36, 18],
      [41.5, 56, 69.5],
      [76, 84],
      [65, 112],
      [168],
    ])
  })

  it('空组不产生行；单张超宽的画幅独占一行', () => {
    expect(splitRows([{ tiles: [] }])).toEqual([])
    expect(splitRows([{ tiles: [gate('120_6x17')] }]).map((r) => r.tiles.length)).toEqual([1])
  })
})

describe('tileScale 换行分支（k < 0.95 时）', () => {
  it('窄对话框：wrapped = true，k 落在 [0.45, 2 × pxPerMm]，每行宽度都不超过内容区', () => {
    const box = { width: 400, height: 640 }
    const { k, wrapped } = tileScale(box, groups, 4)
    expect(wrapped).toBe(true)
    expect(k).toBeGreaterThanOrEqual(0.45)
    expect(k).toBeLessThanOrEqual(8)
    for (const row of splitRows(groups)) {
      expect(rowWidthPx(row.tiles, k)).toBeLessThanOrEqual(box.width + 1e-6)
    }
    // 最紧的一行是 120 组前三张（宽度和 167 mm）：k = (400 − 3·26 − 2·10) / 167
    expect(k).toBeCloseTo((400 - 3 * 26 - 2 * 10) / 167, 6)
  })

  it('换行后受高度约束：(高 − 192 − 多出的行数·行高) / Σ 每组最高行', () => {
    // 450 宽时每组一行的 120 组约束 (450 − 170) / 327 ≈ 0.86 → 换行；换行后各行宽度约束都 > 2.1，
    // 5 行 − 3 组 = 2 行额外，每组最高行 24 + 56 + 56 = 136 mm → (400 − 192 − 2·32) / 136 ≈ 1.06 胜出
    const box = { width: 450, height: 400 }
    const { k, wrapped } = tileScale(box, groups, 4)
    expect(wrapped).toBe(true)
    expect(k).toBeCloseTo((400 - 192 - 2 * 32) / 136, 6)
    for (const row of splitRows(groups)) {
      expect(rowWidthPx(row.tiles, k)).toBeLessThanOrEqual(box.width + 1e-6)
    }
  })

  it('行高不均时按「组内最高行」求和，而不是只看第一行', () => {
    // 一组拆成 3 + 1 两行，第二行（400 mm 高）才是最高行：高度预算 (500 − 192 − 32) / 400 = 0.69
    const uneven: TileGroup[] = [{ tiles: [{ width: 50, height: 10 }, { width: 50, height: 10 }, { width: 50, height: 10 }, { width: 50, height: 400 }] }]
    const { k, wrapped } = tileScale({ width: 300, height: 500 }, uneven, 4)
    expect(wrapped).toBe(true)
    expect(k).toBeCloseTo((500 - PICKER_RESERVED_HEIGHT_PX - 32) / 400, 6)
    // 旧实现拿首行 10 mm 当最高行，会得到受宽度约束的 1.347（内容纵向溢出）
    expect(k).toBeLessThan(1)
  })

  it('过窄时钳到下限 0.45；上限仍受 2 × pxPerMm 约束', () => {
    expect(tileScale({ width: 120, height: 640 }, groups, 4)).toEqual({ k: 0.45, wrapped: true })
    // 0.45 高于 2 × 0.15 → 以 2 × pxPerMm 为准
    expect(tileScale({ width: 120, height: 640 }, groups, 0.15).k).toBeCloseTo(0.3, 6)
  })
})

describe('tileScale 边界', () => {
  it('没有瓦片时 k = 0、不换行', () => {
    expect(tileScale({ width: 991, height: 740 }, [], 4)).toEqual({ k: 0, wrapped: false })
    expect(tileScale({ width: 991, height: 740 }, [{ tiles: [] }], 4)).toEqual({ k: 0, wrapped: false })
  })

  it('空组不参与约束', () => {
    const withEmpty = [...groups, { tiles: [] }]
    expect(tileScale({ width: 991, height: 740 }, withEmpty, 4)).toEqual(tileScale({ width: 991, height: 740 }, groups, 4))
  })
})
