import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILM_135_STRIP } from '../templates/presets'
import { DEFAULT_TRANSFORM } from './collage'
import {
  CROP_PREVIEW_LONG_EDGE,
  FRAME_EDGE_MASK_MAX_DENSITY,
  FRAME_EDGE_MASK_MIN_DENSITY,
  MAX_STRIP_EXPORT_EDGE,
  STRIP_END_PAD_MM,
  STRIP_FRAME_BLEED_MM,
  STRIP_FRAME_CORNER_MM,
  STRIP_FRAME_EDGE_JAG_CLEAR_MM,
  STRIP_FRAME_EDGE_JAG_GAP_MAX_MM,
  STRIP_FRAME_EDGE_JAG_GAP_MIN_MM,
  STRIP_FRAME_EDGE_JAG_MM,
  STRIP_FRAME_EDGE_SOFT_MM,
  STRIP_FRAME_EDGE_WAVE_MM,
  STRIP_FRAME_EDGE_WAVE_SPAN_MM,
  STRIP_PREVIEW_FILM_HEIGHT,
  STRIP_PREVIEW_FILM_HEIGHT_MOBILE,
  STRIP_PREVIEW_MAX_DPR,
  cellWindow,
  clearFrameEdgeMasks,
  clampRetainPct,
  createStripSurface,
  cropBaseDensity,
  cropExportName,
  cropPreviewDensity,
  cropStageRects,
  cropWindow,
  drawStripFrame,
  drawStripHoles,
  exportSteps,
  frameBleedRectMm,
  frameEdgeMask,
  frameEdgeMaskDensity,
  frameEdgeJagOffsetAt,
  frameEdgeJagProfile,
  frameEdgeOffsetAt,
  frameEdgePathMm,
  frameEdgeProfile,
  frameEdgeTotalOffsetAt,
  paintStripWindow,
  renderStripWindow,
  stripBaseDensity,
  stripExportName,
  stripGeometry,
  stripPreviewCells,
  stripPreviewDecodeScale,
  stripPreviewDecodeSize,
  stripPreviewDensity,
  stripScrollLeft,
  stripWindow,
  stripWindowLayout,
  type FrameEdgeJagProfile,
  type FrameEdgeMask,
  type StripRenderImage,
} from './filmStrip'

const T = FILM_135_STRIP
const g = stripGeometry(T)

describe('胶片条几何规格：全部从模板对象读出', () => {
  it('片宽 35、帧距 38、画幅 36×24 垂直居中、黑缝 2', () => {
    expect(g.filmWidth).toBe(35)
    expect(g.pitch).toBe(38)
    expect(g.imageW).toBe(36)
    expect(g.imageH).toBe(24)
    expect(g.imageY).toBe(5.5)
    expect(g.gap).toBe(2)
  })

  it('齿孔沿用 KS-1866 完整孔：1.98×2.79、孔距 4.75、距片边 2.0、每帧 8 孔、不外裁', () => {
    expect(g.perfW).toBe(1.98)
    expect(g.perfH).toBe(2.79)
    expect(g.perfPitch).toBe(4.75)
    expect(g.perfMargin).toBe(2.0)
    expect(g.perfCount).toBe(8)
    expect(T.perf!.edgeCut).toBeUndefined()
  })

  it('帧距 = 8 × 孔距，孔排连续等距；首孔相位 = 画幅宽与孔排长之差的一半（0.385）', () => {
    expect(g.pitch).toBeCloseTo(g.perfCount * g.perfPitch, 10)
    const span = (g.perfCount - 1) * g.perfPitch + g.perfW
    expect(g.perfPhase).toBeCloseTo((g.imageW - span) / 2, 10)
    expect(g.perfPhase).toBeCloseTo(0.385, 10)
  })

  it('非胶片条模板取几何规格时抛中文错误', () => {
    expect(() => stripGeometry({ ...T, strip: undefined })).toThrow('非胶片条模板')
  })
})

describe('拼接长图窗口', () => {
  it('两端各带一段与黑缝等宽的黑色间隔条：从 −2 到 38n，宽 = 38n − 2 + 2 × 2，高 35', () => {
    const w = stripWindow(3, T)
    expect(STRIP_END_PAD_MM).toBe(g.gap)
    expect(w.x).toBe(-2)
    expect(w.width).toBe(116)
    expect(w.frames).toEqual([
      { index: 0, x: 0 },
      { index: 1, x: 38 },
      { index: 2, x: 76 },
    ])
    expect(stripWindowLayout(w, 100, T).height).toBe(3500)
  })

  it('整卷 36 张：宽 1370', () => {
    expect(stripWindow(36, T).width).toBe(1370)
  })

  it('张数不足 1 张抛中文错误', () => {
    expect(() => stripWindow(0, T)).toThrow('胶片条张数非法')
  })
})

describe('截取窗口：40 + 2r，三个槽位各取哪张图', () => {
  it('中间一张：左槽取前一张最右段、右槽取后一张最左段，黑缝各 2mm', () => {
    const w = cropWindow(1, 4, 14, false, T)
    expect(w.retain).toBeCloseTo(5.04, 10)
    expect(w.x).toBeCloseTo(38 - 2 - 5.04, 10)
    expect(w.width).toBeCloseTo(40 + 2 * 5.04, 10)
    // 槽位：左槽 [30.96, 36) 露第 0 张最右段、中槽 [38, 74) 第 1 张、右槽 [76, 81.04) 露第 2 张最左段
    expect(w.slots.left.imageIndex).toBe(0)
    expect(w.slots.left.x).toBeCloseTo(30.96, 10)
    expect(w.slots.left.width).toBeCloseTo(5.04, 10)
    expect(w.slots.center).toEqual({ x: 38, width: 36, imageIndex: 1 })
    expect(w.slots.right.imageIndex).toBe(2)
    expect(w.slots.right.x).toBeCloseTo(76, 10)
    expect(w.slots.right.width).toBeCloseTo(5.04, 10)
    expect(w.frames).toEqual([
      { index: 0, x: 0 },
      { index: 1, x: 38 },
      { index: 2, x: 76 },
    ])
  })

  it('首张未勾选首尾相连：左槽留空（黑片基），只有中间与右槽两张画幅', () => {
    const w = cropWindow(0, 3, 14, false, T)
    expect(w.slots.left.imageIndex).toBeNull()
    expect(w.x).toBeCloseTo(-2 - 5.04, 10)
    expect(w.width).toBeCloseTo(40 + 2 * 5.04, 10)
    expect(w.frames).toEqual([
      { index: 0, x: 0 },
      { index: 1, x: 38 },
    ])
  })

  it('尾张未勾选：右槽留空', () => {
    const w = cropWindow(2, 3, 14, false, T)
    expect(w.slots.right.imageIndex).toBeNull()
    expect(w.frames.map((f) => f.index)).toEqual([1, 2])
  })

  it('首尾相连：首张左槽取尾张（画在虚拟位置）、尾张右槽取首张', () => {
    const head = cropWindow(0, 3, 14, true, T)
    expect(head.slots.left.imageIndex).toBe(2)
    expect(head.frames).toEqual([
      { index: 2, x: -38 },
      { index: 0, x: 0 },
      { index: 1, x: 38 },
    ])
    const tail = cropWindow(2, 3, 14, true, T)
    expect(tail.slots.right.imageIndex).toBe(0)
    expect(tail.frames).toEqual([
      { index: 1, x: 38 },
      { index: 2, x: 76 },
      { index: 0, x: 114 },
    ])
  })

  it('只剩 1 张时首尾相连不生效：没有相邻图，两侧槽位留空，窗口只有中间画幅', () => {
    const w = cropWindow(0, 1, 14, true, T)
    expect(w.slots.left.imageIndex).toBeNull()
    expect(w.slots.right.imageIndex).toBeNull()
    // 画布宽度不变（两侧保留同样宽度的黑片基与齿孔）
    expect(w.width).toBeCloseTo(40 + 2 * 5.04, 10)
    expect(w.frames).toEqual([{ index: 0, x: 0 }])
  })

  it('0%：两侧槽位宽 0，只剩中间画幅', () => {
    const w = cropWindow(1, 3, 0, false, T)
    expect(w.retain).toBe(0)
    expect(w.width).toBe(40)
    expect(w.slots.left.width).toBe(0)
    expect(w.frames).toEqual([{ index: 1, x: 38 }])
  })

  it('50%：两侧各露半张画幅（18mm）', () => {
    const w = cropWindow(1, 3, 50, false, T)
    expect(w.retain).toBe(18)
    expect(w.width).toBe(76)
    expect(w.frames).toHaveLength(3)
  })

  it('保留百分比钳制到 0–50，非法值回默认 14%', () => {
    expect(clampRetainPct(80)).toBe(50)
    expect(clampRetainPct(-3)).toBe(0)
    expect(clampRetainPct(Number.NaN)).toBe(14)
    expect(clampRetainPct(14.6)).toBe(15)
    expect(cropWindow(1, 3, 80, false, T).retain).toBe(18)
    expect(cropWindow(1, 3, Number.NaN, false, T).retain).toBeCloseTo(5.04, 10)
  })

  it('选中下标越界抛中文错误', () => {
    expect(() => cropWindow(3, 3, 14, false, T)).toThrow('截取窗口')
  })
})

