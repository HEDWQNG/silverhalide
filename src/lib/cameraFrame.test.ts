import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CameraSettings, FilmTemplate, Orientation, Rect } from '../templates/types'
import { CAMERA_MODELS, CAMERA_STYLE_DEFAULTS, DEFAULT_CAMERA_ID, NIKON_ZF } from '../templates/cameras'
import { CAMERA_FRAME } from '../templates/presets'
import { cameraLayout, orientTemplate, withCameraSettings } from '../templates/geometry'
import { gaussianPlan, motionBlurPlan } from './boxBlur'
import { CAMERA_BG_DIM, CAMERA_NAME_FONT, CAMERA_PARAM_FONT, drawCameraFrame, loadCameraImage } from './cameraFrame'

/** 调用时的画布状态快照（fillStyle / font / 文字对齐 / 阴影 / 平滑质量） */
interface CallState {
  fillStyle: string
  font: string
  textAlign: string
  textBaseline: string
  shadowColor: string
  shadowBlur: number
  imageSmoothingQuality: string
}

interface Call {
  op: string
  args: unknown[]
  state: CallState
}

/** 从 font 简写里取字号（px） */
function fontSizeOf(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font)
  return m ? Number(m[1]) : 0
}

/**
 * 记录调用的 Canvas 2D mock：不做真实光栅化。
 * measureText 按「字符数 × 字号 × charWidth」估算宽度（charWidth 可改写以触发缩字）；
 * getImageData 返回全零 ImageData（盒式模糊对纯色是恒等，不影响调用顺序断言）。
 */
function makeCtx() {
  const calls: Call[] = []
  const snap = (): CallState => ({
    fillStyle: ctx.fillStyle,
    font: ctx.font,
    textAlign: ctx.textAlign,
    textBaseline: ctx.textBaseline,
    shadowColor: ctx.shadowColor,
    shadowBlur: ctx.shadowBlur,
    imageSmoothingQuality: ctx.imageSmoothingQuality,
  })
  const rec = (op: string, args: unknown[] = []): void => {
    calls.push({ op, args, state: snap() })
  }
  const ctx = {
    calls,
    fillStyle: '',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'top',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingQuality: '',
    charWidth: 0.5,
    measureText: (text: string) => {
      rec('measureText', [text])
      return { width: text.length * fontSizeOf(ctx.font) * ctx.charWidth }
    },
    getImageData: (x: number, y: number, w: number, h: number) => {
      rec('getImageData', [x, y, w, h])
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
    },
    putImageData: (...a: unknown[]) => rec('putImageData', a),
    fillRect: (...a: number[]) => rec('fillRect', a),
    drawImage: (...a: unknown[]) => rec('drawImage', a),
    fillText: (...a: unknown[]) => rec('fillText', a),
    save: () => rec('save'),
    restore: () => rec('restore'),
    translate: (...a: number[]) => rec('translate', a),
    rotate: (...a: number[]) => rec('rotate', a),
  }
  return ctx
}

type MockCtx = ReturnType<typeof makeCtx>
type MockCanvas = { width: number; height: number; ctx: MockCtx; getContext: (kind: string) => unknown }

/** mock 上下文按真实 2D 上下文传给被测函数（只记录调用，不实现完整接口） */
const asCtx = (c: MockCtx): CanvasRenderingContext2D => c as unknown as CanvasRenderingContext2D

