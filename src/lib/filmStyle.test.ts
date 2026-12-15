import { describe, expect, it } from 'vitest'
import {
  DEFAULT_STYLE_SETTINGS,
  EDGE_SIMULATION_STYLE,
  EDGE_SIMULATION_TEMPLATE_IDS,
  applyStylePixels,
  applyStylePixelsAsync,
  clampStyleSettings,
  defaultStyleSettingsForTemplate,
  isAnyStyleActive,
  isEdgeSimulationDefaultTemplate,
  isEdgeSimulationOn,
  isStyleActive,
  styleSeedFromId,
  styleSettingsEqual,
} from './filmStyle'
import type { StyleSettings } from '../templates/types'

function pixels(w: number, h: number, rgba: [number, number, number, number] = [0, 0, 0, 255]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgba[0]
    data[i * 4 + 1] = rgba[1]
    data[i * 4 + 2] = rgba[2]
    data[i * 4 + 3] = rgba[3]
  }
  return data
}

function fillRect(
  data: Uint8ClampedArray,
  w: number,
  x: number,
  y: number,
  rw: number,
  rh: number,
  rgba: [number, number, number, number],
): void {
  for (let yy = y; yy < y + rh; yy++) {
    for (let xx = x; xx < x + rw; xx++) {
      const k = (yy * w + xx) * 4
      data[k] = rgba[0]
      data[k + 1] = rgba[1]
      data[k + 2] = rgba[2]
      data[k + 3] = rgba[3]
    }
  }
}

function at(data: Uint8ClampedArray, w: number, x: number, y: number): number[] {
  const k = (y * w + x) * 4
  return [data[k], data[k + 1], data[k + 2], data[k + 3]]
}

function luma(data: Uint8ClampedArray, w: number, x: number, y: number): number {
  const [r, g, b] = at(data, w, x, y)
  return 0.25 * r + 0.65 * g + 0.1 * b
}

function style(patch: Partial<StyleSettings>): StyleSettings {
  return { ...DEFAULT_STYLE_SETTINGS, ...patch }
}

describe('filmStyle 默认值与设置工具', () => {
  it('默认三个开关全关、数值为 40 / 55 / 30 / 30；全部关闭时不活跃', () => {
    expect(DEFAULT_STYLE_SETTINGS).toEqual({
      hdf: false,
      hdfAmount: 40,
      halation: false,
      halationAmount: 55,
      grain: false,
      grainSize: 30,
      grainStrength: 30,
      edgeSimulation: false,
    })
    expect(isStyleActive(DEFAULT_STYLE_SETTINGS)).toBe(false)
    expect(isStyleActive(undefined)).toBe(false)
    expect(isStyleActive(style({ hdf: true, hdfAmount: 0 }))).toBe(false)
    expect(isStyleActive(style({ hdf: true, hdfAmount: 1 }))).toBe(true)
  })

  it('clampStyleSettings 补全缺省项、钳制到 0..100、非法数值回落默认', () => {
    expect(clampStyleSettings()).toEqual(DEFAULT_STYLE_SETTINGS)
    expect(clampStyleSettings({ hdf: true, hdfAmount: -5, halationAmount: 180, grainSize: Number.NaN, grainStrength: 1.5 })).toEqual({
      ...DEFAULT_STYLE_SETTINGS,
      hdf: true,
      hdfAmount: 0,
      halationAmount: 100,
      grainSize: 30,
      grainStrength: 1.5,
    })
    expect(clampStyleSettings({ grain: true, grainSize: 0, grainStrength: 100 })).toMatchObject({
      grain: true,
      grainSize: 0,
      grainStrength: 100,
    })
  })

  it('styleSettingsEqual 逐字段比较；styleSeedFromId 稳定且不同 id 不同', () => {
    expect(styleSettingsEqual(DEFAULT_STYLE_SETTINGS, { ...DEFAULT_STYLE_SETTINGS })).toBe(true)
    expect(styleSettingsEqual(DEFAULT_STYLE_SETTINGS, { ...DEFAULT_STYLE_SETTINGS, grain: true })).toBe(false)
    expect(styleSettingsEqual(DEFAULT_STYLE_SETTINGS, { ...DEFAULT_STYLE_SETTINGS, edgeSimulation: true })).toBe(false)
    expect(styleSettingsEqual(undefined, undefined)).toBe(true)
    expect(styleSettingsEqual(undefined, DEFAULT_STYLE_SETTINGS)).toBe(false)
    expect(styleSeedFromId('img-1')).toBe(styleSeedFromId('img-1'))
    expect(styleSeedFromId('img-1')).not.toBe(styleSeedFromId('img-2'))
  })
})

