import { describe, expect, it } from 'vitest'
import {
  FILM_135,
  FILM_135_NORMAL,
  FILM_135_STRIP,
  PERF_STYLES,
  PERF_STYLE_PITCH,
  SQUARE_LINE,
  XPAN,
  XPAN_65_24,
  XPAN_NORMAL,
} from './presets'
import { orientTemplate, withPerfSettings, withStyleSettings } from './geometry'
import type { FilmTemplate } from './types'

const SIX_PHOTO_TEMPLATES: FilmTemplate[] = [
  FILM_135,
  XPAN,
  XPAN_65_24,
  FILM_135_NORMAL,
  XPAN_NORMAL,
  FILM_135_STRIP,
]

const style = {
  hdf: true,
  hdfAmount: 40,
  halation: true,
  halationAmount: 55,
  grain: true,
  grainSize: 35,
  grainStrength: 40,
  edgeSimulation: false,
}

describe('齿孔样式物化 withPerfSettings', () => {
  it('样式1 / 不传样式：六种齿孔模板与原模板恒等（默认输出逐像素不变的结构保证）', () => {
    for (const t of SIX_PHOTO_TEMPLATES) {
      expect(withPerfSettings(t)).toBe(t)
      expect(withPerfSettings(t, {})).toBe(t)
      expect(withPerfSettings(t, { style: 1 })).toBe(t)
      expect(withPerfSettings(t, { style: 1, softness: 50 })).toBe(t)
    }
  })

  it('样式2 规格：圆角竖长孔 1.95×2.77、圆角 0.4、孔色与样式1一致（#ffffff）；其余孔几何沿用模板', () => {
    for (const t of SIX_PHOTO_TEMPLATES) {
      const base = t.perf!
      const k = base.pitch / PERF_STYLE_PITCH
      const out = withPerfSettings(t, { style: 2 })
      expect(out).not.toBe(t)
      expect(out.perf).toBeDefined()
      expect(out.perf!.w).toBeCloseTo(PERF_STYLES[2].w * k, 10)
      expect(out.perf!.h).toBeCloseTo(PERF_STYLES[2].h * k, 10)
      expect(out.perf!.radius).toBeCloseTo(PERF_STYLES[2].radius! * k, 10)
      expect(out.perf!.shape).toBe('rounded')
      expect(out.holeFill).toBe('#ffffff')
      expect(out.perf!.pitch).toBe(base.pitch)
      expect(out.perf!.edgeMargin).toBe(base.edgeMargin)
      expect(out.perf!.count).toBe(base.count)
      expect(out.perf!.edgeCut).toBe(base.edgeCut)
      expect(out.perf!.arcRise).toBe(base.arcRise)
      // 不污染原模板
      expect(t.perf!.shape).toBeUndefined()
      expect(t.perf!.radius).toBeUndefined()
      expect(t.holeFill).toBe('#ffffff')
    }
  })

  it('65:24 自动按孔距 ÷ 4.75 缩放（24/35），不逐个模板手写', () => {
    const k = XPAN_65_24.perf!.pitch / 4.75
    expect(k).toBeCloseTo(24 / 35, 10)
    const out = withPerfSettings(XPAN_65_24, { style: 2 })
    expect(out.perf!.w).toBeCloseTo(1.95 * (24 / 35), 10)
    expect(out.perf!.h).toBeCloseTo(2.77 * (24 / 35), 10)
    expect(out.perf!.radius).toBeCloseTo(0.4 * (24 / 35), 10)
  })

  it('纵向模板：孔宽高对调（缩放仍按孔距，不从孔宽反推）', () => {
    for (const t of SIX_PHOTO_TEMPLATES) {
      const portrait = orientTemplate(t, 'portrait')
      const k = portrait.perf!.pitch / 4.75
      const out = withPerfSettings(portrait, { style: 2 })
      expect(out.perf!.w).toBeCloseTo(2.77 * k, 10)
      expect(out.perf!.h).toBeCloseTo(1.95 * k, 10)
      expect(out.perf!.radius).toBeCloseTo(0.4 * k, 10)
      expect(out.perf!.shape).toBe('rounded')
      expect(out.orientation).toBe('portrait')
      expect(out.holeFill).toBe('#ffffff')
    }
  })

  it('柔化度与样式一并保留：样式2 + 柔化度同时写入，改柔化度不会丢样式', () => {
    const out = withPerfSettings(FILM_135, { style: 2, softness: 80 })
    expect(out.perf!.softness).toBe(80)
    expect(out.perf!.shape).toBe('rounded')
    const soft = withPerfSettings(FILM_135, { softness: 81 })
    expect(soft.perf!.softness).toBe(81)
    expect(soft.perf!.shape).toBeUndefined()
    expect(soft.holeFill).toBe('#ffffff')
  })

  it('无齿孔模板恒等返回', () => {
    expect(withPerfSettings(SQUARE_LINE, { style: 2, softness: 80 })).toBe(SQUARE_LINE)
  })
})

describe('风格化物化 withStyleSettings', () => {
  it('无齿孔模板、未给设置、三个开关全关时恒等返回', () => {
    expect(withStyleSettings(SQUARE_LINE, style, 1)).toBe(SQUARE_LINE)
    expect(withStyleSettings(FILM_135, undefined, 1)).toBe(FILM_135)
    expect(withStyleSettings(FILM_135, { ...style, hdf: false, halation: false, grain: false }, 1)).toBe(FILM_135)
  })

  it('有开关打开时写入设置快照与种子，不改原模板', () => {
    const out = withStyleSettings(FILM_135, style, 1234)
    expect(out).not.toBe(FILM_135)
    expect(out.styleSettings).toEqual(style)
    expect(out.styleSettings).not.toBe(style)
    expect(out.styleSeed).toBe(1234)
    expect(FILM_135.styleSettings).toBeUndefined()
    expect(FILM_135.styleSeed).toBeUndefined()
  })

  it('只开一个开关也物化；不传种子时 styleSeed 缺省', () => {
    const out = withStyleSettings(FILM_135, { ...style, hdf: false, halation: false, grain: true }, undefined)
    expect(out.styleSettings?.grain).toBe(true)
    expect(out.styleSeed).toBeUndefined()
  })

  it('边缘仿真只在黑边类模板生效：135 黑边 / XPan 黑边物化，全孔模板仍恒等', () => {
    const edgeOnly = { ...style, hdf: false, halation: false, grain: false, edgeSimulation: true }
    const normal = withStyleSettings(FILM_135_NORMAL, edgeOnly, 7)
    expect(normal.styleSettings).toEqual(edgeOnly)
    expect(normal.styleSeed).toBe(7)
    expect(withStyleSettings(XPAN_NORMAL, edgeOnly, 7).styleSettings).toEqual(edgeOnly)
    expect(withStyleSettings(FILM_135, edgeOnly, 7)).toBe(FILM_135)
    expect(withStyleSettings(XPAN, edgeOnly, 7)).toBe(XPAN)
    expect(withStyleSettings(FILM_135_STRIP, edgeOnly, 7).styleSettings).toEqual(edgeOnly)
  })
})
