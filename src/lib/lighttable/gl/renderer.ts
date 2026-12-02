/**
 * 观片台 WebGL 2 渲染器（LighttableRenderer implements RendererApi）：
 * 台面 / 照片 / 投影 / 放大镜四个程序、视觉对象与动画、按需帧循环、放大镜离屏目标、整桌离屏导出、上下文丢失恢复。
 * 直接用 WebGL 2（无 three.js），一个单位四边形 VAO、逐次绘制前设置 uniform；深度全程关闭，遮挡靠绘制顺序。
 * 本模块不 import store，只认 rendererApi 的类型。
 */

import { LAMP_RESPONSE, MAX_FRAME_DT, TAU, approach, lampResponse, shadowParams } from '../anim'
import { tableHalf } from '../geometry'
import type { Vec2 } from '../geometry'
import type { RenderGesture, RenderItem, RendererApi, TextureSource, ViewUniform } from '../rendererApi'
import { createFigureAtlas } from './figures'
import {
  LOUPE_MAGNIFICATION,
  canvasPixelSize,
  clampDpr,
  loupeCenter,
  loupeMetrics,
  loupeQuadSize,
  loupeTarget,
  rectPixelSize,
} from './layout'
import {
  FRAG_LOUPE,
  FRAG_PHOTO,
  FRAG_SHADOW,
  FRAG_TABLE,
  LOUPE_PAD_RADII,
  MAX_OCCLUDER_SLOTS,
  VERT_LOUPE,
  VERT_WORLD,
} from './shaders'

export { LOUPE_MAGNIFICATION, LOUPE_TOUCH_LIFT_PX, MAX_DPR, loupeMetrics } from './layout'
export { MAX_OCCLUDER_SLOTS, TABLE_PALETTE } from './shaders'

// ────────────────────────────── 可调常量 ──────────────────────────────

/** 纹理长边上限（再与 gl.MAX_TEXTURE_SIZE 取小）；图片管线的降采样上限从这里取 */
export const MAX_TEXTURE_SIZE = 4096
/** 单张纹理总像素上限 */
export const MAX_TEXTURE_PIXELS = 8_000_000
/** 放大镜四边形在环外多留的像素（给投影） */
export const LOUPE_PAD_PX = 36
/** 主画面 mip 偏置；放大镜 pass 用 −1 */
export const TEXTURE_BIAS = -0.35
/** 放大镜 pass 的 mip 偏置（再锐一级） */
export const LOUPE_BIAS = -1
/** 眩光强度：空闲 / 指针在舞台内 */
export const SHEEN_IDLE = 0.075
export const SHEEN_ACTIVE = 0.11
/** 动画中两帧重绘的最小间隔 ms */
export const MIN_FRAME_INTERVAL_MS = 30
/** 空闲眩光漂移：最近一次交互后这么久就冻结（之后静止不重绘） */
export const SHEEN_DRIFT_WINDOW_MS = 20_000
/** 空闲眩光：固定点在屏幕左上的比例，漂移点的角频率与幅度 */
export const SHEEN_IDLE_ANCHOR = { x: 0.18, y: 0.1 } as const
export const SHEEN_DRIFT = { angularX: 0.21, angularY: 0.17, amplitudeX: 0.3, amplitudeY: 0.25 } as const
/** 初始眩光位置相对视口中心（−0.16 视宽、+0.2 视高） */
export const SHEEN_INITIAL_OFFSET = { x: -0.16, y: 0.2 } as const
/** 分享图（renderWorldRect）的眩光中心相对发光面半宽高与强度 */
export const SHEEN_EXPORT = { x: -0.3, y: 0.45, k: SHEEN_IDLE } as const
/** 台面四边形在视区外每侧多留的毫米数 */
export const TABLE_QUAD_MARGIN_MM = 400
/** 照片四边形比照片大 1.6 mm（每侧 0.8）用于边缘抗锯齿与纸边过渡 */
export const PHOTO_QUAD_PAD_MM = 1.6
/** 按下放大比例：尺寸乘 1 + 0.045 × pop */
export const POP_SCALE = 0.045
/** 可见阈值：presence 低于此值的照片不画 */
export const PRESENCE_EPS = 0.002
/** 放大镜 alpha 超过此值才渲染离屏目标并叠加 */
export const LOUPE_VISIBLE_EPS = 0.003
/** 放大镜淡入时 R、Rim 从 86% 长到 100%（减少动态时直接 1） */
export const LOUPE_GROW_MIN = 0.86
/** 清屏色 #E9E9EB */
export const CLEAR_COLOR = { r: 233, g: 233, b: 235 } as const
/** 台面边框 uniform：边框宽、内圆角、外圆角（mm） */
export const TABLE_FRAME_UNIFORM: readonly [number, number, number] = [2.6, 3, 5.6]

// ────────────────────────────── 内部类型 ──────────────────────────────

/** 视觉对象：一个 RenderItem.id 对应一个；当前值按 anim.approach 趋近目标值 */
interface Visual {
  id: string
  /** 层序：台上项在数组里的先后（1 起），小的先画、在下面 */
  order: number
  /** 当前值 */
  px: number
  py: number
  angle: number
  sw: number
  sh: number
  presence: number
  lift: number
  pop: number
  /** 目标值 */
  tx: number
  ty: number
  tAngle: number
  tw: number
  th: number
  tPresence: number
  tLift: number
  tPop: number
  /** 离场中：presence → 0、lift → 0.8，归零后移除（纹理保留） */
  leaving: boolean
}

/** 一次绘制用的视口：中心（mm）、设备 px/mm、设备像素半尺寸 */
interface RenderView {
  cx: number
  cy: number
  pxPerMm: number
  halfW: number
  halfH: number
}

