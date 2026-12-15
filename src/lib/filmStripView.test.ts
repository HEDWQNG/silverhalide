import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRANSFORM, computeCoverSourceRect, type CellTransform } from './collage'
import { DEFAULT_STYLE_SETTINGS } from './filmStyle'
import {
  DEFAULT_STRIP_SETTINGS,
  cropBaseDensity,
  cropExportName,
  defaultStripView,
  drawStripPhoto,
  effectiveStripTemplate,
  stripPreviewDecodeSize,
  stripViewSize,
  viewRectToSourceRect,
  type StripView,
} from './filmStrip'
import { cropExportPlan, stripExportPlan } from './filmStripExport'
import { FILM_135_STRIP } from '../templates/presets'
import type { FilmStripItem } from '../store/filmStrip'

const T = FILM_135_STRIP

function item(overrides: Partial<FilmStripItem> = {}): FilmStripItem {
  return {
    id: 'c1',
    file: new File(['x'], 'c1.jpg', { type: 'image/jpeg' }),
    url: 'blob:c1',
    name: 'c1.jpg',
    width: 3000,
    height: 4000,
    transform: { ...DEFAULT_TRANSFORM },
    view: 'vertical',
    styleSettings: { ...DEFAULT_STYLE_SETTINGS },
    ...overrides,
  }
}

describe('135片条视图与有效宽高', () => {
  it('默认视图：高大于宽才是竖视图；正方形归横视图', () => {
    expect(defaultStripView(3000, 4000)).toBe('vertical')
    expect(defaultStripView(4000, 3000)).toBe('horizontal')
    expect(defaultStripView(1000, 1000)).toBe('horizontal')
  })

  it('有效宽高：竖视图宽高对调，横视图 / 缺省保持原样', () => {
    expect(stripViewSize('vertical', 3000, 4000)).toEqual({ width: 4000, height: 3000 })
    expect(stripViewSize('horizontal', 3000, 4000)).toEqual({ width: 3000, height: 4000 })
    expect(stripViewSize(undefined, 3000, 4000)).toEqual({ width: 3000, height: 4000 })
  })

  it('最近映射：竖视图取景矩形映射回原图，与顺时针旋转互逆', () => {
    const srcW = 3000
    const srcH = 4000
    const rects = [
      { x: 0, y: 0, width: srcH, height: srcW },
      { x: 83.5, y: 41.25, width: 777, height: 555 },
      { x: 1234, y: 2000, width: 100, height: 300 },
    ]
    for (const r of rects) {
      // 原图坐标系 → 顺时针 90° 后的旋转坐标系
      const rotated = { x: srcH - r.y - r.height, y: r.x, width: r.height, height: r.width }
      const back = viewRectToSourceRect(rotated, srcW, srcH)
      expect(back.x).toBeCloseTo(r.x, 9)
      expect(back.y).toBeCloseTo(r.y, 9)
      expect(back.width).toBeCloseTo(r.width, 9)
      expect(back.height).toBeCloseTo(r.height, 9)
    }
  })

  it('竖视图绘制：顺时针 rotate(π/2)，源矩形用有效宽高算 cover 再映射回原图', () => {
    const calls: unknown[][] = []
    const ctx = {
      save: vi.fn(() => calls.push(['save'])),
      restore: vi.fn(() => calls.push(['restore'])),
      translate: vi.fn((x: number, y: number) => calls.push(['translate', x, y])),
      rotate: vi.fn((a: number) => calls.push(['rotate', a])),
      drawImage: vi.fn((...args: unknown[]) => calls.push(['drawImage', ...args])),
    } as unknown as CanvasRenderingContext2D
    const base = item()
    const img = {
      source: {} as CanvasImageSource,
      srcW: base.width,
      srcH: base.height,
      transform: base.transform,
      view: base.view,
      id: base.id,
      styleSettings: base.styleSettings,
    }
    const dest = { x: 10, y: 20, width: 360, height: 240 }
    drawStripPhoto(ctx, dest, img)
    const eff = stripViewSize(img.view, img.srcW, img.srcH)
    const effRect = computeCoverSourceRect(eff.width, eff.height, dest.width, dest.height, img.transform)
    const srcRect = viewRectToSourceRect(effRect, img.srcW, img.srcH)
    expect(calls[0]).toEqual(['save'])
    expect(calls[1]).toEqual(['translate', dest.x + dest.width, dest.y])
    expect(calls[2][0]).toBe('rotate')
    expect(calls[2][1]).toBeCloseTo(Math.PI / 2, 12)
    expect(calls[3]).toEqual([
      'drawImage',
      img.source,
      srcRect.x,
      srcRect.y,
      srcRect.width,
      srcRect.height,
      0,
      0,
      dest.height,
      dest.width,
    ])
    expect(calls[4]).toEqual(['restore'])
  })

  it('横视图绘制保持原通路：不 rotate，源宽高就是原图宽高', () => {
    const drawImage = vi.fn()
    const ctx = { drawImage, save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn() } as unknown as CanvasRenderingContext2D
    const img = {
      source: {} as CanvasImageSource,
      srcW: 6000,
      srcH: 4000,
      transform: { ...DEFAULT_TRANSFORM },
      view: 'horizontal' as StripView,
    }
    const dest = { x: 0, y: 0, width: 360, height: 240 }
    drawStripPhoto(ctx, dest, img)
    expect(ctx.rotate).not.toHaveBeenCalled()
    const src = computeCoverSourceRect(6000, 4000, 360, 240, img.transform)
    expect(drawImage).toHaveBeenCalledWith(img.source, src.x, src.y, src.width, src.height, dest.x, dest.y, dest.width, dest.height)
  })
})

