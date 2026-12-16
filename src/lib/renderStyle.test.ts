import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILM_135, FILM_135_NORMAL, XPAN_NORMAL } from '../templates/presets'
import { imageRect, withPerfSettings, withStyleSettings } from '../templates/geometry'
import type { StyleSettings } from '../templates/types'
import { DEFAULT_STYLE_SETTINGS, EDGE_SIMULATION_STYLE } from './filmStyle'
import { clearFrameEdgeMasks } from './frameEdge'
import {
  applyStyleToCanvasRect,
  renderFramed,
  renderFramedAsync,
  renderPreview,
  roundedRectPath,
} from './render'

vi.mock('./cameraFrame', () => ({
  drawCameraFrame: vi.fn(),
  loadCameraImage: vi.fn(),
  preloadCameraImages: vi.fn(),
}))

interface Call {
  op: string
  args: unknown[]
}

function makeCtx() {
  const calls: Call[] = []
  const ctx = {
    calls,
    fillStyle: '',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingQuality: '',
    fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args }),
    drawImage: (...args: unknown[]) => calls.push({ op: 'drawImage', args }),
    fillText: (...args: unknown[]) => calls.push({ op: 'fillText', args }),
    save: () => calls.push({ op: 'save', args: [] }),
    restore: () => calls.push({ op: 'restore', args: [] }),
    translate: (...args: unknown[]) => calls.push({ op: 'translate', args }),
    rotate: (...args: unknown[]) => calls.push({ op: 'rotate', args }),
    beginPath: () => calls.push({ op: 'beginPath', args: [] }),
    closePath: () => calls.push({ op: 'closePath', args: [] }),
    moveTo: (...args: unknown[]) => calls.push({ op: 'moveTo', args }),
    lineTo: (...args: unknown[]) => calls.push({ op: 'lineTo', args }),
    quadraticCurveTo: (...args: unknown[]) => calls.push({ op: 'quadraticCurveTo', args }),
    arc: (...args: unknown[]) => calls.push({ op: 'arc', args }),
    arcTo: (...args: unknown[]) => calls.push({ op: 'arcTo', args }),
    rect: (...args: unknown[]) => calls.push({ op: 'rect', args }),
    clip: () => calls.push({ op: 'clip', args: [] }),
    fill: () => calls.push({ op: 'fill', args: [] }),
    getImageData: (...args: unknown[]) => {
      calls.push({ op: 'getImageData', args })
      const w = Number(args[2]) || 0
      const h = Number(args[3]) || 0
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
    },
    putImageData: (...args: unknown[]) => calls.push({ op: 'putImageData', args }),
  }
  return ctx
}

type MockCanvas = {
  width: number
  height: number
  ctx: ReturnType<typeof makeCtx>
  contextOptions: unknown
  contextCalls: number
}

