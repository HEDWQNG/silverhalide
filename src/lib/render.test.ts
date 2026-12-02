import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CameraSettings } from '../templates/types'
import { CAMERA_STYLE_DEFAULTS, DEFAULT_CAMERA_ID } from '../templates/cameras'
import { CAMERA_FRAME, FILM_135, FILM_135_NORMAL, SQUARE_LINE, SQUARE_PLAIN, XPAN_NORMAL } from '../templates/presets'
import { orientTemplate, withCameraSettings, withSquareSettings } from '../templates/geometry'
import { drawCameraFrame, loadCameraImage } from './cameraFrame'
import {
  canvasToBlob,
  clampJpegQuality,
  DEFAULT_JPEG_QUALITY,
  IMAGE_CORNER_MM,
  loadRenderAssets,
  MIN_JPEG_QUALITY,
  renderFramed,
  renderPreview,
} from './render'

// 相机相框的素材加载与绘制整体隔离：render 层只断言分支与透传，素材加载不依赖真实 Image
vi.mock('./cameraFrame', () => ({
  drawCameraFrame: vi.fn(),
  loadCameraImage: vi.fn(),
  preloadCameraImages: vi.fn(),
}))

/** 绘制调用记录：fillStyle 快照用于断言片基色 */
interface Call {
  op: string
  args: unknown[]
  fillStyle: string
}

/** 最小 Canvas 2D mock：只记录调用，不做真实光栅化（渲染分支行为断言） */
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

/** 接管 document.createElement('canvas')：按创建顺序登记画布（第 0 张为成品） */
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
})

const src = {} as CanvasImageSource

/** 边字绘制调用：文案/帧号（fillText）、portrait 旋转排布（translate/rotate）；条码另靠 fillRect 计数排除 */
function markingCalls(calls: Call[]): Call[] {
  return calls.filter((c) => c.op === 'fillText' || c.op === 'translate' || c.op === 'rotate')
}

