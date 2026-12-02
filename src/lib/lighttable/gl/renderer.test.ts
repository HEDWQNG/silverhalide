/**
 * 渲染器逻辑层单测：用假 WebGL 2 上下文在 node 里验证 syncItems 对账规则、setter 唤醒帧循环、
 * 以及投影 uniform（presence 衰减、按下放大同步）。真实像素渲染由阶段自检的无头浏览器脚本负责。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shadowParams } from '../anim'
import type { RenderGesture, RenderItem } from '../rendererApi'
import { LighttableRenderer } from './renderer'

/** 视觉对象里本测试用到的字段（与 renderer.ts 的 Visual 结构一致） */
interface TestVisual {
  order: number
  presence: number
  lift: number
  pop: number
  tx: number
  ty: number
  tAngle: number
  tw: number
  th: number
  tPresence: number
  tLift: number
  leaving: boolean
}

interface RendererInternals {
  visuals: Map<string, TestVisual>
  textures: Map<string, object>
  render: () => void
  loupeTarget: { size: number } | null
  loupe: { active: boolean; touch: boolean; alpha: number; magnification: number }
  lamp: { on: boolean; elapsed: number; transmission: number; flare: number }
  updateAnimations: (dt: number, now: number) => boolean
}

interface UniformCall {
  program: number
  name: string
  value: readonly number[]
}

interface LocationInfo {
  program: number
  name: string
}

interface FakeGl {
  gl: WebGL2RenderingContext
  uniforms: UniformCall[]
  locations: LocationInfo[]
}

/** 假 WebGL 2：常量稳定、资源句柄为普通对象、记录 getUniformLocation / uniform1f / uniform2f */
function createFakeGl(): FakeGl {
  const constants = new Map<string, number>()
  const constant = (name: string): number => {
    const existing = constants.get(name)
    if (existing !== undefined) return existing
    const value = 0x8000 + constants.size
    constants.set(name, value)
    return value
  }
  const programs = new WeakMap<object, number>()
  let programCount = 0
  const locations = new WeakMap<object, LocationInfo>()
  const locationInfos: LocationInfo[] = []
  const uniforms: UniformCall[] = []
  const gl = new Proxy(
    {},
    {
      get(_target, property): unknown {
        if (typeof property !== 'string') return undefined
        switch (property) {
          case 'getParameter':
            return (): number => 4096
          case 'getShaderInfoLog':
          case 'getProgramInfoLog':
            return (): string => ''
          case 'getShaderParameter':
          case 'getProgramParameter':
            return (): boolean => true
          case 'checkFramebufferStatus':
            return (): number => constant('FRAMEBUFFER_COMPLETE')
          case 'createShader':
          case 'createVertexArray':
          case 'createBuffer':
          case 'createTexture':
          case 'createFramebuffer':
            return (): object => ({})
          case 'createProgram':
            return (): object => {
              const handle = {}
              programs.set(handle, programCount)
              programCount += 1
              return handle
            }
          case 'getUniformLocation':
            return (program: object, name: string): object => {
              const location = {}
              const info = { program: programs.get(program) ?? -1, name }
              locations.set(location, info)
              locationInfos.push(info)
              return location
            }
          case 'uniform1f':
            return (location: object, value: number): void => {
              const info = locations.get(location)
              if (info) uniforms.push({ ...info, value: [value] })
            }
          case 'uniform2f':
            return (location: object, x: number, y: number): void => {
              const info = locations.get(location)
              if (info) uniforms.push({ ...info, value: [x, y] })
            }
          default:
            if (/^[A-Z][A-Z0-9_]*$/.test(property)) return constant(property)
            return (): undefined => undefined
        }
      },
    },
  )
  return { gl: gl as unknown as WebGL2RenderingContext, uniforms, locations: locationInfos }
}

function createCanvas(gl: WebGL2RenderingContext): HTMLCanvasElement {
  const canvas = {
    width: 0,
    height: 0,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
    getContext: (kind: string): WebGL2RenderingContext | null => (kind === 'webgl2' ? gl : null),
  }
  return canvas as unknown as HTMLCanvasElement
}