describe('135片条视图相关纯函数', () => {
  it('有效片条模板：样式1 / 未给设置恒等返回；样式2 写入整条齿孔样式', () => {
    expect(effectiveStripTemplate(undefined)).toBe(T)
    expect(effectiveStripTemplate({ perfStyle: 1 })).toBe(T)
    const t2 = effectiveStripTemplate({ perfStyle: 2 })
    expect(t2).not.toBe(T)
    expect(t2.perf?.shape).toBe('rounded')
    expect(t2.holeFill).toBe('#ffffff')
    expect(t2.perf?.w).toBeCloseTo(1.95, 9)
    expect(t2.perf?.h).toBeCloseTo(2.77, 9)
    expect(t2.perf?.radius).toBeCloseTo(0.4, 9)
    expect(T.perf?.shape).toBeUndefined()
  })

  it('cropExportName：横视图与现状逐字符相同，竖视图追加 -p', () => {
    expect(cropExportName('a.png', T, 'jpeg')).toBe('a_film-135-strip.jpg')
    expect(cropExportName('a.png', T, 'jpeg', false)).toBe('a_film-135-strip.jpg')
    expect(cropExportName('a.png', T, 'jpeg', true)).toBe('a_film-135-strip-p.jpg')
    expect(cropExportName('a.b.c.png', T, 'png', true)).toBe('a.b.c_film-135-strip-p.png')
  })

  it('导出计划按有效宽高算密度：竖视图不裁掉大半天，和横视图的基准不同', () => {
    const v = item({ view: 'vertical', width: 3000, height: 4000 })
    const h = item({ view: 'horizontal', width: 3000, height: 4000 })
    const pv = stripExportPlan([v], T)
    const ph = stripExportPlan([h], T)
    const expectedV = computeCoverSourceRect(4000, 3000, 36, 24, DEFAULT_TRANSFORM).height / 24
    const expectedH = computeCoverSourceRect(3000, 4000, 36, 24, DEFAULT_TRANSFORM).height / 24
    expect(pv.steps[0].density).toBeCloseTo(expectedV, 9)
    expect(ph.steps[0].density).toBeCloseTo(expectedH, 9)
    expect(pv.steps[0].density).not.toBeCloseTo(ph.steps[0].density, 3)
    const zoom: CellTransform = { zoom: 2, panX: 0, panY: 0 }
    const cv = cropExportPlan([{ ...v, transform: zoom }], 0, { ...DEFAULT_STRIP_SETTINGS }, T)
    expect(cv.steps[0].density).toBeCloseTo(
      cropBaseDensity({ width: 4000, height: 3000 }, zoom, T),
      9,
    )
  })

  it('预览解码尺寸：竖视图按对调后的有效宽高算，再对调回原图朝向', () => {
    const d = 0.6
    const eff = stripViewSize('vertical', 3000, 4000)
    const size = stripPreviewDecodeSize(eff.width, eff.height, d, T)
    expect(eff).toEqual({ width: 4000, height: 3000 })
    expect(size.width).toBeGreaterThan(size.height)
    // 原朝向位图的宽高 = 对调回来（高 > 宽），与原始图像比例一致
    expect(size.height / size.width).toBeCloseTo(3000 / 4000, 1)
    const hsize = stripPreviewDecodeSize(4000, 3000, d, T)
    expect(hsize).toEqual(size)
  })
})
