/**
 * 观片台控制器的契约测试：用假渲染器 / 假计时器 / 记录型 hooks / 真 store，覆盖 31-controller.md 第 8 节的 18 组行为。
 * 舞台为 1440×844、内边距四周 16。默认照片是 135 仅画幅横放（36 × 24 mm），落在台面中心 (0, 0)。
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { useLighttableStore, type LighttableItem } from '../../store/lighttable'
import { ZOOM_DURATION } from './anim'
import { zoomLabel, type MenuAnchor } from './controller'
import { frameOf, scaleLimits } from './formats'
import { fitPxPerMm, screenToWorld, worldToScreen, type Vec2 } from './geometry'
import type { RenderItem } from './rendererApi'
import {
  STAGE_HEIGHT,
  STAGE_INSET,
  STAGE_ORIGIN,
  STAGE_WIDTH,
  createHarness,
  hover,
  key,
  mouse,
  touch,
  wheel,
  type Harness,
  type HarnessOptions,
} from './testing/fakes'

/** 默认 135 照片：3000 × 2000 → 仅画幅横放 36 × 24 mm */
const photo = (id: string, patch: Partial<LighttableItem> = {}): LighttableItem => ({
  id,
  name: id,
  file: new Blob(['x'], { type: 'image/jpeg' }),
  thumbUrl: '',
  pxWidth: 3000,
  pxHeight: 2000,
  border: false,
  format: '135',
  kinds: null,
  free: false,
  scale: 1,
  rotation: 0,
  onTable: true,
  x: 0,
  y: 0,
  ...patch,
})

const state = () => useLighttableStore.getState()

const seed = (...items: LighttableItem[]): void => {
  useLighttableStore.setState({ items, selectedId: null })
}

const getItem = (id: string): LighttableItem => {
  const found = state().items.find((i) => i.id === id)
  if (!found) throw new Error(`测试失败：找不到照片 ${id}`)
  return found
}

const order = (): string[] => state().items.map((i) => i.id)

const view = (h: Harness) => h.controller.getView()

const stageCenter = (): Vec2 => ({ x: STAGE_WIDTH / 2, y: STAGE_HEIGHT / 2 })

const toScreen = (h: Harness, world: Vec2): Vec2 => worldToScreen(world, h.controller.getView())

const toWorld = (h: Harness, x: number, y: number): Vec2 => screenToWorld({ x, y }, h.controller.getView())

const halfOfItem = (id: string): Vec2 => {
  const frame = frameOf(getItem(id))
  return { x: frame.width / 2, y: frame.height / 2 }
}

const setup = (options: HarnessOptions = {}): Harness => {
  const h = createHarness(options)
  h.controller.resize(STAGE_WIDTH, STAGE_HEIGHT, STAGE_INSET)
  return h
}

/** 取某张照片最近一次 setTarget 的补丁 */
const lastTarget = (h: Harness, id: string): Partial<RenderItem> => {
  const calls = h.renderer.callsOf('setTarget').filter((c) => c.args[0] === id)
  const last = calls[calls.length - 1]
  if (!last) throw new Error(`没有 ${id} 的 setTarget 调用`)
  return last.args[1] as Partial<RenderItem>
}

/** 取假渲染器里某张照片的当前目标 */
const targetOf = (h: Harness, id: string): RenderItem => {
  const target = h.renderer.targets.get(id)
  if (!target) throw new Error(`没有 ${id} 的渲染目标`)
  return target
}

type OpenMenuCall = ['film' | 'table', Vec2, MenuAnchor]

const lastMenu = (h: Harness): OpenMenuCall => {
  const call = h.hooks.last<OpenMenuCall>('openMenu')
  if (!call) throw new Error('没有 openMenu 调用')
  return call
}

beforeEach(() => {
  useLighttableStore.setState({
    items: [],
    selectedId: null,
    tool: 'drag',
    loupe: false,
    loupeZoom: 3,
    lampOn: true,
    loading: false,
    notice: '',
    error: '',
    storageWarning: '',
    picker: null,
    tableOrientation: 'landscape',
  })
})

describe('1 拖动模式', () => {
  it('按下即松开只选中，不改变层序', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y))
    expect(h.renderer.gesture.pressedId).toBe('a')
    h.controller.pointerUp(mouse(center.x, center.y))
    expect(state().selectedId).toBe('a')
    expect(order()).toEqual(['a', 'b'])
    expect(h.renderer.gesture).toEqual({ draggingId: null, pressedId: null, transformingId: null })
  })

  it('拖过阈值后只更新渲染目标，store 不变', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(740, 422))
    expect(h.renderer.gesture.draggingId).toBe('a')
    expect(lastTarget(h, 'a').x).toBeCloseTo(20 / view(h).pxPerMm, 6)
    expect(getItem('a').x).toBe(0)
    expect(state().selectedId).toBeNull()
  })

  it('松手提交 transformItem 并置顶，提交前已清手势', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(740, 422))
    // 起手置顶（参考站 rn）是一次性动作，提交顺序铁律只约束提交点的 store 写入
    const gestureAtChange: Array<string | null> = []
    const unsubscribe = useLighttableStore.subscribe(() => gestureAtChange.push(h.renderer.gesture.draggingId))
    h.controller.pointerUp(mouse(740, 422))
    unsubscribe()
    expect(getItem('a').x).toBeCloseTo(20 / view(h).pxPerMm, 6)
    expect(order()).toEqual(['b', 'a'])
    expect(state().selectedId).toBe('a')
    expect(gestureAtChange.length).toBeGreaterThan(0)
    expect(gestureAtChange.every((g) => g === null)).toBe(true)
  })

  it('松手在托盘上时取下并播报', () => {
    const h = setup()
    seed(photo('a'))
    h.hooks.overTray = true
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(740, 422))
    h.controller.pointerUp(mouse(740, 422))
    expect(getItem('a').onTable).toBe(false)
    expect(h.hooks.announced()).toBe('a · 135 已从观片台取下。')
  })

  it('未放大时拖空白无动作', () => {
    const h = setup()
    seed(photo('a', { x: 60 }))
    const before = view(h)
    h.controller.pointerDown(mouse(100, 100))
    h.controller.pointerMove(mouse(200, 120))
    h.controller.pointerUp(mouse(200, 120))
    expect(view(h)).toEqual(before)
    expect(h.renderer.count('setTarget')).toBe(0)
    expect(state().selectedId).toBeNull()
  })

  it('放大后拖空白平移：向右拖 cx 减小，超出范围被钳制', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    const px = view(h).pxPerMm
    h.controller.pointerDown(mouse(400, 300))
    h.controller.pointerMove(mouse(500, 300))
    expect(view(h).cx).toBeCloseTo(-100 / px, 6)
    h.controller.pointerMove(mouse(5000, 300))
    expect(view(h).cx).toBeGreaterThan(-156.1)
    h.controller.pointerUp(mouse(5000, 300))
  })

  it('旋转 90° 的照片拖到边缘时按旋转外接框钳制', () => {
    const h = setup()
    // 36 × 24 旋转 90° 后外接半高 18：中心最多到 y = 105 − 18 = 87
    seed(photo('a', { y: 87, rotation: Math.PI / 2 }))
    const center = toScreen(h, { x: 0, y: 87 })
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(mouse(center.x, center.y - 200))
    expect(lastTarget(h, 'a').y).toBeCloseTo(87, 6)
    h.controller.pointerUp(mouse(center.x, center.y - 200))
    expect(getItem('a').y).toBeCloseTo(87, 6)
  })

  it('拖动开始时起手置顶，不必等松手', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 30 }))
    expect(order()).toEqual(['a', 'b'])
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(mouse(center.x + 10, center.y))
    expect(order()).toEqual(['b', 'a'])
    h.controller.pointerUp(mouse(center.x + 10, center.y))
  })

  it('Ctrl + 左键在舞台上被忽略', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y, { ctrl: true }))
    h.controller.pointerMove(mouse(center.x + 40, center.y, { ctrl: true }))
    h.controller.pointerUp(mouse(center.x + 40, center.y, { ctrl: true }))
    expect(h.renderer.count('setGesture')).toBe(0)
    expect(h.renderer.count('setTarget')).toBe(0)
    expect(state().selectedId).toBeNull()
    expect(getItem('a').x).toBe(0)
  })
})

