import { describe, expect, it } from 'vitest'
import {
  COLOR_WALK,
  FILM_135,
  FILM_135_NORMAL,
  FILM_135_STRIP,
  GALLERY_TEMPLATES,
  SQUARE_LINE,
  SQUARE_LINE_MAX,
  SQUARE_MARGIN_MAX,
  SQUARE_PLAIN,
  TEMPLATES,
  XPAN,
  XPAN_65_24,
  XPAN_NORMAL,
  getTemplate,
} from './presets'
import {
  PERF_SOFT_MIN,
  PERF_SOFT_RATIO,
  cappedScale,
  computeCenterCrop,
  cropRatio,
  cropRatioLabel,
  holeRects,
  imageRect,
  orientTemplate,
  outputSize,
  perfArcRadius,
  perfSoftParams,
  ratioLabel,
  resolveOrientation,
  squareLayout,
  templateRatio,
  withPerfSettings,
  withSquareSettings,
} from './geometry'

describe('模板比例（物理真实参数）', () => {
  it('135 全齿孔为 1.05:1（21:20）', () => {
    expect(templateRatio(FILM_135)).toBe(1.05)
  })

  it('XPan 全齿孔为 13:7', () => {
    expect(templateRatio(XPAN)).toBeCloseTo(65 / 35, 6)
  })

  it('65:24 全孔整框（含齿孔）为 65:24', () => {
    expect(templateRatio(XPAN_65_24)).toBeCloseTo(65 / 24, 6)
  })

  it('getTemplate 未知 id 抛错', () => {
    expect(() => getTemplate('nope')).toThrow()
  })

  it('比例标签为最简整数比（小数感知约分）', () => {
    expect(ratioLabel(FILM_135)).toBe('21:20')
    expect(ratioLabel(XPAN)).toBe('13:7')
    expect(ratioLabel(XPAN_65_24)).toBe('65:24')
    expect(ratioLabel(orientTemplate(XPAN_65_24, 'portrait'))).toBe('24:65')
  })
})

describe('holeRects 齿孔几何', () => {
  // 3675px 宽 → 100px/mm
  const W = 3675
  const H = 3500

  it('135 每帧上下共 16 孔', () => {
    expect(holeRects(FILM_135, W, H)).toHaveLength(16)
  })

  it('孔为竖向长条：宽 1.98mm、高 2.79mm', () => {
    const rects = holeRects(FILM_135, W, H)
    expect(rects[0].width).toBeCloseTo(198, 6)
    expect(rects[0].height).toBeCloseTo(279, 6)
    expect(rects[1].x - rects[0].x).toBeCloseTo(475, 6)
  })

  it('上排距片边 2mm，下排对称', () => {
    const rects = holeRects(FILM_135, W, H)
    expect(rects[0].y).toBeCloseTo(200, 6)
    expect(rects[8].y).toBeCloseTo(H - 200 - 279, 6)
  })

  it('整排齿孔不超出片宽', () => {
    const rects = holeRects(FILM_135, W, H)
    const first = rects[0]
    const last = rects[7]
    expect(first.x).toBeGreaterThan(0)
    expect(last.x + last.width).toBeLessThan(W)
  })

  it('齿孔阵列水平居中', () => {
    const rects = holeRects(FILM_135, W, H)
    const first = rects[0]
    const last = rects[7]
    const leftGap = first.x
    const rightGap = W - (last.x + last.width)
    expect(leftGap).toBeCloseTo(rightGap, 6)
  })

  it('XPan 每帧上下共 26 孔', () => {
    expect(holeRects(XPAN, 6500, 3500)).toHaveLength(26)
  })

  it('65:24 全孔齿孔按 XPan 全孔短边等比缩放（24/35），孔数 19', () => {
    const perf = XPAN_65_24.perf!
    expect(perf.edgeCut).toBeUndefined()
    // 孔形/孔距/边距相对短边的比例与 XPan 全孔（短边 35）完全一致
    for (const key of ['w', 'h', 'pitch', 'arcRise', 'edgeMargin'] as const) {
      expect(perf[key] / 24, key).toBeCloseTo(XPAN.perf![key] / 35, 6)
    }
    // 孔数按短边缩放比例等比增加：13×35/24≈18.96 → 19
    expect(perf.count).toBe(19)
    expect(perf.count).toBeCloseTo((XPAN.perf!.count * 35) / 24, 0)

    const rects = holeRects(XPAN_65_24, 6500, 2400)
    expect(rects).toHaveLength(38)
    // 上下两排完整落在 65×24 画布内：边距与孔高均按短边比例换算
    const edgeY = (XPAN.perf!.edgeMargin / 35) * 2400
    const holeH = (XPAN.perf!.h / 35) * 2400
    expect(rects[0].y).toBeCloseTo(edgeY, 6)
    expect(rects[19].y).toBeCloseTo(2400 - edgeY - holeH, 6)
    expect(rects[0].height).toBeCloseTo(holeH, 6)
    // 整排水平居中，端孔不越界
    expect(rects[0].x).toBeCloseTo(6500 - (rects[18].x + rects[18].width), 6)
    expect(rects[0].x).toBeGreaterThan(0)
  })
})

describe('perfArcRadius 齿孔端部圆弧（KS-1866 孔形）', () => {
  it('圆弧同时经过孔宽两端点与边中点（弧高定义）', () => {
    const w = 1.98
    const a = 0.4
    const R = perfArcRadius(w, a)
    // 以孔顶边中点为原点、向下为正，圆心位于 (w/2, R)
    const dist = (x: number, y: number) => Math.hypot(x - w / 2, y - R)
    expect(dist(0, a)).toBeCloseTo(R, 6)
    expect(dist(w, a)).toBeCloseTo(R, 6)
    expect(dist(w / 2, 0)).toBeCloseTo(R, 6)
  })

  it('KS-1866 弧高 0.4mm 时为浅弧（半径大于半宽，非胶囊端头）', () => {
    const R = perfArcRadius(1.98, 0.4)
    expect(R).toBeCloseTo(1.425, 2)
    expect(R).toBeGreaterThan(1.98 / 2)
  })

  it('模板弧高为浅弧：大于 0 且小于半孔宽', () => {
    for (const t of [FILM_135, XPAN, FILM_135_NORMAL, XPAN_NORMAL]) {
      expect(t.perf!.arcRise).toBeGreaterThan(0)
      expect(t.perf!.arcRise).toBeLessThan(t.perf!.w / 2)
    }
  })

  it('四模板弧高统一为 KS-1866 0.4mm（黑边外裁不改变孔形弧度）', () => {
    for (const t of [FILM_135, XPAN, FILM_135_NORMAL, XPAN_NORMAL]) {
      expect(t.perf!.arcRise).toBe(0.4)
    }
  })
})