describe('胶片边缘仿真开关默认值', () => {
  it('边缘仿真只打开 edgeSimulation；颜色类三项仍默认全关', () => {
    expect(EDGE_SIMULATION_STYLE).toEqual({
      ...DEFAULT_STYLE_SETTINGS,
      edgeSimulation: true,
    })
    expect(isEdgeSimulationOn(EDGE_SIMULATION_STYLE)).toBe(true)
    expect(isEdgeSimulationOn(DEFAULT_STYLE_SETTINGS)).toBe(false)
    expect(isStyleActive(EDGE_SIMULATION_STYLE)).toBe(false)
    expect(isAnyStyleActive(EDGE_SIMULATION_STYLE)).toBe(true)
    expect(isAnyStyleActive(DEFAULT_STYLE_SETTINGS)).toBe(false)
  })

  it('135片条与黑边类模板默认打开边缘仿真，其他模板默认全关', () => {
    expect([...EDGE_SIMULATION_TEMPLATE_IDS]).toEqual(['film-135-strip', 'film-135-normal', 'xpan-normal'])
    for (const id of ['film-135-strip', 'film-135-normal', 'xpan-normal']) {
      expect(defaultStyleSettingsForTemplate(id)).toBe(EDGE_SIMULATION_STYLE)
      expect(isEdgeSimulationDefaultTemplate(id)).toBe(true)
    }
    for (const id of ['film-135', 'xpan', 'xpan-65-24', 'square-line', undefined]) {
      expect(defaultStyleSettingsForTemplate(id)).toBe(DEFAULT_STYLE_SETTINGS)
      expect(isEdgeSimulationDefaultTemplate(id)).toBe(false)
    }
  })
})