describe('renderFramed 黑边分支（片基 → 居中成像 → 外裁齿孔，无边字）', () => {
  it('先铺黑色片基，成像绘入居中 imageRect', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    const out = renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    expect(out.width).toBe(3800)
    expect(out.height).toBe(2600)
    const calls = canvases[0].ctx.calls
    expect(calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 3800, 2600], fillStyle: '#000' })
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(1)).toEqual([0, 0, 3600, 2400, 100, 100, 3600, 2400])
  })

  it('绘制顺序：片基 → 成像 → 齿孔 sprite，全程无边字调用', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    const calls = canvases[0].ctx.calls
    const imgIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === src)
    const tileIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] !== src)
    expect(imgIdx).toBeGreaterThan(0)
    expect(tileIdx).toBeGreaterThan(imgIdx)
    expect(markingCalls(calls)).toHaveLength(0)
  })

  it('无边字：无 fillText/translate/rotate，fillRect 仅片基一次（无条码短划）', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    const calls = canvases[0].ctx.calls
    expect(markingCalls(calls)).toHaveLength(0)
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(1)
  })

  it('XPan 黑边同样无边字', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 6500, height: 2400 }
    renderFramed(src, crop, XPAN_NORMAL, { scale: 1 })
    const calls = canvases[0].ctx.calls
    expect(markingCalls(calls)).toHaveLength(0)
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(1)
  })

  it('纵向成像仍居中，且无旋转标记排布', () => {
    const canvases = stubDocument()
    const t = orientTemplate(FILM_135_NORMAL, 'portrait')
    const crop = { x: 0, y: 0, width: 2400, height: 3600 }
    const out = renderFramed(src, crop, t, { scale: 1 })
    expect(out.width).toBe(2600)
    expect(out.height).toBe(3800)
    const calls = canvases[0].ctx.calls
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(5)).toEqual([100, 100, 2400, 3600])
    expect(markingCalls(calls)).toHaveLength(0)
  })

  it('极小输出同样无边字', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 36, height: 24 }
    const out = renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    expect(out.width).toBe(38)
    const calls = canvases[0].ctx.calls
    expect(calls[0]).toMatchObject({ op: 'fillRect', fillStyle: '#000' })
    expect(markingCalls(calls)).toHaveLength(0)
  })

  it('外裁齿孔：顶排 sprite 负坐标绘制被画布自然裁切，底排镜像', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    const tiles = canvases[0].ctx.calls.filter((c) => c.op === 'drawImage' && c.args[0] !== src)
    expect(tiles).toHaveLength(16)
    // drawImage(tile, 0, 0, tw, th, dx, dy, tw, th)：dy = 孔排 y - pad，锁定精确镜像坐标
    // s = 3800/38 = 100px/mm；cut = 2.2mm→220px，ph = 2.79mm→279px，pad = 18（短边 198px，默认柔化 50）
    // 顶排 y=-220 → dy=-238；底排 y=2600-279+220=2541 → dy=2523
    expect(tiles[0].args[6] as number).toBeCloseTo(-238, 6)
    expect(tiles[8].args[6] as number).toBeCloseTo(2523, 6)
  })

  it('纵向外裁：左列 sprite 负 x 绘制被裁，右列镜像', () => {
    const canvases = stubDocument()
    const t = orientTemplate(FILM_135_NORMAL, 'portrait')
    const crop = { x: 0, y: 0, width: 2400, height: 3600 }
    renderFramed(src, crop, t, { scale: 1 })
    const tiles = canvases[0].ctx.calls.filter((c) => c.op === 'drawImage' && c.args[0] !== src)
    expect(tiles).toHaveLength(16)
    // dx = 孔列 x - pad，锁定精确镜像坐标；s = 2600/26 = 100px/mm
    // cut = 2.2mm→220px，pw = 2.79mm→279px（纵向宽高已交换），pad = 18（短边 198px）
    // 左列 x=-220 → dx=-238；右列 x=2600-279+220=2541 → dx=2523
    expect(tiles[0].args[5] as number).toBeCloseTo(-238, 6)
    expect(tiles[8].args[5] as number).toBeCloseTo(2523, 6)
  })

  it('XPan 黑边端孔完整：首孔 x=163.5、末孔右缘 6536.5 < 6700（14 孔）', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 6500, height: 2400 }
    renderFramed(src, crop, XPAN_NORMAL, { scale: 1 })
    const tiles = canvases[0].ctx.calls.filter((c) => c.op === 'drawImage' && c.args[0] !== src)
    expect(tiles).toHaveLength(28)
    // s = 6700/67 = 100px/mm；排总长 13×4.75+1.98 = 63.73mm < 67mm，端孔不再外裁
    // 首孔 x = (6700-6373)/2 = 163.5 → dx = 145.5（pad = 18）
    expect(tiles[0].args[5] as number).toBeCloseTo(145.5, 6)
    // 末孔 x = 163.5 + 13×475 = 6338.5 → dx = 6320.5，孔右缘 6536.5 < 6700（端留黑 1.635mm）
    expect(tiles[13].args[5] as number).toBeCloseTo(6320.5, 6)
    // sprite 右缘（dx + tile 宽 234）同样落画布内，柔边与漫射微光晕不被裁
    expect((tiles[13].args[5] as number) + (tiles[13].args[7] as number)).toBeLessThan(6700)
  })
})

