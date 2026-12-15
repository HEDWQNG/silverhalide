import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILM_135_STRIP } from '../templates/presets'
import { DEFAULT_TRANSFORM } from './collage'
import { DEFAULT_STRIP_SETTINGS, MIN_STRIP_PHOTOS, clearFrameEdgeMasks } from './filmStrip'
import { cropExportPlan, renderStripExport } from './filmStripExport'
import type { FilmStripItem } from '../store/filmStrip'
import { DEFAULT_STYLE_SETTINGS } from './filmStyle'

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
    fill: (...a: unknown[]) => rec('fill', a),
    getImageData: (x: number, y: number, w: number, h: number) => {
      rec('getImageData', [x, y, w, h])
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 3; i < data.length; i += 4) data[i] = 255
      return { data, width: w, height: h }
    },
    putImageData: (...a: unknown[]) => rec('putImageData', a),
  }
  return ctx
}

type MockCanvas = {
  width: number
  height: number
  ctx: ReturnType<typeof makeCtx>
}

function stubDocument(opts: { failWidth?: number; failHeight?: number } = {}): MockCanvas[] {
  const canvases: MockCanvas[] = []
  let failed = false
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      const ctx = makeCtx()
      const canvas: MockCanvas & { getContext: (kind: string, options?: unknown) => unknown } = {
        width: 0,
        height: 0,
        ctx,
        getContext(kind: string, _options?: unknown) {
          if (kind !== '2d') return null
          if (
            !failed &&
            opts.failWidth !== undefined &&
            opts.failHeight !== undefined &&
            canvas.width === opts.failWidth &&
            canvas.height === opts.failHeight
          ) {
            failed = true
            return null
          }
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

function makeItems(count: number): FilmStripItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `c${index}`,
    file: new File(['x'], `${index + 1}.jpg`, { type: 'image/jpeg' }),
    url: `blob:${index}`,
    name: `${index + 1}.jpg`,
    width: 3000,
    height: 4000,
    transform: { ...DEFAULT_TRANSFORM },
    view: 'vertical' as const,
    styleSettings: { ...DEFAULT_STYLE_SETTINGS },
  }))
}

function okDecode() {
  return vi.fn(async (index: number) => ({
    source: { index } as unknown as CanvasImageSource,
    srcW: 3000,
    srcH: 4000,
    transform: { ...DEFAULT_TRANSFORM },
    view: 'vertical' as const,
    id: `c${index}`,
    styleSettings: { ...DEFAULT_STYLE_SETTINGS },
    release: () => {},
  }))
}

describe('竖视图截取图导出：旋转在降档循环内', () => {
  it('整张逆时针转回竖图，返回旋转后的宽高，原画布置零释放', async () => {
    const items = makeItems(MIN_STRIP_PHOTOS)
    const settings = { ...DEFAULT_STRIP_SETTINGS, retainPct: 14, loop: false }
    const plan = cropExportPlan(items, 1, settings, T)
    const step = plan.steps[0]
    expect(step.width).toBeGreaterThan(step.height)
    const canvases = stubDocument()
    const encode = vi.fn(async () => new Blob(['x']))
    const result = await renderStripExport(plan.window, plan.steps, T, okDecode(), encode, {}, { rotateToPortrait: true })
    expect(result.width).toBe(step.height)
    expect(result.height).toBe(step.width)
    expect(result.width).toBeLessThan(result.height)
    const out = (encode.mock.calls[0] as unknown as [HTMLCanvasElement])[0]
    expect(out).not.toBe(canvases[0])
    expect(out.width).toBe(step.height)
    expect(out.height).toBe(step.width)
    // 原画布（最终一档的成品画布）已置零释放
    expect(canvases[0].width).toBe(0)
    expect(canvases[0].height).toBe(0)
    // 旋转画布上是逆时针 90°：translate(0, source.width) + rotate(-π/2) → 最后画源画布
    const rotCalls = (out as unknown as { ctx: ReturnType<typeof makeCtx> }).ctx.calls
    expect(rotCalls.some((c) => c.op === 'translate' && c.args[0] === 0 && c.args[1] === step.width)).toBe(true)
    const rot = rotCalls.find((c) => c.op === 'rotate')
    expect(rot).toBeDefined()
    expect(rot!.args[0]).toBeCloseTo(-Math.PI / 2, 12)
    expect(rotCalls.some((c) => c.op === 'drawImage' && c.args[0] === canvases[0])).toBe(true)
  })

  it('旋转失败（新建旋转画布拿不到 2D 上下文）按该档失败并自动换下一档', async () => {
    const items = makeItems(MIN_STRIP_PHOTOS)
    const settings = { ...DEFAULT_STRIP_SETTINGS, retainPct: 14, loop: false }
    const plan = cropExportPlan(items, 1, settings, T)
    expect(plan.steps.length).toBeGreaterThan(1)
    const step0 = plan.steps[0]
    const step1 = plan.steps[1]
    stubDocument({ failWidth: step0.height, failHeight: step0.width })
    const encode = vi.fn(async () => new Blob(['x']))
    const attempts: number[] = []
    const result = await renderStripExport(
      plan.window,
      plan.steps,
      T,
      okDecode(),
      encode,
      { onAttempt: (attempt) => attempts.push(attempt) },
      { rotateToPortrait: true },
    )
    expect(attempts).toEqual([0, 1])
    expect(result.attempt).toBe(1)
    expect(result.width).toBe(step1.height)
    expect(result.height).toBe(step1.width)
    expect(encode).toHaveBeenCalledTimes(1)
  })

  it('不旋转选项（拼接长图 / 横视图）：输出保持原宽高，不建旋转画布', async () => {
    const items = makeItems(MIN_STRIP_PHOTOS)
    const plan = cropExportPlan(items, 1, { ...DEFAULT_STRIP_SETTINGS, retainPct: 14, loop: false }, T)
    const step = plan.steps[0]
    const canvases = stubDocument()
    const encode = vi.fn(async () => new Blob(['x']))
    const result = await renderStripExport(plan.window, plan.steps, T, okDecode(), encode)
    expect(result.width).toBe(step.width)
    expect(result.height).toBe(step.height)
    expect(result.width).toBeGreaterThan(result.height)
    // 编码的就是第一个成品画布（没有新建旋转画布）
    expect((encode.mock.calls[0] as unknown as [HTMLCanvasElement])[0]).toBe(canvases[0])
  })
})