describe('长图预览格窗口', () => {
  it('格与格在黑缝正中相接：每格以自己的画幅为中心、两侧各留半条黑缝；第一格向左、最后一格向右各带上首尾黑色间隔条', () => {
    expect(cellWindow(0, 3, T)).toEqual({ x: -2, width: 39, frames: [{ index: 0, x: 0 }] })
    expect(cellWindow(1, 3, T)).toEqual({ x: 37, width: 38, frames: [{ index: 1, x: 38 }] })
    expect(cellWindow(2, 3, T)).toEqual({ x: 75, width: 39, frames: [{ index: 2, x: 76 }] })
    const total = [0, 1, 2].reduce((sum, i) => sum + cellWindow(i, 3, T).width, 0)
    expect(total).toBe(stripWindow(3, T).width)
    // 只有一格时首尾黑边都在它上面
    expect(cellWindow(0, 1, T)).toEqual({ x: -2, width: 40, frames: [{ index: 0, x: 0 }] })
  })

  it('每格画幅两侧的黑片基都容得下图像出血与遮罩的羽化边：出血矩形外再留遮罩 pad 也整段落在本格内', () => {
    const canvases = stubDocument()
    for (const maskDensity of [8, 12, 16]) {
      const { pad } = frameEdgeMask(0, maskDensity, T)
      const bleedPx = STRIP_FRAME_BLEED_MM * maskDensity
      for (const n of [1, 3, 36]) {
        for (let i = 0; i < n; i++) {
          const cell = cellWindow(i, n, T)
          const left = i * g.pitch - cell.x
          const right = cell.x + cell.width - (i * g.pitch + g.imageW)
          // 至少一侧是半条黑缝（首尾格那一侧是首尾黑色间隔条），都不少于 出血 + pad
          expect(Math.min(left, right)).toBeGreaterThanOrEqual(g.gap / 2 - 1e-9)
          expect(left * maskDensity).toBeGreaterThanOrEqual(bleedPx + pad)
          expect(right * maskDensity).toBeGreaterThanOrEqual(bleedPx + pad)
        }
      }
    }
    expect(canvases).toHaveLength(3)
  })
})

describe('窗口内孔位：相位锚定的全局孔网格', () => {
  it('每帧 8 孔、上下各一排', () => {
    for (const i of [0, 1, 2]) {
      const holes = stripWindowLayout(cellWindow(i, 3, T), 100, T).holeRects
      expect(holes).toHaveLength(16)
    }
  })

  it('长图首尾孔完整：首孔左缘距黑边外缘 2.385mm、末孔右缘距右缘 2.385mm，每排 8n 孔，首尾黑边里没有孔', () => {
    for (const n of [3, 6, 36]) {
      const layout = stripWindowLayout(stripWindow(n, T), 100, T)
      const top = layout.holeRects.filter((h) => h.y === 200)
      expect(top).toHaveLength(8 * n)
      // 画幅左缘 0.385mm 处是首孔，前面再加上 2mm 的首端黑边
      expect(top[0].x).toBeCloseTo(238.5, 6)
      const last = top[top.length - 1]
      expect(last.x + last.width).toBeCloseTo(layout.width - 238.5, 6)
      // 首尾各 2mm 的黑色间隔条里落不进任何孔（孔网格相位锚定），保持纯黑
      for (const h of layout.holeRects) {
        expect(h.x).toBeGreaterThanOrEqual(STRIP_END_PAD_MM * 100)
        expect(h.x + h.width).toBeLessThanOrEqual(layout.width - STRIP_END_PAD_MM * 100)
      }
    }
  })

  it('上下两排距片边 2mm：上排 y=2、下排 y=30.21', () => {
    // 3 张每排 24 孔：前 24 个为上排，其后为下排
    const holes = stripWindowLayout(stripWindow(3, T), 100, T).holeRects
    expect(holes).toHaveLength(48)
    expect(holes[0].y).toBe(200)
    expect(holes[24].y).toBeCloseTo(3021, 6)
    expect(holes[0].width).toBeCloseTo(198, 6)
    expect(holes[0].height).toBeCloseTo(279, 6)
  })

  it('截取窗口的孔 = 长图同一区间的孔，按两个窗口的原点差平移', () => {
    const d = 100
    const crop = cropWindow(2, 4, 14, false, T)
    const strip = stripWindow(4, T)
    const stripHoles = stripWindowLayout(strip, d, T).holeRects
    const cropHoles = stripWindowLayout(crop, d, T).holeRects
    // 长图窗口原点在首端黑边外缘（strip.x），截取窗口原点是 crop.x：本地坐标相差 (crop.x − strip.x)
    const shifted = stripHoles
      .map((h) => ({ ...h, x: h.x + (strip.x - crop.x) * d }))
      .filter((h) => h.x >= 0 && h.x + h.width <= crop.width * d)
    expect(shifted).toHaveLength(20)
    expect(cropHoles).toHaveLength(shifted.length)
    for (const [i, want] of shifted.entries()) {
      expect(cropHoles[i].x).toBeCloseTo(want.x, 6)
      expect(cropHoles[i].y).toBeCloseTo(want.y, 6)
    }
  })

  it('留空的槽位齿孔照画：首张左侧黑片基上仍有孔', () => {
    const holes = stripWindowLayout(cropWindow(0, 3, 14, false, T), 100, T).holeRects
    expect(holes.some((h) => h.x >= 0 && h.x < 504)).toBe(true)
  })

  it('窗口边缘切到的孔按原位保留，由画布自然截断（不补全不避开）', () => {
    const holes = stripWindowLayout({ x: 2, width: 40, frames: [] }, 100, T).holeRects
    expect(holes[0].x).toBeCloseTo(-161.5, 6)
  })
})

describe('窗口像素矩形：取整只做一次，不逐帧累加', () => {
  it('密度 100：画布 11600×3500，画幅矩形各就各位，并带上各画幅的图片下标', () => {
    const layout = stripWindowLayout(stripWindow(3, T), 100, T)
    expect(layout.width).toBe(11600)
    expect(layout.height).toBe(3500)
    expect(layout.density).toBe(100)
    // 窗口原点在首端黑边外缘（−2mm）：第 2 张画幅左缘 = (2 + 38)mm
    expect(layout.imageRects[1]).toEqual({ x: 4000, y: 550, width: 3600, height: 2400 })
    expect(layout.frameIndices).toEqual([0, 1, 2])
  })

  it('封顶密度下只取整画布尺寸，画幅矩形保持分数坐标', () => {
    const d = 16384 / 116
    const layout = stripWindowLayout(stripWindow(3, T), d, T)
    expect(layout.width).toBe(16384)
    expect(layout.height).toBe(4943)
    expect(layout.imageRects[2].x).toBeCloseTo(78 * d, 6)
    expect(Number.isInteger(layout.imageRects[2].x)).toBe(false)
  })

  it('非法密度抛中文错误', () => {
    expect(() => stripWindowLayout(stripWindow(3, T), 0, T)).toThrow('密度非法')
  })
})

describe('导出密度：按源图像素、不放大，长边封顶 16384', () => {
  it('拼接长图基准密度 = 各图未缩放时 3:2 裁剪区高度的最小值 ÷ 24', () => {
    expect(stripBaseDensity([{ width: 6000, height: 4000 }], T)).toBeCloseTo(4000 / 24, 9)
    // 竖图 cover 进 3:2：裁剪区高 = 宽 ÷ 1.5
    expect(stripBaseDensity([{ width: 4000, height: 6000 }], T)).toBeCloseTo(4000 / 1.5 / 24, 9)
    // 取最小值：一张偏小的图拉低整条
    expect(stripBaseDensity([{ width: 6000, height: 4000 }, { width: 3000, height: 2000 }], T)).toBeCloseTo(2000 / 24, 9)
  })

  it('截取图基准密度 = 选中图取景后的裁剪区高度 ÷ 24（放大取景则密度同比下降）', () => {
    expect(cropBaseDensity({ width: 6000, height: 4000 }, DEFAULT_TRANSFORM, T)).toBeCloseTo(4000 / 24, 9)
    expect(cropBaseDensity({ width: 6000, height: 4000 }, { zoom: 2, panX: 0, panY: 0 }, T)).toBeCloseTo(2000 / 24, 9)
  })

  it('没有图片时求基准密度抛中文错误', () => {
    expect(() => stripBaseDensity([], T)).toThrow('没有可导出的图片')
  })

  it('3 张 6000×4000：窗口宽 116 → 16384×4943 → 8192×2472 → 4096×1236 三档', () => {
    const steps = exportSteps(stripWindow(3, T), stripBaseDensity([{ width: 6000, height: 4000 }], T), T)
    expect(steps.map((s) => s.width)).toEqual([16384, 8192, 4096])
    expect(steps.map((s) => s.height)).toEqual([4943, 2472, 1236])
    expect(steps[0].density).toBeCloseTo(16384 / 116, 9)
  })

  it('6 张：封顶 16384×2493；36 张：16384×419，每格画幅约 431×287', () => {
    const six = exportSteps(stripWindow(6, T), stripBaseDensity([{ width: 6000, height: 4000 }], T), T)
    expect(six[0].width).toBe(16384)
    expect(six[0].height).toBe(2493)
    const full = exportSteps(stripWindow(36, T), stripBaseDensity([{ width: 6000, height: 4000 }], T), T)
    expect(full[0].width).toBe(16384)
    expect(full[0].height).toBe(419)
    const frameW = 36 * full[0].density
    expect(Math.round(frameW)).toBe(431)
    expect(Math.round(frameW / 1.5)).toBe(287)
  })

  it('截取图默认保留 14%：8347×5833 不触顶，降档按 8192 / 4096 上限重算', () => {
    const steps = exportSteps(cropWindow(0, 3, 14, false, T), stripBaseDensity([{ width: 6000, height: 4000 }], T), T)
    expect(steps.map((s) => s.width)).toEqual([8347, 8192, 4096])
    expect(steps.map((s) => s.height)).toEqual([5833, 5725, 2863])
  })

  it('小图不被放大：基准密度本身很小时不再按原尺寸重复尝试', () => {
    const one = exportSteps(cropWindow(0, 3, 14, false, T), 10, T)
    expect(one).toHaveLength(1)
    expect(one[0].width).toBe(501)
    const two = exportSteps(cropWindow(0, 3, 14, false, T), 100, T)
    expect(two.map((s) => s.width)).toEqual([5008, 4096])
  })

  it('上限常量 16384 只用于本模板的导出', () => {
    expect(MAX_STRIP_EXPORT_EDGE).toBe(16384)
  })
})