describe('2 角点缩放', () => {
  it('以对角为锚向外拖动放大；进行中显示尺寸，松手置空并播报', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const anchor = { x: -half.x, y: half.y }
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    h.controller.pointerMove(mouse(br.x + 30, br.y + 30))
    expect(lastTarget(h, 'a').width).toBeGreaterThan(36)
    expect(getItem('a').scale).toBe(1)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toContain(' × ')
    h.controller.pointerUp(mouse(br.x + 30, br.y + 30))
    const after = getItem('a')
    expect(after.scale).toBeGreaterThan(1)
    const frame = frameOf(after)
    expect(after.x - frame.width / 2).toBeCloseTo(anchor.x, 6)
    expect(after.y + frame.height / 2).toBeCloseTo(anchor.y, 6)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()
    expect(h.hooks.announced()).toContain('，现在是 ')
    expect(h.hooks.announced()).toContain(' mm。')
  })

  it('按住手柄不动时不提交、scale 不跳变', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    h.controller.pointerUp(mouse(br.x, br.y))
    expect(getItem('a').scale).toBe(1)
    expect(h.renderer.count('setTarget')).toBe(0)
  })

  it('回拖到 1 附近时 scale 吸附到 1', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const length = Math.hypot(half.x, half.y)
    const dir = { x: half.x / length, y: -half.y / length }
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    const inward = toScreen(h, { x: half.x - dir.x * 1.5, y: -half.y - dir.y * 1.5 })
    h.controller.pointerMove(mouse(inward.x, inward.y))
    expect(lastTarget(h, 'a').width).toBeCloseTo(36, 6)
    h.controller.pointerUp(mouse(inward.x, inward.y))
    expect(getItem('a').scale).toBe(1)
  })

  it('自由照片角点缩放只钳范围，不吸附到 1（契约 5.6 同 store）', () => {
    const h = setup()
    seed(photo('a', { format: null, free: true }))
    const half = halfOfItem('a')
    const len = Math.hypot(half.x, half.y)
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    // 沿对角线向内 1 mm：投影比 = (len − 1) / len ≈ 0.977，在 4% 吸附窗口内
    const inward = toScreen(h, { x: half.x - half.x / len, y: -half.y + half.y / len })
    h.controller.pointerMove(mouse(inward.x, inward.y))
    expect(getItem('a').scale).toBe(1)
    h.controller.pointerUp(mouse(inward.x, inward.y))
    // 角点按下时的对角线投影 = 2·len，向内 1 mm 后 = 2·len − 1
    expect(getItem('a').scale).toBeCloseTo((2 * len - 1) / (2 * len), 5)
  })

  it('放大受 scaleLimits 钳制', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    h.controller.pointerMove(mouse(br.x + 5000, br.y + 5000))
    h.controller.pointerUp(mouse(br.x + 5000, br.y + 5000))
    const max = scaleLimits({ width: 36, height: 24 }).max
    expect(getItem('a').scale).toBeCloseTo(max, 6)
  })
})

describe('3 点击模式', () => {
  it('从偏离中心 10 mm 处拿起，移动后目标中心 = 指针 + 抓取偏移', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(true)
    expect(h.renderer.gesture.draggingId).toBe('a')
    const at = toScreen(h, { x: 20, y: 5 })
    h.controller.pointerMove(mouse(at.x, at.y))
    expect(lastTarget(h, 'a').x).toBeCloseTo(10, 6)
    expect(lastTarget(h, 'a').y).toBeCloseTo(5, 6)
    expect(getItem('a').x).toBe(0)
  })

  it('空白处松手（鼠标）放下并置顶，保持抓取偏移', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    h.controller.pointerUp(mouse(grab.x, grab.y))
    const blank = toScreen(h, { x: 50, y: 0 })
    h.controller.pointerDown(mouse(blank.x, blank.y))
    h.controller.pointerUp(mouse(blank.x, blank.y))
    expect(getItem('a').x).toBeCloseTo(40, 6)
    expect(order()).toEqual(['b', 'a'])
    expect(state().selectedId).toBe('a')
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
  })

  it('空白处松手（触控）落在抬起点', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(touch(1, grab.x, grab.y))
    h.controller.pointerUp(touch(1, grab.x, grab.y))
    const blank = toScreen(h, { x: 50, y: 0 })
    h.controller.pointerDown(touch(2, blank.x, blank.y))
    h.controller.pointerUp(touch(2, blank.x, blank.y))
    expect(getItem('a').x).toBeCloseTo(50, 6)
  })

  it('拿起期间命中函数为空：按在别的照片上也算空白', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    h.controller.pointerUp(mouse(grab.x, grab.y))
    const onB = toScreen(h, { x: 60, y: 0 })
    h.controller.pointerDown(mouse(onB.x, onB.y))
    h.controller.pointerUp(mouse(onB.x, onB.y))
    expect(getItem('b').x).toBe(60)
    expect(getItem('a').x).toBeCloseTo(50, 6)
    expect(state().selectedId).toBe('a')
  })

  it('Esc 放回原位且 store 不变', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    const far = toScreen(h, { x: 30, y: 0 })
    h.controller.pointerMove(mouse(far.x, far.y))
    expect(h.controller.keyDown(key('Escape'))).toBe(true)
    expect(getItem('a').x).toBe(0)
    expect(targetOf(h, 'a').x).toBe(0)
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
  })

  it('点击托盘时取下', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    h.controller.dropHeldOnTray()
    expect(getItem('a').onTable).toBe(false)
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
  })

  it('点击模式精确角点是缩放', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    h.controller.pointerMove(mouse(br.x + 30, br.y + 30))
    expect(h.renderer.gesture.transformingId).toBe('a')
    expect(lastTarget(h, 'a').width).toBeGreaterThan(36)
    h.controller.pointerUp(mouse(br.x + 30, br.y + 30))
    expect(getItem('a').scale).toBeGreaterThan(1)
  })

  it('点击模式角外 10 px 是旋转而不是缩放（不要求按下点命中照片）', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 30 }))
    h.controller.setTool('click')
    const half = halfOfItem('b')
    const len = Math.hypot(half.x, half.y)
    const unit = { x: half.x / len, y: -half.y / len }
    const br = toScreen(h, { x: 30 + half.x, y: -half.y })
    const start = { x: br.x + unit.x * 10, y: br.y + unit.y * 10 }
    h.controller.pointerDown(mouse(start.x, start.y))
    expect(h.hooks.cursor()).toMatch(/^rotate-[0-7]$/)
    h.controller.pointerMove(mouse(start.x + 20, start.y + 20))
    // 作用于最上层命中的 b，且是旋转（没有 width 目标）而不是缩放
    expect(h.renderer.gesture.transformingId).toBe('b')
    expect(lastTarget(h, 'b').width).toBeUndefined()
    h.controller.pointerUp(mouse(start.x + 20, start.y + 20))
    expect(getItem('b').scale).toBe(1)
    expect(getItem('a').scale).toBe(1)
  })

  it('角点手柄按下后不移动直接松开：拖动模式选中，点击模式拿起', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    h.controller.pointerUp(mouse(br.x, br.y))
    expect(state().selectedId).toBe('a')

    const h2 = setup()
    seed(photo('a'))
    h2.controller.setTool('click')
    const corner2 = toScreen(h2, { x: half.x, y: -half.y })
    h2.controller.pointerDown(mouse(corner2.x, corner2.y))
    h2.controller.pointerUp(mouse(corner2.x, corner2.y))
    expect(h2.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(true)
    expect(state().selectedId).toBe('a')
    expect(h2.renderer.gesture.draggingId).toBe('a')
  })

  it('点击模式拿起时选中并置顶，期间按 R 作用于拿起的照片', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 30 }))
    h.controller.setTool('click')
    state().select('b')
    const grab = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    expect(state().selectedId).toBe('a')
    expect(order()).toEqual(['b', 'a'])
    expect(h.controller.keyDown(key('r'))).toBe(true)
    expect(getItem('a').rotation).toBeCloseTo(-Math.PI / 2, 6)
    expect(getItem('b').rotation).toBe(0)
  })

  it('点击模式下拿起照片拖动时不平移视口（即使已放大）', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    h.controller.zoomTo(2, stageCenter(), false)
    const before = view(h)
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(mouse(center.x + 40, center.y))
    expect(view(h).cx).toBeCloseTo(before.cx, 6)
    expect(view(h).cy).toBeCloseTo(before.cy, 6)
    expect(lastTarget(h, 'a').x).toBeCloseTo(40 / before.pxPerMm, 6)
    h.controller.pointerUp(mouse(center.x + 40, center.y))
  })

  /** 点击模式从角外 17 px 处开始旋转，移动到相对中心的目标角度 */
  const startRotate = (h: Harness): { start: Vec2; center: Vec2 } => {
    const half = halfOfItem('a')
    const length = Math.hypot(half.x, half.y)
    const unit = { x: half.x / length, y: half.y / length }
    const corner = toScreen(h, { x: half.x, y: -half.y })
    const start = { x: corner.x + unit.x * 17, y: corner.y + unit.y * 17 }
    h.controller.setTool('click')
    h.controller.pointerDown(mouse(start.x, start.y))
    return { start, center: { x: 0, y: 0 } }
  }

  const rotateTo = (h: Harness, start: Vec2, center: Vec2, deltaDeg: number, shift = false): Vec2 => {
    const pressWorld = toWorld(h, start.x, start.y)
    const phi0 = Math.atan2(pressWorld.y - center.y, pressWorld.x - center.x)
    const phi1 = phi0 + (deltaDeg * Math.PI) / 180
    const target = toScreen(h, { x: center.x + 40 * Math.cos(phi1), y: center.y + 40 * Math.sin(phi1) })
    h.controller.pointerMove(mouse(target.x, target.y, { shift }))
    return target
  }

  it('旋转默认自由（−26° 不吸附）', () => {
    const h = setup()
    seed(photo('a'))
    const { start, center } = startRotate(h)
    const target = rotateTo(h, start, center, -26)
    expect(h.renderer.gesture.transformingId).toBe('a')
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBe('-26°')
    h.controller.pointerUp(mouse(target.x, target.y))
    expect(getItem('a').rotation).toBeCloseTo((-26 * Math.PI) / 180, 6)
    expect(h.hooks.announced()).toBe('a · 135，现在 -26°。')
  })

  it('旋转离 90° 不到 4° 时吸附（88° → 90°）', () => {
    const h = setup()
    seed(photo('a'))
    const { start, center } = startRotate(h)
    const target = rotateTo(h, start, center, 88)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBe('90°')
    h.controller.pointerUp(mouse(target.x, target.y))
    expect(getItem('a').rotation).toBeCloseTo(Math.PI / 2, 6)
    expect(h.hooks.announced()).toBe('a · 135，现在 90°。')
  })

  it('按住 Shift 旋转吸附到 15° 网格', () => {
    const h = setup()
    seed(photo('a'))
    const { start, center } = startRotate(h)
    const target = rotateTo(h, start, center, 20, true)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBe('15°')
    h.controller.pointerUp(mouse(target.x, target.y))
    expect(getItem('a').rotation).toBeCloseTo(Math.PI / 12, 6)
  })

  it('已放大时点空白拖动平移', () => {
    const h = setup()
    seed(photo('a', { x: 100 }))
    h.controller.setTool('click')
    h.controller.zoomTo(2, stageCenter(), false)
    const px = view(h).pxPerMm
    h.controller.pointerDown(mouse(100, 100))
    h.controller.pointerMove(mouse(200, 100))
    expect(view(h).cx).toBeCloseTo(-100 / px, 6)
    h.controller.pointerUp(mouse(200, 100))
  })
})