function stubDocument(): MockCanvas[] {
  const canvases: MockCanvas[] = []
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      const ctx = makeCtx()
      const canvas: MockCanvas & { getContext: (kind: string, options?: unknown) => unknown } = {
        width: 0,
        height: 0,
        ctx,
        contextOptions: undefined,
        contextCalls: 0,
        getContext(kind: string, options?: unknown) {
          if (kind !== '2d') return null
          canvas.contextCalls += 1
          canvas.contextOptions = options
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
  clearFrameEdgeMasks()
  vi.unstubAllGlobals()
})

const src = {} as CanvasImageSource
const STYLE: StyleSettings = {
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

describe('renderFramed 风格化接入点', () => {
  it('全齿孔：全关不读像素；开启时 getImageData / putImageData 夹在照片 drawImage 与齿孔 drawImage 之间，区域为整幅', () => {
    const off = stubDocument()
    renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, FILM_135, { scale: 1 })
    expect(off[0].ctx.calls.some((c) => c.op === 'getImageData' || c.op === 'putImageData')).toBe(false)
    expect(off[0].contextOptions).toBeUndefined()

    vi.unstubAllGlobals()
    const on = stubDocument()
    const t = withStyleSettings(FILM_135, STYLE, 5)
    const out = renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, t, { scale: 0.1 })
    const calls = on[0].ctx.calls
    const photoIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === src)
    const getIndex = calls.findIndex((c) => c.op === 'getImageData')
    const putIndex = calls.findIndex((c) => c.op === 'putImageData')
    const holeIndex = calls.findIndex((c, i) => i > putIndex && c.op === 'drawImage')
    expect(photoIndex).toBeGreaterThanOrEqual(0)
    expect(getIndex).toBeGreaterThan(photoIndex)
    expect(putIndex).toBeGreaterThan(getIndex)
    expect(holeIndex).toBeGreaterThan(putIndex)
    expect(calls[getIndex].args).toEqual([0, 0, out.width, out.height])
    expect(calls[putIndex].args.slice(1)).toEqual([0, 0])
    expect(on[0].contextOptions).toEqual({ willReadFrequently: true })
  })

  it('黑边：只在成像区整数矩形上处理；四角圆弧外的像素在写回前还原（不处理）', () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135_NORMAL, STYLE, 9)
    const crop = { x: 0, y: 0, width: 3600, height: 2400 }
    const out = renderFramed(src, crop, t, { scale: 0.1 })
    const calls = canvases[0].ctx.calls
    const getIndex = calls.findIndex((c) => c.op === 'getImageData')
    expect(getIndex).toBeGreaterThanOrEqual(0)
    const expected = imageRect(t, out.width, out.height)
    const rect = calls[getIndex].args
    expect(rect[0]).toBe(Math.round(expected.x))
    expect(rect[1]).toBe(Math.round(expected.y))
    expect(rect[2]).toBe(Math.round(expected.x + expected.width) - Math.round(expected.x))
    expect(rect[3]).toBe(Math.round(expected.y + expected.height) - Math.round(expected.y))
    const putIndex = calls.findIndex((c) => c.op === 'putImageData')
    expect(putIndex).toBeGreaterThan(getIndex)
    // 黑边分支：getImageData 之前先有照片 drawImage，之后才有齿孔 drawImage
    const photoIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(photoIndex).toBeLessThan(getIndex)
    expect(calls.findIndex((c, i) => i > putIndex && c.op === 'drawImage')).toBeGreaterThan(putIndex)
  })

  it('样式2 的齿孔 sprite 走圆角矩形路径（arcTo），孔色 / 阴影与样式1一致（#ffffff）', () => {
    const t = withPerfSettings(FILM_135, { style: 2 })
    const canvases = stubDocument()
    renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, t, { scale: 1 })
    const sprite = canvases.find((c) => c !== canvases[0])!
    expect(sprite).toBeDefined()
    const calls = sprite.ctx.calls
    expect(calls.some((c) => c.op === 'arcTo')).toBe(true)
    expect(calls.some((c) => c.op === 'arc')).toBe(false)
    expect(sprite.ctx.fillStyle).toBe('#ffffff')
    expect(sprite.ctx.shadowColor).toBe('#ffffff')
  })

  it('样式1 的 sprite 仍走原弧边路径（arc / quadraticCurveTo），纯白孔色', () => {
    const canvases = stubDocument()
    renderFramed(src, { x: 0, y: 0, width: 3600, height: 2400 }, FILM_135, { scale: 1 })
    const sprite = canvases.find((c) => c !== canvases[0])!
    const calls = sprite.ctx.calls
    expect(calls.some((c) => c.op === 'arc' || c.op === 'quadraticCurveTo')).toBe(true)
    expect(calls.some((c) => c.op === 'arcTo')).toBe(false)
    expect(sprite.ctx.fillStyle).toBe('#ffffff')
  })

  it('黑边模板默认样式2：不传设置物化后 sprite 走圆角矩形路径；显式样式1 回到原弧边路径', () => {
    for (const base of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const crop = { x: 0, y: 0, width: base.imageArea!.w * 100, height: base.imageArea!.h * 100 }
      const rounded = stubDocument()
      renderFramed(src, crop, withPerfSettings(base), { scale: 0.2 })
      const roundedSprite = rounded.find((c) => c !== rounded[0])!
      expect(roundedSprite.ctx.calls.some((c) => c.op === 'arcTo')).toBe(true)
      expect(roundedSprite.ctx.calls.some((c) => c.op === 'arc')).toBe(false)
      expect(roundedSprite.ctx.fillStyle).toBe('#ffffff')
      expect(roundedSprite.ctx.shadowColor).toBe('#ffffff')

      vi.unstubAllGlobals()
      const arc = stubDocument()
      renderFramed(src, crop, withPerfSettings(base, { style: 1 }), { scale: 0.2 })
      const arcSprite = arc.find((c) => c !== arc[0])!
      expect(arcSprite.ctx.calls.some((c) => c.op === 'arc' || c.op === 'quadraticCurveTo')).toBe(true)
      expect(arcSprite.ctx.calls.some((c) => c.op === 'arcTo')).toBe(false)
    }
  })

  it('renderFramedAsync：风格化开启时与同步同序（分条处理写回后再画齿孔）', async () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135, STYLE, 5)
    const out = await renderFramedAsync(src, { x: 0, y: 0, width: 3600, height: 2400 }, t, { scale: 0.1 })
    expect(out.width).toBe(360)
    const calls = canvases[0].ctx.calls
    const getIndex = calls.findIndex((c) => c.op === 'getImageData')
    const putIndex = calls.findIndex((c) => c.op === 'putImageData')
    expect(getIndex).toBeGreaterThan(0)
    expect(putIndex).toBeGreaterThan(getIndex)
    expect(calls.findIndex((c, i) => i > putIndex && c.op === 'drawImage')).toBeGreaterThan(putIndex)
  })
})

