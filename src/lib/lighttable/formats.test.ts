import { describe, expect, it } from 'vitest'
import type { LighttableItem } from '../../store/lighttable'
import {
  FILM_FORMATS,
  FORMAT_GROUPS,
  FREE_LONG_SIDE_MM,
  MAX_LONG_SIDE_MM,
  MIN_SHORT_SIDE_MM,
  chooseFrame,
  formatSizeLabel,
  frameExtent,
  frameOf,
  freeFrameSize,
  getFormat,
  scaleLimits,
  snapScale,
  type FormatId,
  type KindFilter,
} from './formats'

/** 最小照片项：135 仅画幅横放 36 × 24 */
const makeItem = (patch: Partial<LighttableItem> = {}): LighttableItem => ({
  id: 'a',
  name: 'a',
  file: new Blob(['x']),
  thumbUrl: '',
  pxWidth: 3000,
  pxHeight: 2000,
  border: false,
  format: '135',
  kinds: null,
  free: false,
  scale: 1,
  rotation: 0,
  onTable: true,
  x: 0,
  y: 0,
  ...patch,
})

describe('FILM_FORMATS 画幅目录', () => {
  it('按对话框顺序列出 10 个画幅，字段与画幅表一致', () => {
    expect(FILM_FORMATS.map((f) => f.id)).toEqual([
      '135',
      '135_half',
      '120_645',
      '120_6x6',
      '120_6x7',
      '120_6x8',
      '120_6x9',
      '135_xpan',
      '120_6x12',
      '120_6x17',
    ])
    expect(FILM_FORMATS.map((f) => f.group)).toEqual([
      '135',
      '135',
      '120',
      '120',
      '120',
      '120',
      '120',
      'panoramic',
      'panoramic',
      'panoramic',
    ])
    expect(FILM_FORMATS.map((f) => f.label)).toEqual([
      '135',
      '半格',
      '645',
      '6×6',
      '6×7',
      '6×8',
      '6×9',
      'XPan',
      '6×12',
      '6×17',
    ])
    expect(FILM_FORMATS.map((f) => f.film)).toEqual([35, 35, 61, 61, 61, 61, 61, 35, 61, 61])
    expect(FILM_FORMATS.map((f) => f.perforated)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
    ])
    // 只有半格带 pair
    expect(FILM_FORMATS.filter((f) => f.pair !== undefined).map((f) => f.id)).toEqual(['135_half'])
    expect(getFormat('135_half').pair).toBe(37)
  })

  it('getFormat 按 id 取画幅；未知 id 快速失败', () => {
    expect(getFormat('120_6x7')).toMatchObject({ gate: [69.5, 56], across: 56, along: 69.5 })
    expect(getFormat('135')).toMatchObject({ gate: [36, 24], across: 24.3, along: 36.25 })
    expect(() => getFormat('8mm' as FormatId)).toThrow(/8mm/)
  })

  it('FORMAT_GROUPS 分组标题：135 / 120 / 宽幅', () => {
    expect(FORMAT_GROUPS).toEqual([
      { id: '135', label: '135' },
      { id: '120', label: '120' },
      { id: 'panoramic', label: '宽幅' },
    ])
  })
})

describe('formatSizeLabel 页面尺寸文案', () => {
  it('按 gate 输出「宽 × 高 mm」', () => {
    expect(formatSizeLabel(getFormat('135'))).toBe('36 × 24 mm')
    expect(formatSizeLabel(getFormat('135_half'))).toBe('18 × 24 mm')
    expect(formatSizeLabel(getFormat('120_645'))).toBe('41.5 × 56 mm')
  })
})