describe('导出文件名', () => {
  it('拼接长图：silverhalide_strip_<宽>x<高>_<时间戳>.<扩展名>', () => {
    expect(stripExportName(16384, 5120, 1700000000000, 'jpeg')).toBe('silverhalide_strip_16384x5120_1700000000000.jpg')
    expect(stripExportName(8347, 5833, 7, 'png')).toBe('silverhalide_strip_8347x5833_7.png')
  })

  it('截取图：<源文件名>_film-135-strip.<扩展名>（去掉源扩展名）', () => {
    expect(cropExportName('IMG_0001.JPG', T, 'png')).toBe('IMG_0001_film-135-strip.png')
    expect(cropExportName('夜拍.heic', T, 'jpeg')).toBe('夜拍_film-135-strip.jpg')
    expect(cropExportName('noext', T, 'jpeg')).toBe('noext_film-135-strip.jpg')
  })
})

/* ---------- 渲染：沿用「记录调用的最小 Canvas mock」，只断言调用序列，不断言像素 ---------- */

/** 绘制调用记录：fillStyle 快照用于断言片基色 */
interface Call {
  op: string
  args: unknown[]
  fillStyle: string
}

/** 最小 Canvas 2D mock：只记录调用，不做真实光栅化（与 render.test.ts 同一套写法） */
function makeCtx() {
  const calls: Call[] = []
  const rec = (op: string, args: unknown[] = []) => {
    calls.push({ op, args, fillStyle: ctx.fillStyle })
  }
  const ctx = {
    calls,
    fillStyle: '',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingQuality: '',
    fillRect: (...a: number[]) => rec('fillRect', a),
    drawImage: (...a: unknown[]) => rec('drawImage', a),
    fillText: (...a: unknown[]) => rec('fillText', a),
    save: () => rec('save'),
    restore: () => rec('restore'),
    translate: (...a: number[]) => rec('translate', a),
    rotate: (...a: number[]) => rec('rotate', a),
    beginPath: () => rec('beginPath'),
    closePath: () => rec('closePath'),
    moveTo: (...a: number[]) => rec('moveTo', a),
    lineTo: (...a: number[]) => rec('lineTo', a),
    quadraticCurveTo: (...a: number[]) => rec('quadraticCurveTo', a),
    arc: (...a: number[]) => rec('arc', a),
    arcTo: (...a: number[]) => rec('arcTo', a),
    rect: (...a: number[]) => rec('rect', a),
    clip: () => rec('clip'),
    fill: () => rec('fill'),
  }
  return ctx
}

type MockCanvas = { width: number; height: number; ctx: ReturnType<typeof makeCtx> }

/** 接管 document.createElement('canvas')：按创建顺序登记画布（第 0 张为成品，第 1 张为齿孔 sprite） */
function stubDocument(): MockCanvas[] {
  const canvases: MockCanvas[] = []
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      const ctx = makeCtx()
      const canvas: MockCanvas & { getContext: (kind: string) => unknown } = {
        width: 0,
        height: 0,
        ctx,
        getContext: (kind: string) => (kind === '2d' ? ctx : null),
      }
      canvases.push(canvas)
      return canvas
    },
  })
  return canvases
}

afterEach(() => {
  vi.unstubAllGlobals()
  clearFrameEdgeMasks()
})

const mkImage = (src: object, transform = DEFAULT_TRANSFORM): StripRenderImage => ({
  source: src as CanvasImageSource,
  srcW: 6000,
  srcH: 4000,
  transform,
})

/** 成品画布上以图片为源的 drawImage（齿孔 sprite 贴图、边缘遮罩以离屏画布为源） */
function imageDraws(calls: Call[], sources: object[]): Call[] {
  return calls.filter((c) => c.op === 'drawImage' && sources.includes(c.args[0] as object))
}

/**
 * 一次 render 调用新建的画幅边缘遮罩（缓存未命中时才新建）：
 * 画布按创建顺序是「成品、各画幅的边缘遮罩、齿孔 sprite」，首尾之外的都是遮罩。
 */
function edgeMasks(canvases: MockCanvas[]): MockCanvas[] {
  return canvases.length > 2 ? canvases.slice(1, canvases.length - 1) : []
}

/** 齿孔贴图：成品画布上既不以图片、也不以边缘遮罩为源的 drawImage */
function tileDraws(calls: Call[], canvases: MockCanvas[], sources: object[]): Call[] {
  const notTiles = new Set<object>([...sources, ...edgeMasks(canvases)])
  return calls.filter((c) => c.op === 'drawImage' && !notTiles.has(c.args[0] as object))
}

/** 像素坐标按毫米换算带浮点尾数（如 5.04mm → 704.0000000000001px），逐项近似比较 */
function expectClose(actual: unknown[], want: number[]): void {
  expect(actual).toHaveLength(want.length)
  for (const [i, w] of want.entries()) expect(actual[i]).toBeCloseTo(w, 6)
}

/** 调用序列序列化：drawImage 的源归一成「图片 / 齿孔贴图」标签（两条路径各自的 sprite 画布是不同对象） */
function serialize(calls: Call[], sources: object[]): unknown[][] {
  return calls.map((c) => [
    c.op,
    c.fillStyle,
    c.args.map((a) =>
      c.op === 'drawImage' && a !== null && typeof a === 'object' ? (sources.includes(a) ? 'img' : 'tile') : a,
    ),
  ])
}