describe('4 滚轮', () => {
  it('Ctrl + 滚轮以光标为锚缩放，锚点世界坐标不变', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    const anchor = { x: 500, y: 300 }
    const before = toWorld(h, anchor.x, anchor.y)
    h.controller.wheel(wheel(anchor.x, anchor.y, -20, { ctrl: true }))
    const after = toWorld(h, anchor.x, anchor.y)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
    expect(h.controller.getZoom()).toBeCloseTo(2 * Math.exp(0.2), 6)
    for (let i = 0; i < 20; i++) h.controller.wheel(wheel(anchor.x, anchor.y, -60, { ctrl: true }))
    expect(h.controller.getZoom()).toBe(8)
  })

  it('普通滚轮仅在放大时平移：deltaY > 0 → cy 减小', () => {
    const h = setup()
    seed()
    const before = view(h)
    h.controller.wheel(wheel(500, 300, 100))
    expect(view(h)).toEqual(before)
    h.controller.zoomTo(2, stageCenter(), false)
    const px = view(h).pxPerMm
    const cy0 = view(h).cy
    h.controller.wheel(wheel(500, 300, 100))
    expect(view(h).cy).toBeCloseTo(cy0 - 100 / px, 6)
  })

  it('Shift + 滚轮转为横向平移', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    const px = view(h).pxPerMm
    const cy0 = view(h).cy
    h.controller.wheel(wheel(500, 300, 100, { shift: true }))
    expect(view(h).cx).toBeCloseTo(100 / px, 6)
    expect(view(h).cy).toBeCloseTo(cy0, 6)
  })

  it('deltaMode 按行 / 页换算（缩放比例一致）', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.wheel(wheel(500, 300, -18, { ctrl: true }))
    const lineZoom = h.controller.getZoom()
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.wheel(wheel(500, 300, -1, { ctrl: true, deltaMode: 1 }))
    expect(h.controller.getZoom()).toBeCloseTo(lineZoom, 6)
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.wheel(wheel(500, 300, -1, { ctrl: true, deltaMode: 2 }))
    const pageZoom = h.controller.getZoom()
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.wheel(wheel(500, 300, -60, { ctrl: true }))
    expect(h.controller.getZoom()).toBeCloseTo(pageZoom, 6)
  })

  it('普通滚轮不打断进行中的缩放动画（首帧前后都一样）', () => {
    const h = setup()
    seed()
    const point = { x: 700, y: 400 }
    // 动画首帧前到达的普通滚轮也不能取消动画
    h.controller.doubleClick(mouse(point.x, point.y))
    h.controller.wheel(wheel(point.x, point.y, 100))
    expect(h.controller.tick(10)).toBe(true)
    h.controller.wheel(wheel(point.x, point.y, 100))
    expect(h.controller.tick(ZOOM_DURATION / 4)).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(2.5, 6)
  })
})

describe('5 双击', () => {
  it('双击空白放大到 2.5，动画由 tick 推进且锚点世界坐标不变', () => {
    const h = setup()
    seed()
    const point = { x: 730, y: 430 }
    const anchorWorld = toWorld(h, point.x, point.y)
    h.controller.doubleClick(mouse(point.x, point.y))
    expect(h.controller.getZoom()).toBe(1)
    h.controller.tick(ZOOM_DURATION / 2)
    const mid = h.controller.getZoom()
    expect(mid).toBeGreaterThan(1)
    expect(mid).toBeLessThan(2.5)
    const still = toWorld(h, point.x, point.y)
    expect(still.x).toBeCloseTo(anchorWorld.x, 6)
    expect(still.y).toBeCloseTo(anchorWorld.y, 6)
    h.controller.tick(ZOOM_DURATION / 2)
    expect(h.controller.getZoom()).toBeCloseTo(2.5, 6)
    h.controller.doubleClick(mouse(point.x, point.y))
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1, 6)
  })

  it('减少动态效果时瞬跳', () => {
    const h = setup({ reducedMotion: true })
    seed()
    const point = { x: 730, y: 430 }
    const anchorWorld = toWorld(h, point.x, point.y)
    h.controller.doubleClick(mouse(point.x, point.y))
    expect(h.controller.getZoom()).toBeCloseTo(2.5, 6)
    const after = toWorld(h, point.x, point.y)
    expect(after.x).toBeCloseTo(anchorWorld.x, 6)
    expect(after.y).toBeCloseTo(anchorWorld.y, 6)
  })

  it('双击照片无动作（动画结束后仍停在适合窗口）', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.doubleClick(mouse(center.x, center.y))
    expect(h.controller.getZoom()).toBe(1)
    expect(h.controller.tick(ZOOM_DURATION)).toBe(false)
    // tick 在动画完成时同样返回 false，必须断言缩放值没有变，否则删掉照片判定也测不出来
    expect(h.controller.getZoom()).toBe(1)
  })
})