describe('outputSize 导出尺寸（比例语义）', () => {
  it('scale=1 保持裁剪区原宽，高度严格按模板比例', () => {
    expect(outputSize(FILM_135, 2000, 1)).toEqual({ w: 2000, h: Math.round(2000 / (36.75 / 35)) })
  })

  it('默认 90%：宽按比例缩小', () => {
    expect(outputSize(FILM_135, 2000, 0.9)).toEqual({ w: 1800, h: Math.round(1800 / (36.75 / 35)) })
  })

  it('无长边封顶：大裁剪区 × 50% 可超过旧 4000 上限', () => {
    const { w, h } = outputSize(XPAN, 12000, 0.5)
    expect(w).toBe(6000)
    expect(h).toBe(Math.round(6000 / (65 / 35)))
  })

  it('极小输出保底 1px', () => {
    expect(outputSize(FILM_135, 5, 0.1)).toEqual({ w: 1, h: 1 })
  })
})

describe('perfSoftParams 孔缘柔光参数（双层光学柔边）', () => {
  it('σ 随孔宽线性缩放（预览/导出相对观感一致）', () => {
    const a = perfSoftParams(220)
    const b = perfSoftParams(110)
    expect(a.sigma / b.sigma).toBeCloseTo(2, 6)
    expect(a.sigma / 220).toBeCloseTo(PERF_SOFT_RATIO, 6)
    expect(b.sigma / 110).toBeCloseTo(PERF_SOFT_RATIO, 6)
  })

  it('极小孔宽触发 σ 下限，防止退化为硬边', () => {
    const p = perfSoftParams(10)
    expect(p.sigma).toBe(PERF_SOFT_MIN)
    expect(p.blur).toBeGreaterThanOrEqual(1)
  })

  it('阴影语义锁定：shadowBlur = 2σ（规范 σ=blur/2）', () => {
    expect(perfSoftParams(220).blur).toBeCloseTo(perfSoftParams(220).sigma * 2, 6)
  })

  it('pad 容纳核心羽化与背光漫射 3σ 高斯尾部', () => {
    const p = perfSoftParams(220)
    const maxSigma = Math.max(p.sigma, p.haloSigma)
    expect(p.pad).toBe(Math.ceil(3 * maxSigma) + 1)
    expect(p.pad).toBeGreaterThanOrEqual(3 * maxSigma)
  })

  it('默认柔化度（50）锚点数值：孔宽 220px → σ≈4.84 / haloSigma≈6.16 / pad=20', () => {
    const p = perfSoftParams(220, 50)
    expect(p.sigma).toBeCloseTo(4.84, 2)
    expect(p.blur).toBeCloseTo(9.68, 2)
    expect(p.haloSigma).toBeCloseTo(6.16, 2)
    expect(p.haloAlpha).toBeCloseTo(0.14, 2)
    expect(p.pad).toBe(20)
  })

  it('柔化度滑块单调性：0（锐利无光晕）→ 50（自然透扫）→ 100（柔和光晕）递增', () => {
    const crisp = perfSoftParams(200, 0)
    const mid = perfSoftParams(200, 50)
    const soft = perfSoftParams(200, 100)
    expect(crisp.haloAlpha).toBe(0)
    expect(crisp.haloSigma).toBe(0)
    expect(mid.sigma).toBeGreaterThan(crisp.sigma)
    expect(soft.sigma).toBeGreaterThan(mid.sigma)
    expect(soft.haloAlpha).toBeGreaterThan(mid.haloAlpha)
    expect(soft.pad).toBeGreaterThan(mid.pad)
  })

  it('withPerfSettings 物化齿孔柔化度且不污染原模板或方形模板', () => {
    const t = withPerfSettings(FILM_135, { softness: 80 })
    expect(t.perf?.softness).toBe(80)
    expect(FILM_135.perf?.softness).toBeUndefined()
    expect(withPerfSettings(SQUARE_LINE, { softness: 80 })).toBe(SQUARE_LINE)
  })

  it('单调性：孔宽更大 → σ/pad 不减', () => {
    const a = perfSoftParams(100)
    const b = perfSoftParams(400)
    expect(b.sigma).toBeGreaterThanOrEqual(a.sigma)
    expect(b.pad).toBeGreaterThanOrEqual(a.pad)
  })
})

describe('方向识别与模板旋转', () => {
  it('auto：横图横向、竖图纵向、正方形归横向', () => {
    expect(resolveOrientation('auto', 4000, 3000)).toBe('landscape')
    expect(resolveOrientation('auto', 3000, 4000)).toBe('portrait')
    expect(resolveOrientation('auto', 3000, 3000)).toBe('landscape')
  })

  it('手动模式覆盖自动识别', () => {
    expect(resolveOrientation('portrait', 4000, 3000)).toBe('portrait')
    expect(resolveOrientation('landscape', 3000, 4000)).toBe('landscape')
  })

  it('orientTemplate 横向为恒等（稳定引用）', () => {
    expect(orientTemplate(FILM_135, 'landscape')).toBe(FILM_135)
  })

  it('orientTemplate 纵向交换 frame 与 perf 宽高，其余规格不变', () => {
    const t = orientTemplate(FILM_135, 'portrait')
    expect(t.frame).toEqual({ w: 35, h: 36.75 })
    expect(t.perf!.w).toBeCloseTo(2.79, 6)
    expect(t.perf!.h).toBeCloseTo(1.98, 6)
    expect(t.perf!.pitch).toBe(FILM_135.perf!.pitch)
    expect(t.perf!.count).toBe(FILM_135.perf!.count)
    expect(t.perf!.arcRise).toBe(FILM_135.perf!.arcRise)
    expect(t.perf!.edgeMargin).toBe(FILM_135.perf!.edgeMargin)
    expect(t.orientation).toBe('portrait')
    expect(templateRatio(t)).toBeCloseTo(35 / 36.75, 6)
    expect(ratioLabel(t)).toBe('20:21')
  })

  it('XPan 纵向比例为 7:13', () => {
    expect(ratioLabel(orientTemplate(XPAN, 'portrait'))).toBe('7:13')
  })
})