describe('frameExtent 三种外框尺寸', () => {
  // 每行：id、strip（across × along）、filed、plain
  const table: Array<[FormatId, [number, number], [number, number], [number, number]]> = [
    ['135', [35, 37.95], [26.5, 38.05], [24, 36]],
    ['135_half', [35, 18.9], [26.2, 19.8], [24, 18]],
    ['120_645', [61, 44.9], [58.2, 43.3], [56, 41.5]],
    ['120_6x6', [61, 59.4], [58.2, 57.8], [56, 56]],
    ['120_6x7', [61, 72.9], [58.2, 71.3], [56, 69.5]],
    ['120_6x8', [61, 79.4], [58.2, 77.8], [56, 76]],
    ['120_6x9', [61, 87.4], [58.2, 85.8], [56, 84]],
    ['135_xpan', [35, 66.7], [26.2, 66.8], [24, 65]],
    ['120_6x12', [61, 115.4], [58.2, 113.8], [56, 112]],
    ['120_6x17', [61, 171.4], [58.2, 169.8], [56, 168]],
  ]

  it('10 个画幅 × 3 种外框共 30 个尺寸逐项吻合', () => {
    for (const [id, strip, filed, plain] of table) {
      const format = getFormat(id)
      const kinds = ['strip', 'filed', 'plain'] as const
      const expected = [strip, filed, plain]
      kinds.forEach((kind, i) => {
        const ext = frameExtent(format, kind)
        expect(ext.kind).toBe(kind)
        expect(ext.across).toBeCloseTo(expected[i][0], 6)
        expect(ext.along).toBeCloseTo(expected[i][1], 6)
      })
    }
  })

  it('paired 只对带 pair 的画幅的 plain 生效：半格配对 24 × 37', () => {
    expect(frameExtent(getFormat('135_half'), 'plain', true)).toMatchObject({ across: 24, along: 37 })
    // strip / filed 不受 paired 影响
    expect(frameExtent(getFormat('135_half'), 'strip', true).along).toBeCloseTo(18.9, 6)
    expect(frameExtent(getFormat('135_half'), 'filed', true).along).toBeCloseTo(19.8, 6)
    // 无 pair 的画幅忽略 paired
    expect(frameExtent(getFormat('135'), 'plain', true).along).toBeCloseTo(36, 6)
  })
})