describe('renderStripWindow 画窗口：黑片基 → 画幅（取景 + 边缘遮罩）→ 齿孔', () => {
  it('拼接长图 3 张：先铺黑片基，再逐张「画幅 drawImage + 边缘遮罩」，齿孔贴图次数等于孔数且在最后', () => {
    const canvases = stubDocument()
    const sources = [{}, {}, {}]
    const out = renderStripWindow(stripWindow(3, T), 100, sources.map((s) => mkImage(s)), T)
    expect(out).toBe(canvases[0] as unknown as HTMLCanvasElement)
    expect(canvases[0].width).toBe(11600)
    expect(canvases[0].height).toBe(3500)
    const calls = canvases[0].ctx.calls
    expect(calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 11600, 3500], fillStyle: '#000' })
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(1)
    const draws = imageDraws(calls, sources)
    expect(draws.map((c) => c.args[0])).toEqual(sources)
    // 三个画幅画的是各自的出血矩形（名义画幅 36×24 四边各向外扩 0.33mm = 33px），
    // 落在 38mm 帧距的位置上（窗口原点在首端黑边外缘 −2mm），垂直居中（名义画幅 y = 5.5mm）
    const bleed = STRIP_FRAME_BLEED_MM * 100
    for (const [i, draw] of draws.entries()) {
      expect(draw.args[1]).toBeCloseTo((6000 - 4000 * ((3600 + 2 * bleed) / (2400 + 2 * bleed))) / 2, 6)
      expect(draw.args[2]).toBe(0)
      expect(draw.args[3]).toBeCloseTo(4000 * ((3600 + 2 * bleed) / (2400 + 2 * bleed)), 6)
      expect(draw.args[4]).toBe(4000)
      expectClose(draw.args.slice(5), [(2 + i * 38) * 100 - bleed, 550 - bleed, 3600 + 2 * bleed, 2400 + 2 * bleed])
    }
    // 每张画幅画完紧跟 4 条边缘遮罩带（上、下、左、右）
    const kinds = calls
      .filter((c) => c.op === 'drawImage')
      .map((c) => (sources.includes(c.args[0] as object) ? 'img' : 'x'))
    expect(kinds.slice(0, 15)).toEqual(['img', ...['x', 'x', 'x', 'x'], 'img', ...['x', 'x', 'x', 'x'], 'img', ...['x', 'x', 'x', 'x']])
    // 齿孔：每帧 8 孔 × 3 张 × 上下两排 = 48 次贴图，全部在画幅之后
    const tiles = tileDraws(calls, canvases, sources)
    expect(tiles).toHaveLength(48)
    const lastMask = calls.reduce(
      (acc, c, i) => (c.op === 'drawImage' && edgeMasks(canvases).includes(c.args[0] as MockCanvas) ? i : acc),
      -1,
    )
    const firstTile = calls.findIndex(
      (c, i) => i > lastMask && c.op === 'drawImage' && !sources.includes(c.args[0] as object),
    )
    expect(firstTile).toBeGreaterThan(lastMask)
    // 全程无边字
    expect(calls.some((c) => c.op === 'fillText' || c.op === 'translate' || c.op === 'rotate')).toBe(false)
  })

  it('留空槽 0 次 drawImage：首张未勾选首尾相连时左侧只有黑片基；勾选后尾张画到虚拟位置', () => {
    const sources = [{}, {}, {}]
    const empty = stubDocument()
    renderStripWindow(cropWindow(0, 3, 14, false, T), 100, sources.map((s) => mkImage(s)), T)
    const emptyDraws = imageDraws(empty[0].ctx.calls, sources)
    expect(emptyDraws.map((c) => c.args[0])).toEqual([sources[0], sources[1]])
    // 窗口原点 −7.04mm：第 0 张画幅落在 x = 704px，第 1 张在其后一个帧距；画的都是出血矩形（四边外扩 33px）
    const bleed = STRIP_FRAME_BLEED_MM * 100
    const size = [3600 + 2 * bleed, 2400 + 2 * bleed]
    expectClose(emptyDraws[0].args.slice(5), [704 - bleed, 550 - bleed, ...size])
    expectClose(emptyDraws[1].args.slice(5), [4504 - bleed, 550 - bleed, ...size])

    const loop = stubDocument()
    renderStripWindow(cropWindow(0, 3, 14, true, T), 100, sources.map((s) => mkImage(s)), T)
    const loopDraws = imageDraws(loop[0].ctx.calls, sources)
    // 左槽取尾张（第 2 张），画幅左缘在窗口左侧 −3096px，只有最右 504px 落在窗口内
    expect(loopDraws.map((c) => c.args[0])).toEqual([sources[2], sources[0], sources[1]])
    expectClose(loopDraws[0].args.slice(5), [-3096 - bleed, 550 - bleed, ...size])
  })

  it('每张画幅不再做硬边裁剪：图直接画进出血矩形，随后紧跟贴上「黑底 + 羽化起伏洞」边缘遮罩的一圈', () => {
    const canvases = stubDocument()
    const sources = [{}, {}, {}]
    renderStripWindow(stripWindow(3, T), 100, sources.map((s) => mkImage(s)), T)
    const calls = canvases[0].ctx.calls
    // 成品画布上没有裁剪、没有 save / restore：边缘全靠遮罩
    expect(calls.some((c) => ['clip', 'arcTo', 'save', 'restore'].includes(c.op))).toBe(false)
    const masks = edgeMasks(canvases)
    expect(masks).toHaveLength(3)
    // 遮罩按 32 px/mm 生成，放大到窗口密度 100：遮罩画布 = 出血矩形 + 两侧 pad，对齐到出血矩形
    const k = 100 / 32
    const pad = Math.ceil((STRIP_FRAME_EDGE_SOFT_MM * 32) / 1.28) + 1
    const bleed = STRIP_FRAME_BLEED_MM * 100
    sources.forEach((source, i) => {
      const drawIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === source)
      const strips = calls.slice(drawIdx + 1, drawIdx + 5)
      expect(strips.map((c) => c.args[0])).toEqual([masks[i], masks[i], masks[i], masks[i]])
      const dest = strips.map((c) => c.args.slice(5) as number[])
      const x0 = (2 + i * 38) * 100 - bleed - pad * k
      const y0 = 550 - bleed - pad * k
      // 上、下两条横带 + 左、右两条竖带，合起来正好铺满整张遮罩该落的位置
      expect(Math.min(...dest.map((d) => d[0]))).toBeCloseTo(x0, 6)
      expect(Math.min(...dest.map((d) => d[1]))).toBeCloseTo(y0, 6)
      expect(Math.max(...dest.map((d) => d[0] + d[2]))).toBeCloseTo(x0 + masks[i].width * k, 6)
      expect(Math.max(...dest.map((d) => d[1] + d[3]))).toBeCloseTo(y0 + masks[i].height * k, 6)
      // 图像的出血矩形整段盖在遮罩下面：画幅之外多画的那一圈只会从洞里露出来，不会漏进黑缝
      const [ix, iy, iw, ih] = calls[drawIdx].args.slice(5) as number[]
      expect(x0).toBeLessThan(ix)
      expect(y0).toBeLessThan(iy)
      expect(x0 + masks[i].width * k).toBeGreaterThan(ix + iw)
      expect(y0 + masks[i].height * k).toBeGreaterThan(iy + ih)
      // 圈的内沿对齐整像素（接缝处半透明区不出深线），左右两条带子夹在上下两条之间、不重叠
      const [topStrip, bottomStrip, leftStrip, rightStrip] = dest
      expect(Number.isInteger(topStrip[1] + topStrip[3])).toBe(true)
      expect(Number.isInteger(bottomStrip[1])).toBe(true)
      expect(Number.isInteger(leftStrip[0] + leftStrip[2])).toBe(true)
      expect(Number.isInteger(rightStrip[0])).toBe(true)
      expect(leftStrip[1]).toBe(topStrip[1] + topStrip[3])
      expect(leftStrip[1] + leftStrip[3]).toBe(bottomStrip[1])
      expect(rightStrip[1]).toBe(leftStrip[1])
      expect(rightStrip[1] + rightStrip[3]).toBe(leftStrip[1] + leftStrip[3])
      // 只贴一圈：四条带子的总面积远小于整张遮罩
      const area = dest.reduce((sum, d) => sum + d[2] * d[3], 0)
      expect(area).toBeLessThan(0.2 * masks[i].width * k * masks[i].height * k)
    })
  })

  it('边缘遮罩本身：黑底铺满 → destination-out 抠出羽化的画幅洞（阴影模糊量 = 柔化宽度 ÷ 1.28）', () => {
    const canvases = stubDocument()
    renderStripWindow(cropWindow(1, 3, 14, false, T), 100, [mkImage({})], T)
    const [mask] = edgeMasks(canvases)
    const mc = mask.ctx.calls
    // 画布 = 出血矩形（画幅 36×24mm 四边各外扩 0.33mm）@32px/mm + 两侧 pad
    const blur = (STRIP_FRAME_EDGE_SOFT_MM * 32) / 1.28
    const pad = Math.ceil(blur) + 1
    const bleedPx = STRIP_FRAME_BLEED_MM * 32
    expect(mask.width).toBe(Math.ceil(1152 + 2 * bleedPx) + pad * 2)
    expect(mask.height).toBe(Math.ceil(768 + 2 * bleedPx) + pad * 2)
    // 需要贴的圈宽（mm）= 4 × 柔化宽度 + 2 × 起伏幅度 + 缺口深度：盖住洞（名义画幅 ± 起伏、向内再咬一个缺口深度）
    // 与两侧的羽化尾巴，圈以内遮罩全透明
    const ringMm = 4 * STRIP_FRAME_EDGE_SOFT_MM + 2 * STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM
    const wrapper = frameEdgeMask(0, 100, T)
    expect(wrapper.canvas).toBe(mask)
    expect(wrapper.ring).toBe(pad + Math.ceil(ringMm * 32))
    expect(mc[0]).toMatchObject({ op: 'fillRect', args: [0, 0, mask.width, mask.height], fillStyle: '#000' })
    expect((mask.ctx as unknown as { globalCompositeOperation?: string }).globalCompositeOperation).toBe('destination-out')
    expect((mask.ctx as unknown as { shadowBlur?: number }).shadowBlur).toBeCloseTo(blur, 9)
    expect((mask.ctx as unknown as { shadowColor?: string }).shadowColor).toBe('#fff')
    // 本体整体移到画布左侧外：只有阴影落在画布上
    expect((mask.ctx as unknown as { shadowOffsetX?: number }).shadowOffsetX).toBe(mask.width + pad)
    const ops = mc.map((c) => c.op)
    const moveTo = ops.indexOf('moveTo')
    const fill = ops.indexOf('fill')
    expect(ops.indexOf('beginPath')).toBeLessThan(moveTo)
    expect(ops[fill - 1]).toBe('closePath')
    // 闭合路径：1 个 moveTo、其余 lineTo，采样点都在画布左侧外（x < 0）
    expect(ops.filter((op) => op === 'moveTo')).toHaveLength(1)
    const points = mc.filter((c) => c.op === 'moveTo' || c.op === 'lineTo')
    expect(points.length).toBeGreaterThan(200)
    for (const p of points) expect(p.args[0]).toBeLessThan(0)
    // 洞 = 起伏路径对齐出血矩形：路径点（原点在名义画幅矩形左上角）整体外移一个出血量后落进遮罩画布
    const off = (mask.ctx as unknown as { shadowOffsetX: number }).shadowOffsetX
    const path = frameEdgePathMm(0, T)
    expect(points).toHaveLength(path.length)
    for (const [k, p] of points.entries()) {
      expect(((p.args[0] as number) + off - pad) / 32 - STRIP_FRAME_BLEED_MM).toBeCloseTo(path[k][0], 6)
      expect(((p.args[1] as number) - pad) / 32 - STRIP_FRAME_BLEED_MM).toBeCloseTo(path[k][1], 6)
    }
    // 全程无边字
    expect(ops).not.toContain('fillText')
  })

  it('边缘遮罩按「帧序号 @ 遮罩密度」缓存：同一帧复用同一张，不同帧各一张，最多留 6 张', () => {
    stubDocument()
    const a1 = frameEdgeMask(0, 100, T)
    const a2 = frameEdgeMask(0, 400, T)
    const b = frameEdgeMask(1, 100, T)
    expect(a2).toBe(a1) // 密度 100 与 400 都钳到 32 px/mm
    expect(b).not.toBe(a1)
    expect(b.canvas).not.toBe(a1.canvas)
    let seventh: FrameEdgeMask | undefined
    for (let i = 2; i < 8; i++) seventh = frameEdgeMask(i, 100, T)
    // 再取第 0 帧：最早没用过的它已被挤出缓存，重新生成一张新画布
    const again = frameEdgeMask(0, 100, T)
    expect(again).not.toBe(a1)
    // 刚用过、仍在缓存里的第 7 帧不会因这次插入被挤掉
    expect(frameEdgeMask(7, 100, T)).toBe(seventh)
  })

  it('取景：源图采样区按 cover + 缩放平移算出（相对出血矩形），目的矩形恒为画幅出血矩形', () => {
    const canvases = stubDocument()
    const source = {}
    const image = mkImage(source, { zoom: 2, panX: 0.5, panY: -0.5 })
    renderStripWindow(cropWindow(1, 3, 14, false, T), 100, [mkImage({}), image], T)
    const draw = imageDraws(canvases[0].ctx.calls, [source])[0]
    // 6000×4000 放大 2 倍：裁剪区高 2000，宽按出血矩形的宽高比 cover（高用满 4000 ÷ 2）；
    // 可移余量取一半；目的矩形恒为中间画幅的出血矩形
    const bleed = STRIP_FRAME_BLEED_MM * 100
    const destW = 3600 + 2 * bleed
    const destH = 2400 + 2 * bleed
    const cropW = (4000 * (destW / destH)) / 2
    expect(draw.args[1]).toBeCloseTo(0.75 * (6000 - cropW), 6)
    expect(draw.args[2]).toBe(500)
    expect(draw.args[3]).toBeCloseTo(cropW, 6)
    expect(draw.args[4]).toBe(2000)
    expectClose(draw.args.slice(5), [704 - bleed, 550 - bleed, destW, destH])
  })

  it('缺图的画幅跳过不画（预览解码未完成时只露黑片基），不建遮罩，齿孔照画', () => {
    const canvases = stubDocument()
    const out = renderStripWindow(stripWindow(3, T), 100, [], T)
    expect(out.width).toBe(11600)
    expect(imageDraws(canvases[0].ctx.calls, [])).toHaveLength(0)
    expect(canvases).toHaveLength(2)
    expect(tileDraws(canvases[0].ctx.calls, canvases, [])).toHaveLength(48)
  })

  it('齿孔 sprite 复用 render.ts 的柔边算法：孔短边 198px、默认柔化 50 → pad 18，tile 234×315', () => {
    const canvases = stubDocument()
    const source = {}
    renderStripWindow(cellWindow(0, 3, T), 100, [mkImage(source)], T)
    // 成品、第 0 帧的边缘遮罩、齿孔 sprite
    expect(canvases).toHaveLength(3)
    const sprite = canvases[canvases.length - 1]
    expect(sprite.width).toBe(234)
    expect(sprite.height).toBe(315)
    const tiles = tileDraws(canvases[0].ctx.calls, canvases, [source])
    expect(tiles).toHaveLength(16)
    // 首孔左缘在首端黑边里侧 0.385mm 处（距窗口左缘 2.385mm）、上排 2mm：贴图左上角回退一个 pad
    expect(tiles[0].args[5]).toBeCloseTo(238.5 - 18, 6)
    expect(tiles[0].args[6]).toBeCloseTo(200 - 18, 6)
    expect(tiles[8].args[6]).toBeCloseTo(3021 - 18, 6)
  })

  it('画布尺寸取整一次：密度 16384/116 → 16384×4943，画幅保持分数坐标', () => {
    const canvases = stubDocument()
    const sources = [{}, {}, {}]
    const d = 16384 / 116
    renderStripWindow(stripWindow(3, T), d, sources.map((s) => mkImage(s)), T)
    expect(canvases[0].width).toBe(16384)
    expect(canvases[0].height).toBe(4943)
    expect(canvases[0].ctx.imageSmoothingQuality).toBe('high')
    const draws = imageDraws(canvases[0].ctx.calls, sources)
    // 第 3 张画幅左缘在 78mm，出血矩形再向外扩一个出血量
    expect(draws[2].args[5]).toBeCloseTo((78 - STRIP_FRAME_BLEED_MM) * d, 6)
  })
})