/** 接管 document.createElement('canvas')：按创建顺序登记离屏画布 */
function stubDocument(): MockCanvas[] {
  const canvases: MockCanvas[] = []
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      const ctx = makeCtx()
      const canvas: MockCanvas = {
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

/** 用可控的 Image 替身接管全局：设置 src 后在微任务里触发 onload */
function stubImage(): { src: string }[] {
  const created: { src: string }[] = []
  class FakeImage {
    private _src = ''
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor() {
      created.push(this)
    }
    get src(): string {
      return this._src
    }
    set src(v: string) {
      this._src = v
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', FakeImage)
  return created
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 相机相框模板：三台机型默认样式 + 明显的占位文案（不与真实机型混淆），按需覆盖 */
function makeTemplate(orientation: Orientation, patch: Partial<CameraSettings> = {}): FilmTemplate {
  return withCameraSettings(orientTemplate(CAMERA_FRAME, orientation), {
    cameraId: DEFAULT_CAMERA_ID,
    ...CAMERA_STYLE_DEFAULTS,
    name: 'DEMO CAM-X1',
    focal: '56 mm',
    aperture: 'f/2.2',
    shutter: '1/900 s',
    iso: 'ISO 320',
    ...patch,
  })
}

const src = {} as CanvasImageSource
const cam = {} as CanvasImageSource
/** 竖图源（3:4，与预览长边 1200 时的区块 600×800 同比例，cover 即整个裁剪区） */
const crop: Rect = { x: 0, y: 0, width: 4140, height: 5520 }
const W = 1200
const H = 800

/** 主画布上把 image 以 9 参形式绘到矩形 rect 左上角的那次 drawImage 的下标（source 会被绘两次） */
function drawIndex(calls: Call[], image: unknown, rect: Rect): number {
  return calls.findIndex(
    (c) => c.op === 'drawImage' && c.args[0] === image && c.args[5] === rect.x && c.args[6] === rect.y,
  )
}

/** image 在主画布上的首次 drawImage（相机素材只绘一次） */
function firstDraw(calls: Call[], image: unknown): number {
  return calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === image)
}

/** 满足条件的最后一次调用下标（原图区块与屏幕照片都用 source 绘制，屏幕照片是最后一次） */
function lastIndexWhere(calls: Call[], match: (call: Call) => boolean): number {
  for (let i = calls.length - 1; i >= 0; i--) if (match(calls[i])) return i
  return -1
}

describe('drawCameraFrame 绘制流程', () => {
  it('绘制顺序：原图 → 模糊背景 → 压暗 → 屏幕黑底 → 屏幕照片 → 相机素材 → 两行文字', () => {
    stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait')
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const calls = ctx.calls
    const origIdx = drawIndex(calls, src, L.original!)
    const bgIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] !== src && c.args[0] !== cam)
    const dimIdx = calls.findIndex((c) => c.op === 'fillRect' && c.state.fillStyle === `rgba(0, 0, 0, ${CAMERA_BG_DIM})`)
    const blackIdx = calls.findIndex((c) => c.op === 'fillRect' && c.state.fillStyle === '#000')
    const photoIdx = drawIndex(calls, src, L.photo)
    const camIdx = firstDraw(calls, cam)
    const textIdx = calls.map((c, i) => (c.op === 'fillText' ? i : -1)).filter((i) => i >= 0)
    expect([origIdx, bgIdx, dimIdx, blackIdx, photoIdx, camIdx].every((i) => i >= 0)).toBe(true)
    expect(origIdx).toBeLessThan(bgIdx)
    expect(bgIdx).toBeLessThan(dimIdx)
    expect(dimIdx).toBeLessThan(blackIdx)
    expect(blackIdx).toBeLessThan(photoIdx)
    expect(photoIdx).toBeLessThan(camIdx)
    expect(camIdx).toBeLessThan(textIdx[0])
    expect(textIdx).toHaveLength(2)
    // 原图区块占左半，裁剪区原样绘入；背景铺满右半区块；压暗覆盖整个区块
    expect(calls[origIdx].args.slice(1)).toEqual([0, 0, 4140, 5520, 0, 0, 600, 800])
    expect(calls[bgIdx].args.slice(5)).toEqual([600, 0, 600, 800])
    expect(calls[dimIdx].args).toEqual([600, 0, 600, 800])
    expect(calls[blackIdx].args).toEqual([L.screen.x, L.screen.y, L.screen.width, L.screen.height])
    expect(calls[photoIdx].args.slice(5)).toEqual([L.photo.x, L.photo.y, L.photo.width, L.photo.height])
  })

  it('不模糊（blur = 0）：背景由裁剪区一次 drawImage 直接铺满，不建离屏画布、无 getImageData', () => {
    const canvases = stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait', { blur: 0 })
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    expect(canvases).toHaveLength(0)
    expect(ctx.calls.some((c) => c.op === 'getImageData' || c.op === 'putImageData')).toBe(false)
    const bg = ctx.calls.filter((c) => c.op === 'drawImage' && c.args[5] === 600 && c.args[6] === 0)
    expect(bg).toHaveLength(1)
    expect(bg[0].args.slice(1)).toEqual([0, 0, 4140, 5520, 600, 0, 600, 800])
  })

  it('裁剪区比例与区块不同时，背景按 cover 居中取源区（裁掉溢出部分）', () => {
    stubDocument()
    const ctx = makeCtx()
    const square: Rect = { x: 0, y: 0, width: 4000, height: 4000 }
    drawCameraFrame(asCtx(ctx), W, H, src, square, makeTemplate('portrait', { blur: 0 }), cam)
    // 区块 600×800 竖长：scale = 800/4000 → 取 3000×4000，左右各裁 500
    const bg = ctx.calls.find((c) => c.op === 'drawImage' && c.args[5] === 600 && c.args[6] === 0)!
    expect(bg.args.slice(1)).toEqual([500, 0, 3000, 4000, 600, 0, 600, 800])
  })

  it('模糊时：逐级减半降到 motionBlurPlan 给定的工作画布，再沿排列轴盒式模糊后放大铺回区块', () => {
    const canvases = stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait')
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    const plan = motionBlurPlan(600, 800, L.blur.length)!
    // 默认 50% × 0.6 × 区块宽 600 = 拖影 180 → factor 11.25 → 工作画布 53×400
    expect(L.blur.length).toBeCloseTo(180, 6)
    expect(plan).toEqual({ axisSize: 53, crossSize: 400, k: 16 })
    // 链条：每级只减半「再减半仍不低于目标」的轴，最后一步画到目标尺寸
    expect(canvases.map((c) => [c.width, c.height])).toEqual([
      [2070, 2760],
      [1035, 1380],
      [518, 690],
      [259, 690],
      [130, 690],
      [65, 690],
      [53, 400],
    ])
    const work = canvases[canvases.length - 1]
    expect(work.ctx.calls.map((c) => c.op)).toEqual(['drawImage', 'getImageData', 'putImageData'])
    expect(work.ctx.calls[1].args).toEqual([0, 0, 53, 400])
    // 第一级直接从 source 画（裁剪区 → 2070×2760），其后每级从上一级画布画
    expect(canvases[0].ctx.calls[0].args).toEqual([src, 0, 0, 4140, 5520, 0, 0, 2070, 2760])
    expect(canvases[1].ctx.calls[0].args[0]).toBe(canvases[0])
    // 每级都开高质量平滑（双线性的盒式平均）
    for (const c of canvases) expect(c.ctx.calls[0].state.imageSmoothingQuality).toBe('high')
    // 放大铺回区块
    const bg = ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === work)!
    expect(bg.args.slice(1)).toEqual([0, 0, 53, 400, 600, 0, 600, 800])
    expect(bg.state.imageSmoothingQuality).toBe('high')
  })

  it('横向布局（上下分栏）：拖影沿 y 轴，工作画布尺寸轴互换，背景铺满下方区块', () => {
    const canvases = stubDocument()
    const ctx = makeCtx()
    const landscapeCrop: Rect = { x: 0, y: 0, width: 4800, height: 1600 }
    const t = makeTemplate('landscape')
    const L = cameraLayout(t, W, H, landscapeCrop.width / landscapeCrop.height)
    expect(L.blur.axis).toBe('y')
    expect(L.panel).toEqual({ x: 0, y: 400, width: 1200, height: 400 })
    drawCameraFrame(asCtx(ctx), W, H, src, landscapeCrop, t, cam)
    const work = canvases[canvases.length - 1]
    // 拖影长度按区块沿排列轴的边（高 400）算：0.5 × 0.6 × 400 = 120
    expect(L.blur.length).toBeCloseTo(120, 6)
    const plan = motionBlurPlan(400, 1200, L.blur.length)!
    expect(plan).toEqual({ axisSize: 53, crossSize: 600, k: 16 })
    expect([work.width, work.height]).toEqual([600, 53])
    const bg = ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === work)!
    expect(bg.args.slice(1)).toEqual([0, 0, 600, 53, 0, 400, 1200, 400])
  })

  it('竖向布局：相机素材绕中心逆时针旋转 90° 绘制，宽高互换', () => {
    stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait')
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const camIdx = firstDraw(ctx.calls, cam)
    expect(camIdx).toBeGreaterThan(0)
    const camArgs = ctx.calls[camIdx].args
    // 素材横图旋转后占 camera 矩形：绘制宽 = camera.height、高 = camera.width，居中于原点
    expect(camArgs.slice(1)).toEqual([-L.camera.height / 2, -L.camera.width / 2, L.camera.height, L.camera.width])
    const before = ctx.calls.slice(camIdx - 3, camIdx)
    expect(before[0].op).toBe('save')
    expect(before[1]).toMatchObject({ op: 'translate', args: [L.camera.x + L.camera.width / 2, L.camera.y + L.camera.height / 2] })
    expect(before[2]).toMatchObject({ op: 'rotate', args: [-Math.PI / 2] })
    expect(ctx.calls[camIdx + 1].op).toBe('restore')
  })

  it('横向布局：相机素材直接绘入 camera 矩形，无 translate / rotate', () => {
    stubDocument()
    const ctx = makeCtx()
    const landscapeCrop: Rect = { x: 0, y: 0, width: 4800, height: 1600 }
    const t = makeTemplate('landscape')
    const L = cameraLayout(t, W, H, landscapeCrop.width / landscapeCrop.height)
    drawCameraFrame(asCtx(ctx), W, H, src, landscapeCrop, t, cam)
    const camIdx = firstDraw(ctx.calls, cam)
    expect(camIdx).toBeGreaterThan(0)
    expect(ctx.calls[camIdx].args.slice(1)).toEqual([L.camera.x, L.camera.y, L.camera.width, L.camera.height])
    expect(ctx.calls.some((c) => c.op === 'rotate' || c.op === 'translate')).toBe(false)
  })

  it('关闭原图区块：没有原图区块的绘制，相机区块铺满整张画布', () => {
    stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait', { showOriginal: false })
    const L = cameraLayout(t, 600, H, crop.width / crop.height)
    drawCameraFrame(asCtx(ctx), 600, H, src, crop, t, cam)
    expect(L.original).toBeNull()
    expect(ctx.calls.filter((c) => c.op === 'drawImage' && c.args[0] === src)).toHaveLength(1) // 只剩屏幕照片
    const dim = ctx.calls.find((c) => c.op === 'fillRect' && c.state.fillStyle.startsWith('rgba(0, 0, 0'))!
    expect(dim.args).toEqual([0, 0, 600, 800])
  })

  it('文字：两行白色居中、alphabetic 基线，相机名 700 无衬线、参数行 500 等宽，带淡阴影', () => {
    stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait')
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const texts = ctx.calls.filter((c) => c.op === 'fillText')
    expect(texts.map((c) => c.args[0])).toEqual(['DEMO CAM-X1', '56 mm · f/2.2 · 1/900 s · ISO 320'])
    const [name, params] = texts
    expect(name.args.slice(1)).toEqual([L.name!.x, L.name!.baseline])
    expect(params.args.slice(1)).toEqual([L.params!.x, L.params!.baseline])
    expect(L.name!.x).toBe(900) // 区块（600..1200）中线
    for (const c of texts) {
      expect(c.state.fillStyle).toBe('#fff')
      expect(c.state.textAlign).toBe('center')
      expect(c.state.textBaseline).toBe('alphabetic')
      expect(c.state.shadowColor).toBe('rgba(0, 0, 0, 0.35)')
    }
    expect(name.state.font).toBe(`700 ${L.name!.size}px ${CAMERA_NAME_FONT}`)
    expect(params.state.font).toBe(`500 ${L.params!.size}px ${CAMERA_PARAM_FONT}`)
    expect(name.state.shadowBlur).toBeCloseTo(0.25 * L.name!.size, 9)
    expect(params.state.shadowBlur).toBeCloseTo(0.25 * L.params!.size, 9)
    // 相机旋转与每行文字各自 save/restore 成对：阴影与变换状态不泄漏到后续绘制
    expect(ctx.calls.filter((c) => c.op === 'save' || c.op === 'restore').map((c) => c.op)).toEqual([
      'save',
      'restore',
      'save',
      'restore',
      'save',
      'restore',
    ])
  })

  it('隐藏的文字行没有对应的 fillText；四项参数全空时参数行不画', () => {
    stubDocument()
    const ctx = makeCtx()
    drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait', { showName: false }), cam)
    expect(ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])).toEqual(['56 mm · f/2.2 · 1/900 s · ISO 320'])
    const ctx2 = makeCtx()
    drawCameraFrame(
      asCtx(ctx2),
      W,
      H,
      src,
      crop,
      makeTemplate('portrait', { showFocal: false, showAperture: false, showShutter: false, showIso: false }),
      cam,
    )
    expect(ctx2.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])).toEqual(['DEMO CAM-X1'])
    const ctx3 = makeCtx()
    drawCameraFrame(asCtx(ctx3), W, H, src, crop, makeTemplate('portrait', { focal: '', aperture: '', shutter: '', iso: '' }), cam)
    expect(ctx3.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])).toEqual(['DEMO CAM-X1'])
  })

  it('四项拍摄参数各自独立显隐：只关光圈时参数行仍显示其余三项', () => {
    stubDocument()
    const ctx = makeCtx()
    drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait', { showAperture: false }), cam)
    const texts = ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])
    expect(texts).toEqual(['DEMO CAM-X1', '56 mm · 1/900 s · ISO 320'])
  })

  it('参数有空项时只按剩余项拼接分隔符（留空项不留下孤立的「·」）', () => {
    stubDocument()
    const ctx = makeCtx()
    drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait', { aperture: '', iso: '' }), cam)
    expect(ctx.calls.filter((c) => c.op === 'fillText').map((c) => c.args[0])).toEqual([
      'DEMO CAM-X1',
      '56 mm · 1/900 s',
    ])
    const ctx2 = makeCtx()
    drawCameraFrame(asCtx(ctx2), W, H, src, crop, makeTemplate('portrait', { focal: '  ', shutter: ' 2 s ' }), cam)
    expect(ctx2.calls.filter((c) => c.op === 'fillText')[1].args[0]).toBe('f/2.2 · 2 s · ISO 320')
  })

  it('文字实测宽度超过区块宽的 90% 时按比例缩小字号并重设 font；基线位置不变', () => {
    stubDocument()
    const ctx = makeCtx()
    ctx.charWidth = 1 // 每字符按 1 字号宽估算，让长名字必然超宽
    const longName = 'DEMO CAM-X1 with XF 23mm F1.4 R LM WR lens'
    const t = makeTemplate('portrait', { name: longName })
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const name = ctx.calls.find((c) => c.op === 'fillText')!
    const size = L.name!.size
    const measured = longName.length * size
    const shrunk = (size * 0.9 * 600) / measured
    expect(measured).toBeGreaterThan(0.9 * 600)
    expect(fontSizeOf(name.state.font)).toBeCloseTo(shrunk, 6)
    expect(name.state.font).toContain(CAMERA_NAME_FONT)
    expect(name.args[1]).toBe(L.name!.x)
    expect(name.args[2]).toBe(L.name!.baseline)
    expect(name.state.shadowBlur).toBeCloseTo(0.25 * shrunk, 6)
  })

  it('未知机型：loadCameraImage reject 中文错误，drawCameraFrame 同步抛中文错误', async () => {
    stubDocument()
    const ctx = makeCtx()
    expect(() => drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait', { cameraId: 'nope' }), cam)).toThrow(
      '未知相机机型',
    )
    await expect(loadCameraImage('nope')).rejects.toThrow('相机素材加载失败')
  })

  it('透明洞机型（X-E5）：先画屏幕照片、再盖素材，照片经洞露出', () => {
    stubDocument()
    const ctx = makeCtx()
    drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait'), cam)
    const calls = ctx.calls
    // 原图区块也用 source 绘制，屏幕照片是最后一次 source 绘制
    const photoIdx = lastIndexWhere(calls, (c) => c.op === 'drawImage' && c.args[0] === src)
    const camIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === cam)
    expect(photoIdx).toBeGreaterThan(0)
    expect(camIdx).toBeGreaterThan(photoIdx)
  })

  it('屏幕覆盖机型（Z f）：先画素材、再画屏幕黑底与照片，照片盖在液晶屏上', () => {
    stubDocument()
    const ctx = makeCtx()
    drawCameraFrame(asCtx(ctx), W, H, src, crop, makeTemplate('portrait', { cameraId: NIKON_ZF.id }), cam)
    const calls = ctx.calls
    const camIdx = calls.findIndex((c) => c.op === 'drawImage' && c.args[0] === cam)
    const photoIdx = lastIndexWhere(calls, (c) => c.op === 'drawImage' && c.args[0] === src)
    const screenFill = calls.findIndex((c, i) => i > camIdx && c.op === 'fillRect')
    expect(camIdx).toBeGreaterThan(0)
    expect(screenFill).toBeGreaterThan(camIdx)
    expect(photoIdx).toBeGreaterThan(screenFill)
  })

  it('高斯模糊：工作画布按 gaussianPlan 定尺寸（两轴都做可分离卷积，而不是单轴拖影）', () => {
    const canvases = stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait', { blurType: 'gaussian' })
    const L = cameraLayout(t, W, H, crop.width / crop.height)
    expect(L.blur.type).toBe('gaussian')
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const plan = gaussianPlan(600, 800, L.blur.length)!
    const work = canvases[canvases.length - 1]
    expect([work.width, work.height]).toEqual([plan.axisSize, plan.crossSize])
    expect(work.ctx.calls.map((c) => c.op)).toEqual(['drawImage', 'getImageData', 'putImageData'])
  })

  it('模糊类型为直线拖影时同样按 motionBlurPlan 出工作画布（两种类型的尺寸不同）', () => {
    const canvases = stubDocument()
    const ctx = makeCtx()
    const t = makeTemplate('portrait', { blurType: 'linear' })
    drawCameraFrame(asCtx(ctx), W, H, src, crop, t, cam)
    const work = canvases[canvases.length - 1]
    // 线性拖影按 16 个采样步缩轴向：工作画布沿拖影轴明显小于高斯的分辨率
    expect(work.width).toBeLessThan(100)
  })
})