describe('holeRects 纵向齿孔（portrait）', () => {
  // 3500×3675px → 100px/mm
  const W = 3500
  const H = 3675
  const t = orientTemplate(FILM_135, 'portrait')

  it('仍为上下两排共 16 孔（左右两列）', () => {
    expect(holeRects(t, W, H)).toHaveLength(16)
  })

  it('孔旋转为横向长条：宽 2.79mm、高 1.98mm', () => {
    const rects = holeRects(t, W, H)
    expect(rects[0].width).toBeCloseTo(279, 6)
    expect(rects[0].height).toBeCloseTo(198, 6)
    expect(rects[1].y - rects[0].y).toBeCloseTo(475, 6)
  })

  it('左右两列距片边 2mm，竖直居中', () => {
    const rects = holeRects(t, W, H)
    expect(rects[0].x).toBeCloseTo(200, 6)
    expect(rects[8].x).toBeCloseTo(W - 200 - 279, 6)
    const span = 7 * 475 + 198
    expect(rects[0].y).toBeCloseTo((H - span) / 2, 6)
    const last = rects[7]
    expect(rects[0].y).toBeCloseTo(H - (last.y + last.height), 6)
  })
})

describe('holeRects 外裁齿孔（edgeCut，ex2.jpg 外裁样式）', () => {
  it('横向：孔排整体外移，外侧 2.2mm 落画布外被裁（135 黑边）', () => {
    const rects = holeRects(FILM_135_NORMAL, 3800, 2600)
    expect(rects).toHaveLength(16)
    expect(rects[0].y).toBeCloseTo(-220, 6)
    expect(rects[8].y).toBeCloseTo(2600 - 279 + 220, 6)
    // 孔形不变：仍 KS-1866 完整孔矩形，仅位置外移由画布裁切
    expect(rects[0].width).toBeCloseTo(198, 6)
    expect(rects[0].height).toBeCloseTo(279, 6)
  })

  it('横向：露出高度 = 孔高 - edgeCut ≈ 0.59mm（上下排对称）', () => {
    for (const t of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const w = t.frame.w * 100
      const h = t.frame.h * 100
      const rects = holeRects(t, w, h)
      const top = rects[0]
      const bottom = rects[t.perf!.count]
      expect(top.y + top.height).toBeCloseTo((t.perf!.h - 2.2) * 100, 6)
      expect(h - bottom.y).toBeCloseTo((t.perf!.h - 2.2) * 100, 6)
    }
  })

  it('横向：外裁不改变水平居中与 pitch', () => {
    const rects = holeRects(FILM_135_NORMAL, 3800, 2600)
    const span = 7 * 475 + 198
    expect(rects[0].x).toBeCloseTo((3800 - span) / 2, 6)
    expect(rects[1].x - rects[0].x).toBeCloseTo(475, 6)
  })

  it('XPan 黑边每排 14 孔：排总长 63.73mm < 67mm，端孔完整、端留黑 1.635mm（横向）', () => {
    expect(XPAN_NORMAL.perf!.count).toBe(14)
    const rects = holeRects(XPAN_NORMAL, 6700, 2600)
    expect(rects).toHaveLength(28)
    const span = 13 * 475 + 198
    expect(span).toBeLessThan(6700)
    expect(rects[0].x).toBeCloseTo((6700 - span) / 2, 6)
    expect(rects[0].x).toBeCloseTo(163.5, 6)
    expect(rects[0].x).toBeGreaterThan(0)
    const last = rects[13]
    expect(last.x + last.width).toBeCloseTo(6536.5, 6)
    expect(last.x + last.width).toBeLessThan(6700)
    expect(6700 - (last.x + last.width)).toBeCloseTo(163.5, 6)
  })

  it('XPan 黑边纵向：孔排沿 67mm 轴 14 孔，上下端孔完整、端留黑 1.635mm', () => {
    const t = orientTemplate(XPAN_NORMAL, 'portrait')
    const rects = holeRects(t, 2600, 6700)
    expect(rects).toHaveLength(28)
    const span = 13 * 475 + 198
    expect(rects[0].y).toBeCloseTo((6700 - span) / 2, 6)
    expect(rects[0].y).toBeCloseTo(163.5, 6)
    expect(rects[0].y).toBeGreaterThan(0)
    const last = rects[13]
    expect(last.y + last.height).toBeCloseTo(6536.5, 6)
    expect(last.y + last.height).toBeLessThan(6700)
    expect(6700 - (last.y + last.height)).toBeCloseTo(163.5, 6)
  })

  it('黑边端留黑 >0 且 < 孔宽 1.98mm（用户要求，横纵一致；端孔完整不外裁）', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      for (const t of [base, orientTemplate(base, 'portrait')]) {
        const w = t.frame.w * 100
        const h = t.frame.h * 100
        const rects = holeRects(t, w, h)
        const horizontal = t.orientation === 'landscape'
        const first = rects[0]
        const last = rects[t.perf!.count - 1]
        const startGap = horizontal ? first.x : first.y
        const endGap = horizontal ? w - (last.x + last.width) : h - (last.y + last.height)
        const holeAlong = (horizontal ? t.perf!.w : t.perf!.h) * 100
        expect(startGap).toBeGreaterThan(0)
        expect(endGap).toBeGreaterThan(0)
        expect(startGap).toBeLessThan(holeAlong)
        expect(endGap).toBeLessThan(holeAlong)
        expect(startGap).toBeCloseTo(endGap, 6)
      }
    }
  })

  it('135 黑边 8 孔端留黑 1.385mm（已达标，不外裁）', () => {
    const rects = holeRects(FILM_135_NORMAL, 3800, 2600)
    const span = 7 * 475 + 198
    const gap = (3800 - span) / 2
    expect(gap).toBeCloseTo(138.5, 6)
    expect(rects[0].x).toBeCloseTo(gap, 6)
    expect(rects[0].x).toBeGreaterThan(0)
  })

  it('纵向：左右两列在左右边界外裁，露出宽度 = 孔宽 - edgeCut，竖直居中不变', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const t = orientTemplate(base, 'portrait')
      const w = t.frame.w * 100
      const h = t.frame.h * 100
      const rects = holeRects(t, w, h)
      expect(rects[0].x).toBeCloseTo(-220, 6)
      expect(rects[t.perf!.count].x).toBeCloseTo(w - 279 + 220, 6)
      expect(rects[0].x + rects[0].width).toBeCloseTo(59, 6)
      expect(w - rects[t.perf!.count].x).toBeCloseTo(59, 6)
      const span = (t.perf!.count - 1) * 475 + 198
      expect(rects[0].y).toBeCloseTo((h - span) / 2, 6)
    }
  })
})