describe('6 键盘缩放与文案', () => {
  it('键盘缩放以舞台中心为锚，中心世界点不变；+ / -', () => {
    const h = setup()
    seed()
    const center = stageCenter()
    const before = toWorld(h, center.x, center.y)
    expect(h.controller.keyDown(key('+'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1.5, 6)
    const after = toWorld(h, center.x, center.y)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
    expect(h.controller.keyDown(key('-'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1, 6)
  })

  it('放大并平移后按 +，舞台中心下的世界点仍不变', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.pointerDown(mouse(400, 300))
    h.controller.pointerMove(mouse(300, 300))
    h.controller.pointerUp(mouse(300, 300))
    const center = stageCenter()
    const before = toWorld(h, center.x, center.y)
    expect(before.x).not.toBeCloseTo(0, 6)
    h.controller.keyDown(key('+'))
    h.controller.tick(ZOOM_DURATION)
    const after = toWorld(h, center.x, center.y)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
  })

  it('zoomLabel 文案', () => {
    expect(zoomLabel(1)).toBe('适合窗口')
    expect(zoomLabel(1.009)).toBe('适合窗口')
    expect(zoomLabel(1.5)).toBe('1.5×')
    expect(zoomLabel(8)).toBe('8.0×')
  })

  it('zoomChanged 只在文案或是否放大变化时触发；首次 resize 必触发一次', () => {
    const h = createHarness()
    h.controller.resize(STAGE_WIDTH, STAGE_HEIGHT, STAGE_INSET)
    expect(h.hooks.callsOf('zoomChanged')).toHaveLength(1)
    expect(h.hooks.last<[string, boolean]>('zoomChanged')).toEqual(['适合窗口', false])
    h.controller.resize(STAGE_WIDTH, STAGE_HEIGHT, STAGE_INSET)
    expect(h.hooks.callsOf('zoomChanged')).toHaveLength(1)
    h.controller.zoomTo(2, stageCenter(), false)
    expect(h.hooks.callsOf('zoomChanged')).toHaveLength(2)
    expect(h.hooks.last<[string, boolean]>('zoomChanged')).toEqual(['2.0×', true])
    h.controller.zoomTo(2.04, stageCenter(), false)
    expect(h.hooks.callsOf('zoomChanged')).toHaveLength(2)
    h.controller.zoomTo(2.1, stageCenter(), false)
    expect(h.hooks.callsOf('zoomChanged')).toHaveLength(3)
    expect(h.hooks.last<[string, boolean]>('zoomChanged')).toEqual(['2.1×', true])
  })
})

describe('7 触控', () => {
  it('长按 110 ms 出按下态、480 ms 选中并打开底片菜单、震动；之后移动不拖动', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x, center.y))
    expect([...h.timers.pendingDelays()].sort((p, q) => p - q)).toEqual([110, 480])
    h.timers.advance(110)
    expect(h.renderer.gesture.pressedId).toBe('a')
    h.timers.advance(370)
    expect(state().selectedId).toBe('a')
    const [kind, , anchor] = lastMenu(h)
    expect(kind).toBe('film')
    expect(anchor.touch).toBe(true)
    expect(anchor.film).not.toBeNull()
    expect(h.vibrations).toEqual([8])
    expect(h.renderer.gesture.pressedId).toBeNull()
    h.controller.pointerMove(touch(1, center.x + 80, center.y))
    expect(h.renderer.count('setTarget')).toBe(0)
    expect(getItem('a').x).toBe(0)
    h.controller.pointerUp(touch(1, center.x + 80, center.y))
  })

  it('第二根手指按下时先提交进行中的拖动', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x, center.y))
    h.controller.pointerMove(touch(1, center.x + 40, center.y))
    expect(getItem('a').x).toBe(0)
    h.controller.pointerDown(touch(2, center.x + 200, center.y + 100))
    expect(getItem('a').x).toBeCloseTo(40 / view(h).pxPerMm, 6)
    h.controller.pointerUp(touch(1, center.x + 40, center.y))
    h.controller.pointerUp(touch(2, center.x + 200, center.y + 100))
  })

  it('点击模式下双指变换照片（旋转 + 缩放），松手提交', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x - 20, center.y))
    h.controller.pointerDown(touch(2, center.x + 20, center.y))
    expect(h.renderer.gesture.transformingId).toBe('a')
    h.controller.pointerMove(touch(1, center.x - 40, center.y))
    h.controller.pointerMove(touch(2, center.x + 80, center.y))
    expect(lastTarget(h, 'a').width).toBeCloseTo(72, 6)
    h.controller.pointerUp(touch(1, center.x - 40, center.y))
    expect(getItem('a').scale).toBeCloseTo(2, 6)
    expect(getItem('a').rotation).toBeCloseTo(0, 6)
  })

  it('其余情况双指缩放视口；结束后剩余手指被忽略', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x - 20, center.y))
    h.controller.pointerDown(touch(2, center.x + 20, center.y))
    h.controller.pointerMove(touch(1, center.x - 60, center.y))
    expect(h.controller.getZoom()).toBeCloseTo(2, 6)
    const pxAfter = view(h).pxPerMm
    h.controller.pointerUp(touch(1, center.x - 60, center.y))
    h.controller.pointerMove(touch(2, center.x + 200, center.y))
    expect(view(h).pxPerMm).toBeCloseTo(pxAfter, 6)
    h.controller.pointerUp(touch(2, center.x + 200, center.y))
    expect(getItem('a').x).toBe(0)
  })

  it('双指进行中第三根手指按下不重建手势，临时目标不跳回提交态', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x - 20, center.y))
    h.controller.pointerDown(touch(2, center.x + 20, center.y))
    h.controller.pointerMove(touch(1, center.x - 40, center.y))
    h.controller.pointerMove(touch(2, center.x + 80, center.y))
    expect(lastTarget(h, 'a').width).toBeCloseTo(72, 6)
    h.controller.pointerDown(touch(3, center.x, center.y + 100))
    h.controller.pointerMove(touch(2, center.x + 85, center.y))
    // 仍以第一、二指的距离为基准，不会跳回 store 里的 scale = 1
    expect(lastTarget(h, 'a').width).toBeGreaterThan(70)
    h.controller.pointerUp(touch(1, center.x - 40, center.y))
    h.controller.pointerUp(touch(2, center.x + 85, center.y))
    h.controller.pointerUp(touch(3, center.x, center.y + 100))
  })

  it('角点缩放中按第二根手指先提交 transformItem', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(touch(1, br.x, br.y))
    h.controller.pointerMove(touch(1, br.x + 30, br.y + 30))
    expect(h.renderer.gesture.transformingId).toBe('a')
    h.controller.pointerDown(touch(2, 200, 200))
    expect(getItem('a').scale).toBeGreaterThan(1)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()
    h.controller.pointerUp(touch(1, br.x + 30, br.y + 30))
    h.controller.pointerUp(touch(2, 200, 200))
  })

  it('旋转中按第二根手指先提交 transformItem', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const half = halfOfItem('a')
    const len = Math.hypot(half.x, half.y)
    const unit = { x: half.x / len, y: -half.y / len }
    const corner = toScreen(h, { x: half.x, y: -half.y })
    const start = { x: corner.x + unit.x * 17, y: corner.y + unit.y * 17 }
    h.controller.pointerDown(mouse(start.x, start.y))
    const pressWorld = toWorld(h, start.x, start.y)
    const phi0 = Math.atan2(pressWorld.y, pressWorld.x)
    const phi1 = phi0 + (-26 * Math.PI) / 180
    const target = toScreen(h, { x: 40 * Math.cos(phi1), y: 40 * Math.sin(phi1) })
    h.controller.pointerMove(mouse(target.x, target.y))
    expect(h.renderer.gesture.transformingId).toBe('a')
    h.controller.pointerDown(touch(2, 200, 200))
    expect(getItem('a').rotation).toBeCloseTo((-26 * Math.PI) / 180, 6)
    expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()
    h.controller.pointerUp(mouse(target.x, target.y))
    h.controller.pointerUp(touch(2, 200, 200))
  })

  it('点击模式拿起后第二根手指按下会先放回拿起的照片', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(true)
    const far = toScreen(h, { x: 30, y: 0 })
    h.controller.pointerMove(mouse(far.x, far.y))
    h.controller.pointerDown(touch(2, 200, 200))
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
    expect(getItem('a').x).toBe(0)
    expect(h.renderer.gesture.draggingId).toBeNull()
    h.controller.pointerUp(mouse(far.x, far.y))
    h.controller.pointerUp(touch(2, 200, 200))
  })

  it('无关指针的 pointerCancel 不影响进行中的拖动', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(740, 422))
    expect(h.renderer.gesture.draggingId).toBe('a')
    h.controller.pointerCancel(touch(99, 100, 100))
    expect(h.renderer.gesture.draggingId).toBe('a')
    h.controller.pointerMove(mouse(760, 422))
    h.controller.pointerUp(mouse(760, 422))
    expect(getItem('a').x).toBeCloseTo(40 / view(h).pxPerMm, 6)
  })

  it('触控按在角点手柄上同样挂长按计时器，480 ms 选中并开底片菜单', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(touch(1, br.x, br.y))
    expect([...h.timers.pendingDelays()].sort((p, q) => p - q)).toEqual([110, 480])
    h.timers.advance(480)
    expect(state().selectedId).toBe('a')
    expect(lastMenu(h)[0]).toBe('film')
    expect(h.vibrations).toEqual([8])
    h.controller.pointerUp(touch(1, br.x, br.y))
  })

  it('pointerCancel 回滚拿起的照片', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    const far = toScreen(h, { x: 30, y: 0 })
    h.controller.pointerMove(mouse(far.x, far.y))
    h.controller.pointerCancel(mouse(far.x, far.y))
    expect(getItem('a').x).toBe(0)
    expect(targetOf(h, 'a').x).toBe(0)
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
  })

  it('放大镜下按下显示、抬起隐藏，且不触发长按', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    h.controller.setLoupe(true)
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x, center.y))
    expect(h.renderer.pointer).not.toBeNull()
    expect(h.renderer.loupe).toEqual({ active: true, touch: true })
    expect(h.timers.size).toBe(0)
    h.controller.pointerUp(touch(1, center.x, center.y))
    expect(h.renderer.pointer).toBeNull()
    expect(h.hooks.count('openMenu')).toBe(0)
  })
})