describe('loadCameraImage / preloadCameraImages 素材加载', () => {
  /** 素材缓存是模块级的：每个用例取一份全新的 cameraFrame 模块实例，互不串扰（与用例执行顺序无关） */
  async function freshModule(): Promise<typeof import('./cameraFrame')> {
    vi.resetModules()
    return import('./cameraFrame')
  }

  it('加载失败抛中文错误，并清掉缓存条目以便下次重试', async () => {
    vi.stubGlobal('Image', undefined) // 没有 Image 构造器：首次加载必定失败
    const m = await freshModule()
    await expect(m.loadCameraImage('fujifilm-xe5')).rejects.toThrow('相机素材加载失败：FUJIFILM X-E5')
    const created = stubImage()
    const img = await m.loadCameraImage('fujifilm-xe5')
    expect(created).toHaveLength(1)
    expect(img).toBe(created[0])
    expect(created[0].src).toContain('Fujifilm%20XE5.png')
  })

  it('同一机型并发请求共享同一个 Promise，只构造一次 Image', async () => {
    const created = stubImage()
    const m = await freshModule()
    const a = m.loadCameraImage(NIKON_ZF.id)
    const b = m.loadCameraImage(NIKON_ZF.id)
    expect(b).toBe(a)
    const [imgA, imgB] = await Promise.all([a, b])
    expect(imgA).toBe(imgB)
    expect(created).toHaveLength(1)
  })

  it('每台登记的机型都配有素材：预载时逐台构造 Image，URL 互不相同', async () => {
    // 在 cameras.ts 新增机型却忘记在 cameraFrame.ts 登记素材时，这里会先于运行时的「加载失败」报错
    const created = stubImage()
    const m = await freshModule()
    await m.preloadCameraImages()
    expect(created).toHaveLength(CAMERA_MODELS.length)
    expect(new Set(created.map((i) => i.src)).size).toBe(CAMERA_MODELS.length)
    for (const file of ['Fujifilm%20XE5.png', 'Nikon%20Zf.png', 'Ricoh%20GR3.png']) {
      expect(created.some((i) => i.src.includes(file)), file).toBe(true)
    }
  })

  it('preloadCameraImages 预载全部机型，任一失败也不 reject', async () => {
    vi.stubGlobal('Image', undefined)
    const m = await freshModule()
    await expect(m.preloadCameraImages()).resolves.toBeUndefined()
  })
})