describe('HDF 高光 / 红晕 / 颗粒', () => {
  it('三项全关时逐字节不变（同步与异步都不改）', async () => {
    const w = 40
    const h = 30
    const src = pixels(w, h, [37, 81, 142, 255])
    fillRect(src, w, 12, 8, 8, 8, [255, 250, 240, 255])
    const a = new Uint8ClampedArray(src)
    const b = new Uint8ClampedArray(src)
    applyStylePixels(a, w, h, DEFAULT_STYLE_SETTINGS, 123)
    await applyStylePixelsAsync(b, w, h, DEFAULT_STYLE_SETTINGS, 123)
    expect(a).toEqual(src)
    expect(b).toEqual(src)
  })

  it('HDF：亮区边缘亮度随强度单调上升，远处暗区不变', () => {
    const w = 120
    const h = 80
    const base = pixels(w, h, [16, 16, 16, 255])
    fillRect(base, w, 40, 25, 40, 30, [255, 255, 255, 255])
    const out20 = new Uint8ClampedArray(base)
    const out60 = new Uint8ClampedArray(base)
    applyStylePixels(out20, w, h, style({ hdf: true, hdfAmount: 20 }), 7)
    applyStylePixels(out60, w, h, style({ hdf: true, hdfAmount: 60 }), 7)
    // 紧贴亮区右缘的暗像素被高光场提亮，强度越高越亮
    const edge = 81
    const edgeLum20 = luma(out20, w, edge, 40)
    const edgeLum60 = luma(out60, w, edge, 40)
    expect(edgeLum20).toBeGreaterThan(luma(base, w, edge, 40))
    expect(edgeLum60).toBeGreaterThanOrEqual(edgeLum20)
    // 远处暗角不受影响
    expect(at(out60, w, 2, 2)).toEqual(at(base, w, 2, 2))
  })

  it('红晕：亮核旁暗侧 R > G > B，亮核保持白色，远处不变', () => {
    const w = 96
    const h = 96
    const base = pixels(w, h, [0, 0, 0, 255])
    fillRect(base, w, 44, 40, 8, 16, [255, 255, 255, 255])
    const out = new Uint8ClampedArray(base)
    applyStylePixels(out, w, h, style({ halation: true, halationAmount: 55 }), 1)
    const near = at(out, w, 53, 48)
    expect(near[0]).toBeGreaterThan(near[1])
    expect(near[1]).toBeGreaterThan(near[2])
    expect(near[0]).toBeGreaterThan(0)
    expect(at(out, w, 48, 48)).toEqual([255, 255, 255, 255])
    expect(at(out, w, 0, 0)).toEqual([0, 0, 0, 255])
  })

  it('红晕：极小的 2×2 白点周围也有红色溢出（逐像素能量再汇总，不先缩小）', () => {
    const w = 160
    const h = 160
    const base = pixels(w, h, [0, 0, 0, 255])
    fillRect(base, w, 79, 79, 2, 2, [255, 255, 255, 255])
    const out = new Uint8ClampedArray(base)
    applyStylePixels(out, w, h, style({ halation: true, halationAmount: 55 }), 1)
    let found = false
    for (let y = 74; y <= 85; y++) {
      for (let x = 74; x <= 85; x++) {
        const [r, g, b] = at(out, w, x, y)
        if (r > g && g > b && r > 0) found = true
      }
    }
    expect(found).toBe(true)
  })

  it('红晕门控取处理前亮度：HDF 开启不会把亮核自身染红', () => {
    const w = 64
    const h = 64
    const base = pixels(w, h, [4, 4, 4, 255])
    fillRect(base, w, 24, 24, 16, 16, [240, 240, 240, 255])
    const out = new Uint8ClampedArray(base)
    applyStylePixels(out, w, h, style({ hdf: true, hdfAmount: 40, halation: true, halationAmount: 55 }), 3)
    // 亮核中心的处理后亮度很高，暗部门控应近似为 0：红蓝差距不应扩大成明显染色
    const center = at(out, w, 32, 32)
    expect(center[0] - center[2]).toBeLessThanOrEqual(3)
  })

  it('颗粒：同种子可重复、不同种子不同，近似零均值，且中间调比暗部更明显', () => {
    const w = 128
    const h = 128
    const mid = pixels(w, h, [128, 128, 128, 255])
    const a = new Uint8ClampedArray(mid)
    const b = new Uint8ClampedArray(mid)
    const c = new Uint8ClampedArray(mid)
    const grain = style({ grain: true, grainSize: 35, grainStrength: 40 })
    applyStylePixels(a, w, h, grain, 42)
    applyStylePixels(b, w, h, grain, 42)
    applyStylePixels(c, w, h, grain, 43)
    expect(a).toEqual(b)
    expect(a).not.toEqual(mid)
    expect(c).not.toEqual(a)
    let sum = 0
    let absMid = 0
    for (let i = 0; i < mid.length; i += 4) {
      const d = a[i] - mid[i]
      sum += d
      absMid += Math.abs(d)
    }
    expect(Math.abs(sum / (w * h))).toBeLessThan(1)
    expect(absMid / (w * h)).toBeGreaterThan(0.3)

    const darkBase = pixels(w, h, [6, 6, 6, 255])
    const dark = new Uint8ClampedArray(darkBase)
    applyStylePixels(dark, w, h, grain, 42)
    let absDark = 0
    for (let i = 0; i < darkBase.length; i += 4) absDark += Math.abs(dark[i] - darkBase[i])
    expect(absMid / (w * h)).toBeGreaterThan(absDark / (w * h))
  })

  it('颗粒粗细改变噪声间距：不同 grainSize 输出不同', () => {
    const w = 128
    const h = 128
    const base = pixels(w, h, [110, 110, 110, 255])
    const fine = new Uint8ClampedArray(base)
    const coarse = new Uint8ClampedArray(base)
    applyStylePixels(fine, w, h, style({ grain: true, grainSize: 0, grainStrength: 40 }), 9)
    applyStylePixels(coarse, w, h, style({ grain: true, grainSize: 100, grainStrength: 40 }), 9)
    expect(fine).not.toEqual(coarse)
  })

  it('同步与分条异步逐字节一致，且异步会多次让出主线程', async () => {
    const w = 96
    const h = 72
    const base = pixels(w, h, [20, 40, 60, 255])
    fillRect(base, w, 30, 24, 20, 20, [240, 190, 130, 255])
    for (let i = 0; i < base.length; i += 4) {
      base[i] = (base[i] + (i / 4) % 41) & 255
    }
    const settings = style({
      hdf: true,
      hdfAmount: 40,
      halation: true,
      halationAmount: 55,
      grain: true,
      grainSize: 35,
      grainStrength: 40,
    })
    const sync = new Uint8ClampedArray(base)
    const async = new Uint8ClampedArray(base)
    applyStylePixels(sync, w, h, settings, 777)
    let yields = 0
    await applyStylePixelsAsync(async, w, h, settings, 777, {
      sliceMs: 0,
      yieldFn: () => {
        yields += 1
      },
    })
    expect(async).toEqual(sync)
    expect(yields).toBeGreaterThan(10)
  })
})