describe('chooseFrame 自动选外框与方向', () => {
  it('3:2 横图配 135 画幅：整条 / 单格比例偏差过大被淘汰，选仅画幅横向', () => {
    const c = chooseFrame({ format: getFormat('135'), width: 3000, height: 2000, border: false, kinds: null })
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('landscape')
    expect(c.paired).toBe(false)
    expect(c.width).toBeCloseTo(36, 6)
    expect(c.height).toBeCloseTo(24, 6)
  })

  it('竖图配 135 画幅：选仅画幅竖向 24 × 36', () => {
    const c = chooseFrame({ format: getFormat('135'), width: 2000, height: 3000, border: false, kinds: null })
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('portrait')
    expect(c.width).toBeCloseTo(24, 6)
    expect(c.height).toBeCloseTo(36, 6)
  })

  it('默认不自动判断片边：整条比例的照片也只按画幅开口摆放；用户手动开片边才选 strip', () => {
    // 35 mm 整条：画幅沿胶片 37.95 × 横跨 35，图片宽高比 ≈ 35 / 37.95
    const w = 3500
    const h = 3795
    // 默认（kinds 为 null）：不猜片边，按 135 开口竖向 contain → 24 × 26.02
    const auto = chooseFrame({ format: getFormat('135'), width: w, height: h, border: true, kinds: null })
    expect(auto.kind).toBe('plain')
    expect(auto.orientation).toBe('portrait')
    expect(auto.width).toBeCloseTo(24, 6)
    expect(auto.height).toBeCloseTo(26.0228, 3)
    // 用户手动打开片边：在 strip / filed 里取比例最贴合者 → strip 竖向，短边 = 胶片整宽 35
    const edged = chooseFrame({ format: getFormat('135'), width: w, height: h, border: false, kinds: ['strip', 'filed'] })
    expect(edged.kind).toBe('strip')
    expect(edged.orientation).toBe('portrait')
    expect(edged.width).toBeCloseTo(35, 6)
    expect(edged.height).toBeCloseTo(37.95, 6)
  })

  it('暗边检测不参与判断：同一张图无论 border 真假，默认都按画幅开口摆放', () => {
    // 图片比例恰好等于 filed 横向（38.05 / 26.5）；旧实现会因暗边选 filed，现在不猜
    const input = { format: getFormat('135'), width: 3805, height: 2650 }
    const withBorder = chooseFrame({ ...input, border: true, kinds: null })
    const noBorder = chooseFrame({ ...input, border: false, kinds: null })
    expect(withBorder).toEqual(noBorder)
    expect(withBorder.kind).toBe('plain')
    // 若用户手动开片边，暗边与否同样不影响：都选比例更贴合的 filed
    expect(chooseFrame({ ...input, border: true, kinds: ['strip', 'filed'] }).kind).toBe('filed')
    expect(chooseFrame({ ...input, border: false, kinds: ['strip', 'filed'] }).kind).toBe('filed')
  })

  it('手动开片边不设容差：3:2 横图在 135 上直接在 strip / filed 里取比例最接近者（filed 横向），上台矩形随图片比例', () => {
    // 3:2 对 filed 的偏差 0.0437 > 0.03，自动模式下会被淘汰；手动开片边时不淘汰，filed 横向偏差仍小于 strip
    const c = chooseFrame({
      format: getFormat('135'),
      width: 3000,
      height: 2000,
      border: false,
      kinds: ['strip', 'filed'],
    })
    expect(c.kind).toBe('filed')
    expect(c.orientation).toBe('landscape')
    // 短边 = across + 2.2 = 26.5，长边随图片比例 → 39.75（不是标称的 38.05）
    expect(c.width).toBeCloseTo(39.75, 6)
    expect(c.height).toBeCloseTo(26.5, 6)
    // 对照：同样的图自动模式（kinds 为 null）选 plain
    expect(chooseFrame({ format: getFormat('135'), width: 3000, height: 2000, border: false, kinds: null }).kind).toBe('plain')
  })

  it('手动关片边（kinds 为 [plain]）时不设容差，比例离 plain 很远的图也选 plain', () => {
    // 3:2 竖图（宽高比 0.667）在自动模式下也是 plain；这里只验证 kinds 限定后仍能正常给出图片矩形
    const c = chooseFrame({ format: getFormat('135'), width: 2000, height: 3000, border: true, kinds: ['plain'] })
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('portrait')
    expect(c.width).toBeCloseTo(24, 6)
    expect(c.height).toBeCloseTo(36, 6)
  })

  it('kinds 只允许仅画幅时直接选仅画幅，不再考虑片边', () => {
    const c = chooseFrame({
      format: getFormat('135'),
      width: 3500,
      height: 3795,
      border: true,
      kinds: ['plain'],
    })
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('portrait')
  })

  it('半格画幅按图片比例区分单格与配对：37:24 的图选配对 37 × 24', () => {
    const c = chooseFrame({ format: getFormat('135_half'), width: 3700, height: 2400, border: false, kinds: null })
    expect(c.kind).toBe('plain')
    expect(c.paired).toBe(true)
    expect(c.orientation).toBe('landscape')
    expect(c.width).toBeCloseTo(37, 6)
    expect(c.height).toBeCloseTo(24, 6)
    // 3:4 竖图 → 单格 18 × 24：半格 along(18) < across(24)，landscape 候选 = (along, across) 正是这个竖长的框
    const single = chooseFrame({ format: getFormat('135_half'), width: 1800, height: 2400, border: false, kinds: null })
    expect(single.paired).toBe(false)
    expect(single.orientation).toBe('landscape')
    expect(single.width).toBeCloseTo(18, 6)
    expect(single.height).toBeCloseTo(24, 6)
  })

  it('得分并列取先出现的候选：6×6 正方形图两个方向等价，取竖向', () => {
    const c = chooseFrame({ format: getFormat('120_6x6'), width: 1000, height: 1000, border: false, kinds: null })
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('portrait')
    expect(c.width).toBeCloseTo(56, 6)
    expect(c.height).toBeCloseTo(56, 6)
  })
})