describe('renderFramed 黑边成像区四角圆角裁剪（片门扫描观感）', () => {
  it('成像被圆角 clip 包裹：四个 arcTo 角半径 = 0.5mm × s', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    renderFramed(src, crop, FILM_135_NORMAL, { scale: 1 })
    const calls = canvases[0].ctx.calls
    const arcs = calls.filter((c) => c.op === 'arcTo')
    expect(arcs).toHaveLength(4)
    // s = 3800/38 = 100px/mm
    for (const a of arcs) expect(a.args[4]).toBeCloseTo(IMAGE_CORNER_MM * 100, 6)
    const clipIdx = calls.findIndex((c) => c.op === 'clip')
    const drawIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === src)
    const restoreIdx = calls.findIndex((c) => c.op === 'restore')
    const lastArcIdx = calls.reduce((acc, c, i) => (c.op === 'arcTo' ? i : acc), -1)
    expect(clipIdx).toBeGreaterThan(lastArcIdx)
    expect(drawIdx).toBeGreaterThan(clipIdx)
    expect(restoreIdx).toBeGreaterThan(drawIdx)
  })

  it('圆角半径随输出缩放换算（scale 0.5 → 25px）', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    renderFramed(src, crop, FILM_135_NORMAL, { scale: 0.5 })
    const arcs = canvases[0].ctx.calls.filter((c) => c.op === 'arcTo')
    expect(arcs).toHaveLength(4)
    for (const a of arcs) expect(a.args[4]).toBeCloseTo(IMAGE_CORNER_MM * 50, 6)
  })

  it('纵向模板同样圆角裁剪（半径按整框宽换算 s）', () => {
    const canvases = stubDocument()
    const t = orientTemplate(FILM_135_NORMAL, 'portrait')
    const crop = { x: 0, y: 0, width: 2400, height: 3600 }
    renderFramed(src, crop, t, { scale: 1 })
    const calls = canvases[0].ctx.calls
    const arcs = calls.filter((c) => c.op === 'arcTo')
    expect(arcs).toHaveLength(4)
    // s = 2600/26 = 100px/mm
    for (const a of arcs) expect(a.args[4]).toBeCloseTo(IMAGE_CORNER_MM * 100, 6)
    expect(calls.some((c) => c.op === 'clip')).toBe(true)
  })

  it('全齿孔分支无 clip（不回归）', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3675, height: 3500 }
    renderFramed(src, crop, FILM_135, { scale: 1 })
    expect(canvases[0].ctx.calls.some((c) => c.op === 'clip')).toBe(false)
  })
})

describe('renderFramed 全齿孔分支（不回归）', () => {
  it('白底铺满 + 成像铺满整框，无边缘标记', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3675, height: 3500 }
    const out = renderFramed(src, crop, FILM_135, { scale: 1 })
    expect(out.width).toBe(3675)
    expect(out.height).toBe(3500)
    const calls = canvases[0].ctx.calls
    expect(calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 3675, 3500], fillStyle: '#ffffff' })
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(1)).toEqual([0, 0, 3675, 3500, 0, 0, 3675, 3500])
    expect(calls.some((c) => c.op === 'fillText')).toBe(false)
  })
})

describe('renderPreview 预览渲染（整框长边封顶，不放大）', () => {
  /** 封顶后长边应贴着上限：floor 换算允许 5px 以内的取整损失，且绝不超限 */
  const expectCappedAt = (out: { width: number; height: number }, maxEdge: number) => {
    const long = Math.max(out.width, out.height)
    expect(long).toBeGreaterThanOrEqual(maxEdge - 5)
    expect(long).toBeLessThanOrEqual(maxEdge)
  }

  it('135 黑边横向：整框长边（而非裁剪区长边）封顶到 maxEdge', () => {
    stubDocument()
    const out = renderPreview(src, { x: 0, y: 0, width: 3600, height: 2400 }, FILM_135_NORMAL, 1200)
    expectCappedAt(out, 1200)
  })

  it('XPan 黑边纵向：按整框长边 67mm 封顶', () => {
    stubDocument()
    const out = renderPreview(src, { x: 0, y: 0, width: 2400, height: 6500 }, orientTemplate(XPAN_NORMAL, 'portrait'), 1200)
    expectCappedAt(out, 1200)
  })

  it('小图不放大：裁剪区不足上限时按原像素输出', () => {
    stubDocument()
    const out = renderPreview(src, { x: 0, y: 0, width: 800, height: 600 }, FILM_135, 1200)
    expect(out.width).toBe(800)
    expect(out.height).toBe(762)
  })
})