describe('黑边模板（裁剪比例与整框导出比例分离）', () => {
  it('135 黑边裁剪比例 3:2、XPan 黑边 65:24', () => {
    expect(cropRatio(FILM_135_NORMAL)).toBeCloseTo(36 / 24, 6)
    expect(cropRatio(XPAN_NORMAL)).toBeCloseTo(65 / 24, 6)
  })

  it('全齿孔模板裁剪比例回退整框比例（不回归）', () => {
    expect(cropRatio(FILM_135)).toBeCloseTo(36.75 / 35, 6)
    expect(cropRatio(XPAN)).toBeCloseTo(65 / 35, 6)
    expect(cropRatio(XPAN_65_24)).toBeCloseTo(65 / 24, 6)
    expect(cropRatio(orientTemplate(XPAN_65_24, 'portrait'))).toBeCloseTo(24 / 65, 6)
  })

  it('比例标签基于裁剪比例（含纵向）', () => {
    expect(ratioLabel(FILM_135_NORMAL)).toBe('3:2')
    expect(ratioLabel(XPAN_NORMAL)).toBe('65:24')
    expect(ratioLabel(orientTemplate(FILM_135_NORMAL, 'portrait'))).toBe('2:3')
    expect(ratioLabel(orientTemplate(XPAN_NORMAL, 'portrait'))).toBe('24:65')
  })

  it('orientTemplate 纵向同时交换 imageArea', () => {
    const t = orientTemplate(FILM_135_NORMAL, 'portrait')
    expect(t.imageArea).toEqual({ w: 24, h: 36 })
    expect(t.frame).toEqual({ w: 26, h: 38 })
    expect(cropRatio(t)).toBeCloseTo(24 / 36, 6)
    expect(templateRatio(t)).toBeCloseTo(26 / 38, 6)
  })

  it('outputSize：成像宽=裁剪宽×scale，画布按整框/成像区换算', () => {
    expect(outputSize(FILM_135_NORMAL, 3600, 1)).toEqual({ w: 3800, h: 2600 })
    expect(outputSize(FILM_135_NORMAL, 3600, 0.5)).toEqual({ w: 1900, h: 1300 })
    expect(outputSize(XPAN_NORMAL, 6500, 1)).toEqual({ w: 6700, h: 2600 })
    expect(outputSize(XPAN_NORMAL, 12000, 0.5)).toEqual({ w: 6185, h: 2400 })
  })

  it('outputSize 极小输出保底 1px', () => {
    expect(outputSize(FILM_135_NORMAL, 5, 0.1)).toEqual({ w: 1, h: 1 })
  })

  it('imageRect 成像区居中（横/纵）', () => {
    expect(imageRect(FILM_135_NORMAL, 3800, 2600)).toEqual({ x: 100, y: 100, width: 3600, height: 2400 })
    const p = orientTemplate(FILM_135_NORMAL, 'portrait')
    expect(imageRect(p, 2600, 3800)).toEqual({ x: 100, y: 100, width: 2400, height: 3600 })
    expect(imageRect(XPAN_NORMAL, 6700, 2600)).toEqual({ x: 100, y: 100, width: 6500, height: 2400 })
  })

  it('imageRect 全齿孔模板返回整幅画布', () => {
    expect(imageRect(FILM_135, 3675, 3500)).toEqual({ x: 0, y: 0, width: 3675, height: 3500 })
    expect(imageRect(XPAN_65_24, 6500, 2400)).toEqual({ x: 0, y: 0, width: 6500, height: 2400 })
  })

  it('65:24 全孔输出尺寸严格按整框比例', () => {
    expect(outputSize(XPAN_65_24, 6500, 1)).toEqual({ w: 6500, h: 2400 })
    expect(outputSize(XPAN_65_24, 13000, 0.5)).toEqual({ w: 6500, h: 2400 })
  })

  it('横向齿孔仅落黑带：上下排不侵入成像区', () => {
    for (const t of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const w = t.frame.w * 100
      const h = t.frame.h * 100
      const img = imageRect(t, w, h)
      const rects = holeRects(t, w, h)
      expect(rects).toHaveLength(t.perf!.count * 2)
      for (const r of rects) {
        const inTop = r.y + r.height <= img.y + 1e-6
        const inBottom = r.y >= img.y + img.height - 1e-6
        expect(inTop || inBottom).toBe(true)
      }
    }
  })

  it('纵向齿孔仅落黑带：左右列不侵入成像区', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const t = orientTemplate(base, 'portrait')
      const w = t.frame.w * 100
      const h = t.frame.h * 100
      const img = imageRect(t, w, h)
      for (const r of holeRects(t, w, h)) {
        const inLeft = r.x + r.width <= img.x + 1e-6
        const inRight = r.x >= img.x + img.width - 1e-6
        expect(inLeft || inRight).toBe(true)
      }
    }
  })

  it('几何自检：外裁露出段（孔高 - edgeCut）落在黑带内（横纵皆然）', () => {
    for (const t of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const band = (t.frame.h - (t.imageArea?.h ?? t.frame.h)) / 2
      expect(t.perf!.edgeCut).toBe(2.2)
      expect(t.perf!.h - (t.perf!.edgeCut ?? 0)).toBeLessThanOrEqual(band)
      const p = orientTemplate(t, 'portrait')
      const bandP = (p.frame.w - (p.imageArea?.w ?? p.frame.w)) / 2
      expect(p.perf!.w - (p.perf!.edgeCut ?? 0)).toBeLessThanOrEqual(bandP)
    }
  })

  it('旧模板无 edgeCut：孔排仍按 edgeMargin 完整孔形排布（不回归）', () => {
    for (const t of [FILM_135, XPAN]) {
      expect(t.perf!.edgeCut).toBeUndefined()
      const rects = holeRects(t, t.frame.w * 100, t.frame.h * 100)
      expect(rects[0].y).toBeCloseTo(t.perf!.edgeMargin * 100, 6)
    }
  })

  it('默认齿孔样式2（135 黑边 / XPan 黑边）：不传设置物化后孔为 1.95×2.77，外裁露出 0.57mm 仍落在 1.0mm 黑带内，孔距与孔位不变', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      expect(base.perf!.style).toBe(2)
      const t = withPerfSettings(base)
      const w = t.frame.w * 100
      const h = t.frame.h * 100
      const rects = holeRects(t, w, h)
      expect(rects).toHaveLength(base.perf!.count * 2)
      expect(rects[0].width).toBeCloseTo(195, 6)
      expect(rects[0].height).toBeCloseTo(277, 6)
      // 上排整体外移 2.2mm：露出高度 = 2.77 − 2.2 = 0.57mm，下排对称
      expect(rects[0].y).toBeCloseTo(-220, 6)
      expect(rects[0].y + rects[0].height).toBeCloseTo(57, 6)
      expect(h - rects[base.perf!.count].y).toBeCloseTo(57, 6)
      // 露出段仍落在黑带内：黑带 = (整框高 − 成像高) / 2 = 1.0mm
      const band = ((t.frame.h - t.imageArea!.h) / 2) * 100
      expect(band).toBeCloseTo(100, 6)
      expect(rects[0].y + rects[0].height).toBeLessThanOrEqual(band)
      // 孔距 / 水平居中沿用模板：仍是 KS-1866 的 4.75mm 孔距，整排按新孔宽居中
      expect(rects[1].x - rects[0].x).toBeCloseTo(475, 6)
      const span = (base.perf!.count - 1) * 475 + 195
      expect(rects[0].x).toBeCloseTo((w - span) / 2, 6)
      expect(rects[0].x).toBeCloseTo(w - (rects[base.perf!.count - 1].x + 195), 6)
    }
  })

  it('默认齿孔样式2 的黑边模板纵向：孔宽高对调（2.77 × 1.95），左右两列露出 0.57mm，竖直居中不变', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const t = withPerfSettings(orientTemplate(base, 'portrait'))
      const w = t.frame.w * 100
      const rects = holeRects(t, w, t.frame.h * 100)
      expect(rects[0].width).toBeCloseTo(277, 6)
      expect(rects[0].height).toBeCloseTo(195, 6)
      expect(rects[0].x).toBeCloseTo(-220, 6)
      expect(rects[0].x + rects[0].width).toBeCloseTo(57, 6)
      expect(w - rects[base.perf!.count].x).toBeCloseTo(57, 6)
      // 竖直居中：孔列沿 38mm 轴，跨度 = (孔数 − 1) × 孔距 + 孔高（1.95）
      const span = (base.perf!.count - 1) * 475 + 195
      expect(rects[0].y).toBeCloseTo((t.frame.h * 100 - span) / 2, 6)
    }
  })

  it('显式样式1 回到基础模板几何：holeRects 与原模板逐项相同（横纵皆然）', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      for (const t of [base, orientTemplate(base, 'portrait')]) {
        const w = t.frame.w * 100
        const h = t.frame.h * 100
        expect(holeRects(withPerfSettings(t, { style: 1 }), w, h)).toEqual(holeRects(t, w, h))
      }
    }
  })

  it('全齿孔/黑边模板注册进 TEMPLATES 且可按 id 取回', () => {
    expect(getTemplate('xpan-65-24')).toBe(XPAN_65_24)
    expect(getTemplate('film-135-normal')).toBe(FILM_135_NORMAL)
    expect(getTemplate('xpan-normal')).toBe(XPAN_NORMAL)
    expect(TEMPLATES).toHaveLength(8)
    expect(XPAN_65_24.baseFill).toBeUndefined()
    expect(FILM_135_NORMAL.baseFill).toBe('#000')
    expect(XPAN_NORMAL.baseFill).toBe('#000')
  })

  it('ColorWalk 登记在画廊但不在胶片模板列表（独立编辑页）', () => {
    expect(getTemplate('color-walk')).toBe(COLOR_WALK)
    expect(COLOR_WALK.poster).toEqual({ w: 1000, h: 1400 })
    expect(COLOR_WALK.perf).toBeUndefined()
    // 输出画幅动态变化；frame/poster 的 1400 仅作入口卡片占位，不参与成品比例
    // 画廊 10 项：8 种逐张边框 + 胶片条（135胶片条）+ ColorWalk
    expect(GALLERY_TEMPLATES).toHaveLength(10)
    expect(GALLERY_TEMPLATES).toContain(COLOR_WALK)
    expect(TEMPLATES).not.toContain(COLOR_WALK)
  })

  it('135片条：画廊登记在「XPan 黑边」之后，不进逐张边框清单；几何口径 38 帧距 × 35 片宽、36×24 画幅、完整 8 孔', () => {
    expect(getTemplate('film-135-strip')).toBe(FILM_135_STRIP)
    expect(FILM_135_STRIP.strip).toBe(true)
    expect(FILM_135_STRIP.name).toBe('135片条')
    expect(FILM_135_STRIP.shortName).toBe('135片条')
    // 逐张边框清单仍是 8 项：胶片条走独立编辑页，不进「本图边框」下拉
    expect(TEMPLATES).toHaveLength(8)
    expect(TEMPLATES).not.toContain(FILM_135_STRIP)
    expect(GALLERY_TEMPLATES.indexOf(FILM_135_STRIP)).toBe(GALLERY_TEMPLATES.indexOf(XPAN_NORMAL) + 1)
    // frame 为单帧占位：宽 = 帧距 38（画幅 36 + 黑缝 2）、高 = 片宽 35
    expect(FILM_135_STRIP.frame).toEqual({ w: 38, h: 35 })
    expect(FILM_135_STRIP.imageArea).toEqual({ w: 36, h: 24 })
    expect(FILM_135_STRIP.perf).toEqual({
      w: 1.98,
      h: 2.79,
      pitch: 4.75,
      arcRise: 0.4,
      edgeMargin: 2.0,
      count: 8,
    })
    expect(FILM_135_STRIP.baseFill).toBe('#000')
    // 画幅之间的黑缝 = 帧距 − 画幅宽，与 135 黑边模板的 38mm 整框口径一致
    expect(FILM_135_STRIP.frame.w - FILM_135_STRIP.imageArea!.w).toBe(FILM_135_NORMAL.frame.w - FILM_135_NORMAL.imageArea!.w)
  })

  it('画廊顺位：XPan 全孔、65:24 全孔、135 全孔（第三位）、135 黑边、XPan 黑边、135片条、两种方形、相机相框、ColorWalk；TEMPLATES 顺序不变', () => {
    expect(GALLERY_TEMPLATES.map((t) => t.id)).toEqual([
      'xpan',
      'xpan-65-24',
      'film-135',
      'film-135-normal',
      'xpan-normal',
      'film-135-strip',
      'square-line',
      'square-plain',
      'camera-frame',
      'color-walk',
    ])
    expect(GALLERY_TEMPLATES[2]).toBe(FILM_135)
    expect(getTemplate('film-135')).toBe(FILM_135)
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'film-135',
      'xpan',
      'xpan-65-24',
      'film-135-normal',
      'xpan-normal',
      'square-line',
      'square-plain',
      'camera-frame',
    ])
  })

  it('胶片类模板命名：格式×风格两轴、简洁无歧义（id 不变，导出文件名稳定）', () => {
    expect(FILM_135.name).toBe('135 全孔')
    expect(FILM_135.shortName).toBe('135 全孔')
    expect(XPAN.name).toBe('XPan 全孔')
    expect(XPAN.shortName).toBe('XPan 全孔')
    expect(XPAN_65_24.name).toBe('65:24 全孔')
    expect(XPAN_65_24.shortName).toBe('65:24 全孔')
    expect(FILM_135_NORMAL.name).toBe('135 黑边')
    expect(FILM_135_NORMAL.shortName).toBe('135 黑边')
    expect(XPAN_NORMAL.name).toBe('XPan 黑边')
    expect(XPAN_NORMAL.shortName).toBe('XPan 黑边')
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'film-135',
      'xpan',
      'xpan-65-24',
      'film-135-normal',
      'xpan-normal',
      'square-line',
      'square-plain',
      'camera-frame',
    ])
  })

  it('整框导出比例：38:26（19:13）/ 67:26，纵向镜像', () => {
    expect(templateRatio(FILM_135_NORMAL)).toBeCloseTo(38 / 26, 6)
    expect(templateRatio(FILM_135_NORMAL)).toBeCloseTo(19 / 13, 6)
    expect(templateRatio(XPAN_NORMAL)).toBeCloseTo(67 / 26, 6)
    expect(templateRatio(orientTemplate(FILM_135_NORMAL, 'portrait'))).toBeCloseTo(26 / 38, 6)
    expect(templateRatio(orientTemplate(XPAN_NORMAL, 'portrait'))).toBeCloseTo(26 / 67, 6)
  })

  it('黑带等于侧黑边：黑带 1.0mm、孔→画面留黑 ≈0.41mm（横纵一致，四边等厚）', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      for (const t of [base, orientTemplate(base, 'portrait')]) {
        // 黑带沿齿孔排布轴：横向上下带取高差、纵向左右带取宽差
        const band =
          t.orientation === 'portrait'
            ? (t.frame.w - (t.imageArea?.w ?? t.frame.w)) / 2
            : (t.frame.h - (t.imageArea?.h ?? t.frame.h)) / 2
        // 侧黑边垂直齿孔排布轴：横向左右取宽差、纵向上下取高差
        const side =
          t.orientation === 'portrait'
            ? (t.frame.h - (t.imageArea?.h ?? t.frame.h)) / 2
            : (t.frame.w - (t.imageArea?.w ?? t.frame.w)) / 2
        const exposed =
          (t.orientation === 'portrait' ? t.perf!.w : t.perf!.h) - (t.perf!.edgeCut ?? 0)
        expect(band).toBe(1.0)
        expect(band).toBeCloseTo(side, 6)
        expect(band - exposed).toBeCloseTo(0.41, 6)
      }
    }
  })
})