/** 数字图集需要 document.createElement('canvas') 与 2D 上下文；node 环境下打桩 */
function stubDocument(): void {
  const ctx = {
    font: '',
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    measureText: (): { actualBoundingBoxAscent: number; actualBoundingBoxDescent: number } => ({
      actualBoundingBoxAscent: 72,
      actualBoundingBoxDescent: 0,
    }),
    clearRect: (): void => undefined,
    fillText: (): void => undefined,
  }
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
    createElement: (tag: string): object =>
      tag === 'canvas' ? { width: 0, height: 0, getContext: (kind: string): object | null => (kind === '2d' ? ctx : null) } : {},
  })
}

interface FrameScheduler {
  pending: () => boolean
  flush: (time: number) => void
}

/** 手动驱动的 requestAnimationFrame：每 flush 只跑当前排队的回调 */
function stubFrames(): FrameScheduler {
  const jobs = new Map<number, (time: number) => void>()
  let seq = 0
  vi.stubGlobal('requestAnimationFrame', (cb: (time: number) => void): number => {
    seq += 1
    jobs.set(seq, cb)
    return seq
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    jobs.delete(id)
  })
  return {
    pending: () => jobs.size > 0,
    flush: (time: number) => {
      const list = [...jobs.values()]
      jobs.clear()
      for (const cb of list) cb(time)
    },
  }
}

const EMPTY_GESTURE: RenderGesture = { draggingId: null, pressedId: null, transformingId: null }

function item(patch: Partial<RenderItem> = {}): RenderItem {
  return { id: 'a', x: 0, y: 0, rotation: 0, width: 40, height: 30, onTable: true, ...patch }
}

function internals(renderer: LighttableRenderer): RendererInternals {
  return renderer as unknown as RendererInternals
}

function visual(renderer: LighttableRenderer, id: string): TestVisual {
  const found = internals(renderer).visuals.get(id)
  if (!found) throw new Error(`没有视觉对象：${id}`)
  return found
}

/** 把循环跑到静止（每帧只跑一次已排队的回调） */
function settle(frames: FrameScheduler, ticks?: () => void): void {
  let now = 16
  while (frames.pending()) {
    frames.flush(now)
    now += 16
    ticks?.()
  }
}

let fake: FakeGl
let frames: FrameScheduler
let renderer: LighttableRenderer

beforeEach(() => {
  stubDocument()
  frames = stubFrames()
  fake = createFakeGl()
  renderer = new LighttableRenderer(createCanvas(fake.gl))
})

afterEach(() => {
  renderer.dispose()
  vi.unstubAllGlobals()
})

