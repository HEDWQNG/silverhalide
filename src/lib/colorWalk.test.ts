import { describe, expect, it, vi } from 'vitest'
import { normToPixels } from './crop'
import {
  COLOR_RATIO_DEFAULT,
  COLOR_WALK_MIN_ASPECT,
  SPLIT_MAX,
  SPLIT_MIN,
  colorWalkAspect,
  colorWalkFileName,
  colorWalkOutputSize,
  colorWalkPreviewSize,
  drawColorWalk,
  formatColorWalkDate,
  getTextColor,
  hexToRgb,
  initialColorWalkLayout,
  lerpColor,
  pickColorPair,
  randomColorPair,
  rgbToHex,
  splitHeights,
  todayIso,
  wrapText,
  type ColorWalkRenderOptions,
} from './colorWalk'

/** 最小 Canvas 2D mock：记录绘制调用，measureText 按字符数估算宽度 */
function makeCtx() {
  const calls: { op: string; args: unknown[] }[] = []
  const rec = (op: string, args: unknown[] = []) => calls.push({ op, args })
  const ctx = {
    calls,
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    font: '',
    imageSmoothingQuality: '',
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillRect: (...a: number[]) => rec('fillRect', a),
    drawImage: (...a: unknown[]) => rec('drawImage', a),
    fillText: (...a: unknown[]) => rec('fillText', a),
    beginPath: () => rec('beginPath'),
    moveTo: (...a: number[]) => rec('moveTo', a),
    lineTo: (...a: number[]) => rec('lineTo', a),
    stroke: () => rec('stroke'),
    save: () => rec('save'),
    restore: () => rec('restore'),
    rect: (...a: number[]) => rec('rect', a),
    clip: () => rec('clip'),
    measureText: (text: string) => ({ width: text.length * 10 }),
  }
  return ctx
}

const baseOpts = (patch: Partial<ColorWalkRenderOptions> = {}): ColorWalkRenderOptions => ({
  title: 'Colors, Moments',
  date: '2026-05-20',
  showDevice: false,
  device: '',
  split: 0.5,
  fontSize: 40,
  color1: '#c9bba8',
  color2: '#8b9dc3',
  colorRatio: 0.5,
  crop: { x: 0, y: 0, width: 4000, height: 2800 },
  ...patch,
})