describe('cappedScale 预览长边封顶（按整框长边反解）', () => {
  const BASES = [FILM_135, XPAN, FILM_135_NORMAL, XPAN_NORMAL]
  const cropFor = (t: ReturnType<typeof orientTemplate>, landscape: boolean) =>
    computeCenterCrop(landscape ? 4000 : 3000, landscape ? 3000 : 4000, cropRatio(t))

  it('封顶后画布长边不超 maxEdge（4 模板 × 横纵 × 3 上限）', () => {
    for (const base of BASES) {
      for (const landscape of [true, false]) {
        const t = orientTemplate(base, landscape ? 'landscape' : 'portrait')
        const crop = cropFor(t, landscape)
        for (const maxEdge of [1200, 2400, 4096]) {
          const scale = cappedScale(t, crop.width, maxEdge)
          const { w, h } = outputSize(t, crop.width, scale)
          expect(Math.max(w, h)).toBeLessThanOrEqual(maxEdge)
        }
      }
    }
  })

  it('封顶贴边：长边接近 maxEdge（不过度缩小损失清晰度）', () => {
    for (const base of BASES) {
      for (const landscape of [true, false]) {
        const t = orientTemplate(base, landscape ? 'landscape' : 'portrait')
        const crop = cropFor(t, landscape)
        const { w, h } = outputSize(t, crop.width, cappedScale(t, crop.width, 1200))
        expect(Math.max(w, h)).toBeGreaterThanOrEqual(1195)
      }
    }
  })

  it('135 黑边横向：比旧「除裁剪区长边」更严（修复 1267>1200）', () => {
    const crop = cropFor(FILM_135_NORMAL, true) // 4000×2667
    const scale = cappedScale(FILM_135_NORMAL, crop.width, 1200)
    expect(scale).toBeLessThan(1200 / 4000)
    const { w, h } = outputSize(FILM_135_NORMAL, crop.width, scale)
    expect(Math.max(w, h)).toBeLessThanOrEqual(1200)
  })

  it('135 黑边纵向：竖图长边同样封顶（修复 1167×1267）', () => {
    const t = orientTemplate(FILM_135_NORMAL, 'portrait')
    const crop = cropFor(t, false) // 2667×4000
    const { w, h } = outputSize(t, crop.width, cappedScale(t, crop.width, 1200))
    expect(Math.max(w, h)).toBeLessThanOrEqual(1200)
    expect(h).toBeGreaterThan(w)
  })

  it('全齿孔模板与旧长边语义一致（不回归）', () => {
    for (const base of [FILM_135, XPAN]) {
      for (const landscape of [true, false]) {
        const t = orientTemplate(base, landscape ? 'landscape' : 'portrait')
        const crop = cropFor(t, landscape)
        const oldScale = Math.min(1, 1200 / Math.max(crop.width, crop.height))
        const scale = cappedScale(t, crop.width, 1200)
        // floor 取整最多比旧公式小 1px 成像宽
        expect(scale).toBeLessThanOrEqual(oldScale + 1e-9)
        expect(scale).toBeGreaterThanOrEqual(oldScale - 1 / crop.width)
      }
    }
  })

  it('小裁剪区不放大：scale=1', () => {
    expect(cappedScale(FILM_135_NORMAL, 360, 1200)).toBe(1)
    expect(cappedScale(FILM_135, 360, 1200)).toBe(1)
  })

  it('极小上限 floor 到 0 仍安全（outputSize 保底 1px）', () => {
    const scale = cappedScale(FILM_135_NORMAL, 3600, 1)
    expect(scale).toBe(0)
    expect(outputSize(FILM_135_NORMAL, 3600, scale)).toEqual({ w: 1, h: 1 })
  })
})