describe('8 Safari 双指手势', () => {
  it('有指针按下时整个手势被忽略', () => {
    const h = setup()
    seed()
    h.controller.pointerDown(touch(1, 700, 400))
    h.controller.gestureStart(touch(9, 700, 400))
    h.controller.gestureChange(2, touch(9, 700, 400))
    expect(h.controller.getZoom()).toBe(1)
    h.controller.gestureEnd()
    h.controller.pointerUp(touch(1, 700, 400))
  })

  it('无指针按下时以手势中心为锚缩放视口并钳到 [1, 8]', () => {
    const h = setup()
    seed()
    const point = { x: 600, y: 300 }
    const anchor = toWorld(h, point.x, point.y)
    h.controller.gestureStart(touch(9, point.x, point.y))
    h.controller.gestureChange(2, touch(9, point.x, point.y))
    expect(h.controller.getZoom()).toBeCloseTo(2, 6)
    const after = toWorld(h, point.x, point.y)
    expect(after.x).toBeCloseTo(anchor.x, 6)
    expect(after.y).toBeCloseTo(anchor.y, 6)
    h.controller.gestureEnd()
    h.controller.gestureStart(touch(9, point.x, point.y))
    h.controller.gestureChange(100, touch(9, point.x, point.y))
    expect(h.controller.getZoom()).toBe(8)
  })
})

describe('9 右键与菜单', () => {
  it('照片上右键：选中并打开底片菜单，锚点为照片视口矩形', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.contextMenu(mouse(center.x, center.y, { button: 2 }))
    expect(state().selectedId).toBe('a')
    const [kind, client, anchor] = lastMenu(h)
    expect(kind).toBe('film')
    expect(client).toEqual({ x: center.x + STAGE_ORIGIN.x, y: center.y + STAGE_ORIGIN.y })
    expect(anchor.touch).toBe(false)
    expect(anchor.film?.width).toBeGreaterThan(0)
    expect(anchor.film?.height).toBeGreaterThan(0)
  })

  it('空白右键：打开观片台菜单且不改变选中', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.contextMenu(mouse(100, 100, { button: 2 }))
    const [kind, , anchor] = lastMenu(h)
    expect(kind).toBe('table')
    expect(anchor.film).toBeNull()
    expect(state().selectedId).toBe('a')
  })

  it('触控的 contextmenu 被忽略', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.contextMenu(touch(1, center.x, center.y))
    expect(h.hooks.count('openMenu')).toBe(0)
  })

  it('键盘 ContextMenu / Shift+F10 在照片处打开菜单', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    expect(h.controller.keyDown(key('ContextMenu'))).toBe(true)
    const [kind, client, anchor] = lastMenu(h)
    expect(kind).toBe('film')
    const center = toScreen(h, { x: 0, y: 0 })
    expect(client).toEqual({ x: center.x + STAGE_ORIGIN.x, y: center.y + STAGE_ORIGIN.y })
    expect(anchor.film).not.toBeNull()
    const before = h.hooks.count('openMenu')
    expect(h.controller.keyDown(key('F10', { shift: true }))).toBe(true)
    expect(h.hooks.count('openMenu')).toBe(before + 1)
    expect(h.controller.keyDown(key('F10'))).toBe(false)
  })

  it('selectFromKeyboard 选中并显示焦点环', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.selectFromKeyboard('a')
    expect(state().selectedId).toBe('a')
    expect(h.controller.isKeySelected()).toBe(true)
    h.controller.selectFromKeyboard(null)
    expect(state().selectedId).toBeNull()
    expect(h.controller.isKeySelected()).toBe(false)
  })
})

describe('10 放大镜开启', () => {
  it('拖动 / 双击 / 拿起不响应，但右键仍弹底片菜单', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setLoupe(true)
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(mouse(center.x + 80, center.y))
    h.controller.pointerUp(mouse(center.x + 80, center.y))
    expect(h.hooks.count('holdingChanged')).toBe(0)
    expect(h.renderer.count('setTarget')).toBe(0)
    expect(getItem('a').x).toBe(0)
    // 双击空白：放大镜开启时也必须不缩放（用空白点才能与「双击照片无动作」区分开）
    h.controller.doubleClick(mouse(100, 100))
    expect(h.controller.tick(ZOOM_DURATION)).toBe(false)
    expect(h.controller.getZoom()).toBe(1)
    h.controller.contextMenu(mouse(center.x, center.y, { button: 2 }))
    expect(lastMenu(h)[0]).toBe('film')
    expect(state().selectedId).toBe('a')
  })
})