describe('分步绘制（导出逐张解码用）：createStripSurface → drawStripFrame → drawStripHoles', () => {
  it('与 renderStripWindow 的调用序列一致', () => {
    const sources = [{}, {}, {}]
    const stepwise = stubDocument()
    const surface = createStripSurface(cropWindow(1, 3, 14, false, T), 100, T)
    // 建好画布铺完黑片基、画幅还没画时：只有一次 fillRect（导出自检在此处回读四角与中心）
    expect(stepwise[0].ctx.calls.map((c) => c.op)).toEqual(['fillRect'])
    sources.forEach((_, i) => drawStripFrame(surface.ctx, surface.layout, i, mkImage(sources[i]), T))
    drawStripHoles(surface.ctx, surface.layout, T)
    clearFrameEdgeMasks()
    const direct = stubDocument()
    renderStripWindow(cropWindow(1, 3, 14, false, T), 100, sources.map((s) => mkImage(s)), T)
    expect(serialize(stepwise[0].ctx.calls, sources)).toEqual(serialize(direct[0].ctx.calls, sources))
    expect(stepwise.map((c) => [c.width, c.height])).toEqual(direct.map((c) => [c.width, c.height]))
  })

  it('窗口里没有第 k 个画幅时 drawStripFrame 不做任何调用', () => {
    stubDocument()
    const surface = createStripSurface(cellWindow(0, 3, T), 100, T)
    const ctx = surface.ctx as unknown as ReturnType<typeof makeCtx>
    const before = ctx.calls.length
    drawStripFrame(surface.ctx, surface.layout, 3, mkImage({}), T)
    expect(ctx.calls).toHaveLength(before)
  })
})

describe('paintStripWindow：在已有画布上重画（长图预览的格子复用同一块位图）', () => {
  /** 接管 document 后新建一张 mock 画布（格子的画布由组件持有，不经 createStripSurface 创建） */
  const newCanvas = (): HTMLCanvasElement => {
    stubDocument()
    return document.createElement('canvas') as unknown as HTMLCanvasElement
  }

  it('画布尺寸对齐窗口布局，调用序列与 renderStripWindow 完全一致', () => {
    const sources = [{}, {}, {}]
    const canvas = newCanvas()
    paintStripWindow(canvas, stripWindow(3, T), 100, sources.map((s) => mkImage(s)), T)
    expect(canvas.width).toBe(11600)
    expect(canvas.height).toBe(3500)
    clearFrameEdgeMasks()
    const direct = stubDocument()
    renderStripWindow(stripWindow(3, T), 100, sources.map((s) => mkImage(s)), T)
    const calls = (canvas as unknown as { ctx: ReturnType<typeof makeCtx> }).ctx.calls
    expect(serialize(calls, sources)).toEqual(serialize(direct[0].ctx.calls, sources))
  })

  it('尺寸没变不重设画布（重设会清空位图），变了才对齐', () => {
    const canvas = newCanvas()
    let widthSets = 0
    let width = 0
    Object.defineProperty(canvas, 'width', {
      get: () => width,
      set: (value: number) => {
        widthSets += 1
        width = value
      },
      configurable: true,
    })
    const images = [mkImage({})]
    paintStripWindow(canvas, cellWindow(0, 3, T), 100, images, T)
    // 第一格：首端黑边 2 + 画幅 36 + 右半条黑缝 1 = 39mm
    expect(width).toBe(3900)
    paintStripWindow(canvas, cellWindow(0, 3, T), 100, images, T)
    expect(widthSets).toBe(1)
    paintStripWindow(canvas, cellWindow(0, 3, T), 50, images, T)
    expect(widthSets).toBe(2)
    expect(width).toBe(1950)
  })

  it('拿不到 2D 上下文时什么都不画', () => {
    stubDocument()
    const canvas = document.createElement('canvas') as unknown as HTMLCanvasElement & {
      getContext: (kind: string) => unknown
    }
    canvas.getContext = () => null
    paintStripWindow(canvas, cellWindow(0, 3, T), 100, [mkImage({})], T)
    expect(canvas.width).toBe(3900)
  })
})

describe('长图预览：固定片高 + 横向滚动的像素换算', () => {
  it('片高：电脑 260px、手机 180px；位图按屏幕像素比放大，最多 3 倍；非法像素比按 1', () => {
    expect(STRIP_PREVIEW_FILM_HEIGHT).toBe(260)
    expect(STRIP_PREVIEW_FILM_HEIGHT_MOBILE).toBe(180)
    expect(STRIP_PREVIEW_MAX_DPR).toBe(3)
    expect(stripPreviewDensity(260, 1, T)).toEqual({ css: 260 / 35, bitmap: 260 / 35 })
    expect(stripPreviewDensity(260, 2, T).bitmap).toBeCloseTo((260 / 35) * 2, 12)
    expect(stripPreviewDensity(260, 3, T).bitmap).toBeCloseTo((260 / 35) * 3, 12)
    expect(stripPreviewDensity(260, 4, T).bitmap).toBeCloseTo((260 / 35) * 3, 12)
    expect(stripPreviewDensity(260, 0.5, T).bitmap).toBeCloseTo(260 / 35, 12)
    expect(stripPreviewDensity(260, Number.NaN, T).bitmap).toBeCloseTo(260 / 35, 12)
    expect(stripPreviewDensity(180, 2, T).bitmap).toBeCloseTo((180 / 35) * 2, 12)
  })

  it('非法片高抛中文错误', () => {
    expect(() => stripPreviewDensity(0, 2, T)).toThrow('预览片高非法')
    expect(() => stripPreviewDensity(Number.NaN, 2, T)).toThrow('预览片高非法')
  })

  it('各格 CSS 区间：边界各取整一次，格与格无缝无重叠，总宽 = 整条长图取整后的宽', () => {
    const { css } = stripPreviewDensity(260, 2, T)
    for (const n of [3, 6, 36]) {
      const cells = stripPreviewCells(n, css, T)
      expect(cells).toHaveLength(n)
      expect(cells[0].left).toBe(0)
      for (let i = 1; i < n; i++) expect(cells[i].left).toBe(cells[i - 1].left + cells[i - 1].width)
      const total = cells.reduce((sum, c) => sum + c.width, 0)
      expect(total).toBe(Math.round(stripWindow(n, T).width * css))
      // 每格宽与毫米换算值相差不到 1px
      for (const c of cells) expect(Math.abs(c.width - cellWindow(c.index, n, T).width * css)).toBeLessThan(1)
    }
    // 260px 片高（电脑）：第一格 290px（首端黑边 2 + 左半条黑缝 1 + 画幅 36）、中间格 282px（半条黑缝 + 画幅 + 半条黑缝）、
    // 最后一格 290px（右半条黑缝 + 末端黑边 2）；相接处都在黑缝正中
    expect(stripPreviewCells(3, css, T).map((c) => [c.left, c.width])).toEqual([
      [0, 290],
      [290, 282],
      [572, 290],
    ])
  })

  it('选中格自动滚动：格子居中于视口，两端钳制，内容比视口窄时不滚', () => {
    expect(stripScrollLeft(0, 282, 500, 832)).toBe(0)
    expect(stripScrollLeft(282, 283, 500, 832)).toBe(173.5)
    expect(stripScrollLeft(565, 267, 500, 832)).toBe(332)
    expect(stripScrollLeft(0, 282, 1000, 832)).toBe(0)
  })

  it('预览解码尺寸：刚好够 cover 进画幅出血矩形，取景放大按倍数提分辨率（封顶 2 倍），不放大原图', () => {
    const d = (260 / 35) * 2
    // 出血矩形 36.4×24.4mm @ 14.86px/mm：高 ≈ 362.5 → 363
    // 横图 3:2：高定 363，宽随比例 ≈ 543.8 → 544
    expect(stripPreviewDecodeSize(6000, 4000, d, T)).toEqual({ width: 544, height: 363 })
    // 更宽的 16:9：按高定，宽随比例
    expect(stripPreviewDecodeSize(6000, 3375, d, T)).toEqual({ width: 644, height: 363 })
    // 竖图：按宽定 36.4mm × 密度 ≈ 541.0 → 541，高随比例 ≈ 811.5 → 811
    expect(stripPreviewDecodeSize(4000, 6000, d, T)).toEqual({ width: 541, height: 811 })
    // 取景放大 2 倍：分辨率翻倍；4 倍封顶 2 倍；非法值按 1
    expect(stripPreviewDecodeSize(6000, 4000, d, T, 2)).toEqual({ width: 1088, height: 725 })
    expect(stripPreviewDecodeSize(6000, 4000, d, T, 4)).toEqual({ width: 1088, height: 725 })
    expect(stripPreviewDecodeScale(Number.NaN)).toBe(1)
    expect(stripPreviewDecodeScale(0.3)).toBe(1)
    // 小图不放大：按原尺寸解码
    expect(stripPreviewDecodeSize(300, 200, d, T)).toEqual({ width: 300, height: 200 })
    expect(stripPreviewDecodeSize(1000, 300, d, T)).toEqual({ width: 1000, height: 300 })
  })
})

