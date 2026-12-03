/**
 * 控制器单测的脚手架：按 RendererApi 记录调用的假渲染器（含手势 id 跳过规则的简化模拟）、手动触发的假计时器、
 * 记录型 hooks 与一键搭建函数。只供测试 import，不被任何运行时代码引用。
 */

import { useLighttableStore } from '../../../store/lighttable'
import { LighttableController } from '../controller'
import type { ControllerHooks, KeyInput, LighttableCursor, MenuAnchor, PointerInput, WheelInput } from '../controller'
import type { Rect, Vec2 } from '../geometry'
import type { RenderGesture, RenderItem, RendererApi, TextureSource, ViewUniform } from '../rendererApi'

/** 一次方法调用：名称与实参 */
export interface Call {
  name: string
  args: readonly unknown[]
}

const EMPTY_GESTURE: RenderGesture = { draggingId: null, pressedId: null, transformingId: null }

/**
 * 假渲染器：记录全部调用；targets 模拟真实渲染器对视觉目标的处理——
 * syncItems 对仍在手势里的 id 只更新层序、不改目标；setTarget 直接改临时目标。
 */
export class FakeRenderer implements RendererApi {
  readonly calls: Call[] = []
  view: ViewUniform | null = null
  gesture: RenderGesture = EMPTY_GESTURE
  pointer: { x: number; y: number } | null = null
  loupe = { active: false, touch: false }
  loupeMagnification = 3
  lampOn = true
  reducedMotion = false
  readonly targets = new Map<string, RenderItem>()
  order: string[] = []
  lastSync: readonly RenderItem[] = []
  tick: ((dtMs: number) => boolean) | null = null
  disposed = false
  stopped = false
  private readonly lostListeners = new Set<() => void>()
  private readonly restoredListeners = new Set<() => void>()

  private record(name: string, args: readonly unknown[]): void {
    this.calls.push({ name, args })
  }

  /** 某方法的全部调用 */
  callsOf(name: string): Call[] {
    return this.calls.filter((c) => c.name === name)
  }

  last(name: string): Call | undefined {
    const list = this.callsOf(name)
    return list[list.length - 1]
  }

  count(name: string): number {
    return this.callsOf(name).length
  }

  dispose(): void {
    this.disposed = true
  }

  resize(): void {
    this.record('resize', [])
  }

  setView(view: ViewUniform): void {
    this.view = view
    this.record('setView', [view])
  }

  syncItems(items: readonly RenderItem[]): void {
    this.lastSync = items
    this.record('syncItems', [items])
    const ids = new Set(items.map((i) => i.id))
    for (const id of [...this.targets.keys()]) if (!ids.has(id)) this.targets.delete(id)
    const inGesture = new Set([this.gesture.draggingId, this.gesture.pressedId, this.gesture.transformingId].filter((g): g is string => g !== null))
    for (const item of items) {
      if (inGesture.has(item.id) && this.targets.has(item.id)) continue
      this.targets.set(item.id, { ...item })
    }
    this.order = items.filter((i) => i.onTable).map((i) => i.id)
  }

  uploadTexture(id: string, source: TextureSource): void {
    this.record('uploadTexture', [id, source])
  }

  setGesture(gesture: RenderGesture): void {
    this.gesture = { ...gesture }
    this.record('setGesture', [gesture])
  }

  setTarget(id: string, patch: Partial<Pick<RenderItem, 'x' | 'y' | 'rotation' | 'width' | 'height'>>): void {
    this.record('setTarget', [id, patch])
    const current = this.targets.get(id)
    if (current) this.targets.set(id, { ...current, ...patch })
  }

  setPointer(pointer: { x: number; y: number } | null): void {
    this.pointer = pointer
    this.record('setPointer', [pointer])
  }

  setLoupe(active: boolean, touch: boolean): void {
    this.loupe = { active, touch }
    this.record('setLoupe', [active, touch])
  }

  setLoupeMagnification(magnification: number): void {
    this.loupeMagnification = magnification
    this.record('setLoupeMagnification', [magnification])
  }

  setLamp(on: boolean): void {
    this.lampOn = on
    this.record('setLamp', [on])
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotion = on
  }