describe('11 键盘表', () => {
  it('r / Shift+R 旋转选中并播报', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    expect(h.controller.keyDown(key('r'))).toBe(true)
    expect(getItem('a').rotation).toBeCloseTo(-Math.PI / 2, 6)
    expect(h.hooks.announced()).toBe('a · 135 已旋转。')
    expect(h.controller.keyDown(key('R', { shift: true }))).toBe(true)
    expect(getItem('a').rotation).toBeCloseTo(0, 6)
  })

  it('] / [ 按 1.1 缩放（钳制与吸附在 store）', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    expect(h.controller.keyDown(key(']'))).toBe(true)
    expect(getItem('a').scale).toBeCloseTo(1.1, 6)
    expect(h.controller.keyDown(key('['))).toBe(true)
    expect(getItem('a').scale).toBeCloseTo(1, 6)
  })

  it('Delete / Backspace 取下并聚焦「添加照片」', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    expect(h.controller.keyDown(key('Delete'))).toBe(true)
    expect(getItem('a').onTable).toBe(false)
    expect(h.hooks.count('focusAddButton')).toBe(1)
    seed(photo('b'))
    state().select('b')
    expect(h.controller.keyDown(key('Backspace'))).toBe(true)
    expect(getItem('b').onTable).toBe(false)
    expect(h.hooks.count('focusAddButton')).toBe(2)
  })

  it('方向键微移 1 mm，Shift 为 10 mm，右 / 上为正方向', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    expect(h.controller.keyDown(key('ArrowRight'))).toBe(true)
    expect(getItem('a').x).toBeCloseTo(1, 6)
    expect(h.controller.keyDown(key('ArrowUp'))).toBe(true)
    expect(getItem('a').y).toBeCloseTo(1, 6)
    expect(h.controller.keyDown(key('ArrowLeft', { shift: true }))).toBe(true)
    expect(getItem('a').x).toBeCloseTo(-9, 6)
    expect(h.controller.keyDown(key('ArrowDown', { shift: true }))).toBe(true)
    expect(getItem('a').y).toBeCloseTo(-9, 6)
  })

  it('Escape：拿起 → 放回；有选中 → 取消选中；都没有 → false', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 10, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    const far = toScreen(h, { x: 30, y: 0 })
    h.controller.pointerMove(mouse(far.x, far.y))
    expect(h.controller.keyDown(key('Escape'))).toBe(true)
    expect(getItem('a').x).toBe(0)
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
    state().select('a')
    expect(h.controller.keyDown(key('Escape'))).toBe(true)
    expect(state().selectedId).toBeNull()
    expect(h.controller.keyDown(key('Escape'))).toBe(false)
  })

  it('+ / = / - / _ / 0 缩放命令', () => {
    const h = setup()
    seed()
    expect(h.controller.keyDown(key('+'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1.5, 6)
    expect(h.controller.keyDown(key('='))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(2.25, 6)
    expect(h.controller.keyDown(key('-'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1.5, 6)
    expect(h.controller.keyDown(key('_'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1, 6)
    expect(h.controller.keyDown(key('0'))).toBe(true)
    h.controller.tick(ZOOM_DURATION)
    expect(h.controller.getZoom()).toBeCloseTo(1, 6)
  })

  it('d / c / l 切工具与放大镜', () => {
    const h = setup()
    seed(photo('a'))
    expect(h.controller.keyDown(key('d'))).toBe(true)
    expect(state().tool).toBe('drag')
    expect(h.controller.keyDown(key('c'))).toBe(true)
    expect(state().tool).toBe('click')
    expect(h.controller.keyDown(key('l'))).toBe(true)
    expect(state().loupe).toBe(true)
    expect(state().selectedId).toBeNull()
  })

  it('带 Alt / Ctrl / Meta 一律返回 false', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    for (const patch of [{ alt: true }, { ctrl: true }, { meta: true }]) {
      expect(h.controller.keyDown(key('r', patch))).toBe(false)
    }
    expect(getItem('a').rotation).toBe(0)
  })

  it('无选中时 R、方向键、删除、缩放、菜单键不动作', () => {
    const h = setup()
    seed(photo('a'))
    expect(h.controller.keyDown(key('r'))).toBe(false)
    expect(h.controller.keyDown(key('ArrowRight'))).toBe(false)
    expect(h.controller.keyDown(key('Delete'))).toBe(false)
    expect(h.controller.keyDown(key(']'))).toBe(false)
    expect(h.controller.keyDown(key('ContextMenu'))).toBe(false)
    expect(getItem('a').x).toBe(0)
    expect(getItem('a').rotation).toBe(0)
    expect(getItem('a').onTable).toBe(true)
  })
})

describe('12 命令', () => {
  it('rotateSelected 两个方向', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.rotateSelected(true)
    expect(getItem('a').rotation).toBeCloseTo(-Math.PI / 2, 6)
    expect(h.hooks.announced()).toBe('a · 135 已旋转。')
    h.controller.rotateSelected(false)
    expect(getItem('a').rotation).toBeCloseTo(0, 6)
  })

  it('nudgeSelected 按毫米微移', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.nudgeSelected(2, -3)
    expect(getItem('a').x).toBeCloseTo(2, 6)
    expect(getItem('a').y).toBeCloseTo(-3, 6)
  })

  it('scaleSelected 按比例缩放', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.scaleSelected(1.1)
    expect(getItem('a').scale).toBeCloseTo(1.1, 6)
  })

  it('actualSizeSelected 回到实际尺寸并播报', () => {
    const h = setup()
    seed(photo('a', { scale: 1.5 }))
    state().select('a')
    h.controller.actualSizeSelected()
    expect(getItem('a').scale).toBe(1)
    expect(h.hooks.announced()).toBe('a · 135，现在是 36.0 × 24.0 mm。')
  })

  it('takeOffSelected 取下、播报并聚焦「添加照片」', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.takeOffSelected()
    expect(getItem('a').onTable).toBe(false)
    expect(h.hooks.announced()).toBe('a · 135 已从观片台取下。')
    expect(h.hooks.count('focusAddButton')).toBe(1)
  })
})

describe('13 resize', () => {
  it('先更新 view 再写方向（subscribe 回调里已读到新方向）', () => {
    const h = createHarness()
    const seen: Array<{ view: string; store: string }> = []
    let last = useLighttableStore.getState().tableOrientation
    const unsubscribe = useLighttableStore.subscribe((s) => {
      if (s.tableOrientation === last) return
      last = s.tableOrientation
      seen.push({ view: h.controller.getView().orientation, store: s.tableOrientation })
    })
    h.controller.resize(600, 900, STAGE_INSET)
    unsubscribe()
    expect(seen).toEqual([{ view: 'portrait', store: 'portrait' }])
  })

  it('保持 zoom、视口中心世界点不变，fit 与 px/mm 按新尺寸更新', () => {
    const h = setup()
    seed()
    h.controller.zoomTo(2, stageCenter(), false)
    const before = view(h)
    const centerWorld = toWorld(h, STAGE_WIDTH / 2, STAGE_HEIGHT / 2)
    h.controller.resize(1000, 700, STAGE_INSET)
    const after = view(h)
    expect(after.cx).toBeCloseTo(centerWorld.x, 6)
    expect(after.cy).toBeCloseTo(centerWorld.y, 6)
    expect(h.controller.getZoom()).toBeCloseTo(2, 6)
    expect(after.pxPerMm).not.toBeCloseTo(before.pxPerMm, 6)
    expect(after.pxPerMm).toBeCloseTo(2 * fitPxPerMm(1000, 700, 'landscape', STAGE_INSET), 6)
  })

  it('跨过横竖阈值只写一次方向', () => {
    const h = setup()
    let count = 0
    let last = useLighttableStore.getState().tableOrientation
    const unsubscribe = useLighttableStore.subscribe((s) => {
      if (s.tableOrientation === last) return
      last = s.tableOrientation
      count += 1
    })
    h.controller.resize(700, 900, STAGE_INSET)
    h.controller.resize(720, 900, STAGE_INSET)
    h.controller.resize(800, 900, STAGE_INSET)
    h.controller.resize(700, 600, STAGE_INSET)
    unsubscribe()
    expect(count).toBe(2)
    expect(useLighttableStore.getState().tableOrientation).toBe('landscape')
  })
})