describe('截取图预览：1200px 长边与舞台命中区', () => {
  it('预览密度 = 1200 ÷ 窗口宽（窗口宽恒为长边）：默认 14% 时 1200×839', () => {
    expect(CROP_PREVIEW_LONG_EDGE).toBe(1200)
    const w = cropWindow(1, 3, 14, false, T)
    const d = cropPreviewDensity(w)
    expect(d * w.width).toBeCloseTo(1200, 9)
    const layout = stripWindowLayout(w, d, T)
    expect(layout.width).toBe(1200)
    expect(layout.height).toBe(839)
    // 保留 50% 时窗口更宽，高同比变矮，长边仍是 1200
    const wide = stripWindowLayout(cropWindow(1, 3, 50, false, T), cropPreviewDensity(cropWindow(1, 3, 50, false, T)), T)
    expect(wide.width).toBe(1200)
    expect(wide.height).toBe(553)
  })

  it('可传入高清预览长边（大屏 / 高 DPR 档）；非法值回落默认 1200', () => {
    const w = cropWindow(1, 3, 14, false, T)
    expect(cropPreviewDensity(w, 2400) * w.width).toBeCloseTo(2400, 9)
    expect(cropPreviewDensity(w, Number.NaN)).toBeCloseTo(cropPreviewDensity(w), 12)
    expect(cropPreviewDensity(w, 0)).toBeCloseTo(cropPreviewDensity(w), 12)
  })

  it('中间画幅给完整画幅矩形，两侧露边给零尺寸矩形（不响应手势）', () => {
    const w = cropWindow(1, 4, 14, false, T)
    const layout = stripWindowLayout(w, 100, T)
    const rects = cropStageRects(w, layout)
    expect(rects).toHaveLength(3)
    expect(rects[0]).toEqual({ x: 0, y: 0, width: 0, height: 0 })
    expect(rects[1]).toEqual(layout.imageRects[1])
    expect(rects[1].width).toBe(3600)
    expect(rects[2]).toEqual({ x: 0, y: 0, width: 0, height: 0 })
    // 首尾相连的首张：左槽是尾张（虚拟位置），可操作区仍只有中间画幅
    const loop = cropWindow(0, 3, 14, true, T)
    const loopRects = cropStageRects(loop, stripWindowLayout(loop, 100, T))
    expect(loopRects).toHaveLength(3)
    expect(loopRects.filter((r) => r.width > 0 && r.height > 0)).toHaveLength(1)
    // 留空的槽位没有条目：只剩中间与右槽
    const noLeft = cropWindow(0, 3, 14, false, T)
    const noLeftRects = cropStageRects(noLeft, stripWindowLayout(noLeft, 100, T))
    expect(noLeftRects).toHaveLength(2)
    expect(noLeftRects[0].width).toBe(3600)
    expect(noLeftRects[1].width).toBe(0)
    // 只剩 1 张且勾选首尾相连：首尾相连不生效，可操作区仍只有中间画幅（不会出现三个同一张图的命中框）
    const lone = cropWindow(0, 1, 14, true, T)
    const loneRects = cropStageRects(lone, stripWindowLayout(lone, 100, T))
    expect(loneRects).toHaveLength(1)
    expect(loneRects[0].width).toBe(3600)
  })
})

describe('画幅边缘：起伏剖面以帧序号为种子，确定且有界（单位 mm）', () => {
  it('参数：起伏幅度 0.08mm、疏密 12mm、柔化宽度 0.12mm、圆角 0.15mm（接近直角）', () => {
    expect(STRIP_FRAME_EDGE_WAVE_MM).toBe(0.08)
    expect(STRIP_FRAME_EDGE_WAVE_SPAN_MM).toBe(12)
    expect(STRIP_FRAME_EDGE_SOFT_MM).toBe(0.12)
    expect(STRIP_FRAME_CORNER_MM).toBe(0.15)
  })

  it('缺口参数：最深 0.05mm（只向内咬）、相邻缺口间距 0.3–3mm、光滑段典型长度 10mm', () => {
    expect(STRIP_FRAME_EDGE_JAG_MM).toBe(0.05)
    expect(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM).toBe(0.3)
    expect(STRIP_FRAME_EDGE_JAG_GAP_MAX_MM).toBe(3)
    expect(STRIP_FRAME_EDGE_JAG_CLEAR_MM).toBe(10)
    // 缺口比大起伏浅；光滑段比一簇缺口长得多，才看得出「一段有一段没有」
    expect(STRIP_FRAME_EDGE_JAG_MM).toBeLessThan(STRIP_FRAME_EDGE_WAVE_MM)
    expect(STRIP_FRAME_EDGE_JAG_CLEAR_MM).toBeGreaterThan(STRIP_FRAME_EDGE_JAG_GAP_MAX_MM * 2)
  })

  it('起伏剖面：同一帧每次一样、不同帧不同；控制点沿周长正负交替，幅度在 40%–100% 之间', () => {
    for (const index of [0, 1, 5, 35]) {
      const profile = frameEdgeProfile(index, T)
      expect(frameEdgeProfile(index, T)).toEqual(profile)
      // 基准线（名义画幅矩形）周长约 120mm → 约 10 个起伏，间距 ≈ 12mm，绕一圈正好铺满
      expect(profile.offsets).toHaveLength(Math.round(profile.perimeter / STRIP_FRAME_EDGE_WAVE_SPAN_MM))
      expect(profile.span * profile.offsets.length).toBeCloseTo(profile.perimeter, 9)
      profile.offsets.forEach((v, k) => {
        expect(Math.abs(v)).toBeLessThanOrEqual(STRIP_FRAME_EDGE_WAVE_MM)
        expect(Math.abs(v)).toBeGreaterThanOrEqual(STRIP_FRAME_EDGE_WAVE_MM * 0.4 - 1e-9)
        expect(Math.sign(v)).toBe(k % 2 === 0 ? 1 : -1)
      })
    }
    expect(frameEdgeProfile(0, T).offsets).not.toEqual(frameEdgeProfile(1, T).offsets)
  })

  it('沿周长的偏移：控制点处取控制值，以周长为周期首尾相接，处处不超过起伏幅度且平滑', () => {
    const p = frameEdgeProfile(3, T)
    const n = p.offsets.length
    expect(frameEdgeOffsetAt(p, 0)).toBeCloseTo(p.offsets[0], 12)
    expect(frameEdgeOffsetAt(p, p.span)).toBeCloseTo(p.offsets[1], 12)
    expect(frameEdgeOffsetAt(p, p.perimeter)).toBeCloseTo(p.offsets[0], 9)
    expect(frameEdgeOffsetAt(p, -p.span)).toBeCloseTo(p.offsets[n - 1], 9)
    let prev = frameEdgeOffsetAt(p, 0)
    for (let s = 0.05; s <= p.perimeter + 1e-9; s += 0.05) {
      const v = frameEdgeOffsetAt(p, s)
      expect(Math.abs(v)).toBeLessThanOrEqual(STRIP_FRAME_EDGE_WAVE_MM)
      // 相邻 0.05mm 的偏移变化很小：低频平滑，没有折角
      expect(Math.abs(v - prev)).toBeLessThan(0.01)
      prev = v
    }
  })

  it('非法帧序号抛中文错误', () => {
    expect(() => frameEdgeProfile(-1, T)).toThrow('画幅序号非法')
    expect(() => frameEdgeProfile(1.5, T)).toThrow('画幅序号非法')
  })
})