  start(tick: ((dtMs: number) => boolean) | null): void {
    this.tick = tick
  }

  stop(): void {
    this.stopped = true
  }

  isAnimating(): boolean {
    return false
  }

  /** renderWorldRect 的返回值（默认 null = 渲染失败） */
  shareCanvas: HTMLCanvasElement | null = null

  renderWorldRect(
    rect: { left: number; right: number; bottom: number; top: number },
    pxPerMm: number,
  ): HTMLCanvasElement | null {
    this.record('renderWorldRect', [rect, pxPerMm])
    return this.shareCanvas
  }

  onContextLost(cb: () => void): () => void {
    this.lostListeners.add(cb)
    return () => this.lostListeners.delete(cb)
  }

  onContextRestored(cb: () => void): () => void {
    this.restoredListeners.add(cb)
    return () => this.restoredListeners.delete(cb)
  }

  /** 模拟 WebGL 上下文丢失 / 恢复事件 */
  emitContextLost(): void {
    for (const cb of this.lostListeners) cb()
  }

  emitContextRestored(): void {
    for (const cb of this.restoredListeners) cb()
  }

  listenerCount(): number {
    return this.lostListeners.size + this.restoredListeners.size
  }
}

/** 假计时器：回调排在时间轴上，测试用 advance 推进 */
export class FakeTimers {
  private nextHandle = 1
  private readonly pending = new Map<number, { fn: () => void; at: number; ms: number }>()
  now = 0

  set = (fn: () => void, ms: number): number => {
    const handle = this.nextHandle++
    this.pending.set(handle, { fn, at: this.now + ms, ms })
    return handle
  }

  clear = (handle: number): void => {
    this.pending.delete(handle)
  }

  /** 推进 ms 毫秒，按到期顺序触发回调（回调里新排的计时器若也到期会继续触发） */
  advance(ms: number): void {
    const until = this.now + ms
    let fired = true
    while (fired) {
      fired = false
      let earliest: { handle: number; at: number } | null = null
      for (const [handle, t] of this.pending) {
        if (t.at <= until && (!earliest || t.at < earliest.at)) earliest = { handle, at: t.at }
      }
      if (earliest) {
        const t = this.pending.get(earliest.handle)
        this.pending.delete(earliest.handle)
        this.now = earliest.at
        if (t) t.fn()
        fired = true
      }
    }
    this.now = until
  }

  /** 未触发的计时器数 */
  get size(): number {
    return this.pending.size
  }

  /** 未触发的计时器各自的延时 */
  pendingDelays(): number[] {
    return [...this.pending.values()].map((t) => t.ms)
  }
}

/** 记录型 hooks：全部调用进 calls，可查最后一次与次数 */
export class RecordingHooks implements ControllerHooks {
  readonly calls: Call[] = []
  /** 拖动松手时指针是否在托盘上 */
  overTray = false

  private record(name: string, args: readonly unknown[]): void {
    this.calls.push({ name, args })
  }

  callsOf(name: string): Call[] {
    return this.calls.filter((c) => c.name === name)
  }

  last<T extends unknown[]>(name: string): T | undefined {
    const list = this.callsOf(name)
    const call = list[list.length - 1]
    return call ? (call.args as T) : undefined
  }

  count(name: string): number {
    return this.callsOf(name).length
  }

  openMenu(kind: 'film' | 'table', client: Vec2, anchor: MenuAnchor): void {
    this.record('openMenu', [kind, client, anchor])
  }

  closeOverlays(): void {
    this.record('closeOverlays', [])
  }

  announce(text: string): void {
    this.record('announce', [text])
  }

  holdingChanged(holding: boolean): void {
    this.record('holdingChanged', [holding])
  }

  measureChanged(text: string | null): void {
    this.record('measureChanged', [text])
  }

  isOverTray(client: Vec2): boolean {
    this.record('isOverTray', [client])
    return this.overTray
  }

  focusAddButton(): void {
    this.record('focusAddButton', [])
  }

  focusStage(): void {
    this.record('focusStage', [])
  }