describe('computeCenterCrop 居中裁剪', () => {
  it('横图裁宽：高度撑满', () => {
    const r = computeCenterCrop(6000, 4000, 1)
    expect(r.height).toBe(4000)
    expect(r.width).toBe(4000)
    expect(r.x).toBe(1000)
    expect(r.y).toBe(0)
  })

  it('竖图裁高：宽度撑满', () => {
    const r = computeCenterCrop(3000, 6000, 2)
    expect(r.width).toBe(3000)
    expect(r.height).toBe(1500)
    expect(r.y).toBe(2250)
  })

  it('比例一致时不裁剪', () => {
    const r = computeCenterCrop(3675, 3500, 36.75 / 35)
    expect(r).toEqual({ x: 0, y: 0, width: 3675, height: 3500 })
  })
})

describe('方形白框模板（square 规格，无齿孔）', () => {
  it('注册进 TEMPLATES（排在四个胶片模板之后）且可按 id 取回', () => {
    expect(getTemplate('square-line')).toBe(SQUARE_LINE)
    expect(getTemplate('square-plain')).toBe(SQUARE_PLAIN)
  })

  it('命名与默认滑块值（ex4 校准：窄白边 2.4% / 黑线 0.45%）', () => {
    expect(SQUARE_LINE.name).toBe('大师边框1')
    expect(SQUARE_LINE.shortName).toBe('大师边框1')
    expect(SQUARE_PLAIN.name).toBe('大师边框2')
    expect(SQUARE_PLAIN.shortName).toBe('大师边框2')
    expect(SQUARE_LINE.square).toEqual({ marginPct: 2.4, linePct: 0.45, line: true })
    expect(SQUARE_PLAIN.square).toEqual({ marginPct: 2.4, linePct: 0.45, line: false })
    expect(SQUARE_MARGIN_MAX).toBe(20)
    expect(SQUARE_LINE_MAX).toBe(2)
  })

  it('整框恒 1:1，无齿孔（holeRects 早退空数组）', () => {
    for (const t of [SQUARE_LINE, SQUARE_PLAIN]) {
      expect(templateRatio(t)).toBe(1)
      expect(ratioLabel(t)).toBe('1:1')
      expect(t.perf).toBeUndefined()
      expect(holeRects(t, 1000, 1000)).toEqual([])
      expect(ratioLabel(orientTemplate(t, 'portrait'))).toBe('1:1')
    }
  })

  it('orientTemplate 纵向不破坏 square 规格（无 perf 可交换）', () => {
    const t = orientTemplate(SQUARE_LINE, 'portrait')
    expect(t.orientation).toBe('portrait')
    expect(t.frame).toEqual({ w: 1, h: 1 })
    expect(t.square).toEqual(SQUARE_LINE.square)
    expect(t.perf).toBeUndefined()
  })
})