describe('画幅可见边缘路径：名义画幅矩形（四角收圆角）沿外法向按剖面位移', () => {
  const gap = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1])

  it('可见边缘围绕名义画幅矩形：每个点离最近的画幅边不外过起伏幅度（不吃黑缝），向内不超过 起伏 + 缺口深度（圆角处不超过圆角半径）', () => {
    for (const index of [0, 1, 7, 35]) {
      const path = frameEdgePathMm(index, T)
      expect(path.length).toBeGreaterThan(200)
      for (const [x, y] of path) {
        const nearest = Math.min(x, g.imageW - x, y, g.imageH - y)
        expect(nearest).toBeGreaterThanOrEqual(-STRIP_FRAME_EDGE_WAVE_MM - 1e-6)
        expect(nearest).toBeLessThanOrEqual(
          Math.max(STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM, STRIP_FRAME_CORNER_MM) + 1e-6,
        )
      }
    }
  })

  it('闭合且连续：相邻采样点间距远小于缺口最小间距，首尾也相接；每个最小间距至少 5 个采样点；同一帧每次完全一样', () => {
    const path = frameEdgePathMm(2, T)
    for (let i = 1; i < path.length; i++) expect(gap(path[i - 1], path[i])).toBeLessThan(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 2)
    expect(gap(path[path.length - 1], path[0])).toBeLessThan(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 2)
    // 采样足够密，挨得最近的两个缺口也分得开
    const perimeter = frameEdgeProfile(2, T).perimeter
    expect(path.length).toBeGreaterThan(perimeter / (STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 5))
    expect(frameEdgePathMm(4, T)).toEqual(frameEdgePathMm(4, T))
    expect(frameEdgePathMm(4, T)).not.toEqual(frameEdgePathMm(5, T))
  })

  it('从上边左端起笔：第一个点在名义画幅的上边缘、x 约等于圆角，y 随该处起伏伸出或缩进', () => {
    const path = frameEdgePathMm(6, T)
    expect(path[0][0]).toBeCloseTo(STRIP_FRAME_CORNER_MM, 6)
    expect(path[0][1]).toBeCloseTo(-frameEdgeOffsetAt(frameEdgeProfile(6, T), 0), 6)
  })

  it('遮罩密度：钳到 8–32 px/mm 并按 4 取整；非法密度抛中文错误', () => {
    expect(FRAME_EDGE_MASK_MIN_DENSITY).toBe(8)
    expect(FRAME_EDGE_MASK_MAX_DENSITY).toBe(32)
    expect(frameEdgeMaskDensity(0.5)).toBe(8)
    expect(frameEdgeMaskDensity(7.43)).toBe(8)
    expect(frameEdgeMaskDensity(12)).toBe(12)
    expect(frameEdgeMaskDensity(14.86)).toBe(16)
    expect(frameEdgeMaskDensity(24)).toBe(24)
    expect(frameEdgeMaskDensity(146)).toBe(32)
    expect(() => frameEdgeMaskDensity(0)).toThrow('密度非法')
    expect(() => frameEdgeMaskDensity(Number.NaN)).toThrow('密度非法')
  })
})

describe('画幅可见边缘落在名义画幅矩形上：图像向外出血一个出血量，可见黑缝仍是 2mm', () => {
  type Side = '上' | '下' | '左' | '右'

  /**
   * 把可见边缘的路径点归到最近的一条画幅边，值 = 相对该边的偏移（mm，正 = 在画幅内侧）。
   * 四角圆角上的点离两条边都近，不归边。
   */
  function sideOffsets(visible: Array<[number, number]>): Record<Side, number[]> {
    const out: Record<Side, number[]> = { 上: [], 下: [], 左: [], 右: [] }
    for (const [x, y] of visible) {
      const d: Record<Side, number> = { 上: y, 下: g.imageH - y, 左: x, 右: g.imageW - x }
      const sides = (Object.keys(d) as Side[]).sort((a, b) => d[a] - d[b])
      if (d[sides[1]] < 1) continue
      out[sides[0]].push(d[sides[0]])
    }
    return out
  }

  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

  it('出血量 = 起伏幅度 + 柔化宽度；出血矩形 = 名义画幅四边各向外扩一个出血量', () => {
    expect(STRIP_FRAME_BLEED_MM).toBe(STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_SOFT_MM)
    expect(frameBleedRectMm(T)).toEqual({
      x: -STRIP_FRAME_BLEED_MM,
      y: -STRIP_FRAME_BLEED_MM,
      width: g.imageW + 2 * STRIP_FRAME_BLEED_MM,
      height: g.imageH + 2 * STRIP_FRAME_BLEED_MM,
    })
  })

  it('出血矩形不压齿孔、也不越过黑缝：与齿孔之间、相邻画幅的出血矩形之间都还留着纯黑片基', () => {
    const bleed = frameBleedRectMm(T)
    // 上下：画幅上缘 5.5mm，出血后离齿孔下缘（2 + 2.79）仍有余量
    expect(g.imageY + bleed.y - (g.perfMargin + g.perfH)).toBeGreaterThanOrEqual(0.3)
    expect(g.filmWidth - g.imageY - g.imageH - bleed.y - (g.perfMargin + g.perfH)).toBeGreaterThanOrEqual(0.3)
    // 左右：黑缝 2mm 里两侧出血各占 0.33mm，中间仍是纯黑
    expect(g.gap + 2 * bleed.x).toBeGreaterThanOrEqual(1)
  })

  it('可见边缘贴着名义画幅矩形起伏：直边上的点向外不超过起伏幅度、向内不超过 起伏 + 缺口深度，四边平均偏移接近 0（可见画幅平均为 36×24）', () => {
    for (const index of [0, 1, 2, 7, 20, 35]) {
      const offsets = sideOffsets(frameEdgePathMm(index, T))
      for (const side of ['上', '下', '左', '右'] as Side[]) {
        expect(offsets[side].length).toBeGreaterThan(20)
        for (const v of offsets[side]) {
          expect(v).toBeLessThanOrEqual(STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM + 1e-6)
          expect(v).toBeGreaterThanOrEqual(-STRIP_FRAME_EDGE_WAVE_MM - 1e-6)
        }
        // 缺口只向内咬，平均偏移落在 [−一个缺口深度, +起伏幅度的 1/3] 内：边缘平均贴着名义画幅边
        expect(mean(offsets[side])).toBeLessThan(STRIP_FRAME_EDGE_WAVE_MM / 3)
        expect(mean(offsets[side])).toBeGreaterThan(-STRIP_FRAME_EDGE_JAG_MM)
      }
    }
  })

  it('上下可见黑带 = 5.5mm（外缘不超起伏、内缘不超 起伏 + 缺口深度）：可见画幅高平均 24mm，黑带与画幅到齿孔的距离回到草案口径', () => {
    for (const index of [0, 5, 35]) {
      const offsets = sideOffsets(frameEdgePathMm(index, T))
      const top = offsets.上.map((v) => g.imageY + v)
      const bottom = offsets.下.map((v) => g.imageY + g.imageH - v)
      const outward = g.imageY - STRIP_FRAME_EDGE_WAVE_MM - 1e-6
      const inward = g.imageY + STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM + 1e-6
      for (const y of top) expect(y).toBeGreaterThanOrEqual(outward)
      for (const y of top) expect(y).toBeLessThanOrEqual(inward)
      // 可见画幅高（下缘 − 上缘）平均 = 24mm（误差不到一个起伏幅度）
      expect(mean(bottom) - mean(top)).toBeCloseTo(g.imageH, 1)
    }
  })

  it('画幅间可见黑缝 = 2mm：相邻两画幅的可见边缘之间逐处在 2mm − (2 × 起伏 + 缺口深度) 到 2mm + (2 × 起伏 + 缺口深度) 之间，平均贴着 2mm', () => {
    for (let i = 0; i < 35; i++) {
      const right = sideOffsets(frameEdgePathMm(i, T)).右
      const left = sideOffsets(frameEdgePathMm(i + 1, T)).左
      // 右缘偏移 r、下一画幅左缘偏移 l（正 = 向内缩）：黑缝 = 2 + r − l
      // 最窄 = 右缘外扩到起伏上限、左缘向内咬到 起伏 + 缺口深度；最宽反过来
      const reach = 2 * STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM
      const narrowest = g.gap + Math.min(...right) - Math.max(...left)
      const widest = g.gap + Math.max(...right) - Math.min(...left)
      expect(narrowest).toBeGreaterThanOrEqual(g.gap - reach - 1e-6)
      expect(widest).toBeLessThanOrEqual(g.gap + reach + 1e-6)
      // 平均黑缝偏离不超过起伏幅度的 2/3：平均就是 2mm
      expect(Math.abs(mean(right) - mean(left))).toBeLessThan((2 * STRIP_FRAME_EDGE_WAVE_MM) / 3)
    }
  })
})