  setCursor(cursor: LighttableCursor): void {
    this.record('setCursor', [cursor])
  }

  zoomChanged(label: string, zoomed: boolean): void {
    this.record('zoomChanged', [label, zoomed])
  }

  viewChanged(): void {
    this.record('viewChanged', [])
  }

  reuploadTextures(): void {
    this.record('reuploadTextures', [])
  }

  /** 最近一次 setCursor 的值 */
  cursor(): LighttableCursor | undefined {
    return this.last<[LighttableCursor]>('setCursor')?.[0]
  }

  /** 最近一次播报文案 */
  announced(): string | undefined {
    return this.last<[string]>('announce')?.[0]
  }
}

/** 测试用的舞台左上角视口坐标 */
export const STAGE_ORIGIN: Vec2 = { x: 100, y: 50 }
/** 测试用舞台尺寸 */
export const STAGE_WIDTH = 1440
export const STAGE_HEIGHT = 844
/** 测试用内边距：四周均匀 16 */
export const STAGE_INSET: Rect = { x: 16, y: 16, width: 16, height: 16 }

export interface Harness {
  controller: LighttableController
  renderer: FakeRenderer
  timers: FakeTimers
  hooks: RecordingHooks
  /** 固定随机源的剩余值 */
  randomValues: number[]
  /** 触控长按时收到的震动时长 */
  vibrations: number[]
  /** 切换「减少动态效果」 */
  setReducedMotion(on: boolean): void
}

export interface HarnessOptions {
  reducedMotion?: boolean
  random?: readonly number[]
}

/** 搭建控制器：注入假渲染器、假计时器、记录型 hooks、固定随机源与真 store */
export function createHarness(options: HarnessOptions = {}): Harness {
  const renderer = new FakeRenderer()
  const timers = new FakeTimers()
  const hooks = new RecordingHooks()
  const randomValues = [...(options.random ?? [0.5])]
  const vibrations: number[] = []
  let reducedMotion = options.reducedMotion ?? false
  const controller = new LighttableController({
    renderer,
    store: useLighttableStore,
    hooks,
    timers,
    random: () => randomValues.shift() ?? 0.5,
    reducedMotion: () => reducedMotion,
    stageOrigin: () => STAGE_ORIGIN,
    vibrate: (ms) => vibrations.push(ms),
  })
  return {
    controller,
    renderer,
    timers,
    hooks,
    randomValues,
    vibrations,
    setReducedMotion: (on) => {
      reducedMotion = on
    },
  }
}

/** 指针输入：舞台坐标 (x, y)，视口坐标 = 舞台坐标 + STAGE_ORIGIN */
export interface PointerPatch {
  id?: number
  button?: number
  buttons?: number
  shift?: boolean
  ctrl?: boolean
  meta?: boolean
  alt?: boolean
}

export const mouse = (x: number, y: number, patch: PointerPatch = {}): PointerInput => ({
  x,
  y,
  id: patch.id ?? 1,
  type: 'mouse',
  button: patch.button ?? 0,
  buttons: patch.buttons ?? 1,
  clientX: x + STAGE_ORIGIN.x,
  clientY: y + STAGE_ORIGIN.y,
  shift: patch.shift ?? false,
  ctrl: patch.ctrl ?? false,
  meta: patch.meta ?? false,
  alt: patch.alt ?? false,
})

/** 悬停移动（无按键） */
export const hover = (x: number, y: number, patch: PointerPatch = {}): PointerInput => mouse(x, y, { ...patch, buttons: 0, button: -1 })

export const touch = (id: number, x: number, y: number, patch: PointerPatch = {}): PointerInput => ({
  ...mouse(x, y, patch),
  id,
  type: 'touch',
})

/** 滚轮输入 */
export const wheel = (x: number, y: number, deltaY: number, patch: Partial<WheelInput> = {}): WheelInput => ({
  x,
  y,
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrl: false,
  meta: false,
  shift: false,
  ...patch,
})

/** 按键输入 */
export const key = (k: string, patch: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  code: patch.code ?? '',
  shift: false,
  ctrl: false,
  meta: false,
  alt: false,
  repeat: false,
  ...patch,
})