describe('cropRatio 方形分支（朝向取源图比例 min/max）', () => {
  it('横向取长边比（≥1），纵向取倒数（≤1）', () => {
    expect(cropRatio(SQUARE_LINE, 4000, 3000)).toBeCloseTo(4 / 3, 6)
    expect(cropRatio(orientTemplate(SQUARE_LINE, 'portrait'), 4000, 3000)).toBeCloseTo(3 / 4, 6)
  })

  it('16:9 宽幅与竖图各自取 min/max', () => {
    expect(cropRatio(SQUARE_LINE, 1920, 1080)).toBeCloseTo(16 / 9, 6)
    expect(cropRatio(orientTemplate(SQUARE_PLAIN, 'portrait'), 1920, 1080)).toBeCloseTo(9 / 16, 6)
    expect(cropRatio(SQUARE_LINE, 3000, 4000)).toBeCloseTo(4 / 3, 6)
    expect(cropRatio(orientTemplate(SQUARE_LINE, 'portrait'), 3000, 4000)).toBeCloseTo(3 / 4, 6)
  })

  it('正方形源图恒 1；缺尺寸回退 1', () => {
    expect(cropRatio(SQUARE_LINE, 1000, 1000)).toBe(1)
    expect(cropRatio(orientTemplate(SQUARE_LINE, 'portrait'), 1000, 1000)).toBe(1)
    expect(cropRatio(SQUARE_LINE)).toBe(1)
  })

  it('胶片模板不受源图尺寸影响（不回归）', () => {
    expect(cropRatio(FILM_135_NORMAL, 4000, 3000)).toBeCloseTo(3 / 2, 6)
    expect(cropRatio(FILM_135, 1920, 1080)).toBeCloseTo(36.75 / 35, 6)
  })
})

describe('cropRatioLabel 裁剪面板标题比例（与裁剪框锁定比例一致）', () => {
  it('方形横向取源图长:短（640x480 → 4:3，而非整框 1:1）', () => {
    expect(cropRatioLabel(SQUARE_LINE, 640, 480)).toBe('4:3')
    expect(cropRatioLabel(SQUARE_PLAIN, 1920, 1080)).toBe('16:9')
    expect(cropRatioLabel(SQUARE_LINE, 3000, 4000)).toBe('4:3')
  })

  it('方形纵向取短:长（与 cropRatio 倒数一致）', () => {
    expect(cropRatioLabel(orientTemplate(SQUARE_LINE, 'portrait'), 4000, 3000)).toBe('3:4')
    expect(cropRatioLabel(orientTemplate(SQUARE_PLAIN, 'portrait'), 1920, 1080)).toBe('9:16')
  })

  it('正方形源图恒 1:1；缺源图尺寸回退 1:1', () => {
    expect(cropRatioLabel(SQUARE_LINE, 1000, 1000)).toBe('1:1')
    expect(cropRatioLabel(orientTemplate(SQUARE_LINE, 'portrait'), 1000, 1000)).toBe('1:1')
    expect(cropRatioLabel(SQUARE_LINE)).toBe('1:1')
  })

  it('胶片模板沿用 ratioLabel（不受源图尺寸影响，不回归）', () => {
    expect(cropRatioLabel(FILM_135_NORMAL, 4000, 3000)).toBe('3:2')
    expect(cropRatioLabel(orientTemplate(FILM_135_NORMAL, 'portrait'), 4000, 3000)).toBe('2:3')
    expect(cropRatioLabel(FILM_135)).toBe('21:20')
    expect(cropRatioLabel(XPAN_NORMAL)).toBe('65:24')
  })
})

