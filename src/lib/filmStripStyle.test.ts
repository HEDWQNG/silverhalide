import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILM_135_STRIP } from '../templates/presets'
import { DEFAULT_TRANSFORM } from './collage'
import { DEFAULT_STYLE_SETTINGS } from './filmStyle'
import {
  clearFrameEdgeMasks,
  createStripSurface,
  drawStripFrame,
  stripFrameDest,
  stripWindow,
  type StripRenderImage,
} from './filmStrip'

interface Call {
  op: string
  args: unknown[]
}

function makeCtx() {
  const calls: Call[] = []
  const rec = (op: string, args: unknown[] = []) => calls.push({ op, args })
  const ctx = {
    calls,
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingQuality: '',
    fillRect: (...a: unknown[]) => rec('fillRect', a),
    drawImage: (...a: unknown[]) => rec('drawImage', a),
    fillText: (...a: unknown[]) => rec('fillText', a),
    save: () => rec('save'),
    restore: () => rec('restore'),
    translate: (...a: unknown[]) => rec('translate', a),
    rotate: (...a: unknown[]) => rec('rotate', a),
    beginPath: () => rec('beginPath'),
    closePath: () => rec('closePath'),
    moveTo: (...a: unknown[]) => rec('moveTo', a),
    lineTo: (...a: unknown[]) => rec('lineTo', a),
    quadraticCurveTo: (...a: unknown[]) => rec('quadraticCurveTo', a),
    arc: (...a: unknown[]) => rec('arc', a),
    arcTo: (...a: unknown[]) => rec('arcTo', a),
    rect: (...a: unknown[]) => rec('rect', a),
    clip: () => rec('clip'),
    fill: () => rec('fill'),
    getImageData: (...a: unknown[]) => {
      rec('getImageData', a)
      const w = Number(a[2]) || 0
      const h = Number(a[3]) || 0
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
    },
    putImageData: (...a: unknown[]) => rec('putImageData', a),
  }
  return ctx
}

type MockCanvas = {
  width: number
  height: number
  ctx: ReturnType<typeof makeCtx>
  contextOptions: unknown
  sizedWidth: number
  sizedHeight: number
}