describe('14 syncItems 与提交顺序', () => {
  it('拖动中其它项变化时，被拖照片的 setTarget 不被同步覆盖', () => {
    const h = setup()
    seed(photo('a'), photo('b', { x: 60 }))
    // 页面会在导入 / 状态变化后同步一次，渲染器里先有视觉对象，拖动时才有「手势中不覆盖」的前提
    h.controller.syncItems()
    const unsubscribe = useLighttableStore.subscribe(() => h.controller.syncItems())
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(760, 422))
    const dragX = 40 / view(h).pxPerMm
    expect(lastTarget(h, 'a').x).toBeCloseTo(dragX, 6)
    state().transformItem('b', { x: 30 })
    unsubscribe()
    expect(targetOf(h, 'a').x).toBeCloseTo(dragX, 6)
    expect(targetOf(h, 'b').x).toBeCloseTo(30, 6)
    h.controller.pointerUp(mouse(760, 422))
  })

  it('提交顺序：先清手势再写 store，syncItems 收敛到提交值', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.syncItems()
    h.controller.pointerDown(mouse(720, 422))
    h.controller.pointerMove(mouse(760, 422))
    // 起手置顶是一次性动作；从这里开始记录提交点的 store 写入
    const gestureAtChange: Array<string | null> = []
    const unsubscribe = useLighttableStore.subscribe(() => {
      gestureAtChange.push(h.renderer.gesture.draggingId)
      h.controller.syncItems()
    })
    h.controller.pointerUp(mouse(760, 422))
    unsubscribe()
    expect(gestureAtChange.length).toBeGreaterThan(0)
    expect(gestureAtChange.every((g) => g === null)).toBe(true)
    expect(targetOf(h, 'a').x).toBeCloseTo(40 / view(h).pxPerMm, 6)
  })

  it('syncItems 按 frameOf 映射尺寸与上台状态', () => {
    const h = setup()
    seed(photo('a'), photo('t', { onTable: false }))
    h.controller.syncItems()
    const items = h.renderer.lastSync
    expect(items).toHaveLength(2)
    const a = items.find((i) => i.id === 'a')
    const t = items.find((i) => i.id === 't')
    if (!a || !t) throw new Error('测试失败：同步结果缺项')
    expect(a).toEqual({ id: 'a', x: 0, y: 0, rotation: 0, width: 36, height: 24, onTable: true })
    expect(t.onTable).toBe(false)
  })
})

describe('15 spread 铺开', () => {
  it('全部放下：逐张 placeFree 并播报张数', () => {
    const h = setup()
    seed(photo('t1', { onTable: false }))
    h.controller.spread()
    expect(getItem('t1').onTable).toBe(true)
    expect(getItem('t1').rotation).toBe(0)
    expect(h.hooks.announced()).toBe('已铺到观片台上：1 张。')
  })

  it('部分放下：播报已铺与剩余张数', () => {
    const films = Array.from({ length: 9 }, (_, i) => photo(`f${i}`, { x: -60 + i * 15, y: 0 }))
    const h = setup()
    seed(...films, photo('t1', { onTable: false }), photo('t2', { onTable: false }))
    h.controller.spread()
    const laid = state().items.filter((i) => i.onTable && (i.id === 't1' || i.id === 't2'))
    expect(laid).toHaveLength(1)
    expect(h.hooks.announced()).toBe('已铺开 1 张，其余 1 张先留在托盘。')
  })

  it('台面已满：播报提示且不下台', () => {
    const films = Array.from({ length: 10 }, (_, i) => photo(`f${i}`, { x: -60 + i * 13, y: 0 }))
    const h = setup()
    seed(...films, photo('t1', { onTable: false }))
    h.controller.spread()
    expect(getItem('t1').onTable).toBe(false)
    expect(h.hooks.announced()).toBe('观片台已经够满了，先腾出些地方吧。')
  })

  it('台上已有旋转照片时按旋转外接框留出 5 mm 间距', () => {
    const h = setup()
    // 36 × 24 旋转 90° → 实际占位 24 × 36（外接半尺寸 12 × 18）
    seed(photo('r', { rotation: Math.PI / 2 }), photo('t', { onTable: false }))
    h.controller.spread()
    const laid = getItem('t')
    expect(laid.onTable).toBe(true)
    const frame = frameOf(laid)
    const half = { x: frame.width / 2, y: frame.height / 2 }
    const clearance = Math.max(
      Math.abs(laid.x - 0) - (half.x + 12),
      Math.abs(laid.y - 0) - (half.y + 18),
    )
    expect(clearance).toBeGreaterThanOrEqual(5 - 1e-6)
  })
})

describe('16 placePicked 上台', () => {
  it('给定 point（舞台坐标）时先换算成世界坐标再以它为首选点，并播报', () => {
    const h = setup()
    seed(photo('a', { onTable: false, format: null, free: true }))
    h.controller.placePicked('a', '135', toScreen(h, { x: 20, y: 10 }))
    const after = getItem('a')
    expect(after.onTable).toBe(true)
    expect(after.format).toBe('135')
    expect(after.x).toBeCloseTo(20, 6)
    expect(after.y).toBeCloseTo(10, 6)
    expect(h.hooks.announced()).toBe('a · 135 已放上观片台，36.0 × 24.0 mm。')
  })

  it('放大并平移后，舞台坐标按当前视口换算成世界坐标', () => {
    const h = setup()
    seed(photo('a', { onTable: false, format: null, free: true }))
    h.controller.zoomTo(2, stageCenter(), false)
    h.controller.pointerDown(mouse(400, 300))
    h.controller.pointerMove(mouse(300, 300))
    h.controller.pointerUp(mouse(300, 300))
    const stage = { x: 800, y: 500 }
    const expected = toWorld(h, stage.x, stage.y)
    h.controller.placePicked('a', '135', stage)
    const after = getItem('a')
    expect(after.x).toBeCloseTo(expected.x, 6)
    expect(after.y).toBeCloseTo(expected.y, 6)
  })

  it('不给 point 时以视口中心为首选点', () => {
    const h = setup()
    seed(photo('b', { onTable: false, format: null, free: true }))
    h.controller.placePicked('b', null, null)
    const after = getItem('b')
    expect(after.x).toBeCloseTo(0, 6)
    expect(after.y).toBeCloseTo(0, 6)
    expect(after.format).toBeNull()
    expect(after.free).toBe(true)
    expect(h.hooks.announced()).toBe('b 已放上观片台，36.0 × 24.0 mm。')
  })

  it('未知 id 不动作', () => {
    const h = setup()
    seed()
    h.controller.placePicked('zzz', '135', { x: 0, y: 0 })
    expect(h.hooks.count('announce')).toBe(0)
  })
})

describe('17 工具、放大镜命令', () => {
  it('setTool 时拿起放回并关闭浮层', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(true)
    const before = h.hooks.count('closeOverlays')
    h.controller.setTool('drag')
    expect(h.hooks.count('closeOverlays')).toBeGreaterThan(before)
    expect(state().tool).toBe('drag')
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
    expect(getItem('a').x).toBe(0)
  })

  it('setLoupe 同步 store 与渲染器；toggleLoupe 关闭浮层并取消选中', () => {
    const h = setup()
    seed(photo('a'))
    state().select('a')
    h.controller.setLoupe(true)
    expect(state().loupe).toBe(true)
    expect(h.renderer.loupe).toEqual({ active: true, touch: false })
    const before = h.hooks.count('closeOverlays')
    h.controller.toggleLoupe()
    expect(h.hooks.count('closeOverlays')).toBeGreaterThan(before)
    expect(state().loupe).toBe(false)
    expect(state().selectedId).toBeNull()
  })

  it('setLoupeZoom 同步 store 与渲染器；非法值回到 3×', () => {
    const h = setup()
    h.controller.setLoupeZoom(4)
    expect(state().loupeZoom).toBe(4)
    expect(h.renderer.loupeMagnification).toBe(4)
    h.controller.setLoupeZoom(2)
    expect(state().loupeZoom).toBe(2)
    expect(h.renderer.loupeMagnification).toBe(2)
    h.controller.setLoupeZoom(7 as 2)
    expect(state().loupeZoom).toBe(3)
    expect(h.renderer.loupeMagnification).toBe(3)
  })

  it('toggleLamp 同步 store 与渲染器；键盘 P 也能切换', () => {
    const h = setup()
    h.controller.toggleLamp()
    expect(state().lampOn).toBe(false)
    expect(h.renderer.lampOn).toBe(false)
    expect(h.controller.keyDown(key('p'))).toBe(true)
    expect(state().lampOn).toBe(true)
    expect(h.renderer.lampOn).toBe(true)
  })
})