describe('上台矩形 = 图片自身矩形（契约 §1 第 6、7 条，参考站实测锚点，135 画幅）', () => {
  const f135 = getFormat('135')
  const pick = (width: number, height: number, kinds: KindFilter | null = null, border = false) =>
    chooseFrame({ format: f135, width, height, border, kinds })

  it('3:2 横图仅画幅 → 36.0 × 24.0（图片恰与画幅同比例，两边都贴住）', () => {
    const c = pick(3000, 2000)
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('landscape')
    expect(c.width).toBeCloseTo(36.0, 1)
    expect(c.height).toBeCloseTo(24.0, 1)
  })

  it('4:3 手机照片仅画幅 → 32 × 24（图片贴住短边、不裁切不留白；旧读法会错成 36 × 24）', () => {
    const c = pick(4000, 3000)
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('landscape')
    expect(c.width).toBeCloseTo(32, 1)
    expect(c.height).toBeCloseTo(24, 1)
  })

  it('16:9 → 36.0 × 20.25；9:16 竖图 → 20.25 × 36.0', () => {
    const wide = pick(1600, 900)
    expect(wide.orientation).toBe('landscape')
    expect(wide.width).toBeCloseTo(36.0, 1)
    expect(wide.height).toBeCloseTo(20.25, 1)
    const tall = pick(900, 1600)
    expect(tall.orientation).toBe('portrait')
    expect(tall.width).toBeCloseTo(20.25, 1)
    expect(tall.height).toBeCloseTo(36.0, 1)
  })

  it('1:1 → 24 × 24（取横竖皆可，短边贴住画幅短边）', () => {
    const c = pick(1000, 1000)
    expect(c.kind).toBe('plain')
    expect(c.width).toBeCloseTo(24, 1)
    expect(c.height).toBeCloseTo(24, 1)
  })

  it('6:7 竖图 → 24.0 × 28.0', () => {
    const c = pick(600, 700)
    expect(c.kind).toBe('plain')
    expect(c.orientation).toBe('portrait')
    expect(c.width).toBeCloseTo(24.0, 1)
    expect(c.height).toBeCloseTo(28.0, 1)
  })

  it('3:2 图手动开片边 → 单格 39.75 × 26.5（短边 = across + 2.2，长边随图片比例；参考站文案 39.8 × 26.5）', () => {
    const c = pick(3000, 2000, ['strip', 'filed'])
    expect(c.kind).toBe('filed')
    expect(c.orientation).toBe('landscape')
    expect(c.width).toBeCloseTo(39.75, 1)
    expect(c.height).toBeCloseTo(26.5, 1)
  })

  it('参考站 strip135 测试图（1518 × 1400，比例 1.084）：默认按画幅开口 26.0 × 24.0；用户手动开片边 → 整条 38.0 × 35.0', () => {
    // 默认（kinds 为 null）：不猜片边，k = min(36 / 1518, 24 / 1400) = 24 / 1400 → 26.02 × 24
    const auto = pick(1518, 1400, null, true)
    expect(auto.kind).toBe('plain')
    expect(auto.orientation).toBe('landscape')
    expect(auto.width).toBeCloseTo(26.0, 1)
    expect(auto.height).toBeCloseTo(24.0, 1)
    // 用户手动打开片边：整条，短边 = 胶片宽 35，长边 1518 × (35 / 1400) = 37.95（按 0.1 mm 显示为 38.0）
    const strip = pick(1518, 1400, ['strip', 'filed'])
    expect(strip.kind).toBe('strip')
    expect(strip.orientation).toBe('landscape')
    expect(strip.height).toBeCloseTo(35.0, 1)
    expect(Math.round(strip.width * 10) / 10).toBeCloseTo(38.0, 6)
    // 手动关闭片边：仍按画幅开口
    const plain = pick(1518, 1400, ['plain'])
    expect(plain.kind).toBe('plain')
    expect(plain.width).toBeCloseTo(26.0, 1)
    expect(plain.height).toBeCloseTo(24.0, 1)
  })

  it('竖图配整条 / 单格：短边同样取胶片宽 / across + 2.2，宽高随图片方向互换', () => {
    // 2000 × 3000 竖图：filed 竖向 k = 26.5 / 2000 → 26.5 × 39.75；strip 竖向 k = 35 / 2000 → 35 × 52.5
    const filed = pick(2000, 3000, ['filed'])
    expect(filed.orientation).toBe('portrait')
    expect(filed.width).toBeCloseTo(26.5, 6)
    expect(filed.height).toBeCloseTo(39.75, 6)
    const strip = pick(2000, 3000, ['strip'])
    expect(strip.orientation).toBe('portrait')
    expect(strip.width).toBeCloseTo(35, 6)
    expect(strip.height).toBeCloseTo(52.5, 6)
  })

  it('图片尺寸为 0、负数或非有限时上台矩形为 0 × 0，不产生 NaN / Infinity', () => {
    expect(pick(0, 0)).toMatchObject({ kind: 'plain', width: 0, height: 0 })
    expect(pick(0, 2000, ['strip', 'filed'])).toMatchObject({ width: 0, height: 0 })
    expect(pick(-3, 2)).toMatchObject({ width: 0, height: 0 })
    expect(pick(Number.NaN, 2000)).toMatchObject({ width: 0, height: 0 })
    // Infinity 此前穿过 (> 0) 守卫：k = min(36 / Infinity, …) = 0，Infinity × 0 = NaN
    expect(pick(Number.POSITIVE_INFINITY, 2000)).toMatchObject({ width: 0, height: 0 })
    expect(pick(3000, Number.POSITIVE_INFINITY, ['strip', 'filed'])).toMatchObject({ width: 0, height: 0 })
    expect(pick(Number.NEGATIVE_INFINITY, 2000)).toMatchObject({ width: 0, height: 0 })
  })
})