describe('ColorWalk 颜色工具', () => {
  it('hexToRgb 支持三位/六位并拒绝非法值', () => {
    expect(hexToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255 })
    expect(hexToRgb('#c9bba8')).toEqual({ r: 201, g: 187, b: 168 })
    expect(hexToRgb('not-a-color')).toEqual({ r: 0, g: 0, b: 0 })
  })

  it('lerpColor 端点与中点', () => {
    expect(lerpColor('#000000', '#ffffff', 0)).toBe('#000000')
    expect(lerpColor('#000000', '#ffffff', 1)).toBe('#ffffff')
    expect(lerpColor('#000000', '#ffffff', 0.5)).toBe('#808080')
  })

  it('rgbToHex 钳制越界通道', () => {
    expect(rgbToHex({ r: -20, g: 300, b: 127.6 })).toBe('#00ff80')
  })

  it('getTextColor 浅底近黑、深底米白', () => {
    expect(getTextColor('#f8f5f0')).toBe('#1c1917')
    expect(getTextColor('#1c1917')).toBe('#faf9f7')
  })

  it('pickColorPair 取最暖与最冷两色', () => {
    expect(pickColorPair(['#3355ff', '#ff5522', '#44aa66'])).toEqual({
      color1: '#ff5522',
      color2: '#3355ff',
    })
  })

  it('pickColorPair 空色板回退默认配色', () => {
    expect(pickColorPair([])).toEqual({ color1: '#c9bba8', color2: '#8b9dc3' })
  })

  it('randomColorPair 从色板抽两个不同颜色', () => {
    const values = [0, 0.4]
    let i = 0
    const rand = () => values[i++ % values.length]
    const pair = randomColorPair(['#111111', '#222222', '#333333'], rand)
    expect(pair.color1).not.toBe(pair.color2)
    expect(['#111111', '#222222', '#333333']).toContain(pair.color1)
    expect(['#111111', '#222222', '#333333']).toContain(pair.color2)
  })

  it('randomColorPair 无色板时仍生成一对合法配色', () => {
    const pair = randomColorPair([])
    expect(pair.color1).toMatch(/^#[0-9a-f]{6}$/)
    expect(pair.color2).toMatch(/^#[0-9a-f]{6}$/)
    expect(pair.color1).not.toBe(pair.color2)
  })
})

describe('ColorWalk 日期与尺寸', () => {
  it('todayIso 使用本地年月日', () => {
    expect(todayIso(new Date(2026, 0, 2))).toBe('2026-01-02')
  })

  it('formatColorWalkDate 输出 NOVEMBER 30,2026 格式，空值隐藏', () => {
    expect(formatColorWalkDate('2026-11-30')).toBe('NOVEMBER 30,2026')
    expect(formatColorWalkDate('2026-05-20')).toBe('MAY 20,2026')
    expect(formatColorWalkDate('2026-01-02')).toBe('JANUARY 2,2026')
    expect(formatColorWalkDate('2026-13-01')).toBe('')
    expect(formatColorWalkDate('')).toBe('')
    expect(formatColorWalkDate('bad')).toBe('')
  })

  it('splitHeights 两段相加等于总高', () => {
    const { topH, botH } = splitHeights(1400, 0.5)
    expect(topH).toBe(700)
    expect(topH + botH).toBe(1400)
  })

  it('colorWalkAspect = 裁剪区宽高比 × 照片区占比', () => {
    expect(colorWalkAspect({ x: 0, y: 0, width: 4000, height: 3000 }, 0.5)).toBeCloseTo(2 / 3, 6)
    expect(colorWalkAspect({ x: 0, y: 0, width: 3000, height: 4000 }, 0.5)).toBeCloseTo(3 / 8, 6)
    expect(colorWalkAspect({ x: 0, y: 0, width: 4000, height: 3000 }, 0.75)).toBeCloseTo(1 / 3, 6)
  })

  it('colorWalkOutputSize 按裁剪比例输出，宽度 1000–3000、长边封顶 4800', () => {
    // 10:7 裁剪 + 对半分割 → 5:7 画幅
    expect(colorWalkOutputSize({ x: 0, y: 0, width: 400, height: 280 }, 0.5)).toEqual({
      w: 1000,
      h: 1400,
    })
    // 4:3 裁剪 + 对半分割 → 2:3 画幅（不再固定 3000×4200）
    expect(colorWalkOutputSize({ x: 0, y: 0, width: 4000, height: 3000 }, 0.5)).toEqual({
      w: 3000,
      h: 4500,
    })
    // 长边超过 4800 的竖幅等比缩小，宽高比不变
    expect(colorWalkOutputSize({ x: 0, y: 0, width: 3000, height: 4000 }, 0.5)).toEqual({
      w: 1800,
      h: 4800,
    })
    // 宽幅照片：高度随裁剪比例变矮
    expect(colorWalkOutputSize({ x: 0, y: 0, width: 5000, height: 3500 }, 0.5)).toEqual({
      w: 3000,
      h: 4200,
    })
  })

  it('colorWalkPreviewSize 长边封顶，宽高比与成品一致', () => {
    // 4:3 裁剪 + 对半分割 → 2:3 画幅，长边 1200 → 800×1200
    expect(colorWalkPreviewSize(1200, { x: 0, y: 0, width: 4000, height: 3000 }, 0.5)).toEqual({
      w: 800,
      h: 1200,
    })
    // 10:7 裁剪 + 对半分割 → 5:7 画幅
    const { w, h } = colorWalkPreviewSize(1200, { x: 0, y: 0, width: 4000, height: 2800 }, 0.5)
    expect(h).toBe(1200)
    expect(w / h).toBeCloseTo(5 / 7, 3)
    // 横构图时宽边封顶
    expect(colorWalkPreviewSize(1200, { x: 0, y: 0, width: 4000, height: 2000 }, 0.5)).toEqual({
      w: 1200,
      h: 1200,
    })
  })

  it('colorWalkFileName 用标题生成安全的文件名', () => {
    expect(colorWalkFileName('My colors, My moments', 'png')).toBe('My-colors,-My-moments.png')
    expect(colorWalkFileName('  旅行 / 日记  ', 'png')).toBe('旅行-日记.png')
    expect(colorWalkFileName('', 'jpg')).toBe('color-walk.jpg')
  })
})

describe('initialColorWalkLayout 初始化布局', () => {
  const FULL = { x: 0, y: 0, w: 1, h: 1 }

  it('成品宽高比下限为 9:16，默认分割基准为 50:50', () => {
    expect(COLOR_WALK_MIN_ASPECT).toBe(9 / 16)
    expect(COLOR_RATIO_DEFAULT).toBe(0.5)
    expect(initialColorWalkLayout(4000, 3000).split).toBe(COLOR_RATIO_DEFAULT)
  })

  it('横图保持 50:50 + 整张照片（含超宽图）', () => {
    expect(initialColorWalkLayout(4000, 3000)).toEqual({ split: 0.5, crop: FULL })
    expect(initialColorWalkLayout(6000, 4000)).toEqual({ split: 0.5, crop: FULL })
    expect(initialColorWalkLayout(5000, 3500)).toEqual({ split: 0.5, crop: FULL })
    expect(initialColorWalkLayout(3000, 1000)).toEqual({ split: 0.5, crop: FULL })
  })

  it('3:4 竖图：分割降到 25:75，仍展示整张照片', () => {
    expect(initialColorWalkLayout(3000, 4000)).toEqual({ split: 0.25, crop: FULL })
    expect(initialColorWalkLayout(3024, 4032)).toEqual({ split: 0.25, crop: FULL })
  })

  it('9:16 竖图：分割触底 20:80，居中裁掉上下各 10% 高度', () => {
    const { split, crop } = initialColorWalkLayout(2250, 4000)
    expect(split).toBe(SPLIT_MIN)
    expect(crop.x).toBe(0)
    expect(crop.w).toBe(1)
    expect(crop.h).toBeCloseTo(0.8, 9)
    expect(crop.y).toBeCloseTo(0.1, 9)
    // 像素级：裁剪区宽高比 × 照片区占比恰为 9:16
    expect(colorWalkAspect(normToPixels(crop, 2250, 4000), split)).toBeCloseTo(9 / 16, 6)
  })

  it('更窄的竖图：同样触底 20% 并居中裁高，输出恰为 9:16', () => {
    // 1:2 竖图：裁剪高度 = 0.5 / 0.703125 ≈ 0.711，上下各裁 ≈ 0.144
    const tall = initialColorWalkLayout(2000, 4000)
    expect(tall.split).toBe(SPLIT_MIN)
    expect(tall.crop.x).toBe(0)
    expect(tall.crop.w).toBe(1)
    expect(tall.crop.h).toBeCloseTo(0.5 / 0.703125, 9)
    expect(tall.crop.y).toBeCloseTo((1 - 0.5 / 0.703125) / 2, 9)
    // 像素级验证（取整误差约 1e-4，容差放到 3 位）
    expect(colorWalkAspect(normToPixels(tall.crop, 2000, 4000), tall.split)).toBeCloseTo(9 / 16, 3)

    const veryTall = initialColorWalkLayout(1000, 4000)
    expect(veryTall.split).toBe(SPLIT_MIN)
    expect(veryTall.crop.h).toBeLessThan(0.5)
    expect(colorWalkAspect(normToPixels(veryTall.crop, 1000, 4000), veryTall.split)).toBeCloseTo(9 / 16, 3)
  })

  it('正方形：分割降到 1 - 9/16 = 0.4375，整张照片，输出恰为 9:16', () => {
    const layout = initialColorWalkLayout(4000, 4000)
    expect(layout.split).toBe(1 - 9 / 16)
    expect(layout.crop).toEqual(FULL)
    expect(colorWalkAspect(normToPixels(layout.crop, 4000, 4000), layout.split)).toBeCloseTo(9 / 16, 6)
  })

  it('不变量：任意宽高比下成品不低于 9:16、分割在 20%–75%、只裁高度且居中', () => {
    for (let aspect = 0.2; aspect <= 4; aspect += 0.013) {
      const { split, crop } = initialColorWalkLayout(aspect, 1)
      expect(split).toBeGreaterThanOrEqual(SPLIT_MIN)
      expect(split).toBeLessThanOrEqual(SPLIT_MAX)
      // 只裁高度：宽度始终为整张，上下对称
      expect(crop.x).toBe(0)
      expect(crop.w).toBe(1)
      expect(crop.y).toBeGreaterThanOrEqual(0)
      expect(crop.y + crop.h).toBeLessThanOrEqual(1 + 1e-9)
      if (crop.h < 1) expect(crop.y).toBeCloseTo((1 - crop.h) / 2, 12)
      // 裁剪区宽高比 × 照片区占比 = 成品宽高比
      const outAspect = ((crop.w * aspect) / (crop.h * 1)) * (1 - split)
      expect(outAspect).toBeGreaterThanOrEqual(COLOR_WALK_MIN_ASPECT - 1e-9)
      // 一旦需要裁剪，输出就恰好落在下限
      if (crop.h < 1) expect(outAspect).toBeCloseTo(COLOR_WALK_MIN_ASPECT, 9)
      // 宽图（临界值 9:16 ÷ 50% = 1.125 以上留足余量）无需压低分割，保持默认 50:50 + 整图
      if (aspect >= 1.2) {
        expect(split).toBe(0.5)
        expect(crop).toEqual(FULL)
      }
    }
  })

  it('defaultSplit 可指定基准，但仍受 9:16 与 20%–75% 约束', () => {
    expect(initialColorWalkLayout(4000, 3000, 0.4)).toEqual({ split: 0.4, crop: FULL })
    // 基准 40% 对 3:4 竖图仍超出 9:16 → 压到 25%
    expect(initialColorWalkLayout(3000, 4000, 0.4).split).toBe(0.25)
    // 基准 20% 对 3:4 竖图已够矮 → 保持 20% + 整图
    expect(initialColorWalkLayout(3000, 4000, 0.2)).toEqual({ split: 0.2, crop: FULL })
    // 基准 90% 超出上限 → 钳到 75%；4:3 下仍过长 → 进一步压到 1 - 9/16 ÷ 4/3
    expect(initialColorWalkLayout(3000, 1000, 0.9)).toEqual({ split: SPLIT_MAX, crop: FULL })
    expect(initialColorWalkLayout(4000, 3000, 0.9).split).toBeCloseTo(1 - (9 / 16) / (4 / 3), 12)
  })

  it('尺寸非法时退回默认分割 + 整图', () => {
    expect(initialColorWalkLayout(0, 4000)).toEqual({ split: 0.5, crop: FULL })
    expect(initialColorWalkLayout(4000, 0)).toEqual({ split: 0.5, crop: FULL })
    expect(initialColorWalkLayout(Number.NaN, 4000)).toEqual({ split: 0.5, crop: FULL })
  })
})

describe('wrapText 换行', () => {
  it('中文无空格按字断行', () => {
    const ctx = makeCtx()
    expect(wrapText(ctx as unknown as CanvasRenderingContext2D, '我的色彩我的时刻', 50)).toEqual([
      '我的色彩我',
      '的时刻',
    ])
  })

  it('英文按空格分词', () => {
    const ctx = makeCtx()
    expect(wrapText(ctx as unknown as CanvasRenderingContext2D, 'My colors, My moments', 100)).toEqual([
      'My colors,',
      'My moments',
    ])
  })

  it('超长单词按字符拆，不溢出', () => {
    const ctx = makeCtx()
    expect(wrapText(ctx as unknown as CanvasRenderingContext2D, 'abcdefgh', 30)).toEqual([
      'abc',
      'def',
      'gh',
    ])
  })

  it('空标题返回空行', () => {
    const ctx = makeCtx()
    expect(wrapText(ctx as unknown as CanvasRenderingContext2D, '   ', 200)).toEqual([])
  })
})

describe('drawColorWalk 绘制', () => {
  it('先铺上半渐变，再把裁剪区绘入下半区', () => {
    const ctx = makeCtx()
    const source = {} as CanvasImageSource
    drawColorWalk(ctx as unknown as CanvasRenderingContext2D, source, baseOpts(), 1000, 1400)

    const gradientFill = ctx.calls.find((c) => c.op === 'fillRect')
    expect(gradientFill?.args).toEqual([0, 0, 1000, 700])
    const draw = ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === source)
    // 裁剪区比例 4000:2800（10:7）与下半区 1000:700 相同 → 精确铺满
    expect(draw?.args.slice(1)).toEqual([0, 0, 4000, 2800, 0, 700, 1000, 700])
  })

  it('非 10:7 裁剪区完整铺入下半区，画布高度随比例变化', () => {
    const ctx = makeCtx()
    const source = {} as CanvasImageSource
    // 4:3 裁剪 + 对半分割 → 画布 1000×1500，照片区 1000×750，不裁切
    drawColorWalk(
      ctx as unknown as CanvasRenderingContext2D,
      source,
      baseOpts({ crop: { x: 100, y: 50, width: 4000, height: 3000 } }),
      1000,
      1500,
    )

    const gradientFill = ctx.calls.find((c) => c.op === 'fillRect')
    expect(gradientFill?.args).toEqual([0, 0, 1000, 750])
    const draw = ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === source)
    expect(draw?.args.slice(1)).toEqual([100, 50, 4000, 3000, 0, 750, 1000, 750])
  })

  it('标题与日期使用中文日期格式，深色底自动切米白文字', () => {
    const ctx = makeCtx()
    drawColorWalk(
      ctx as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ color1: '#1c1917', color2: '#555555' }),
      1000,
      1400,
    )
    const texts = ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(texts).toContain('Colors, Moments')
    expect(texts).toContain('MAY 20,2026')
  })

  it('日期留空时只画标题', () => {
    const ctx = makeCtx()
    drawColorWalk(
      ctx as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ date: '' }),
      1000,
      1400,
    )
    const texts = ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(texts).toEqual(['Colors, Moments'])
    expect(ctx.calls.some((c) => c.op === 'stroke')).toBe(false)
  })

  it('showDevice 时在日期下画设备名称，关闭时不画', () => {
    const on = makeCtx()
    drawColorWalk(
      on as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ showDevice: true, device: 'Canon EOS R5' }),
      1000,
      1400,
    )
    const onTexts = on.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(onTexts).toContain('Canon EOS R5')

    const off = makeCtx()
    drawColorWalk(
      off as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ showDevice: false, device: 'Canon EOS R5' }),
      1000,
      1400,
    )
    const offTexts = off.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(offTexts).not.toContain('Canon EOS R5')
  })

  it('日期隐藏但设备显示时仍画分割线与设备', () => {
    const ctx = makeCtx()
    drawColorWalk(
      ctx as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ date: '', showDevice: true, device: 'Apple iPhone 15 Pro' }),
      1000,
      1400,
    )
    const texts = ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(texts).toEqual(['Colors, Moments', 'Apple iPhone 15 Pro'])
    expect(ctx.calls.some((c) => c.op === 'stroke')).toBe(true)
  })

  it('标题留空时不画标题，日期仍显示', () => {
    const ctx = makeCtx()
    drawColorWalk(
      ctx as unknown as CanvasRenderingContext2D,
      {} as CanvasImageSource,
      baseOpts({ title: '' }),
      1000,
      1400,
    )
    const texts = ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(texts).toEqual(['MAY 20,2026'])
  })

  })
