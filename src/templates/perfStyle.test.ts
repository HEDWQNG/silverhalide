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
import type { FilmTemplate, StyleSettings } from './types'

const SIX_PHOTO_TEMPLATES: FilmTemplate[] = [
  FILM_135,
  XPAN,
  XPAN_65_24,
  FILM_135_NORMAL,
  XPAN_NORMAL,
  FILM_135_STRIP,
]

/** 默认样式1 的模板：perf.style 缺省（现有孔形） */
const DEFAULT_STYLE1_TEMPLATES: FilmTemplate[] = [FILM_135, XPAN, XPAN_65_24, FILM_135_STRIP]

/** 默认样式2 的黑边模板：perf.style=2，基础几何仍是 KS-1866，由 withPerfSettings 物化成圆角孔 */
const DEFAULT_STYLE2_TEMPLATES: FilmTemplate[] = [FILM_135_NORMAL, XPAN_NORMAL]

const style: StyleSettings = {
  hdf: true,
  hdfAmount: 40,
  halation: true,
  halationType: 'cinestill-800t',
  halationAmount: 55,
  grain: true,
  grainSize: 35,
  grainStrength: 40,
  edgeSimulation: false,
}

describe('齿孔样式物化 withPerfSettings', () => {
  it('默认样式1 的模板（perf.style 缺省）：样式1 / 不传样式 / 不传设置与原模板恒等（默认输出逐像素不变的结构保证）', () => {
    for (const t of DEFAULT_STYLE1_TEMPLATES) {
      expect(t.perf!.style).toBeUndefined()
      expect(withPerfSettings(t)).toBe(t)
      expect(withPerfSettings(t, {})).toBe(t)
      expect(withPerfSettings(t, { style: 1 })).toBe(t)
      expect(withPerfSettings(t, { style: 1, softness: 50 })).toBe(t)
    }
  })

  it('黑边两模板默认样式2（perf.style=2），基础几何仍是 KS-1866（显式选样式1 即还原到这份值）', () => {
    for (const t of DEFAULT_STYLE2_TEMPLATES) {
      expect(t.perf!.style).toBe(2)
      expect(t.perf!.w).toBe(PERF_STYLES[1].w)
      expect(t.perf!.h).toBe(PERF_STYLES[1].h)
      expect(t.perf!.arcRise).toBe(PERF_STYLES[1].arcRise)
      expect(t.perf!.shape).toBeUndefined()
      expect(t.perf!.radius).toBeUndefined()
      expect(t.perf!.edgeCut).toBe(2.2)
    }
  })

  it('默认样式2 的模板不传设置 / 空设置 / 同默认柔化度：物化成样式2，与显式 style: 2 的结果一致（横纵皆然）', () => {
    for (const base of DEFAULT_STYLE2_TEMPLATES) {
      const before = { ...base.perf }
      for (const orientation of ['landscape', 'portrait'] as const) {
        const t = orientTemplate(base, orientation)
        const explicit = withPerfSettings(t, { style: 2 })
        expect(explicit).not.toBe(t)
        expect(explicit.perf!.style).toBe(2)
        expect(explicit.perf!.shape).toBe('rounded')
        for (const out of [withPerfSettings(t), withPerfSettings(t, {}), withPerfSettings(t, { softness: 50 })]) {
          expect(out).not.toBe(t)
          expect(out).toEqual(explicit)
        }
      }
      // 不污染原模板
      expect(base.perf).toEqual(before)
      expect(base.perf!.shape).toBeUndefined()
    }
  })

  it('默认样式2 的模板显式选样式1：还原 PERF_STYLES[1] 几何（去 shape/radius、写回 style: 1），孔色与其余孔几何不变', () => {
    for (const base of DEFAULT_STYLE2_TEMPLATES) {
      for (const orientation of ['landscape', 'portrait'] as const) {
        const t = orientTemplate(base, orientation)
        const k = t.perf!.pitch / PERF_STYLE_PITCH
        const swap = t.orientation === 'portrait'
        const out = withPerfSettings(t, { style: 1 })
        expect(out).not.toBe(t)
        // 基础模板本身就是样式1 几何：还原后除 style 标记外逐字段相同
        expect(out.perf).toEqual({ ...t.perf, style: 1 })
        expect(out.perf!.w).toBeCloseTo((swap ? PERF_STYLES[1].h : PERF_STYLES[1].w) * k, 10)
        expect(out.perf!.h).toBeCloseTo((swap ? PERF_STYLES[1].w : PERF_STYLES[1].h) * k, 10)
        expect(out.perf!.arcRise).toBe(t.perf!.arcRise)
        expect(out.perf!.shape).toBeUndefined()
        expect(out.perf!.radius).toBeUndefined()
        expect(out.perf!.style).toBe(1)
        expect(out.holeFill).toBe(PERF_STYLES[1].fill)
        expect(t.perf!.style).toBe(2)
      }
    }
  })

  it('物化结果写回 style：已物化的模板再传设置按有效样式重新物化，样式1 ⇄ 样式2 可来回切换', () => {
    const style1 = withPerfSettings(FILM_135_NORMAL, { style: 1 })
    expect(withPerfSettings(style1, { style: 2 })).toEqual(withPerfSettings(FILM_135_NORMAL, { style: 2 }))
    // 已物化样式2 的模板不传设置 / 只改柔化度：沿用物化结果里的 style: 2，不会退回样式1
    const style2 = withPerfSettings(FILM_135, { style: 2 })
    expect(withPerfSettings(style2)).toEqual(style2)
    expect(withPerfSettings(style2, { softness: 80 })).toEqual(withPerfSettings(FILM_135, { style: 2, softness: 80 }))
    // 再显式选样式1：去掉圆角字段，孔宽高还原
    expect(withPerfSettings(style2, { style: 1 }).perf).toEqual({ ...FILM_135.perf, style: 1 })
  })

  it('柔化度合并：默认样式2 的模板只改柔化度仍是样式2；显式样式1 / 样式2 都带着新柔化度；柔化度未变不写 softness', () => {
    const soft2 = withPerfSettings(FILM_135_NORMAL, { softness: 80 })
    expect(soft2.perf!.softness).toBe(80)
    expect(soft2.perf!.style).toBe(2)
    expect(soft2.perf!.shape).toBe('rounded')
    const soft1 = withPerfSettings(FILM_135_NORMAL, { style: 1, softness: 80 })
    expect(soft1.perf!.softness).toBe(80)
    expect(soft1.perf!.style).toBe(1)
    expect(soft1.perf!.shape).toBeUndefined()
    expect(withPerfSettings(FILM_135_NORMAL, { style: 2, softness: 81 }).perf).toEqual(
      withPerfSettings(FILM_135_NORMAL, { softness: 81 }).perf,
    )
    expect(withPerfSettings(FILM_135_NORMAL, { style: 1, softness: 50 }).perf!.softness).toBeUndefined()
    expect(withPerfSettings(FILM_135_NORMAL, { style: 2, softness: 50 }).perf!.softness).toBeUndefined()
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
      expect(out.perf!.style).toBe(2)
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
      expect(out.perf!.style).toBe(2)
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

  it('运行时非法样式值（如 3）安全回落到样式1，不抛错', () => {
    expect(withPerfSettings(FILM_135, { style: 3 as never })).toBe(FILM_135)
    const fromBlack = withPerfSettings(FILM_135_NORMAL, { style: 9 as never })
    expect(fromBlack.perf!.style).toBe(1)
    expect(fromBlack.perf!.shape).toBeUndefined()
    expect(fromBlack.perf!.w).toBeCloseTo(1.98, 10)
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