describe('freeFrameSize 自由照片外框', () => {
  it('长边固定 36 mm，保持图片比例', () => {
    expect(freeFrameSize(4000, 3000).width).toBeCloseTo(36, 6)
    expect(freeFrameSize(4000, 3000).height).toBeCloseTo(27, 6)
    expect(freeFrameSize(3000, 4000).width).toBeCloseTo(27, 6)
    expect(freeFrameSize(3000, 4000).height).toBeCloseTo(36, 6)
    expect(freeFrameSize(1000, 1000).width).toBeCloseTo(36, 6)
    expect(freeFrameSize(1000, 1000).height).toBeCloseTo(36, 6)
  })

  it('尺寸非正（0 / 负数）或非有限时返回 0 × 0，不产生负尺寸 / NaN', () => {
    expect(freeFrameSize(0, 0)).toEqual({ width: 0, height: 0 })
    // 负宽此前穿过 max(width, height) > 0 的守卫，给出 −54 × 36
    expect(freeFrameSize(-3, 2)).toEqual({ width: 0, height: 0 })
    expect(freeFrameSize(2, -3)).toEqual({ width: 0, height: 0 })
    // Infinity：k = 36 / Infinity = 0，Infinity × 0 = NaN
    expect(freeFrameSize(Number.POSITIVE_INFINITY, 100)).toEqual({ width: 0, height: 0 })
    expect(freeFrameSize(100, Number.POSITIVE_INFINITY)).toEqual({ width: 0, height: 0 })
    expect(freeFrameSize(Number.NaN, 100)).toEqual({ width: 0, height: 0 })
  })
})