describe('outputSize / cappedScale 方形分支（恒 1:1，白边黑线占画布百分比）', () => {
  it('S = round(裁剪区长边×scale / (1-2×(m+L)%))：3600×2400 → 3818×3818', () => {
    expect(outputSize(SQUARE_LINE, 3600, 1, 2400)).toEqual({ w: 3818, h: 3818 })
    expect(outputSize(SQUARE_LINE, 3600, 0.5, 2400)).toEqual({ w: 1909, h: 1909 })
  })

  it('竖图裁剪按长边（高）换算，结果仍 1:1', () => {
    expect(outputSize(SQUARE_LINE, 2400, 1, 3600)).toEqual({ w: 3818, h: 3818 })
  })

  it('边框二无黑线：分母只扣白边（3600 → 3782）', () => {
    expect(outputSize(SQUARE_PLAIN, 3600, 1, 2400)).toEqual({ w: 3782, h: 3782 })
  })

  it('缺 cropH 回退 cropW（正方形裁剪兼容旧调用）', () => {
    const s = Math.round(1000 / 0.943)
    expect(outputSize(SQUARE_LINE, 1000, 1)).toEqual({ w: s, h: s })
  })

  it('覆盖值物化后按新百分比重算', () => {
    const t = withSquareSettings(SQUARE_LINE, { marginPct: 10, linePct: 1 })
    expect(outputSize(t, 3600, 1, 2400)).toEqual({ w: 4615, h: 4615 })
  })

  it('极小输出保底 1px', () => {
    expect(outputSize(SQUARE_LINE, 5, 0.1, 5)).toEqual({ w: 1, h: 1 })
  })

  it('cappedScale 封顶不超限且贴边（floor 反解）', () => {
    const scale = cappedScale(SQUARE_LINE, 3600, 1200, 2400)
    const { w, h } = outputSize(SQUARE_LINE, 3600, scale, 2400)
    expect(w).toBe(h)
    expect(w).toBeLessThanOrEqual(1200)
    expect(w).toBeGreaterThanOrEqual(1195)
  })

  it('竖图裁剪同样按长边封顶', () => {
    const scale = cappedScale(SQUARE_LINE, 2400, 1200, 3600)
    const { w, h } = outputSize(SQUARE_LINE, 2400, scale, 3600)
    expect(Math.max(w, h)).toBeLessThanOrEqual(1200)
    expect(Math.max(w, h)).toBeGreaterThanOrEqual(1195)
  })

  it('小裁剪区不放大：scale=1', () => {
    expect(cappedScale(SQUARE_LINE, 360, 1200, 240)).toBe(1)
  })

  it('极小上限 floor 到 0 仍安全（outputSize 保底 1px）', () => {
    const scale = cappedScale(SQUARE_LINE, 3600, 1, 2400)
    expect(scale).toBe(0)
    expect(outputSize(SQUARE_LINE, 3600, scale, 2400)).toEqual({ w: 1, h: 1 })
  })
})

describe('squareLayout 方形布局（m/L 取整像素，成像 contain 居中）', () => {
  it('S=2000 默认值：m=48 / L=9，正方形成像铺满成像盒，黑线外扩 L', () => {
    const { photo, line } = squareLayout(SQUARE_LINE, 2000, 1)
    expect(photo).toEqual({ x: 57, y: 57, width: 1886, height: 1886 })
    expect(line).toEqual({ x: 48, y: 48, width: 1904, height: 1904 })
  })

  it('横图 2:1 contain：宽撑满成像盒、高按比例，竖直居中', () => {
    const { photo, line } = squareLayout(SQUARE_LINE, 2000, 2)
    expect(photo).toEqual({ x: 57, y: 528.5, width: 1886, height: 943 })
    expect(line).toEqual({ x: 48, y: 519.5, width: 1904, height: 961 })
  })

  it('竖图 1:2 contain：高撑满成像盒、宽按比例，水平居中', () => {
    const { photo, line } = squareLayout(SQUARE_LINE, 2000, 0.5)
    expect(photo).toEqual({ x: 528.5, y: 57, width: 943, height: 1886 })
    expect(line).toEqual({ x: 519.5, y: 48, width: 961, height: 1904 })
  })

  it('边框二无黑线：line=null，成像盒只扣白边', () => {
    const { photo, line } = squareLayout(SQUARE_PLAIN, 2000, 1)
    expect(line).toBeNull()
    expect(photo).toEqual({ x: 48, y: 48, width: 1904, height: 1904 })
  })

  it('黑线厚度取整为 0 时同样无黑线矩形', () => {
    const t = withSquareSettings(SQUARE_LINE, { marginPct: 2.4, linePct: 0 })
    const { photo, line } = squareLayout(t, 2000, 1)
    expect(line).toBeNull()
    expect(photo).toEqual({ x: 48, y: 48, width: 1904, height: 1904 })
  })

  it('非方形模板快速失败', () => {
    expect(() => squareLayout(FILM_135, 1000, 1)).toThrow()
  })
})

describe('withSquareSettings 每图覆盖值物化', () => {
  it('胶片模板与缺省覆盖值恒等返回（稳定引用）', () => {
    expect(withSquareSettings(FILM_135, { marginPct: 5, linePct: 1 })).toBe(FILM_135)
    expect(withSquareSettings(SQUARE_LINE)).toBe(SQUARE_LINE)
  })

  it('覆盖 margin/line 百分比，保留 line 开关，不改原模板', () => {
    const t = withSquareSettings(SQUARE_PLAIN, { marginPct: 8, linePct: 1.5 })
    expect(t.square).toEqual({ marginPct: 8, linePct: 1.5, line: false })
    expect(SQUARE_PLAIN.square).toEqual({ marginPct: 2.4, linePct: 0.45, line: false })
    expect(t.id).toBe(SQUARE_PLAIN.id)
  })
})