describe('18 收尾', () => {
  it('destroy 清计时器并退订上下文事件', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(touch(1, center.x, center.y))
    expect(h.timers.size).toBe(2)
    expect(h.renderer.listenerCount()).toBe(2)
    h.controller.destroy()
    expect(h.timers.size).toBe(0)
    expect(h.renderer.listenerCount()).toBe(0)
    expect(h.renderer.gesture).toEqual({ draggingId: null, pressedId: null, transformingId: null })
  })

  it('pointerLeave 隐藏指针与放大镜', () => {
    const h = setup()
    seed()
    h.controller.pointerLeave()
    expect(h.renderer.last('setPointer')?.args[0]).toBeNull()
  })

  it('上下文丢失清手势与拿起，恢复时重新上传纹理', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const grab = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(grab.x, grab.y))
    expect(h.renderer.gesture.draggingId).toBe('a')
    h.renderer.emitContextLost()
    expect(h.renderer.gesture).toEqual({ draggingId: null, pressedId: null, transformingId: null })
    expect(h.hooks.last<[boolean]>('holdingChanged')?.[0]).toBe(false)
    h.renderer.emitContextRestored()
    expect(h.hooks.count('reuploadTextures')).toBe(1)
  })
})
describe('19 光标、中断与钩子', () => {
  it('拖动模式悬停：照片中央 grab，空白 default', () => {
    const h = setup()
    seed(photo('a'))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerMove(hover(center.x, center.y))
    expect(h.hooks.cursor()).toBe('grab')
    h.controller.pointerMove(hover(100, 100))
    expect(h.hooks.cursor()).toBe('default')
  })

  it('点击模式悬停：照片中央 pointer，角外 17 px rotate-n，≥ 22 px default', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setTool('click')
    const half = halfOfItem('a')
    const len = Math.hypot(half.x, half.y)
    const unit = { x: half.x / len, y: -half.y / len }
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerMove(hover(720, 422))
    expect(h.hooks.cursor()).toBe('pointer')
    h.controller.pointerMove(hover(br.x + unit.x * 17, br.y + unit.y * 17))
    expect(h.hooks.cursor()).toMatch(/^rotate-[0-7]$/)
    h.controller.pointerMove(hover(br.x + unit.x * 25, br.y + unit.y * 25))
    expect(h.hooks.cursor()).toBe('default')
  })

  it('放大镜开启时悬停为 none，拿起中为 default', () => {
    const h = setup()
    seed(photo('a'))
    h.controller.setLoupe(true)
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerMove(hover(center.x, center.y))
    expect(h.hooks.cursor()).toBe('none')
    h.controller.setLoupe(false)
    h.controller.setTool('click')
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(hover(center.x + 50, center.y, { id: 2 }))
    expect(h.hooks.cursor()).toBe('default')
  })

  it('角点按下显示缩放光标，拖动超过阈值显示 grabbing', () => {
    const h = setup()
    seed(photo('a'))
    const half = halfOfItem('a')
    const br = toScreen(h, { x: half.x, y: -half.y })
    h.controller.pointerDown(mouse(br.x, br.y))
    expect(['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']).toContain(h.hooks.cursor())
    h.controller.pointerUp(mouse(br.x, br.y))
    const center = toScreen(h, { x: 0, y: 0 })
    h.controller.pointerDown(mouse(center.x, center.y))
    h.controller.pointerMove(mouse(center.x + 10, center.y))
    expect(h.hooks.cursor()).toBe('grabbing')
    h.controller.pointerUp(mouse(center.x + 10, center.y))
  })

  it('开始拖动前关闭浮层；每次 setView 后调用 viewChanged', () => {
    const h = setup()
    seed(photo('a'))
    const overlays = h.hooks.count('closeOverlays')
    h.controller.pointerDown(mouse(720, 422))
    expect(h.hooks.count('closeOverlays')).toBe(overlays + 1)
    h.controller.pointerUp(mouse(720, 422))

    const before = { view: h.hooks.count('viewChanged'), set: h.renderer.count('setView') }
    h.controller.zoomTo(2, stageCenter(), false)
    expect(h.hooks.count('viewChanged')).toBe(before.view + 1)
    expect(h.renderer.count('setView')).toBe(before.set + 1)
    const afterZoom = { view: h.hooks.count('viewChanged'), set: h.renderer.count('setView') }
    h.controller.wheel(wheel(500, 300, -20, { ctrl: true }))
    expect(h.hooks.count('viewChanged')).toBe(afterZoom.view + 1)
    expect(h.renderer.count('setView')).toBe(afterZoom.set + 1)
  })

  it('角点缩放被 pointerCancel / setTool / 上下文丢失中断时收起尺寸气泡', () => {
    const startScale = (h: Harness): void => {
      seed(photo('a'))
      const half = halfOfItem('a')
      const br = toScreen(h, { x: half.x, y: -half.y })
      h.controller.pointerDown(mouse(br.x, br.y))
      h.controller.pointerMove(mouse(br.x + 30, br.y + 30))
      expect(h.hooks.last<[string | null]>('measureChanged')?.[0]).toContain(' × ')
    }

    const h1 = setup()
    startScale(h1)
    h1.controller.pointerCancel(mouse(STAGE_WIDTH, STAGE_HEIGHT))
    expect(h1.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()

    const h2 = setup()
    startScale(h2)
    h2.controller.setTool('click')
    expect(h2.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()

    const h3 = setup()
    startScale(h3)
    h3.renderer.emitContextLost()
    expect(h3.hooks.last<[string | null]>('measureChanged')?.[0]).toBeNull()
  })
})

describe('20 画布区域导出', () => {
  it('按当前视口换算世界矩形，并把输出比例原样交给渲染器', () => {
    const h = setup()
    const view = h.controller.getView()
    const canvas = { tag: 'share' } as unknown as HTMLCanvasElement
    h.renderer.shareCanvas = canvas
    expect(h.controller.renderView(10)).toBe(canvas)
    const call = h.renderer.last('renderWorldRect')
    if (!call) throw new Error('没有 renderWorldRect 调用')
    const [rect, pxPerMm] = call.args as [{ left: number; right: number; bottom: number; top: number }, number]
    expect(pxPerMm).toBe(10)
    expect(rect.left).toBeCloseTo(view.cx - view.width / 2 / view.pxPerMm, 6)
    expect(rect.right).toBeCloseTo(view.cx + view.width / 2 / view.pxPerMm, 6)
    // 世界坐标 y 向上：top 比 cy 大
    expect(rect.bottom).toBeCloseTo(view.cy - view.height / 2 / view.pxPerMm, 6)
    expect(rect.top).toBeCloseTo(view.cy + view.height / 2 / view.pxPerMm, 6)
  })

  it('视口未就绪 / 比例为 0 时不调用渲染器；渲染器返回 null 时原样返回', () => {
    const h = createHarness()
    expect(h.controller.renderView(10)).toBeNull()
    expect(h.renderer.count('renderWorldRect')).toBe(0)

    h.controller.resize(STAGE_WIDTH, STAGE_HEIGHT, STAGE_INSET)
    expect(h.controller.renderView(0)).toBeNull()
    expect(h.renderer.count('renderWorldRect')).toBe(0)

    h.renderer.shareCanvas = null
    expect(h.controller.renderView(10)).toBeNull()
    expect(h.renderer.count('renderWorldRect')).toBe(1)
  })
})