describe('renderFramed 方形分支（白底 → 黑线 → 成像，无齿孔无圆角）', () => {
  it('边框一：白底铺满 → 黑线矩形 → 成像 contain 居中，输出恒 1:1', () => {
    const canvases = stubDocument()
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    const out = renderFramed(src, crop, SQUARE_LINE, { scale: 1 })
    expect(out.width).toBe(3818)
    expect(out.height).toBe(3818)
    const calls = canvases[0].ctx.calls
    // S=3818：m=round(2.4%)=92、L=round(0.45%)=17 → 成像盒 3600×2400 恰好等于裁剪区
    expect(calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 3818, 3818], fillStyle: '#ffffff' })
    expect(calls[1]).toMatchObject({ op: 'fillRect', args: [92, 692, 3634, 2434], fillStyle: '#000' })
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(1)).toEqual([0, 0, 3600, 2400, 109, 709, 3600, 2400])
  })

  it('绘制顺序与纯净性：白→线→成像，无 clip/arcTo/齿孔 sprite/边字', () => {
    const canvases = stubDocument()
    renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, SQUARE_LINE, { scale: 1 })
    const calls = canvases[0].ctx.calls
    expect(canvases).toHaveLength(1) // 不建齿孔 sprite 离屏画布
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(2)
    expect(calls.filter((c) => c.op === 'drawImage')).toHaveLength(1)
    expect(calls.some((c) => c.op === 'clip' || c.op === 'arcTo' || c.op === 'beginPath')).toBe(false)
    expect(markingCalls(calls)).toHaveLength(0)
    const whiteIdx = calls.findIndex((c) => c.op === 'fillRect' && c.fillStyle === '#ffffff')
    const blackIdx = calls.findIndex((c) => c.op === 'fillRect' && c.fillStyle === '#000')
    const imgIdx = calls.findIndex((c) => c.op === 'drawImage')
    expect(whiteIdx).toBeLessThan(blackIdx)
    expect(blackIdx).toBeLessThan(imgIdx)
  })

  it('边框二：无黑线 fillRect，成像直接落白底（白边只扣 margin）', () => {
    const canvases = stubDocument()
    const out = renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, SQUARE_PLAIN, { scale: 1 })
    expect(out.width).toBe(3782)
    expect(out.height).toBe(3782)
    const calls = canvases[0].ctx.calls
    expect(calls.filter((c) => c.op === 'fillRect')).toHaveLength(1)
    expect(calls[0]).toMatchObject({ op: 'fillRect', args: [0, 0, 3782, 3782], fillStyle: '#ffffff' })
    // S=3782：m=round(2.4%)=91 → 成像 3600×2400 居中于 (91, 691)
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(5)).toEqual([91, 691, 3600, 2400])
  })

  it('竖图裁剪变体：成像竖直 contain，黑线矩形镜像', () => {
    const canvases = stubDocument()
    const out = renderFramed(src, { x: 0, y: 0, width: 2400, height: 3600 }, SQUARE_LINE, { scale: 1 })
    expect(out.width).toBe(3818)
    expect(out.height).toBe(3818)
    const calls = canvases[0].ctx.calls
    expect(calls[1]).toMatchObject({ op: 'fillRect', args: [692, 92, 2434, 3634], fillStyle: '#000' })
    const draw = calls.find((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(draw?.args.slice(5)).toEqual([709, 109, 2400, 3600])
  })

  it('覆盖值物化后按新百分比布局', () => {
    const canvases = stubDocument()
    const t = withSquareSettings(SQUARE_LINE, { marginPct: 10, linePct: 1 })
    const out = renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, t, { scale: 1 })
    expect(out.width).toBe(4615)
    const calls = canvases[0].ctx.calls
    // m=round(461.5)=462、L=round(46.15)=46：黑线矩形左缘=m、宽=内窗 S-2m
    expect(calls[1]).toMatchObject({ op: 'fillRect', fillStyle: '#000' })
    const line = calls[1].args as number[]
    expect(line[0]).toBe(462)
    expect(line[2]).toBe(4615 - 2 * 462)
  })
})