describe('画幅边缘的随机缺口：叠在大起伏之上、只向内咬；间距、深浅、形状、疏密都随机', () => {
  const STEP = 0.01

  /** 相邻缺口的间距（mm），含绕回周长起点的那一处 */
  const gapsOf = (jag: FrameEdgeJagProfile) =>
    jag.nicks.map((nick, k) => (k + 1 < jag.nicks.length ? jag.nicks[k + 1].at : jag.nicks[0].at + jag.perimeter) - nick.at)

  /** 偏移恒为 0 的连续区间长度（mm，步长 0.01mm 采样） */
  const clearRuns = (jag: FrameEdgeJagProfile) => {
    const runs: number[] = []
    let run = 0
    for (let s = 0; s < jag.perimeter; s += STEP) {
      if (frameEdgeJagOffsetAt(jag, s) === 0) run += 1
      else {
        runs.push(run * STEP)
        run = 0
      }
    }
    runs.push(run * STEP)
    return runs
  }

  it('剖面以帧序号为种子：同一帧每次一样、不同帧不同；缺口按弧长排好且落在周长以内，每帧几十到两百来个', () => {
    for (const index of [0, 1, 7, 35]) {
      const jag = frameEdgeJagProfile(index, T)
      expect(frameEdgeJagProfile(index, T)).toEqual(jag)
      expect(jag.nicks.length).toBeGreaterThan(40)
      expect(jag.nicks.length).toBeLessThan(260)
      jag.nicks.forEach((nick, k) => {
        expect(nick.at).toBeGreaterThanOrEqual(0)
        expect(nick.at).toBeLessThan(jag.perimeter)
        if (k) expect(nick.at).toBeGreaterThan(jag.nicks[k - 1].at)
      })
    }
    expect(frameEdgeJagProfile(0, T)).not.toEqual(frameEdgeJagProfile(1, T))
    expect(() => frameEdgeJagProfile(-1, T)).toThrow('画幅序号非法')
    expect(() => frameEdgeJagProfile(1.5, T)).toThrow('画幅序号非法')
  })

  it('间距随机：不是等距排列；有挨得很近的簇、有稀疏处，任何两口都不小于最小间距；隔开有缺口段的空白是光滑段', () => {
    for (let index = 0; index < 36; index++) {
      const gaps = gapsOf(frameEdgeJagProfile(index, T))
      // 取值很多样，不是几种固定间距
      expect(new Set(gaps.map((gap) => gap.toFixed(2))).size).toBeGreaterThan(30)
      const sorted = [...gaps].sort((a, b) => a - b)
      expect(sorted[0]).toBeGreaterThanOrEqual(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM * 0.8)
      // 两成是簇内密缺口（不到最小间距的 2.5 倍；36 帧实测 20 分位最大 0.6mm）
      expect(sorted[Math.floor(sorted.length * 0.2)]).toBeLessThan(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM * 2.5)
      // 有缺口段里的间距不超过最大间距；每帧都有超过它的空白 = 光滑段
      const blanks = gaps.filter((gap) => gap > STRIP_FRAME_EDGE_JAG_GAP_MAX_MM * 1.05)
      expect(blanks.length).toBeGreaterThanOrEqual(1)
      for (const gap of gaps.filter((gap) => !blanks.includes(gap))) {
        expect(gap).toBeLessThanOrEqual(STRIP_FRAME_EDGE_JAG_GAP_MAX_MM * 1.05)
      }
    }
  })

  it('深浅随机、带长尾：多数很浅，少数接近缺口深度上限；每帧最深的一口咬进上限的 70% 以上', () => {
    for (let index = 0; index < 36; index++) {
      const depths = frameEdgeJagProfile(index, T)
        .nicks.map((nick) => nick.depth)
        .sort((a, b) => a - b)
      expect(new Set(depths.map((d) => d.toFixed(4))).size).toBeGreaterThan(30)
      // 中位数不到上限的 0.35 倍（36 帧实测最大 0.29），85 分位不到 0.8 倍（实测最大 0.73）：多数很浅
      expect(depths[Math.floor(depths.length * 0.5)]).toBeLessThan(STRIP_FRAME_EDGE_JAG_MM * 0.35)
      expect(depths[Math.floor(depths.length * 0.85)]).toBeLessThan(STRIP_FRAME_EDGE_JAG_MM * 0.8)
      expect(depths[depths.length - 1]).toBeGreaterThan(STRIP_FRAME_EDGE_JAG_MM * 0.7)
    }
  })

  it('形状各异：宽窄相差好几倍，左右多半不等（斜着咬的），底部与顶部的形状指数各不相同', () => {
    for (const index of [0, 5, 20]) {
      const nicks = frameEdgeJagProfile(index, T).nicks
      const halves = nicks.flatMap((nick) => [nick.halfL, nick.halfR])
      expect(Math.max(...halves)).toBeGreaterThan(Math.min(...halves) * 4)
      // 左右半宽相差超过 15% 的占四成以上（36 帧实测最少 50%）
      const skewed = nicks.filter((nick) => Math.abs(nick.halfL - nick.halfR) > Math.max(nick.halfL, nick.halfR) * 0.15)
      expect(skewed.length).toBeGreaterThan(nicks.length * 0.4)
      for (const key of ['flat', 'point'] as const) {
        expect(new Set(nicks.map((nick) => nick[key].toFixed(2))).size).toBeGreaterThan(20)
      }
      for (const nick of nicks) {
        expect(nick.flat).toBeGreaterThanOrEqual(1 - 1e-9)
        expect(nick.flat).toBeLessThanOrEqual(4 + 1e-9)
        expect(nick.point).toBeGreaterThanOrEqual(0.4 - 1e-9)
        expect(nick.point).toBeLessThanOrEqual(2.5 + 1e-9)
      }
    }
  })

  it('疏密随机：每帧都有几乎没有缺口的光滑段，段数与长短随帧变化', () => {
    const longCounts: number[] = []
    for (let index = 0; index < 36; index++) {
      const runs = clearRuns(frameEdgeJagProfile(index, T))
      expect(Math.max(...runs)).toBeGreaterThanOrEqual(STRIP_FRAME_EDGE_JAG_CLEAR_MM * 0.6)
      const long = runs.filter((len) => len >= 3)
      expect(long.length).toBeGreaterThanOrEqual(1)
      expect(long.length).toBeLessThanOrEqual(10)
      if (long.length > 1) expect(Math.max(...long) - Math.min(...long)).toBeGreaterThan(1)
      longCounts.push(long.length)
    }
    expect(Math.max(...longCounts) - Math.min(...longCounts)).toBeGreaterThanOrEqual(1)
  })

  it('缺口偏移恒为负或 0（只向内咬，不吃黑缝），封顶到缺口深度；缺口中心咬到它的深度，远离缺口处为 0', () => {
    for (const index of [0, 3, 12, 35]) {
      const jag = frameEdgeJagProfile(index, T)
      let deepest = 0
      for (let s = 0; s < jag.perimeter; s += STEP) {
        const v = frameEdgeJagOffsetAt(jag, s)
        expect(v).toBeLessThanOrEqual(0)
        expect(v).toBeGreaterThanOrEqual(-STRIP_FRAME_EDGE_JAG_MM - 1e-9)
        deepest = Math.min(deepest, v)
      }
      expect(deepest).toBeLessThanOrEqual(-STRIP_FRAME_EDGE_JAG_MM * 0.7)
      // 与相邻缺口重叠只会更深，封顶到缺口深度
      for (const nick of jag.nicks) {
        expect(-frameEdgeJagOffsetAt(jag, nick.at)).toBeGreaterThanOrEqual(Math.min(nick.depth, STRIP_FRAME_EDGE_JAG_MM) - 1e-9)
      }
      // 光滑段里离两边缺口都超过最大半宽的地方：偏移为 0
      const clear = gapsOf(jag).findIndex((gap) => gap > 2 * jag.maxHalf + 0.2)
      expect(clear).toBeGreaterThanOrEqual(0)
      expect(frameEdgeJagOffsetAt(jag, jag.nicks[clear].at + jag.maxHalf + 0.05)).toBe(0)
    }
  })

  it('沿周长首尾相接：弧长加上或减去一个周长，偏移不变', () => {
    const jag = frameEdgeJagProfile(4, T)
    for (let s = 0; s < jag.perimeter; s += 0.37) {
      expect(frameEdgeJagOffsetAt(jag, s + jag.perimeter)).toBeCloseTo(frameEdgeJagOffsetAt(jag, s), 12)
      expect(frameEdgeJagOffsetAt(jag, s - jag.perimeter)).toBeCloseTo(frameEdgeJagOffsetAt(jag, s), 12)
    }
  })

  it('总偏移 = 大起伏 + 缺口：向外不超过起伏幅度（不超出名义画幅矩形），向内不超过 起伏 + 缺口深度', () => {
    for (const index of [0, 1, 7, 35]) {
      const wave = frameEdgeProfile(index, T)
      const jag = frameEdgeJagProfile(index, T)
      expect(jag.perimeter).toBeCloseTo(wave.perimeter, 12)
      for (let s = 0; s < wave.perimeter; s += STEP) {
        const total = frameEdgeTotalOffsetAt(wave, jag, s)
        expect(total).toBeLessThanOrEqual(STRIP_FRAME_EDGE_WAVE_MM + 1e-9)
        expect(total).toBeGreaterThanOrEqual(-(STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM) - 1e-9)
        expect(total).toBeCloseTo(frameEdgeOffsetAt(wave, s) + frameEdgeJagOffsetAt(jag, s), 12)
      }
    }
  })

  it('可见边缘路径带着缺口：有缺口的段里相邻采样点的偏移在细密地变，光滑段里只余大起伏的缓变', () => {
    // 门槛：相邻采样点（间距 ≤ 最小缺口间距 / 12）偏移变化超过 缺口深度 × 8%
    const threshold = STRIP_FRAME_EDGE_JAG_MM * 0.08
    const stride = STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 12
    let quickJagged = 0
    let slowSmooth = 0
    for (const index of [9, 13, 21]) {
      const wave = frameEdgeProfile(index, T)
      // 上边直线段（x 在 2..34 之间）的路径点：纵坐标 = −总偏移
      const top = frameEdgePathMm(index, T).filter(([x]) => x > 2 && x < 34).map(([, y]) => -y)
      for (let k = 1; k < top.length; k++) {
        if (Math.abs(top[k] - top[k - 1]) > threshold) quickJagged += 1
        else slowSmooth += 1
      }
      // 对照：同一段上只算大起伏时，同样间距下的变化都到不了门槛（快速变化只可能来自缺口）
      for (let x = 2; x < 34 - stride; x += stride) {
        const s0 = x - STRIP_FRAME_CORNER_MM
        const slope = Math.abs(frameEdgeOffsetAt(wave, s0 + stride) - frameEdgeOffsetAt(wave, s0))
        expect(slope).toBeLessThan(threshold)
      }
    }
    expect(quickJagged).toBeGreaterThan(60)
    expect(slowSmooth).toBeGreaterThan(60)
  })
})