describe('syncItems 对账', () => {
  it('新出现且台上：建立视觉对象（presence 0、lift 0.6、目标取 store 值）', () => {
    renderer.syncItems([item({ x: 1, y: 2, rotation: 0.3, width: 40, height: 30 })])
    const v = visual(renderer, 'a')
    expect(v.presence).toBe(0)
    expect(v.lift).toBe(0.6)
    expect(v.tx).toBe(1)
    expect(v.ty).toBe(2)
    expect(v.tAngle).toBe(0.3)
    expect(v.tw).toBe(40)
    expect(v.th).toBe(30)
    expect(v.tPresence).toBe(1)
    expect(v.tLift).toBe(0)
    expect(v.leaving).toBe(false)
  })

  it('新出现但不在台上：不建视觉对象', () => {
    renderer.syncItems([item({ onTable: false })])
    expect(internals(renderer).visuals.has('a')).toBe(false)
  })

  it('台上 → 离台：目标位置/角度/尺寸不变，presence → 0、lift → 0.8', () => {
    renderer.syncItems([item({ x: -70, y: 40, rotation: 0.1, width: 40, height: 30 })])
    const v = visual(renderer, 'a')
    renderer.syncItems([item({ x: -70, y: 40, rotation: 0.1, width: 40, height: 30, onTable: false })])
    expect(v.leaving).toBe(true)
    expect(v.tx).toBe(-70)
    expect(v.ty).toBe(40)
    expect(v.tAngle).toBe(0.1)
    expect(v.tw).toBe(40)
    expect(v.th).toBe(30)
    expect(v.tPresence).toBe(0)
    expect(v.tLift).toBe(0.8)
  })

  it('离场途中又上台：复用视觉对象，并按 store 更新目标位置', () => {
    renderer.syncItems([item({ x: -70, y: 40 })])
    const v = visual(renderer, 'a')
    renderer.syncItems([item({ x: -70, y: 40, onTable: false })])
    expect(v.leaving).toBe(true)
    renderer.syncItems([item({ x: 70, y: 40, onTable: true })])
    expect(internals(renderer).visuals.get('a')).toBe(v)
    expect(v.leaving).toBe(false)
    expect(v.tx).toBe(70)
    expect(v.ty).toBe(40)
    expect(v.tPresence).toBe(1)
    expect(v.tLift).toBe(0)
  })

  it('手势进行中只更新层序、不改目标；手势结束后下一次 syncItems 才收敛', () => {
    renderer.setGesture({ draggingId: 'a', pressedId: null, transformingId: null })
    renderer.syncItems([item({ x: 0 })])
    const v = visual(renderer, 'a')
    renderer.syncItems([item({ x: 50 })])
    expect(v.tx).toBe(0)
    renderer.setGesture(EMPTY_GESTURE)
    renderer.syncItems([item({ x: 50 })])
    expect(v.tx).toBe(50)
  })

  it('层序 = 台上项在数组里的先后', () => {
    renderer.syncItems([item({ id: 'a' }), item({ id: 'b' })])
    expect(visual(renderer, 'a').order).toBe(1)
    expect(visual(renderer, 'b').order).toBe(2)
    renderer.syncItems([item({ id: 'b' }), item({ id: 'a' })])
    expect(visual(renderer, 'b').order).toBe(1)
    expect(visual(renderer, 'a').order).toBe(2)
  })

  it('项从列表消失：移除视觉对象并释放纹理', () => {
    renderer.syncItems([item()])
    renderer.uploadTexture('a', createCanvas(fake.gl))
    expect(internals(renderer).textures.has('a')).toBe(true)
    renderer.syncItems([])
    expect(internals(renderer).visuals.has('a')).toBe(false)
    expect(internals(renderer).textures.has('a')).toBe(false)
  })
})

describe('帧循环唤醒', () => {
  it('循环停住后，同值 setView 仍会请求帧并调用 tick', () => {
    renderer.resize(800, 600, 1)
    renderer.setView({ cx: 0, cy: 0, pxPerMm: 3, orientation: 'landscape' })
    renderer.setReducedMotion(true)
    let ticks = 0
    renderer.start(() => {
      ticks += 1
      return false
    })
    settle(frames)
    expect(ticks).toBeGreaterThan(0)
    expect(frames.pending()).toBe(false)

    ticks = 0
    renderer.setView({ cx: 0, cy: 0, pxPerMm: 3, orientation: 'landscape' })
    expect(frames.pending()).toBe(true)
    frames.flush(100)
    expect(ticks).toBe(1)
  })

  it('循环停住后再次 start 也会唤醒', () => {
    renderer.resize(800, 600, 1)
    renderer.setView({ cx: 0, cy: 0, pxPerMm: 3, orientation: 'landscape' })
    renderer.setReducedMotion(true)
    renderer.start(() => false)
    settle(frames)
    expect(frames.pending()).toBe(false)

    renderer.start(() => false)
    expect(frames.pending()).toBe(true)
  })

  it('循环停住后，同值 setGesture / setPointer / setLoupe 也会唤醒', () => {
    renderer.resize(800, 600, 1)
    renderer.setView({ cx: 0, cy: 0, pxPerMm: 3, orientation: 'landscape' })
    renderer.setReducedMotion(true)
    renderer.start(() => false)
    settle(frames)
    expect(frames.pending()).toBe(false)

    renderer.setGesture({ ...EMPTY_GESTURE })
    expect(frames.pending()).toBe(true)
    settle(frames)

    renderer.setPointer(null)
    expect(frames.pending()).toBe(true)
    settle(frames)

    renderer.setLoupe(false, false)
    expect(frames.pending()).toBe(true)
    settle(frames)

    renderer.setLamp(true)
    expect(frames.pending()).toBe(true)
    settle(frames)
  })
})