describe('renderPreview 方形分支（长边封顶 1:1，不放大）', () => {
  it('大裁剪区封顶到 maxEdge 且贴边', () => {
    stubDocument()
    const out = renderPreview(src, { x: 0, y: 0, width: 3600, height: 2400 }, SQUARE_LINE, 1200)
    expect(out.width).toBe(out.height)
    expect(out.width).toBeLessThanOrEqual(1200)
    expect(out.width).toBeGreaterThanOrEqual(1195)
  })

  it('小裁剪区不放大：按原像素换算方形画布', () => {
    stubDocument()
    const out = renderPreview(src, { x: 0, y: 0, width: 360, height: 240 }, SQUARE_LINE, 1200)
    expect(out.width).toBe(382)
    expect(out.height).toBe(382)
  })
})

describe('renderFramed 相机相框分支（透传给 drawCameraFrame，不落其他分支）', () => {
  /** ex5 左半 4160×5547 当作竖图源；素材用空对象占位，只验证引用透传 */
  const crop = { x: 0, y: 0, width: 4160, height: 5547 }
  const cam = {} as CanvasImageSource
  const settings: CameraSettings = {
    cameraId: DEFAULT_CAMERA_ID,
    ...CAMERA_STYLE_DEFAULTS,
    name: 'DEMO CAM-X1',
    focal: '56 mm',
    aperture: 'f/2.2',
    shutter: '1/900 s',
    iso: 'ISO 320',
  }
  const portrait = withCameraSettings(orientTemplate(CAMERA_FRAME, 'portrait'), settings)
  const landscape = withCameraSettings(CAMERA_FRAME, settings)

  beforeEach(() => {
    vi.mocked(drawCameraFrame).mockReset()
    vi.mocked(loadCameraImage).mockReset()
  })

  it('竖图保留原图区块：输出沿分栏轴翻倍（4160×5547 → 8320×5547），主画布自己不做任何绘制', () => {
    const canvases = stubDocument()
    const out = renderFramed(src, crop, portrait, { scale: 1, cameraImage: cam })
    expect(out.width).toBe(8320)
    expect(out.height).toBe(5547)
    expect(canvases).toHaveLength(1) // 不建齿孔 sprite 等离屏画布
    expect(vi.mocked(drawCameraFrame)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(drawCameraFrame)).toHaveBeenCalledWith(canvases[0].ctx, 8320, 5547, src, crop, portrait, cam)
    expect(canvases[0].ctx.calls.some((c) => c.op === 'drawImage' || c.op === 'fillRect')).toBe(false)
  })

  it('关闭原图区块：只输出相机区块（裁剪区原尺寸）', () => {
    stubDocument()
    const t = withCameraSettings(portrait, { ...settings, showOriginal: false })
    const out = renderFramed(src, crop, t, { scale: 1, cameraImage: cam })
    expect(out.width).toBe(4160)
    expect(out.height).toBe(5547)
    expect(vi.mocked(drawCameraFrame)).toHaveBeenCalledWith(expect.anything(), 4160, 5547, src, crop, t, cam)
  })

  it('横图上下分栏：输出沿高度翻倍（6000×4000 → 6000×8000）', () => {
    stubDocument()
    const wide = { x: 0, y: 0, width: 6000, height: 4000 }
    const out = renderFramed(src, wide, landscape, { scale: 0.5, cameraImage: cam })
    expect(out.width).toBe(3000)
    expect(out.height).toBe(4000)
    expect(vi.mocked(drawCameraFrame)).toHaveBeenCalledWith(expect.anything(), 3000, 4000, src, wide, landscape, cam)
  })

  it('素材缺失：抛中文错误，不调用 drawCameraFrame', () => {
    stubDocument()
    expect(() => renderFramed(src, crop, portrait, { scale: 1 })).toThrow('相机素材未加载，无法渲染相机相框')
    expect(drawCameraFrame).not.toHaveBeenCalled()
  })

  it('renderPreview 透传 cameraImage，整框长边封顶 1200（竖图 → 1200×800）', () => {
    stubDocument()
    const out = renderPreview(src, crop, portrait, 1200, cam)
    expect(out.width).toBe(1200)
    expect(out.height).toBe(800)
    expect(vi.mocked(drawCameraFrame)).toHaveBeenCalledWith(expect.anything(), 1200, 800, src, crop, portrait, cam)
  })

  it('loadRenderAssets：非相机模板返回 {}，不触发素材加载', async () => {
    expect(await loadRenderAssets(FILM_135)).toEqual({})
    expect(await loadRenderAssets(SQUARE_LINE)).toEqual({})
    expect(loadCameraImage).not.toHaveBeenCalled()
  })

  it('loadRenderAssets：相机模板按机型 id 加载素材并原样返回', async () => {
    const img = {} as HTMLImageElement
    vi.mocked(loadCameraImage).mockResolvedValueOnce(img)
    expect(await loadRenderAssets(portrait)).toEqual({ cameraImage: img })
    expect(loadCameraImage).toHaveBeenCalledWith(DEFAULT_CAMERA_ID)
  })

  it('loadRenderAssets：素材加载失败的中文错误原样向上抛', async () => {
    vi.mocked(loadCameraImage).mockRejectedValueOnce(new Error('相机素材加载失败：FUJIFILM X-E5'))
    await expect(loadRenderAssets(landscape)).rejects.toThrow('相机素材加载失败')
  })
})