describe('scaleLimits 照片缩放范围', () => {
  it('最短边 ≥ 10 mm、最长边 ≤ 190 mm', () => {
    expect(scaleLimits({ width: 36, height: 24 }).min).toBeCloseTo(10 / 24, 6)
    expect(scaleLimits({ width: 36, height: 24 }).max).toBeCloseTo(190 / 36, 6)
    expect(scaleLimits({ width: 168, height: 56 }).min).toBeCloseTo(10 / 56, 6)
    expect(scaleLimits({ width: 168, height: 56 }).max).toBeCloseTo(190 / 168, 6)
  })

  it('细长外框：最短边 10 mm 的下限不能超过最长边 190 mm 的上限（封顶生效）', () => {
    expect(scaleLimits({ width: 400, height: 10 })).toEqual({ min: 190 / 400, max: 190 / 400 })
  })

  it('零尺寸或负尺寸外框锁死 scale = 1，不产生 Infinity', () => {
    expect(scaleLimits({ width: 0, height: 0 })).toEqual({ min: 1, max: 1 })
    expect(scaleLimits({ width: 36, height: 0 })).toEqual({ min: 1, max: 1 })
    expect(scaleLimits({ width: -5, height: 10 })).toEqual({ min: 1, max: 1 })
  })

  it('三个范围常量由 formats 导出：最短边 10、最长边 190、自由照片长边 36', () => {
    expect([MIN_SHORT_SIDE_MM, MAX_LONG_SIDE_MM, FREE_LONG_SIDE_MM]).toEqual([10, 190, 36])
  })
})

describe('frameOf 照片项的外框尺寸', () => {
  it('有画幅 → chooseFrame 的结果 × scale；无画幅 → freeFrameSize × scale', () => {
    expect(frameOf(makeItem())).toEqual({ width: 36, height: 24 })
    expect(frameOf(makeItem({ pxWidth: 2000, pxHeight: 3000 }))).toEqual({ width: 24, height: 36 })
    expect(frameOf(makeItem({ scale: 1.5 }))).toEqual({ width: 54, height: 36 })
    expect(frameOf(makeItem({ format: null }))).toEqual({ width: 36, height: 24 })
    expect(frameOf(makeItem({ format: null, scale: 0.5 }))).toEqual({ width: 18, height: 12 })
  })
})

describe('snapScale 吸附到 1', () => {
  const limits = { min: 10 / 24, max: 190 / 36 }

  it('先钳进范围', () => {
    expect(snapScale(0.01, 1, limits)).toBeCloseTo(10 / 24, 6)
    expect(snapScale(99, 1, limits)).toBeCloseTo(190 / 36, 6)
  })

  it('离 1 不到 0.04 时吸附回 1；恰好 0.04 不吸附', () => {
    expect(snapScale(1.039, 1.1, limits)).toBe(1)
    expect(snapScale(0.961, 0.9, limits)).toBe(1)
    expect(snapScale(1.04, 1.1, limits)).toBeCloseTo(1.04, 6)
    expect(snapScale(0.96, 0.9, limits)).toBeCloseTo(0.96, 6)
  })

  it('从 previous 的一侧跨过 1 时吸附回 1', () => {
    expect(snapScale(1.2, 0.9, limits)).toBe(1)
    expect(snapScale(0.8, 1.1, limits)).toBe(1)
    // 同侧不吸附
    expect(snapScale(1.2, 1.1, limits)).toBeCloseTo(1.2, 6)
    expect(snapScale(0.8, 0.9, limits)).toBeCloseTo(0.8, 6)
  })

  it('1 不在范围内时不吸附，只钳范围', () => {
    expect(snapScale(1.02, 1.02, { min: 1.02, max: 5 })).toBe(1.02)
    expect(snapScale(1.5, 1.5, { min: 1.02, max: 5 })).toBe(1.5)
    expect(snapScale(0.98, 0.98, { min: 0.2, max: 0.98 })).toBe(0.98)
  })

  it('非有限的输入回落到 previous（previous 也非有限则为 1）；Infinity 仍按钳范围处理', () => {
    expect(snapScale(Number.NaN, 1, limits)).toBe(1)
    expect(snapScale(Number.NaN, 1.3, limits)).toBeCloseTo(1.3, 6)
    expect(snapScale(Number.NaN, Number.NaN, limits)).toBe(1)
    expect(snapScale(Number.POSITIVE_INFINITY, 1, limits)).toBeCloseTo(190 / 36, 6)
  })
})