describe('roundedRectPath', () => {
  it('调用 arcTo 四次（四角圆角），半径钳制到短边一半', () => {
    const calls: string[] = []
    const ctx = {
      moveTo: () => calls.push('moveTo'),
      arcTo: (...args: unknown[]) => calls.push(`arcTo:${args[4]}`),
      closePath: () => calls.push('closePath'),
    } as unknown as CanvasRenderingContext2D
    roundedRectPath(ctx, 0, 0, 10, 4, 99)
    expect(calls).toEqual(['moveTo', 'arcTo:2', 'arcTo:2', 'arcTo:2', 'arcTo:2', 'closePath'])
  })
})

describe('renderPreview 与风格化', () => {
  it('预览（长边 ≤ 1200）与导出用同一套风格化算法；全关时不读像素', () => {
    const canvases = stubDocument()
    renderPreview(src, { x: 0, y: 0, width: 3600, height: 2400 }, FILM_135, 1200)
    expect(canvases[0].ctx.calls.some((c) => c.op === 'getImageData')).toBe(false)

    vi.unstubAllGlobals()
    const canvases2 = stubDocument()
    renderPreview(src, { x: 0, y: 0, width: 3600, height: 2400 }, withStyleSettings(FILM_135, STYLE, 5), 300)
    expect(canvases2[0].ctx.calls.some((c) => c.op === 'getImageData')).toBe(true)
  })
})

describe('applyStyleToCanvasRect：圆角外像素跳过不处理', () => {
  it('四角圆弧外逐字节还原，圆内像素被风格化', () => {
    const w = 40
    const h = 40
    const base = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      base[i * 4] = 128
      base[i * 4 + 1] = 128
      base[i * 4 + 2] = 128
      base[i * 4 + 3] = 255
    }
    let written: Uint8ClampedArray | null = null
    const ctx = {
      getImageData: () => ({ data: new Uint8ClampedArray(base), width: w, height: h }),
      putImageData: (img: { data: Uint8ClampedArray }) => {
        written = img.data
      },
    } as unknown as CanvasRenderingContext2D
    applyStyleToCanvasRect(
      ctx,
      { x: 0, y: 0, width: w, height: h },
      { ...STYLE, hdf: false, halation: false, grain: true },
      1,
      8,
    )
    expect(written).not.toBeNull()
    const out = written as unknown as Uint8ClampedArray
    // (0,0) 距圆心 (8,8) 约 10.6 > 8：保持原值；圆心附近应被颗粒改写
    expect(out[0]).toBe(128)
    expect(out[1]).toBe(128)
    expect(out[2]).toBe(128)
    expect(out[3]).toBe(255)
    let changedInside = 0
    for (let y = 8; y < h - 8; y++) {
      for (let x = 8; x < w - 8; x++) {
        if (out[(y * w + x) * 4] !== 128) changedInside += 1
      }
    }
    expect(changedInside).toBeGreaterThan(0)
  })
})