/** 离屏渲染目标（RGBA8 纹理 + 帧缓冲） */
interface FrameTarget {
  framebuffer: WebGLFramebuffer
  texture: WebGLTexture
  size: number
}

interface Programs {
  table: GlProgram
  photo: GlProgram
  shadow: GlProgram
  loupe: GlProgram
}

type Listener = () => void

// ────────────────────────────── GLSL 程序封装 ──────────────────────────────

function compileShader(gl: WebGL2RenderingContext, type: number, source: string, label: string, logs: string[]): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error(`观片台渲染器：创建${label}着色器失败。`)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  const log = gl.getShaderInfoLog(shader) ?? ''
  if (log.trim()) logs.push(`${label}: ${log.trim()}`)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader)
    throw new Error(`观片台渲染器：${label}着色器编译失败。\n${log}`)
  }
  return shader
}

/** 一个链接好的程序 + 按名缓存的 uniform 位置 */
class GlProgram {
  readonly handle: WebGLProgram
  private readonly gl: WebGL2RenderingContext
  private readonly locations = new Map<string, WebGLUniformLocation | null>()
  constructor(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string, name: string, logs: string[]) {
    this.gl = gl
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource, `${name} 顶点`, logs)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, `${name} 片元`, logs)
    const handle = gl.createProgram()
    if (!handle) {
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      throw new Error(`观片台渲染器：创建 ${name} 程序失败。`)
    }
    gl.attachShader(handle, vs)
    gl.attachShader(handle, fs)
    gl.linkProgram(handle)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    const log = gl.getProgramInfoLog(handle) ?? ''
    if (log.trim()) logs.push(`${name} 程序: ${log.trim()}`)
    if (gl.getProgramParameter(handle, gl.LINK_STATUS) !== true) {
      gl.deleteProgram(handle)
      throw new Error(`观片台渲染器：${name} 程序链接失败。\n${log}`)
    }
    this.handle = handle
  }
  /** uniform 位置（不存在的 uniform 返回 null，gl 调用会静默忽略） */
  loc(name: string): WebGLUniformLocation | null {
    if (!this.locations.has(name)) this.locations.set(name, this.gl.getUniformLocation(this.handle, name))
    return this.locations.get(name) ?? null
  }
  use(): void {
    this.gl.useProgram(this.handle)
  }
  dispose(): void {
    this.gl.deleteProgram(this.handle)
    this.locations.clear()
  }
}

// ────────────────────────────── 渲染器 ─────────────────────────────-