function stubDocument(): MockCanvas[] {
  const canvases: MockCanvas[] = []
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      const ctx = makeCtx()
      let options: unknown
      let sizedWidth = 0
      let sizedHeight = 0
      const canvas: MockCanvas & { getContext: (kind: string, opts?: unknown) => unknown } = {
        width: 0,
        height: 0,
        ctx,
        contextOptions: undefined,
        sizedWidth: 0,
        sizedHeight: 0,
        getContext(kind: string, opts?: unknown) {
          if (kind !== '2d') return null
          options = opts
          canvas.contextOptions = options
          sizedWidth = canvas.width
          sizedHeight = canvas.height
          canvas.sizedWidth = sizedWidth
          canvas.sizedHeight = sizedHeight
          return ctx
        },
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

const T = FILM_135_STRIP
const callsOf = (ctx: CanvasRenderingContext2D): Call[] => (ctx as unknown as { calls: Call[] }).calls
const styleOn: StripRenderImage = {
  source: {} as CanvasImageSource,
  srcW: 6000,
  srcH: 4000,
  transform: { ...DEFAULT_TRANSFORM },
  view: 'horizontal',
  id: 'photo-1',
  styleSettings: { ...DEFAULT_STYLE_SETTINGS, grain: true, grainStrength: 40, edgeSimulation: true },
}

describe('drawStripFrame 风格化接入', () => {
  it('全关（含关闭边缘仿真）：直接画照片、不建瓦片/遮罩、不读像素，按名义画幅裁切', () => {
    const canvases = stubDocument()
    const win = stripWindow(1, T)
    const surface = createStripSurface(win, 4, T)
    const image = { ...styleOn, styleSettings: { ...DEFAULT_STYLE_SETTINGS } }
    drawStripFrame(surface.ctx, surface.layout, 0, image, T)
    expect(canvases.every((c) => !c.ctx.calls.some((call) => call.op === 'getImageData'))).toBe(true)
    const photo = callsOf(surface.ctx).find((call) => call.op === 'drawImage' && call.args[0] === image.source)!
    expect(photo).toBeDefined()
    expect(photo.args.slice(5)).toEqual([
      surface.layout.imageRects[0].x,
      surface.layout.imageRects[0].y,
      surface.layout.imageRects[0].width,
      surface.layout.imageRects[0].height,
    ])
    expect(canvases.length).toBe(1) // 只有窗口画布：没有颜色瓦片，也没有边缘遮罩
  })

  it('开启：在出血矩形等大的离屏瓦片上读改写像素，再把瓦片贴进窗口、盖边缘遮罩，瓦片用完置零', () => {
    const canvases = stubDocument()
    const win = stripWindow(1, T)
    const surface = createStripSurface(win, 4, T)
    drawStripFrame(surface.ctx, surface.layout, 0, styleOn, T)
    const tile = canvases.find((c) => c.ctx.calls.some((call) => call.op === 'getImageData'))!
    expect(tile).toBeDefined()
    expect(tile.contextOptions).toEqual({ willReadFrequently: true })
    const dest = stripFrameDest(surface.layout, 0, T)!
    expect(tile.sizedWidth).toBe(Math.max(1, Math.round(dest.width)))
    expect(tile.sizedHeight).toBe(Math.max(1, Math.round(dest.height)))
    const calls = tile.ctx.calls
    const photoIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === styleOn.source)
    const getIndex = calls.findIndex((c) => c.op === 'getImageData')
    const putIndex = calls.findIndex((c) => c.op === 'putImageData')
    expect(photoIndex).toBeGreaterThanOrEqual(0)
    expect(getIndex).toBeGreaterThan(photoIndex)
    expect(putIndex).toBeGreaterThan(getIndex)
    expect(calls[getIndex].args).toEqual([0, 0, tile.sizedWidth, tile.sizedHeight])
    // 主画布不直接画照片，而是画瓦片
    expect(callsOf(surface.ctx).some((c) => c.op === 'drawImage' && c.args[0] === styleOn.source)).toBe(false)
    const tileDraw = callsOf(surface.ctx).findIndex((c) => c.op === 'drawImage' && c.args[0] === tile)
    expect(tileDraw).toBeGreaterThanOrEqual(0)
    expect(callsOf(surface.ctx)[tileDraw].args.slice(1)).toEqual([
      0,
      0,
      tile.sizedWidth,
      tile.sizedHeight,
      dest.x,
      dest.y,
      dest.width,
      dest.height,
    ])
    // 瓦片贴完还有边缘遮罩等后续绘制
    expect(callsOf(surface.ctx).length).toBeGreaterThan(tileDraw + 1)
    // 用完释放
    expect(tile.width).toBe(0)
    expect(tile.height).toBe(0)
  })

  it('竖视图：瓦片上的照片也按顺时针旋转的取景来画（translate / rotate 在瓦片上下文）', () => {
    const canvases = stubDocument()
    const win = stripWindow(1, T)
    const surface = createStripSurface(win, 4, T)
    const image: StripRenderImage = { ...styleOn, view: 'vertical', srcW: 3000, srcH: 4000 }
    drawStripFrame(surface.ctx, surface.layout, 0, image, T)
    const tile = canvases.find((c) => c.ctx.calls.some((call) => call.op === 'getImageData'))!
    expect(tile.ctx.calls.some((c) => c.op === 'rotate')).toBe(true)
    expect(tile.ctx.calls.some((c) => c.op === 'translate')).toBe(true)
  })

  it('关闭边缘仿真但仍开颜色风格化：瓦片按名义画幅矩形建，不再建边缘遮罩', () => {
    const canvases = stubDocument()
    const win = stripWindow(1, T)
    const surface = createStripSurface(win, 4, T)
    const image: StripRenderImage = {
      ...styleOn,
      styleSettings: { ...styleOn.styleSettings!, edgeSimulation: false },
    }
    drawStripFrame(surface.ctx, surface.layout, 0, image, T)
    const tile = canvases.find((c) => c.ctx.calls.some((call) => call.op === 'getImageData'))!
    const nominal = surface.layout.imageRects[0]
    expect(tile.sizedWidth).toBe(Math.max(1, Math.round(nominal.width)))
    expect(tile.sizedHeight).toBe(Math.max(1, Math.round(nominal.height)))
    expect(canvases.length).toBe(2) // 窗口画布 + 颜色瓦片，无边缘遮罩
  })
})