describe('观片镜倍率', () => {
  it('切换倍率后按新倍率重建离屏目标（2× / 3× / 4×）', () => {
    renderer.resize(800, 600, 1)
    // 宽舞台 R = 102：3× → 306
    expect(internals(renderer).loupeTarget?.size).toBe(306)
    renderer.setLoupeMagnification(2)
    expect(internals(renderer).loupe.magnification).toBe(2)
    expect(internals(renderer).loupeTarget?.size).toBe(204)
    renderer.setLoupeMagnification(4)
    expect(internals(renderer).loupeTarget?.size).toBe(408)
    // 非法值回默认 3×
    renderer.setLoupeMagnification(Number.NaN)
    expect(internals(renderer).loupe.magnification).toBe(3)
    expect(internals(renderer).loupeTarget?.size).toBe(306)
  })
})

describe('开灯响应', () => {
  it('关灯立即熄灭；开灯从 0 爬升、峰值后回落到稳定亮度', () => {
    const state = () => internals(renderer).lamp
    renderer.setLamp(false)
    expect(state()).toMatchObject({ on: false, transmission: 0, flare: 0 })

    renderer.setLamp(true)
    expect(state()).toMatchObject({ on: true, transmission: 0, flare: 0 })
    // 300 ms：电光已满、闪光到峰值（dt 每次直接推进到该时刻）
    internals(renderer).updateAnimations(300, 1000)
    expect(state().transmission).toBe(1)
    expect(state().flare).toBe(1)
    // 再推进到 1.40 s 之后：稳定亮度
    internals(renderer).updateAnimations(2000, 3000)
    expect(state()).toMatchObject({ transmission: 1, flare: 0 })
  })

  it('减少动态时开灯直接到稳定亮度', () => {
    renderer.setReducedMotion(true)
    renderer.setLamp(false)
    renderer.setLamp(true)
    expect(internals(renderer).lamp).toMatchObject({ on: true, transmission: 1, flare: 0 })
  })
})

describe('投影 uniform', () => {
  function renderPhoto(patch: Partial<TestVisual>): void {
    renderer.resize(800, 600, 1)
    renderer.setView({ cx: 0, cy: 0, pxPerMm: 3, orientation: 'landscape' })
    renderer.syncItems([item()])
    renderer.uploadTexture('a', createCanvas(fake.gl))
    const v = visual(renderer, 'a')
    v.presence = 1
    v.lift = 0
    v.pop = 0
    Object.assign(v, patch)
    fake.uniforms.length = 0
    internals(renderer).render()
  }

  function shadowUniform(name: string): UniformCall | undefined {
    const program = fake.locations.find((entry) => entry.name === 'uShadow')?.program
    return fake.uniforms.find((entry) => entry.name === name && entry.program === program)
  }

  it('uAlpha 乘上 presence（淡入 / 离场时投影与本体一起衰减）', () => {
    renderPhoto({ presence: 0.4 })
    const alpha = shadowUniform('uAlpha')
    expect(alpha?.value[0]).toBeCloseTo(shadowParams(0).alpha * 0.4, 6)
  })

  it('按下微放大时投影尺寸同步放大（与本体、遮挡列表一致）', () => {
    renderPhoto({ presence: 1, pop: 1 })
    const params = shadowParams(0)
    const pad = 2 * params.blur + 2 + Math.hypot(params.offsetX, params.offsetY)
    const bw = 40 * (1 + 0.045)
    const bh = 30 * (1 + 0.045)
    const size = shadowUniform('uSize')
    expect(size?.value[0]).toBeCloseTo(bw, 6)
    expect(size?.value[1]).toBeCloseTo(bh, 6)
    const quad = shadowUniform('uQuad')
    expect(quad?.value[0]).toBeCloseTo((bw + 2 * pad) / 2, 6)
    expect(quad?.value[1]).toBeCloseTo((bh + 2 * pad) / 2, 6)
  })
})