const NO_GESTURE: RenderGesture = { draggingId: null, pressedId: null, transformingId: null }
const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export class LighttableRenderer implements RendererApi {
  readonly maxTextureSize: number
  private readonly canvas: HTMLCanvasElement
  private readonly gl: WebGL2RenderingContext
  private readonly lostListeners = new Set<Listener>()
  private readonly restoredListeners = new Set<Listener>()
  private readonly visuals = new Map<string, Visual>()
  private readonly textures = new Map<string, WebGLTexture>()
  private readonly filmBox = new Float32Array(MAX_OCCLUDER_SLOTS * 4)
  private readonly filmTurn = new Float32Array(MAX_OCCLUDER_SLOTS * 3)

  // GPU 资源（上下文丢失后句柄失效，置空待重建）
  private programs: Programs | null = null
  private vao: WebGLVertexArrayObject | null = null
  private vertexBuffer: WebGLBuffer | null = null
  private figuresTexture: WebGLTexture | null = null
  private loupeTarget: FrameTarget | null = null
  private infoLog = ''

  // 舞台与视口
  private stage: Vec2 = { x: 0, y: 0 }
  private dpr = 1
  private view: ViewUniform = { cx: 0, cy: 0, pxPerMm: 1, orientation: 'landscape' }
  private gesture: RenderGesture = NO_GESTURE
  private pointer: Vec2 | null = null
  private loupe = { active: false, touch: false, alpha: 0, magnification: LOUPE_MAGNIFICATION }
  /**
   * 台面灯光：默认点亮且已稳定。关灯后 transmission = 0（照片不通光）；
   * 开灯时从 0 重新计时，按 LAMP_RESPONSE 先冲到峰值再缓慢回落。
   */
  private lamp: { on: boolean; elapsed: number; transmission: number; flare: number } = {
    on: true,
    elapsed: LAMP_RESPONSE.settle,
    transmission: 1,
    flare: 0,
  }
  private reducedMotion = false

  // 眩光
  private sheen = { x: 0, y: 0, k: SHEEN_IDLE }
  private sheenInit = false
  private clock = 0
  private lastInteraction = nowMs()

  // 帧循环
  private tick: ((dtMs: number) => boolean) | null = null
  private running = false
  private rafId = 0
  private dirty = true
  private lastFrameAt = 0
  private lastRenderAt = Number.NEGATIVE_INFINITY
  private animatingPrev = false
  private animatingNow = false
  private pageVisible = true
  private intersecting = true
  private contextLost = false
  private disposed = false
  private observer: IntersectionObserver | null = null

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false })
    if (!gl) throw new Error('观片台需要 WebGL 2，这个浏览器没有开启。')
    this.canvas = canvas
    this.gl = gl
    this.maxTextureSize = Math.min(MAX_TEXTURE_SIZE, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || MAX_TEXTURE_SIZE)
    this.pageVisible = typeof document === 'undefined' || !document.hidden
    this.buildResources()
    canvas.addEventListener('webglcontextlost', this.handleContextLost)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.handleVisibility)
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(this.handleIntersect)
      this.observer.observe(canvas)
    }
  }

  /** 着色器编译 / 链接期间收集到的 info log（空串 = 无错误无告警）；自检用 */
  get shaderInfoLog(): string {
    return this.infoLog
  }

  // ───────────────────────── 对外接口 ─────────────────────────

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.handleVisibility)
    if (this.observer) {
      this.observer.disconnect()
      this.observer = null
    }
    this.releaseResources()
    this.visuals.clear()
    this.textures.clear()
    this.lostListeners.clear()
    this.restoredListeners.clear()
    this.tick = null
    this.gesture = NO_GESTURE
    this.pointer = null
  }

  resize(widthCss: number, heightCss: number, dpr: number): void {
    this.stage = { x: widthCss, y: heightCss }
    this.dpr = clampDpr(dpr)
    const size = canvasPixelSize(widthCss, heightCss, this.dpr)
    if (this.canvas.width !== size.width) this.canvas.width = size.width
    if (this.canvas.height !== size.height) this.canvas.height = size.height
    if (!this.contextLost) {
      this.applyViewport()
      this.ensureLoupeTarget()
    }
    this.invalidate()
  }

  setView(view: ViewUniform): void {
    const v = this.view
    const changed = view.cx !== v.cx || view.cy !== v.cy || view.pxPerMm !== v.pxPerMm || view.orientation !== v.orientation
    this.view = { cx: view.cx, cy: view.cy, pxPerMm: view.pxPerMm, orientation: view.orientation }
    if (changed) this.markInteraction()
    // 即使值没变也要置脏并唤醒循环：控制器的缩放动画靠第一步「同值 setView」把停住的循环叫醒
    this.invalidate()
  }

  syncItems(items: readonly RenderItem[]): void {
    const present = new Set<string>()
    let order = 0
    const g = this.gesture
    for (const item of items) {
      present.add(item.id)
      let v = this.visuals.get(item.id)
      if (!item.onTable) {
        // 离台：不改 x / y / rotation / width / height 的目标，播离场动画；没有视觉对象的（托盘项）不建
        if (v && !v.leaving) {
          v.leaving = true
          this.applyDerivedTargets(v)
        }
        continue
      }
      order += 1
      const inGesture = item.id === g.draggingId || item.id === g.transformingId || item.id === g.pressedId
      if (!v) {
        v = this.createVisual(item, order)
        this.visuals.set(item.id, v)
        continue
      }
      v.order = order
      const wasLeaving = v.leaving
      v.leaving = false
      // 手势进行中只更新层序，不改目标（store 可能因无关原因变化）；手势结束后的下一次 syncItems 再收敛。
      // 离场途中又上台（wasLeaving）不算手势：照「其余 → 更新目标与层序」处理，否则复用对象会停在旧位置
      if (!inGesture) {
        v.tx = item.x
        v.ty = item.y
        v.tAngle = item.rotation
        v.tw = item.width
        v.th = item.height
      }
      if (wasLeaving) this.applyDerivedTargets(v)
    }
    // 项从列表消失：立即移除视觉对象并释放纹理（没有视觉对象但留着纹理的也一并释放）
    for (const id of [...this.visuals.keys()]) {
      if (present.has(id)) continue
      this.visuals.delete(id)
    }
    for (const id of [...this.textures.keys()]) {
      if (!present.has(id)) this.releaseTexture(id)
    }
    this.invalidate()
  }

  uploadTexture(id: string, source: TextureSource): void {
    if (this.contextLost || this.disposed) return
    const first = !this.textures.has(id)
    const texture = this.createTexture(source, true)
    this.releaseTexture(id)
    this.textures.set(id, texture)
    // 纹理就绪后淡入（替换纹理不闪）
    const v = this.visuals.get(id)
    if (v && first && v.tPresence > 0) v.presence = 0
    this.invalidate()
  }

  setGesture(gesture: RenderGesture): void {
    const g = this.gesture
    const same = g.draggingId === gesture.draggingId && g.pressedId === gesture.pressedId && g.transformingId === gesture.transformingId
    this.gesture = { draggingId: gesture.draggingId, pressedId: gesture.pressedId, transformingId: gesture.transformingId }
    if (!same) {
      for (const v of this.visuals.values()) this.applyDerivedTargets(v)
      this.markInteraction()
    }
    // 契约：所有 setter 都置脏并在循环已停时重新请求帧（同值也要唤醒）
    this.invalidate()
  }

  setTarget(id: string, patch: Partial<Pick<RenderItem, 'x' | 'y' | 'rotation' | 'width' | 'height'>>): void {
    const v = this.visuals.get(id)
    if (!v) return
    if (patch.x !== undefined) v.tx = patch.x
    if (patch.y !== undefined) v.ty = patch.y
    if (patch.rotation !== undefined) v.tAngle = patch.rotation
    if (patch.width !== undefined) v.tw = patch.width
    if (patch.height !== undefined) v.th = patch.height
    this.markInteraction()
    this.invalidate()
  }

  setPointer(pointer: { x: number; y: number } | null): void {
    const prev = this.pointer
    this.pointer = pointer ? { x: pointer.x, y: pointer.y } : null
    const same = prev === null ? this.pointer === null : this.pointer !== null && prev.x === this.pointer.x && prev.y === this.pointer.y
    if (!same) this.markInteraction()
    // 契约：所有 setter 都置脏并在循环已停时重新请求帧（同值也要唤醒）
    this.invalidate()
  }

  setLoupe(active: boolean, touch: boolean): void {
    const same = this.loupe.active === active && this.loupe.touch === touch
    this.loupe.active = active
    this.loupe.touch = touch
    if (!same) this.markInteraction()
    // 契约：所有 setter 都置脏并在循环已停时重新请求帧（同值也要唤醒）
    this.invalidate()
  }

  /** 观片镜倍率：变化后按新倍率重建离屏目标（边长 = ceil(倍率 × R × dpr)） */
  setLoupeMagnification(magnification: number): void {
    const next = Number.isFinite(magnification) && magnification > 0 ? magnification : LOUPE_MAGNIFICATION
    if (this.loupe.magnification === next) return
    this.loupe.magnification = next
    if (!this.contextLost) this.ensureLoupeTarget()
    this.invalidate()
  }

  /** 开灯：从头播放「峰值 → 回落」响应；关灯：立即熄灭（与参考项目一致）。减少动态时直接到稳定态 */
  setLamp(on: boolean): void {
    const reduced = this.reducedMotion
    this.lamp.on = on
    if (!on) {
      this.lamp.elapsed = LAMP_RESPONSE.settle
      this.lamp.transmission = 0
      this.lamp.flare = 0
    } else {
      this.lamp.elapsed = reduced ? LAMP_RESPONSE.settle : 0
      const sample = reduced ? { transmission: 1, flare: 0 } : lampResponse(0)
      this.lamp.transmission = sample.transmission
      this.lamp.flare = sample.flare
    }
    this.invalidate()
  }

  setReducedMotion(on: boolean): void {
    if (this.reducedMotion === on) return
    this.reducedMotion = on
    this.invalidate()
  }

  start(tick: ((dtMs: number) => boolean) | null): void {
    this.tick = tick
    if (this.running) {
      // 已经在跑但循环可能已因静止而停住：重新挂上 tick 后也要请求帧
      this.invalidate()
      return
    }
    this.running = true
    this.lastFrameAt = 0
    this.invalidate()
  }

  stop(): void {
    this.running = false
    this.cancelFrame()
    this.animatingNow = false
    this.animatingPrev = false
  }

  isAnimating(): boolean {
    return this.animatingNow
  }

  renderWorldRect(rect: { left: number; right: number; bottom: number; top: number }, pxPerMm: number): HTMLCanvasElement | null {
    if (this.contextLost || this.disposed || !this.programs || !this.vao) return null
    const size = rectPixelSize(rect, pxPerMm)
    if (size.width <= 0 || size.height <= 0 || size.width > this.maxTextureSize || size.height > this.maxTextureSize) return null
    const gl = this.gl
    const texture = gl.createTexture()
    const framebuffer = gl.createFramebuffer()
    if (!texture || !framebuffer) {
      if (texture) gl.deleteTexture(texture)
      return null
    }
    let out: HTMLCanvasElement | null = null
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size.width, size.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        gl.viewport(0, 0, size.width, size.height)
        this.drawScene({ cx: (rect.left + rect.right) / 2, cy: (rect.bottom + rect.top) / 2, pxPerMm, halfW: size.width / 2, halfH: size.height / 2 }, TEXTURE_BIAS, true)
        const pixels = new Uint8Array(size.width * size.height * 4)
        gl.readPixels(0, 0, size.width, size.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        // GL 首行是底行：上下翻转行序，alpha 置 255
        const row = size.width * 4
        const flipped = new Uint8ClampedArray(pixels.length)
        for (let y = 0; y < size.height; y++) {
          const src = (size.height - 1 - y) * row
          flipped.set(pixels.subarray(src, src + row), y * row)
        }
        for (let i = 3; i < flipped.length; i += 4) flipped[i] = 255
        const canvas = document.createElement('canvas')
        canvas.width = size.width
        canvas.height = size.height
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.putImageData(new ImageData(flipped, size.width, size.height), 0, 0)
          out = canvas
        }
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteFramebuffer(framebuffer)
      gl.deleteTexture(texture)
      this.applyViewport()
      this.invalidate()
    }
    return out
  }

  onContextLost(cb: () => void): () => void {
    this.lostListeners.add(cb)
    return () => {
      this.lostListeners.delete(cb)
    }
  }

  onContextRestored(cb: () => void): () => void {
    this.restoredListeners.add(cb)
    return () => {
      this.restoredListeners.delete(cb)
    }
  }

  // ───────────────────────── 视觉对象 ─────────────────────────

  private createVisual(item: RenderItem, order: number): Visual {
    // 刚上台：位置 / 尺寸直接到位，presence 0 → 1、lift 0.6 → 0（看起来像落下）
    const v: Visual = {
      id: item.id,
      order,
      px: item.x,
      py: item.y,
      angle: item.rotation,
      sw: item.width,
      sh: item.height,
      presence: 0,
      lift: 0.6,
      pop: 0,
      tx: item.x,
      ty: item.y,
      tAngle: item.rotation,
      tw: item.width,
      th: item.height,
      tPresence: 1,
      tLift: 0,
      tPop: 0,
      leaving: false,
    }
    this.applyDerivedTargets(v)
    return v
  }

  /** 按手势 / 离场态写入 presence、lift、pop 的目标：拖动中 1 > 旋转缩放中 0.4 > 按下 0.6（并微放大）> 静止 0；离场 0.8 */
  private applyDerivedTargets(v: Visual): void {
    if (v.leaving) {
      v.tPresence = 0
      v.tLift = 0.8
      v.tPop = 0
      return
    }
    v.tPresence = 1
    const g = this.gesture
    if (v.id === g.draggingId) {
      v.tLift = 1
      v.tPop = 0
    } else if (v.id === g.transformingId) {
      v.tLift = 0.4
      v.tPop = 0
    } else if (v.id === g.pressedId) {
      v.tLift = 0.6
      v.tPop = 1
    } else {
      v.tLift = 0
      v.tPop = 0
    }
  }

  /** 台上视觉对象按层序排序（小的先画） */
  private orderedVisuals(): Visual[] {
    return [...this.visuals.values()].sort((a, b) => a.order - b.order)
  }

  // ───────────────────────── 帧循环 ─────────────────────────

  private invalidate(): void {
    this.dirty = true
    this.requestFrame()
  }

  private requestFrame(): void {
    if (this.rafId || !this.running || this.contextLost || this.disposed || !this.pageVisible || !this.intersecting) return
    this.rafId = requestAnimationFrame(this.frame)
  }

  private cancelFrame(): void {
    if (!this.rafId) return
    cancelAnimationFrame(this.rafId)
    this.rafId = 0
  }

  private markInteraction(): void {
    this.lastInteraction = nowMs()
  }

  private readonly frame = (now: number): void => {
    this.rafId = 0
    if (!this.running || this.contextLost || this.disposed || !this.pageVisible || !this.intersecting) return
    const dt = this.lastFrameAt ? Math.min(Math.max(now - this.lastFrameAt, 0), MAX_FRAME_DT) : MAX_FRAME_DT / 3
    this.lastFrameAt = now
    // 每帧先 tick 再 render；tick 返回 true 表示调用方还要继续动画
    const tickWants = this.tick ? this.tick(dt) === true : false
    const selfAnimating = this.updateAnimations(dt, now)
    if (!this.dirty && !tickWants && !selfAnimating) {
      // 全部静止且无脏标记：停循环（下次置脏时再唤醒）
      this.animatingNow = false
      this.animatingPrev = false
      return
    }
    // 非动画态的脏标记立即画；动画中重绘间隔 ≥ 30 ms
    const immediate = this.dirty && !this.animatingPrev && !tickWants && !selfAnimating
    if (!immediate && now - this.lastRenderAt < MIN_FRAME_INTERVAL_MS) {
      this.requestFrame()
      return
    }
    this.render()
    this.lastRenderAt = now
    this.dirty = false
    const more = selfAnimating || tickWants
    this.animatingPrev = more
    this.animatingNow = more
    if (more || this.dirty) this.requestFrame()
  }

  /** 推进全部动画量；返回是否还有未收敛的量（含眩光漂移窗口内） */
  private updateAnimations(dt: number, now: number): boolean {
    const reduced = this.reducedMotion
    let animating = false
    for (const [id, v] of this.visuals) {
      const px = approach(v.px, v.tx, dt, TAU.position, reduced)
      const py = approach(v.py, v.ty, dt, TAU.position, reduced)
      const angle = approach(v.angle, v.tAngle, dt, TAU.angle, reduced)
      const sw = approach(v.sw, v.tw, dt, TAU.size, reduced)
      const sh = approach(v.sh, v.th, dt, TAU.size, reduced)
      const presence = approach(v.presence, v.tPresence, dt, TAU.presence, reduced)
      const lift = approach(v.lift, v.tLift, dt, TAU.lift, reduced)
      // 按下 90 ms，松开回 0 用 160 ms
      const pop = approach(v.pop, v.tPop, dt, v.tPop > v.pop ? TAU.pop : TAU.popRelease, reduced)
      v.px = px
      v.py = py
      v.angle = angle
      v.sw = sw
      v.sh = sh
      v.presence = presence
      v.lift = lift
      v.pop = pop
      if (v.leaving && presence <= 0) {
        this.visuals.delete(id)
        continue
      }
      if (px !== v.tx || py !== v.ty || angle !== v.tAngle || sw !== v.tw || sh !== v.th || presence !== v.tPresence || lift !== v.tLift || pop !== v.tPop) {
        animating = true
      }
    }
    // 放大镜淡入淡出
    const loupeVisible = this.loupe.active && this.pointer !== null
    this.loupe.alpha = approach(this.loupe.alpha, loupeVisible ? 1 : 0, dt, TAU.loupe, reduced)
    if (this.loupe.alpha !== (loupeVisible ? 1 : 0)) animating = true
    // 开灯响应
    if (this.updateLamp(dt)) animating = true
    // 眩光
    if (this.updateSheen(dt, now)) animating = true
    return animating
  }

  /** 开灯响应：按经过时间采样亮度；返回是否仍在动画（减少动态时 setLamp 已直接落到稳定态） */
  private updateLamp(dt: number): boolean {
    const lamp = this.lamp
    if (!lamp.on || lamp.elapsed >= LAMP_RESPONSE.settle) return false
    lamp.elapsed = Math.min(LAMP_RESPONSE.settle, lamp.elapsed + Math.max(dt, 0) / 1000)
    const sample = lampResponse(lamp.elapsed)
    lamp.transmission = sample.transmission
    lamp.flare = sample.flare
    return lamp.elapsed < LAMP_RESPONSE.settle
  }

  /** 眩光：指针在舞台内 → 中心趋近指针（τ 90）、强度 0.11；否则在固定点与正弦漂移点的中点缓动（τ 600）、强度 0.075，最近一次交互 20 s 后冻结 */
  private updateSheen(dt: number, now: number): boolean {
    const reduced = this.reducedMotion
    const s = this.sheen
    const view = this.view
    const P = view.pxPerMm > 0 ? view.pxPerMm : 1
    const viewW = this.stage.x / P
    const viewH = this.stage.y / P
    // 初始位置：视口中心 − 0.16 视宽、+ 0.2 视高
    if (!this.sheenInit) {
      this.sheenInit = true
      s.x = view.cx + SHEEN_INITIAL_OFFSET.x * viewW
      s.y = view.cy + SHEEN_INITIAL_OFFSET.y * viewH
    }
    const idle = now - this.lastInteraction >= SHEEN_DRIFT_WINDOW_MS
    this.clock += dt / 1000
    let tx: number
    let ty: number
    let tk: number
    let tau: number
    let drifting = false
    if (this.pointer) {
      const w = this.stageToWorld(this.pointer)
      tx = w.x
      ty = w.y
      tk = SHEEN_ACTIVE
      tau = TAU.sheenFast
    } else if (idle || reduced) {
      // 冻结在最后位置
      tx = s.x
      ty = s.y
      tk = SHEEN_IDLE
      tau = TAU.sheen
    } else {
      const fixed = this.stageToWorld({ x: SHEEN_IDLE_ANCHOR.x * this.stage.x, y: SHEEN_IDLE_ANCHOR.y * this.stage.y })
      const driftX = view.cx + Math.sin(this.clock * SHEEN_DRIFT.angularX) * viewW * SHEEN_DRIFT.amplitudeX
      const driftY = view.cy + Math.cos(this.clock * SHEEN_DRIFT.angularY) * viewH * SHEEN_DRIFT.amplitudeY
      tx = (fixed.x + driftX) / 2
      ty = (fixed.y + driftY) / 2
      tk = SHEEN_IDLE
      tau = TAU.sheen
      drifting = true
    }
    const nx = approach(s.x, tx, dt, tau, reduced)
    const ny = approach(s.y, ty, dt, tau, reduced)
    const nk = approach(s.k, tk, dt, tau, reduced)
    s.x = nx
    s.y = ny
    s.k = nk
    // 漂移目标一直在动：窗口内保持动画；冻结 / 指针态只看是否收敛
    return drifting || nx !== tx || ny !== ty || nk !== tk
  }

  // ───────────────────────── 绘制 ─────────────────────────

  /** 舞台 CSS px → 世界 mm */
  private stageToWorld(p: Vec2): Vec2 {
    const P = this.view.pxPerMm > 0 ? this.view.pxPerMm : 1
    return { x: this.view.cx + (p.x - this.stage.x / 2) / P, y: this.view.cy - (p.y - this.stage.y / 2) / P }
  }

  private render(): void {
    if (!this.programs || !this.vao || this.contextLost) return
    const gl = this.gl
    const canvas = this.canvas
    const loupeOn = this.loupe.alpha > LOUPE_VISIBLE_EPS && this.pointer !== null
    if (loupeOn && this.loupeTarget && this.pointer) {
      // 放大镜 RT：以指针世界坐标为中心，像素密度 = 倍率 × dpr × P（镜头内 1 纹素 ≈ 1 设备像素）
      const t = this.loupeTarget
      const world = this.stageToWorld(this.pointer)
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.framebuffer)
      gl.viewport(0, 0, t.size, t.size)
      this.drawScene({ cx: world.x, cy: world.y, pxPerMm: this.loupe.magnification * this.dpr * this.view.pxPerMm, halfW: t.size / 2, halfH: t.size / 2 }, LOUPE_BIAS, false)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    this.drawScene({ cx: this.view.cx, cy: this.view.cy, pxPerMm: this.view.pxPerMm * this.dpr, halfW: canvas.width / 2, halfH: canvas.height / 2 }, TEXTURE_BIAS, false)
    if (loupeOn && this.loupeTarget && this.pointer) this.drawLoupe()
  }

  /** 画台面 + 每张照片（先投影后本体）。exportMode = 分享图：照片一律用目标值，不含选中态 / 放大镜 / 界面 */
  private drawScene(view: RenderView, bias: number, exportMode: boolean): void {
    const gl = this.gl
    const p = this.programs
    if (!p || !this.vao) return
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.clearColor(CLEAR_COLOR.r / 255, CLEAR_COLOR.g / 255, CLEAR_COLOR.b / 255, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bindVertexArray(this.vao)

    const half = tableHalf(this.view.orientation)
    const list = this.orderedVisuals()

    // 1. 台面：覆盖视区外再各加 400 mm
    const table = p.table
    table.use()
    const viewW = (2 * view.halfW) / view.pxPerMm
    const viewH = (2 * view.halfH) / view.pxPerMm
    this.setWorldUniforms(table, (viewW + TABLE_QUAD_MARGIN_MM) / 2, (viewH + TABLE_QUAD_MARGIN_MM) / 2, 0, view.cx, view.cy, view)
    gl.uniform2f(table.loc('uHalf'), half.x, half.y)
    gl.uniform3f(table.loc('uFrame'), TABLE_FRAME_UNIFORM[0], TABLE_FRAME_UNIFORM[1], TABLE_FRAME_UNIFORM[2])
    const count = this.fillOccluders(list, exportMode)
    gl.uniform4fv(table.loc('uFilmBox'), this.filmBox)
    gl.uniform3fv(table.loc('uFilmTurn'), this.filmTurn)
    gl.uniform1i(table.loc('uFilmCount'), count)
    const light = exportMode ? { transmission: 1, flare: 0 } : this.lamp
    gl.uniform2f(table.loc('uLamp'), light.transmission, light.flare)
    if (this.figuresTexture) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.figuresTexture)
      gl.uniform1i(table.loc('uFigures'), 0)
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // 2. 照片：按层序，先投影后本体
    const sheenX = exportMode ? SHEEN_EXPORT.x * half.x : this.sheen.x
    const sheenY = exportMode ? SHEEN_EXPORT.y * half.y : this.sheen.y
    const sheenK = exportMode ? SHEEN_EXPORT.k : this.sheen.k
    for (const v of list) {
      const texture = this.textures.get(v.id)
      if (!texture) continue
      if (exportMode && v.leaving) continue
      const px = exportMode ? v.tx : v.px
      const py = exportMode ? v.ty : v.py
      const angle = exportMode ? v.tAngle : v.angle
      const sw = exportMode ? v.tw : v.sw
      const sh = exportMode ? v.th : v.sh
      const presence = exportMode ? 1 : v.presence
      const lift = exportMode ? 0 : v.lift
      const pop = exportMode ? 0 : v.pop
      if (presence <= PRESENCE_EPS || sw <= 0 || sh <= 0) continue
      const cosA = Math.cos(angle)
      const sinA = Math.sin(angle)

      // 按下微放大 4.5%：本体、投影、台面遮挡列表都用同一尺寸（参考实现 s = sw·(1 + 0.045·pop)）
      const popScale = 1 + POP_SCALE * pop
      const bw = sw * popScale
      const bh = sh * popScale

      // 投影：偏移是台面坐标下的常量（光从左上），按 R(−angle) 旋转进照片局部坐标
      const sp = shadowParams(lift)
      const pad = 2 * sp.blur + 2 + Math.hypot(sp.offsetX, sp.offsetY)
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const shadow = p.shadow
      shadow.use()
      this.setWorldUniforms(shadow, (bw + 2 * pad) / 2, (bh + 2 * pad) / 2, angle, px, py, view)
      gl.uniform2f(shadow.loc('uSize'), bw, bh)
      gl.uniform3f(shadow.loc('uShadow'), sp.offsetX * cosA + sp.offsetY * sinA, -sp.offsetX * sinA + sp.offsetY * cosA, sp.blur)
      // 主投影随 presence 淡入淡出（与本体一致）；关灯时暗房里看不到投影，随通透度一起消失
      const lightFactor = exportMode ? 1 : light.transmission
      gl.uniform1f(shadow.loc('uAlpha'), sp.alpha * presence * lightFactor)
      gl.uniform1f(shadow.loc('uPresence'), presence * lightFactor)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      // 本体：按下放大 4.5%，四边形比照片大 1.6 mm；Multiply + 预乘覆盖
      gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      const photo = p.photo
      photo.use()
      this.setWorldUniforms(photo, (bw + PHOTO_QUAD_PAD_MM) / 2, (bh + PHOTO_QUAD_PAD_MM) / 2, angle, px, py, view)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.uniform1i(photo.loc('uMap'), 1)
      gl.uniform2f(photo.loc('uSize'), bw, bh)
      gl.uniform3f(photo.loc('uSheen'), sheenX, sheenY, sheenK)
      gl.uniform1f(photo.loc('uBias'), bias)
      gl.uniform1f(photo.loc('uPresence'), presence)
      // 关灯时照片像未点亮的透射片一样变黑；开灯闪光期间按 flare 略微提高曝光
      const photoTransmission = exportMode ? 1 : this.lamp.transmission
      const photoFlare = exportMode ? 0 : this.lamp.flare
      // 着色器自己按 flare 换算曝光（约 0.3 档），这里只传通透度与闪光量
      gl.uniform2f(photo.loc('uLamp'), photoTransmission, photoFlare)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  /** V-A 的 uniform：四边形半尺寸（mm）、角度、中心、视口 */
  private setWorldUniforms(prog: GlProgram, quadX: number, quadY: number, angle: number, cx: number, cy: number, view: RenderView): void {
    const gl = this.gl
    gl.uniform2f(prog.loc('uQuad'), quadX, quadY)
    gl.uniform1f(prog.loc('uAngle'), angle)
    gl.uniform2f(prog.loc('uCenter'), cx, cy)
    gl.uniform2f(prog.loc('uViewCenter'), view.cx, view.cy)
    gl.uniform1f(prog.loc('uPxPerMm'), view.pxPerMm)
    gl.uniform2f(prog.loc('uViewportHalf'), view.halfW, view.halfH)
  }

  /** 填台面着色器的「台上照片」遮挡列表（照片下的刻度要遮掉）；返回写入的张数 */
  private fillOccluders(list: readonly Visual[], exportMode: boolean): number {
    let n = 0
    for (const v of list) {
      if (n >= MAX_OCCLUDER_SLOTS) break
      if (!this.textures.has(v.id)) continue
      if (exportMode && v.leaving) continue
      const presence = exportMode ? 1 : v.presence
      if (presence <= PRESENCE_EPS) continue
      const sw = (exportMode ? v.tw : v.sw) * (1 + POP_SCALE * (exportMode ? 0 : v.pop))
      const sh = (exportMode ? v.th : v.sh) * (1 + POP_SCALE * (exportMode ? 0 : v.pop))
      const angle = exportMode ? v.tAngle : v.angle
      this.filmBox[n * 4] = exportMode ? v.tx : v.px
      this.filmBox[n * 4 + 1] = exportMode ? v.ty : v.py
      this.filmBox[n * 4 + 2] = sw / 2
      this.filmBox[n * 4 + 3] = sh / 2
      this.filmTurn[n * 3] = Math.cos(angle)
      this.filmTurn[n * 3 + 1] = Math.sin(angle)
      this.filmTurn[n * 3 + 2] = presence
      n += 1
    }
    return n
  }

  /** 放大镜叠加：淡入时 R、Rim 从 86% 长到 100%；中心跟随指针（触控上移到手指上方）并钳制在舞台内 */
  private drawLoupe(): void {
    const gl = this.gl
    const p = this.programs
    const t = this.loupeTarget
    if (!p || !t || !this.vao || !this.pointer) return
    const metrics = loupeMetrics(this.stage.x)
    const grow = this.reducedMotion ? 1 : LOUPE_GROW_MIN + (1 - LOUPE_GROW_MIN) * this.loupe.alpha
    const radius = metrics.radius * grow
    const rim = Math.max(metrics.rim * grow, 1e-3)
    const half = loupeQuadSize(radius, rim, LOUPE_PAD_PX) / 2
    const c = loupeCenter(this.pointer, this.stage, this.loupe.touch)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.bindVertexArray(this.vao)
    const loupe = p.loupe
    loupe.use()
    gl.uniform2f(loupe.loc('uSize'), half, half)
    gl.uniform2f(loupe.loc('uCenter'), c.x, c.y)
    gl.uniform2f(loupe.loc('uViewport'), this.stage.x, this.stage.y)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, t.texture)
    gl.uniform1i(loupe.loc('uTex'), 0)
    gl.uniform1f(loupe.loc('uR'), radius)
    gl.uniform1f(loupe.loc('uRim'), rim)
    gl.uniform1f(loupe.loc('uPad'), LOUPE_PAD_RADII)
    gl.uniform1f(loupe.loc('uA'), this.loupe.alpha)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  // ───────────────────────── 资源 ─────────────────────────

  private applyViewport(): void {
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height)
  }

  /** 重建全部 GPU 资源：程序 / VAO / 数字图集 / 放大镜离屏目标（构造时与上下文恢复时各一次） */
  private buildResources(): void {
    const gl = this.gl
    const logs: string[] = []
    const programs: Programs = {
      table: new GlProgram(gl, VERT_WORLD, FRAG_TABLE, '台面', logs),
      photo: new GlProgram(gl, VERT_WORLD, FRAG_PHOTO, '照片', logs),
      shadow: new GlProgram(gl, VERT_WORLD, FRAG_SHADOW, '投影', logs),
      loupe: new GlProgram(gl, VERT_LOUPE, FRAG_LOUPE, '放大镜', logs),
    }
    const vao = gl.createVertexArray()
    const buffer = gl.createBuffer()
    if (!vao || !buffer) {
      if (vao) gl.deleteVertexArray(vao)
      if (buffer) gl.deleteBuffer(buffer)
      throw new Error('观片台渲染器：创建顶点数组失败。')
    }
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.programs = programs
    this.vao = vao
    this.vertexBuffer = buffer
    this.figuresTexture = this.createTexture(createFigureAtlas(), true)
    this.infoLog = logs.join('\n')
    this.ensureLoupeTarget()
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
  }

  /** 上传一张 RGBA8 纹理：LinearMipmapLinear / Linear / ClampToEdge，不做颜色空间转换、不预乘、不翻转 */
  private createTexture(source: TextureSource, mipmaps: boolean): WebGLTexture {
    const gl = this.gl
    const texture = gl.createTexture()
    if (!texture) throw new Error('观片台渲染器：创建纹理失败。')
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source)
    if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)
    return texture
  }

  private releaseTexture(id: string): void {
    const texture = this.textures.get(id)
    if (!texture) return
    this.textures.delete(id)
    if (!this.contextLost) this.gl.deleteTexture(texture)
  }

  /** 放大镜离屏目标边长只随 R 与 dpr 变化（= ceil(倍率 × R × dpr)）；尺寸不同才重建 */
  private ensureLoupeTarget(): void {
    const size = loupeTarget(loupeMetrics(this.stage.x).radius, this.dpr, 1, this.loupe.magnification).pixels
    if (this.loupeTarget && this.loupeTarget.size === size) return
    this.releaseLoupeTarget()
    this.loupeTarget = this.createFrameTarget(size, size)
  }

  private createFrameTarget(width: number, height: number): FrameTarget | null {
    const gl = this.gl
    if (width <= 0 || height <= 0 || width > this.maxTextureSize || height > this.maxTextureSize) return null
    const texture = gl.createTexture()
    const framebuffer = gl.createFramebuffer()
    if (!texture || !framebuffer) {
      if (texture) gl.deleteTexture(texture)
      return null
    }
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
    if (!complete) {
      gl.deleteFramebuffer(framebuffer)
      gl.deleteTexture(texture)
      return null
    }
    return { framebuffer, texture, size: width }
  }

  private releaseLoupeTarget(): void {
    const t = this.loupeTarget
    if (!t) return
    this.loupeTarget = null
    if (this.contextLost) return
    this.gl.deleteFramebuffer(t.framebuffer)
    this.gl.deleteTexture(t.texture)
  }

  /** 释放全部 GPU 资源并清空引用（上下文已丢失时句柄早已失效，只清引用） */
  private releaseResources(): void {
    const gl = this.gl
    if (!this.contextLost) {
      for (const t of this.textures.values()) gl.deleteTexture(t)
      if (this.programs) {
        this.programs.table.dispose()
        this.programs.photo.dispose()
        this.programs.shadow.dispose()
        this.programs.loupe.dispose()
      }
      if (this.vao) gl.deleteVertexArray(this.vao)
      if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer)
      if (this.figuresTexture) gl.deleteTexture(this.figuresTexture)
    }
    this.releaseLoupeTarget()
    this.programs = null
    this.vao = null
    this.vertexBuffer = null
    this.figuresTexture = null
  }

  // ───────────────────────── 事件 ─────────────────────────

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault()
    this.contextLost = true
    this.cancelFrame()
    this.gesture = NO_GESTURE
    // 位图早已释放；纹理引用清空，恢复后由页面按 item.file 重传
    this.textures.clear()
    this.releaseResources()
    this.animatingNow = false
    this.animatingPrev = false
    for (const cb of this.lostListeners) cb()
  }

  private readonly handleContextRestored = (): void => {
    this.contextLost = false
    this.buildResources()
    this.applyViewport()
    this.dirty = true
    for (const cb of this.restoredListeners) cb()
    this.requestFrame()
  }

  private readonly handleVisibility = (): void => {
    this.pageVisible = typeof document === 'undefined' || !document.hidden
    if (this.pageVisible) this.invalidate()
    else this.cancelFrame()
  }

  private readonly handleIntersect = (entries: IntersectionObserverEntry[]): void => {
    let visible = this.intersecting
    for (const entry of entries) visible = entry.isIntersecting
    if (visible === this.intersecting) return
    this.intersecting = visible
    if (visible) this.invalidate()
    else this.cancelFrame()
  }
}