describe('黑边模板胶片边缘仿真接入', () => {
  const crop = { x: 0, y: 0, width: 3600, height: 2400 }

  it('135 黑边开启边缘仿真：照片画到出血矩形，随后贴边缘遮罩与齿孔；不读像素、不带 willReadFrequently', () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135_NORMAL, EDGE_SIMULATION_STYLE, 11)
    const out = renderFramed(src, crop, t, { scale: 0.2 })
    const main = canvases[0]
    const calls = main.ctx.calls
    const nominal = imageRect(t, out.width, out.height)
    const photoIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === src)
    expect(photoIndex).toBeGreaterThanOrEqual(0)
    const photo = calls[photoIndex].args
    expect(Number(photo[5])).toBeLessThan(nominal.x)
    expect(Number(photo[6])).toBeLessThan(nominal.y)
    expect(Number(photo[7])).toBeGreaterThan(nominal.width)
    expect(Number(photo[8])).toBeGreaterThan(nominal.height)

    const maskCanvas = canvases.find(
      (c) => c !== main && c.ctx.calls.some((x) => x.op === 'fillRect') && c.ctx.calls.some((x) => x.op === 'fill'),
    )
    expect(maskCanvas).toBeDefined()
    const maskIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === maskCanvas)
    expect(maskIndex).toBeGreaterThan(photoIndex)
    const holeSpriteIndex = calls.findIndex(
      (c, i) => i > maskIndex && c.op === 'drawImage' && c.args[0] !== maskCanvas && c.args[0] !== src,
    )
    expect(holeSpriteIndex).toBeGreaterThan(maskIndex)
    expect(canvases.every((c) => !c.ctx.calls.some((call) => call.op === 'getImageData'))).toBe(true)
    expect(main.contextOptions).toBeUndefined()
  })

  it('关闭边缘仿真回到原有圆角硬边路径：不创建遮罩画布，照片直接落名义成像区', () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135_NORMAL, DEFAULT_STYLE_SETTINGS, 11)
    expect(t).toBe(FILM_135_NORMAL)
    const out = renderFramed(src, crop, t, { scale: 0.2 })
    const nominal = imageRect(t, out.width, out.height)
    const photo = canvases[0].ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === src)!
    expect(photo.args[5]).toBeCloseTo(nominal.x, 6)
    expect(photo.args[6]).toBeCloseTo(nominal.y, 6)
    expect(photo.args[7]).toBeCloseTo(nominal.width, 6)
    expect(photo.args[8]).toBeCloseTo(nominal.height, 6)
    expect(canvases.length).toBe(2) // 成品画布 + 齿孔 sprite，无边缘遮罩
  })

  it('边缘仿真与颜色风格化同开：先对出血矩形读写像素，再贴边缘遮罩', () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135_NORMAL, { ...EDGE_SIMULATION_STYLE, grain: true, grainStrength: 20 }, 3)
    const out = renderFramed(src, crop, t, { scale: 0.2 })
    const calls = canvases[0].ctx.calls
    const nominal = imageRect(t, out.width, out.height)
    const getIndex = calls.findIndex((c) => c.op === 'getImageData')
    const putIndex = calls.findIndex((c) => c.op === 'putImageData')
    const maskCanvas = canvases.find(
      (c) => c !== canvases[0] && c.ctx.calls.some((x) => x.op === 'fillRect') && c.ctx.calls.some((x) => x.op === 'fill'),
    )
    const maskIndex = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === maskCanvas)
    expect(getIndex).toBeGreaterThanOrEqual(0)
    expect(putIndex).toBeGreaterThan(getIndex)
    expect(maskIndex).toBeGreaterThan(putIndex)
    expect(Number(calls[getIndex].args[2])).toBeGreaterThan(nominal.width)
    expect(canvases[0].contextOptions).toEqual({ willReadFrequently: true })
  })

  it('全孔模板即使带 edgeSimulation 也不走边缘遮罩', () => {
    const canvases = stubDocument()
    const t = withStyleSettings(FILM_135, EDGE_SIMULATION_STYLE, 3)
    expect(t).toBe(FILM_135)
    renderFramed(src, crop, t, { scale: 0.2 })
    expect(canvases.length).toBe(2)
  })
})