describe('clampJpegQuality 画质钳制', () => {
  it('钳制到 50%~100%', () => {
    expect(clampJpegQuality(0.2)).toBe(MIN_JPEG_QUALITY)
    expect(clampJpegQuality(1.5)).toBe(1)
    expect(clampJpegQuality(0.85)).toBe(0.85)
  })

  it('非法值回落默认画质', () => {
    expect(clampJpegQuality(Number.NaN)).toBe(DEFAULT_JPEG_QUALITY)
  })
})

describe('canvasToBlob 编码质量（只压体积、不改像素数）', () => {
  /** 记录 toBlob 入参的最小 canvas mock */
  function makeCanvas(capture: { type?: string; quality?: number }): HTMLCanvasElement {
    return {
      toBlob: (cb: (b: Blob | null) => void, type?: string, quality?: number) => {
        capture.type = type
        capture.quality = quality
        cb(new Blob(['x'], { type }))
      },
    } as unknown as HTMLCanvasElement
  }

  it('JPG 传入画质参数', async () => {
    const capture: { type?: string; quality?: number } = {}
    await canvasToBlob(makeCanvas(capture), 'jpeg', 0.8)
    expect(capture).toEqual({ type: 'image/jpeg', quality: 0.8 })
  })

  it('JPG 画质越界时钳制到下限', async () => {
    const capture: { type?: string; quality?: number } = {}
    await canvasToBlob(makeCanvas(capture), 'jpeg', 0.01)
    expect(capture.quality).toBe(MIN_JPEG_QUALITY)
  })

  it('PNG 无损：不向编码器传质量参数', async () => {
    const capture: { type?: string; quality?: number } = {}
    await canvasToBlob(makeCanvas(capture), 'png', 0.3)
    expect(capture.type).toBe('image/png')
    expect(capture.quality).toBeUndefined()
  })
})