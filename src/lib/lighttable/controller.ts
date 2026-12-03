/**
 * 观片台交互控制器：不依赖 DOM 的手势状态机——拖动 / 点击 / 放大镜三种工具、角点缩放与旋转手柄、滚轮与触控板、双击、
 * 触控双指与长按、右键、全部键盘快捷键、缩放动画、铺开与上台。输入是自定义的普通对象（不是 PointerEvent），依赖全部由构造参数注入；
 * 组件层只负责把 DOM 事件翻译成输入。手势期间只改渲染器的临时目标，提交点（松手 / 放下 / 键盘 / 命令）才写 store。
 */

import { ZOOM_DURATION, easeOutCubic } from './anim'
import { baseFrameOf, frameOf, itemCaption, scaleLimits, snapScale, type FormatId } from './formats'
import {
  clampToTable,
  clampViewCenter,
  cornerHandleAt,
  fitPxPerMm,
  hitTest,
  normalizeAngle,
  resizeAtCorner,
  rotateHandleAt,
  screenToWorld,
  tableOrientationFor,
  worldToScreen,
  ZOOM_MAX,
  ZOOM_MIN,
  type FilmBox,
  type Rect,
  type Vec2,
  type ViewState,
} from './geometry'
import { spreadPhotos, type SpreadFilm, type SpreadPhoto } from './spread'
import type { RenderGesture, RenderItem } from './rendererApi'
import type { LighttableItem, LighttableLoupeZoom, LighttableTool } from '../../store/lighttable'
import {
  PINCH_SCALE_THRESHOLD,
  ROTATE_QUARTER,
  ROTATE_SNAP_WINDOW_MOUSE,
  ROTATE_SNAP_WINDOW_TOUCH,
  ZOOM_FIT_EPSILON,
  angleLabel,
  filmViewportRect,
  pinchGeometry,
  resizeCursorFor,
  rotateCursorFor,
  sizeLabel,
  snapRotation,
  zoomLabel,
} from './controller/helpers'
import {
  isPinch,
  type ControllerDeps,
  type Gesture,
  type HandleHit,
  type Held,
  type KeyInput,
  type PointerInput,
  type PressStart,
  type Rotate,
  type CornerScale,
  type DragFilm,
  type PinchFilm,
  type PinchView,
  type SafariGesture,
  type TableFilm,
  type TrackedPointer,
  type WheelInput,
  type ZoomAnimation,
} from './controller/types'

// 对外类型与常量集中从这里导出，页面与测试只依赖 controller.ts
export type { ControllerDeps, ControllerHooks, KeyInput, LighttableCursor, LighttableStore, MenuAnchor, PointerInput, WheelInput } from './controller/types'
export { FIT_EPSILON, ZOOM_FIT_EPSILON, PINCH_SCALE_THRESHOLD, ROTATE_QUARTER, ROTATE_SHIFT_STEP, ROTATE_SNAP_WINDOW_MOUSE, ROTATE_SNAP_WINDOW_TOUCH, zoomLabel } from './controller/helpers'
export { ZOOM_DURATION } from './anim'

/** 拖动阈值：鼠标 3 px / 触控 8 px */
export const DRAG_THRESHOLD_MOUSE_PX = 3
export const DRAG_THRESHOLD_TOUCH_PX = 8
/** 触控长按：110 ms 出「按下」外观，480 ms 未移动弹菜单 */
export const LONG_PRESS_PRESSED_MS = 110
export const LONG_PRESS_MENU_MS = 480
/** 按钮 / 键盘缩放的步进、双击目标倍率 */
export const ZOOM_STEP = 1.5
export const DOUBLE_CLICK_ZOOM = 2.5
/** 方向键微移：1 mm，Shift 10 mm */
export const NUDGE_MM = 1
export const NUDGE_LARGE_MM = 10
/** 键盘 [ ] 的缩放系数 */
export const SCALE_KEY_FACTOR = 1.1

const EMPTY_GESTURE: RenderGesture = { draggingId: null, pressedId: null, transformingId: null }

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** 旋转后的外接半尺寸（世界 mm）：位置钳制一律按旋转外接框（参考站 en() 用 kt()） */
function rotatedHalfOf(frame: { width: number; height: number }, rotation: number): Vec2 {
  const cos = Math.abs(Math.cos(rotation))
  const sin = Math.abs(Math.sin(rotation))
  return { x: (frame.width / 2) * cos + (frame.height / 2) * sin, y: (frame.width / 2) * sin + (frame.height / 2) * cos }
}

export class LighttableController {
  private readonly deps: ControllerDeps
  private view: ViewState = { width: 0, height: 0, cx: 0, cy: 0, pxPerMm: 0, orientation: 'landscape' }
  private inset: Rect = { x: 0, y: 0, width: 0, height: 0 }
  /** zoom = 1 时的 px/mm */
  private fitPx = 0
  private resized = false
  private readonly pointers = new Map<number, TrackedPointer>()
  private gesture: Gesture | null = null
  private held: Held | null = null
  private pressedTimer: number | null = null
  private menuTimer: number | null = null
  /** 双指手势结束后，剩余指针的 move / up 一律忽略，直到 pointers 清空 */
  private ignoreUntilEmpty = false
  private keySelected = false
  private lastZoomLabel: string | null = null
  private lastZoomed: boolean | null = null
  private zoomAnim: ZoomAnimation | null = null
  private safari: SafariGesture | null = null
  private lastPointerType: 'mouse' | 'touch' = 'mouse'
  private pointerInside = false
  private lastPos: Vec2 | null = null
  private gestureOut: RenderGesture = EMPTY_GESTURE
  private readonly unsubscribes: Array<() => void> = []

  constructor(deps: ControllerDeps) {
    this.deps = deps
    this.unsubscribes.push(deps.renderer.onContextRestored(() => deps.hooks.reuploadTextures()))
    this.unsubscribes.push(deps.renderer.onContextLost(() => this.onContextLost()))
  }

  // ── 生命周期与视口 ──

  /** inset = 舞台四周需要留白的区域（CSS px）：先更新 view 并 setView，方向变了再写 store，首次结束必调一次 zoomChanged */
  resize(width: number, height: number, inset: Rect): void {
    const first = !this.resized
    const orientation = tableOrientationFor(width, height, this.view.orientation)
    const fit = fitPxPerMm(width, height, orientation, inset)
    const zoom = this.resized && this.fitPx > 0 ? this.view.pxPerMm / this.fitPx : 1
    const oldFit = this.fitPx
    this.fitPx = fit
    this.inset = inset
    const next: ViewState = { width, height, cx: this.view.cx, cy: this.view.cy, pxPerMm: zoom * fit, orientation }
    this.applyView(clampViewCenter(next, inset))
    if (this.zoomAnim && oldFit > 0) this.zoomAnim.from = (this.zoomAnim.from / oldFit) * fit
    this.resized = true
    if (orientation !== this.store.tableOrientation) this.deps.store.getState().setTableOrientation(orientation)
    if (first) {
      this.lastZoomLabel = null
      this.lastZoomed = null
    }
    this.notifyZoom()
  }

  getView(): ViewState {
    return { ...this.view }
  }

  /**
   * 把当前视口（= lighttable__canvas 区域）对应的世界矩形离屏渲染成 2D canvas；分享图用。
   * pxPerMm 为输出比例，由调用方按长边像素换算；视口无效或渲染器不可用时返回 null。
   */
  renderView(pxPerMm: number): HTMLCanvasElement | null {
    const view = this.view
    if (view.width <= 0 || view.height <= 0 || view.pxPerMm <= 0 || pxPerMm <= 0) return null
    const halfWidth = view.width / 2 / view.pxPerMm
    const halfHeight = view.height / 2 / view.pxPerMm
    return this.deps.renderer.renderWorldRect(
      {
        left: view.cx - halfWidth,
        right: view.cx + halfWidth,
        bottom: view.cy - halfHeight,
        top: view.cy + halfHeight,
      },
      pxPerMm,
    )
  }

  /** = pxPerMm / fit，范围 [1, 8] */
  getZoom(): number {
    return this.zoom
  }

  /** 选中是否来自键盘（决定是否显示焦点环） */
  isKeySelected(): boolean {
    return this.keySelected
  }

  /** 把 store.items 映射成 RenderItem[] 交给 renderer.syncItems；store.subscribe 回调里调用 */
  syncItems(): void {
    this.deps.renderer.syncItems(this.renderItems())
  }

  destroy(): void {
    this.clearLongPress()
    for (const unsubscribe of this.unsubscribes) unsubscribe()
    this.unsubscribes.length = 0
    this.gesture = null
    this.held = null
    this.pointers.clear()
    this.zoomAnim = null
    this.safari = null
    this.deps.renderer.setGesture(EMPTY_GESTURE)
    this.deps.hooks.measureChanged(null)
  }

  /** 渲染器每帧先调用：推进缩放动画并 setView；返回是否仍在动画。只用累计 dt，不读时钟 */
  tick(dtMs: number): boolean {
    const anim = this.zoomAnim
    if (!anim) return false
    anim.elapsed += dtMs
    const t = anim.elapsed / ZOOM_DURATION
    const eased = easeOutCubic(t)
    const px = anim.from + (anim.toZoom * this.fitPx - anim.from) * eased
    const next: ViewState = {
      ...this.view,
      pxPerMm: px,
      cx: anim.anchorWorld.x - (anim.anchor.x - this.view.width / 2) / px,
      cy: anim.anchorWorld.y + (anim.anchor.y - this.view.height / 2) / px,
    }
    this.applyView(clampViewCenter(next, this.inset))
    this.notifyZoom()
    if (t >= 1) {
      this.zoomAnim = null
      return false
    }
    return true
  }

  // ── 指针 ──

  pointerDown(p: PointerInput): void {
    // 只处理左键；Ctrl + 左键在舞台上忽略；右键走 contextMenu
    if (p.type === 'mouse' && (p.button !== 0 || p.ctrl)) return
    if (this.pointers.has(p.id)) return
    this.lastPointerType = p.type
    this.notePointerPosition(p)
    if (p.type === 'touch' && this.pointers.size > 0) {
      // 已按下两根及以上时，第三根手指只登记不重建手势（参考站 vr.size > 1 直接忽略），否则临时目标会跳回提交态
      if (this.pointers.size >= 2) {
        this.pointers.set(p.id, { x: p.x, y: p.y, type: p.type, spent: false, hitId: null })
        return
      }
      this.beginPinch(p)
      return
    }
    if (this.pointers.size > 0) return
    this.deps.hooks.closeOverlays()
    const tracked: TrackedPointer = { x: p.x, y: p.y, type: p.type, spent: false, hitId: null }
    this.pointers.set(p.id, tracked)
    const world = screenToWorld({ x: p.x, y: p.y }, this.view)
    const touch = p.type === 'touch'
    const loupe = this.store.loupe
    if (loupe && touch) {
      this.gesture = { kind: 'loupe', id: p.id }
      return
    }
    const clickMode = this.store.tool === 'click'
    const hit = this.hit(world, true)
    let handle: HandleHit | null = null
    if (!loupe) {
      if (clickMode && !this.held) handle = this.handleAt(world, touch, hit)
      else if (hit) {
        const corner = cornerHandleAt(world, hit.film, this.view.pxPerMm, touch)
        if (corner) handle = { kind: 'corner', itemId: hit.item.id, corner }
      }
    }
    const start: PressStart = {
      kind: 'press',
      id: p.id,
      touch,
      startX: p.x,
      startY: p.y,
      clientX: p.clientX,
      clientY: p.clientY,
      itemId: handle ? handle.itemId : hit ? hit.item.id : null,
      pickedUp: false,
      handle,
      cx0: this.view.cx,
      cy0: this.view.cy,
      moved: false,
    }
    tracked.hitId = start.itemId
    this.gesture = start
    // 手柄区同样要挂长按计时器（契约 6.6 没有排除手柄；参考站长按只要求触控且命中照片）
    if (touch && start.itemId !== null) this.armLongPress(start, start.itemId)
    if (handle) {
      if (handle.kind === 'corner') this.deps.hooks.setCursor(resizeCursorFor(this.filmOfItem(handle.itemId), handle.corner))
      else this.deps.hooks.setCursor(rotateCursorFor(this.filmOfItem(handle.itemId), handle.angle))
      return
    }
    if (!hit) return
    if (p.type === 'mouse') this.setGesture({ pressedId: hit.item.id })
    if (clickMode) {
      this.pickUp(hit.item, world)
      start.pickedUp = true
    }
  }

  /** 该 id 正在进行手势 → 按手势处理；否则为悬停（眩光 / 放大镜 / 光标 / 拿起跟随）。不看 button */
  pointerMove(p: PointerInput): void {
    const tracked = this.pointers.get(p.id)
    if (tracked) {
      tracked.x = p.x
      tracked.y = p.y
    }
    this.lastPointerType = p.type
    this.notePointerPosition(p)
    if (tracked?.spent || this.ignoreUntilEmpty) return
    const g = this.gesture
    if (isPinch(g)) {
      this.updatePinch(g)
      return
    }
    if (!g || g.id !== p.id) {
      if (p.type === 'mouse') this.onHover(p)
      return
    }
    if (g.kind === 'press' && !g.moved) {
      const threshold = g.touch ? DRAG_THRESHOLD_TOUCH_PX : DRAG_THRESHOLD_MOUSE_PX
      if (Math.hypot(p.x - g.startX, p.y - g.startY) < threshold) return
      this.startDrag(g)
    }
    const current = this.gesture
    if (current && !isPinch(current) && current.id === p.id) this.applyMove(current, p)
  }

  pointerUp(p: PointerInput): void {
    const tracked = this.pointers.get(p.id)
    this.pointers.delete(p.id)
    if (this.pointers.size === 0) this.ignoreUntilEmpty = false
    this.lastPointerType = p.type
    this.notePointerPosition(p)
    if (p.type === 'touch' && this.store.loupe) this.deps.renderer.setPointer(null)
    if (!tracked || tracked.spent || this.ignoreUntilEmpty) return
    const g = this.gesture
    if (isPinch(g)) {
      this.endPinch(g)
      return
    }
    if (!g || g.id !== p.id) return
    this.clearLongPress()
    const world = screenToWorld({ x: p.x, y: p.y }, this.view)
    switch (g.kind) {
      case 'loupe':
        this.gesture = null
        return
      case 'press':
        this.finishPress(g, p, world)
        return
      case 'corner-scale':
        this.commitCornerScale(g)
        return
      case 'rotate':
        this.commitRotate(g)
        return
      case 'drag-film':
        this.commitDrag(g, p)
        return
      default:
        this.endGesture()
        if (p.type === 'mouse') this.cursorAt(p.x, p.y)
    }
  }

  /** 清长按计时器、setGesture 全空、清手势；正在拿起 → 回到 heldFrom；最后 syncItems 让渲染器回到提交态 */
  pointerCancel(p: PointerInput): void {
    const tracked = this.pointers.get(p.id)
    this.pointers.delete(p.id)
    // 只有当前手势的指针（双指时任一已跟踪指针）才能取消手势；无关 id 的 cancel 只移除该指针
    const g = this.gesture
    const ownsGesture = isPinch(g) ? tracked !== undefined : g !== null && g.id === p.id
    if (!ownsGesture) {
      if (p.type === 'touch' && this.store.loupe) this.deps.renderer.setPointer(null)
      return
    }
    this.clearLongPress()
    this.gesture = null
    const hadHold = this.held !== null
    this.held = null
    this.endGesture()
    this.deps.hooks.measureChanged(null)
    if (hadHold) this.deps.hooks.holdingChanged(false)
    this.ignoreUntilEmpty = this.pointers.size > 0
    if (p.type === 'touch' && this.store.loupe) this.deps.renderer.setPointer(null)
    this.syncItems()
  }

  /** 眩光与放大镜隐藏 */
  pointerLeave(): void {
    this.pointerInside = false
    this.deps.renderer.setPointer(null)
  }

  /** 舞台的 wheel 一律 preventDefault（组件层做） */
  wheel(w: WheelInput): void {
    const k = w.deltaMode === 1 ? 18 : w.deltaMode === 2 ? this.view.height : 1
    const dx = w.deltaX * k
    const dy = w.deltaY * k
    if (w.ctrl || w.meta) {
      // 只有缩放滚轮才取消进行中的缩放动画；普通滚轮（仅平移）不打断
      this.zoomAnim = null
      const factor = Math.exp(-clamp(dy, -60, 60) / 100)
      const px = clamp(this.view.pxPerMm * factor, this.fitPx * ZOOM_MIN, this.fitPx * ZOOM_MAX)
      const anchor = screenToWorld({ x: w.x, y: w.y }, this.view)
      const next: ViewState = {
        ...this.view,
        pxPerMm: px,
        cx: anchor.x - (w.x - this.view.width / 2) / px,
        cy: anchor.y + (w.y - this.view.height / 2) / px,
      }
      this.applyView(clampViewCenter(next, this.inset))
      this.notifyZoom()
      return
    }
    if (!this.zoomed) return
    const sx = w.shift && w.deltaX === 0 ? dy : dx
    const sy = w.shift ? 0 : dy
    const next: ViewState = { ...this.view, cx: this.view.cx + sx / this.view.pxPerMm, cy: this.view.cy - sy / this.view.pxPerMm }
    this.applyView(clampViewCenter(next, this.inset))
  }

  /** 双击空白：已放大 → 回到 1；否则到 2.5。以双击点为锚做 260 ms 动画；双击照片无动作 */
  doubleClick(p: PointerInput): void {
    if (this.store.loupe) return
    const world = screenToWorld({ x: p.x, y: p.y }, this.view)
    if (this.hitStore(world)) return
    this.zoomTo(this.zoomed ? 1 : DOUBLE_CLICK_ZOOM, { x: p.x, y: p.y }, true)
  }

  contextMenu(p: PointerInput): void {
    if (p.type === 'touch') return
    const hit = this.hit(screenToWorld({ x: p.x, y: p.y }, this.view), false)
    const client = { x: p.clientX, y: p.clientY }
    if (!hit) {
      this.deps.hooks.openMenu('table', client, { touch: false, film: null })
      return
    }
    this.select(hit.item.id, false)
    this.deps.hooks.openMenu('film', client, { touch: false, film: this.filmRect(hit.film) })
  }

  // ── Safari 双指手势（三个事件都 preventDefault）──

  gestureStart(p: PointerInput): void {
    this.safari = this.pointers.size > 0 ? { ignored: true, zoom0: 1, w0: { x: 0, y: 0 } } : { ignored: false, zoom0: this.zoom, w0: screenToWorld({ x: p.x, y: p.y }, this.view) }
  }

  gestureChange(scale: number, p: PointerInput): void {
    const s = this.safari
    if (!s || s.ignored) return
    this.zoomAnim = null
    const px = clamp(s.zoom0 * scale, ZOOM_MIN, ZOOM_MAX) * this.fitPx
    const next: ViewState = {
      ...this.view,
      pxPerMm: px,
      cx: s.w0.x - (p.x - this.view.width / 2) / px,
      cy: s.w0.y + (p.y - this.view.height / 2) / px,
    }
    this.applyView(clampViewCenter(next, this.inset))
    this.notifyZoom()
  }

  gestureEnd(): void {
    this.safari = null
  }

  // ── 键盘 ──

  /** 处理了返回 true（组件据此 preventDefault）。带 Alt / Ctrl / Meta 一律不处理 */
  keyDown(k: KeyInput): boolean {
    if (k.alt || k.ctrl || k.meta) return false
    const item = this.selectedOnTable()
    switch (k.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (!item) return false
        const step = k.shift ? NUDGE_LARGE_MM : NUDGE_MM
        this.nudgeSelected(k.key === 'ArrowRight' ? step : k.key === 'ArrowLeft' ? -step : 0, k.key === 'ArrowUp' ? step : k.key === 'ArrowDown' ? -step : 0)
        return true
      }
      case 'Delete':
      case 'Backspace':
        if (!item) return false
        this.takeOffSelected()
        return true
      case 'ContextMenu':
      case 'F10': {
        if (k.key === 'F10' && !k.shift) return false
        if (!item) return false
        this.openFilmMenuAt(item)
        return true
      }
      case 'Escape':
        if (this.held) {
          this.putBackHeld()
          return true
        }
        if (this.store.selectedId !== null) {
          this.select(null, false)
          return true
        }
        return false
      case '+':
      case '=':
        this.zoomIn()
        return true
      case '-':
      case '_':
        this.zoomOut()
        return true
      case '0':
        this.fit(true)
        return true
      default:
        break
    }
    switch (k.key.toLowerCase()) {
      case 'r':
        if (!item) return false
        this.rotateSelected(!k.shift)
        return true
      case ']':
        if (!item) return false
        this.scaleSelected(SCALE_KEY_FACTOR)
        return true
      case '[':
        if (!item) return false
        this.scaleSelected(1 / SCALE_KEY_FACTOR)
        return true
      case 'd':
        this.setTool('drag')
        return true
      case 'c':
        this.setTool('click')
        return true
      case 'l':
        this.toggleLoupe()
        return true
      case 'p':
        this.toggleLamp()
        return true
      default:
        return false
    }
  }

  // ── 命令 ──

  setTool(tool: LighttableTool): void {
    this.deps.hooks.closeOverlays()
    if (this.held) this.putBackHeld()
    const changed = this.store.tool !== tool
    this.deps.store.getState().setTool(tool)
    if (changed) {
      this.endGesture()
      // 手势被中断时收起尺寸 / 角度气泡（提交路径自己会清，不在这里重复）
      this.deps.hooks.measureChanged(null)
    }
    this.refreshCursor()
  }

  /** 写 store + renderer.setLoupe + 更新光标；挂载时恢复持久化状态用它（不要直接写 store，否则渲染器不知道） */
  setLoupe(on: boolean): void {
    this.deps.store.getState().setLoupe(on)
    this.deps.renderer.setLoupe(on, this.lastPointerType === 'touch')
    if (on && this.held) this.putBackHeld()
    this.refreshCursor()
  }

  toggleLoupe(): void {
    this.deps.hooks.closeOverlays()
    this.select(null, false)
    this.setLoupe(!this.store.loupe)
  }

  /** 写 store + renderer；挂载时恢复持久化设置也用它（不要直接写 store，否则渲染器不知道） */
  setLoupeZoom(zoom: LighttableLoupeZoom): void {
    const next: LighttableLoupeZoom = zoom === 2 || zoom === 4 ? zoom : 3
    this.deps.store.getState().setLoupeZoom(next)
    this.deps.renderer.setLoupeMagnification(next)
  }

  /** 写 store + renderer；挂载时恢复持久化设置也用它 */
  setLamp(on: boolean): void {
    this.deps.store.getState().setLampOn(on)
    this.deps.renderer.setLamp(on)
  }

  toggleLamp(): void {
    this.setLamp(!this.store.lampOn)
  }

  /** true = 「向右」= 顺时针 = 旋转角 −90° */
  rotateSelected(clockwise: boolean): void {
    const item = this.selectedOnTable()
    if (!item) return
    if (this.held?.id === item.id) this.releaseHold()
    this.deps.store.getState().rotateItem(item.id, clockwise ? -ROTATE_QUARTER : ROTATE_QUARTER)
    this.announce(`${itemCaption(item)} 已旋转。`)
  }

  nudgeSelected(dxMm: number, dyMm: number): void {
    const item = this.selectedOnTable()
    if (!item) return
    this.deps.store.getState().transformItem(item.id, { x: item.x + dxMm, y: item.y + dyMm })
  }

  scaleSelected(factor: number): void {
    const item = this.selectedOnTable()
    if (!item) return
    this.deps.store.getState().setScale(item.id, item.scale * factor)
  }

  actualSizeSelected(): void {
    const item = this.selectedOnTable()
    if (!item) return
    this.deps.store.getState().setScale(item.id, 1)
    const after = this.findItem(item.id)
    if (after) this.announce(`${itemCaption(after)}，现在是 ${sizeLabel(frameOf(after))}。`)
  }

  takeOffSelected(): void {
    const item = this.selectedOnTable()
    if (!item) return
    if (this.held?.id === item.id) this.releaseHold()
    this.deps.store.getState().takeOff(item.id)
    this.announce(`${itemCaption(item)} 已从观片台取下。`)
    this.deps.hooks.focusAddButton()
  }

  zoomIn(): void {
    this.zoomTo(this.zoom * ZOOM_STEP, this.stageCenter(), true)
  }

  zoomOut(): void {
    this.zoomTo(this.zoom / ZOOM_STEP, this.stageCenter(), true)
  }

  /** 快捷键 0 / 「适合窗口」 */
  fit(animate: boolean): void {
    this.zoomTo(1, this.stageCenter(), animate)
  }

  /** anchorScreen 为舞台内 CSS px；动画期间以 anchorWorld 为锚插值 px/mm */
  zoomTo(zoom: number, anchorScreen: Vec2, animate: boolean): void {
    if (!(this.fitPx > 0)) return
    this.zoomAnim = null
    const target = clamp(zoom, ZOOM_MIN, ZOOM_MAX)
    const anchorWorld = screenToWorld(anchorScreen, this.view)
    if (!animate || this.deps.reducedMotion()) {
      const px = target * this.fitPx
      const next: ViewState = {
        ...this.view,
        pxPerMm: px,
        cx: anchorWorld.x - (anchorScreen.x - this.view.width / 2) / px,
        cy: anchorWorld.y + (anchorScreen.y - this.view.height / 2) / px,
      }
      this.applyView(clampViewCenter(next, this.inset))
      this.notifyZoom()
      return
    }
    this.zoomAnim = { from: this.view.pxPerMm, toZoom: target, anchor: { x: anchorScreen.x, y: anchorScreen.y }, anchorWorld, elapsed: 0 }
    // 唤醒渲染器的帧循环（所有 setter 都置脏并重新请求帧）
    this.pushView()
  }

  /** 「铺开」：不自动适合窗口 */
  spread(): void {
    this.deps.hooks.closeOverlays()
    if (this.held) this.putBackHeld()
    this.select(null, false)
    const items = this.store.items
    const films: SpreadFilm[] = []
    const photos: SpreadPhoto[] = []
    for (const item of items) {
      if (item.onTable) {
        const frame = frameOf(item)
        // 已有照片按旋转外接框占位（参考站 gn 用 kt()），否则会与旋转后变大的照片重叠
        films.push({ id: item.id, x: item.x, y: item.y, half: rotatedHalfOf(frame, item.rotation) })
      } else {
        photos.push({ id: item.id, frame: baseFrameOf(item) })
      }
    }
    if (!photos.length) return
    const result = spreadPhotos({ orientation: this.view.orientation, films, photos, rand: this.deps.random })
    for (const placement of result.placements) this.deps.store.getState().placeFree(placement.id, placement.scale, { x: placement.x, y: placement.y })
    const n = result.placements.length
    if (result.outcome === 'laid') this.announce(`已铺到观片台上：${n} 张。`)
    else if (result.outcome === 'rest') this.announce(`已铺开 ${n} 张，其余 ${result.left} 张先留在托盘。`)
    else this.announce('观片台已经够满了，先腾出些地方吧。')
  }

  /** 画幅对话框选定后的上台：以 point 为首选点（null = 视口中心）做防重叠后落子 */
  placePicked(itemId: string, format: FormatId | null, point: Vec2 | null): void {
    const item = this.findItem(itemId)
    if (!item) return
    // point 是舞台坐标（PickerState.pointer 同口径），store 要世界坐标；不给点时用视口中心
    const preferred = point ? screenToWorld(point, this.view) : { x: this.view.cx, y: this.view.cy }
    this.deps.store.getState().placeItem(itemId, format, preferred)
    const after = this.findItem(itemId)
    if (after) this.announce(`${itemCaption(after)} 已放上观片台，${sizeLabel(frameOf(after))}。`)
  }

  /** 点击模式拿起后 Esc 放回原处（不提交 store，syncItems 收敛） */
  putBackHeld(): void {
    this.releaseHold()
  }

  /** 点击模式拿起后点了托盘 */
  dropHeldOnTray(): void {
    const held = this.held
    if (!held) return
    this.held = null
    this.endGesture()
    const item = this.findItem(held.id)
    if (item && item.onTable) {
      this.deps.store.getState().takeOff(item.id)
      this.announce(`${itemCaption(item)} 已从观片台取下。`)
    }
    this.deps.hooks.holdingChanged(false)
  }

  /** 隐藏列表的按钮获得焦点时调用：选中并显示焦点环 */
  selectFromKeyboard(id: string | null): void {
    this.select(id, id !== null)
  }

  // ── 内部：store 与照片 ──

  private get store() {
    return this.deps.store.getState()
  }

  private get zoom(): number {
    return this.fitPx > 0 ? this.view.pxPerMm / this.fitPx : 1
  }

  private get zoomed(): boolean {
    return this.zoom > ZOOM_FIT_EPSILON
  }

  private findItem(id: string): LighttableItem | undefined {
    return this.store.items.find((i) => i.id === id)
  }

  private selectedOnTable(): LighttableItem | undefined {
    const id = this.store.selectedId
    const item = id !== null ? this.findItem(id) : undefined
    return item && item.onTable ? item : undefined
  }

  private filmOfItem(id: string): FilmBox {
    const item = this.findItem(id)
    return item ? this.filmOf(item) : { x: 0, y: 0, rotation: 0, half: { x: 0, y: 0 } }
  }

  private filmOf(item: LighttableItem): FilmBox {
    const frame = frameOf(item)
    return { x: item.x, y: item.y, rotation: item.rotation, half: { x: frame.width / 2, y: frame.height / 2 } }
  }

  private tableFilms(): TableFilm[] {
    const list: TableFilm[] = []
    for (const item of this.store.items) if (item.onTable) list.push({ item, film: this.filmOf(item) })
    return list
  }

  /** 自顶向下第一张命中；手势命中在放大镜开启或拿起期间返回空 */
  private hit(world: Vec2, forGesture: boolean): TableFilm | null {
    if (forGesture && (this.store.loupe || this.held)) return null
    const list = this.tableFilms()
    const film = hitTest(world, list.map((e) => e.film))
    if (!film) return null
    return list.find((e) => e.film === film) ?? null
  }

  /** 只按 store 里的照片算（不排除拿起项），双击用 */
  private hitStore(world: Vec2): TableFilm | null {
    const list = this.tableFilms()
    const film = hitTest(world, list.map((e) => e.film))
    return film ? (list.find((e) => e.film === film) ?? null) : null
  }

  /**
   * 手柄命中：角点缩放只对最上层命中的那张照片判断（参考站 lr(s) 的 s 是 hit）；
   * 旋转仅点击模式、鼠标、按下点不在照片上（角外），自顶向下找第一张（参考站 ir 的倒序循环）。
   */
  private handleAt(world: Vec2, touch: boolean, hit: TableFilm | null): HandleHit | null {
    if (hit) {
      const corner = cornerHandleAt(world, hit.film, this.view.pxPerMm, touch)
      if (corner) return { kind: 'corner', itemId: hit.item.id, corner }
    }
    if (touch) return null
    const list = this.tableFilms()
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i]
      const handle = rotateHandleAt(world, e.film, this.view.pxPerMm)
      if (handle) return { kind: 'rotate', itemId: e.item.id, angle: handle.angle }
    }
    return null
  }

  private renderItems(): RenderItem[] {
    return this.store.items.map((item) => {
      const frame = frameOf(item)
      return { id: item.id, x: item.x, y: item.y, rotation: item.rotation, width: frame.width, height: frame.height, onTable: item.onTable }
    })
  }

  private filmRect(film: FilmBox): Rect {
    return filmViewportRect(film, this.view, this.deps.stageOrigin())
  }

  private stageCenter(): Vec2 {
    return { x: this.view.width / 2, y: this.view.height / 2 }
  }

  private select(id: string | null, fromKeyboard: boolean): void {
    this.keySelected = fromKeyboard
    this.deps.store.getState().select(id)
  }

  private announce(text: string): void {
    this.deps.hooks.announce(text)
  }

  // ── 内部：视口 ──

  private applyView(view: ViewState): void {
    this.view = view
    this.pushView()
  }

  private pushView(): void {
    const v = this.view
    this.deps.renderer.setView({ cx: v.cx, cy: v.cy, pxPerMm: v.pxPerMm, orientation: v.orientation })
    this.deps.hooks.viewChanged()
  }

  /** 缩放文案或「是否已放大」变了才调 hooks.zoomChanged */
  private notifyZoom(): void {
    const label = zoomLabel(this.zoom)
    const zoomed = this.zoom > ZOOM_FIT_EPSILON
    if (label === this.lastZoomLabel && zoomed === this.lastZoomed) return
    this.lastZoomLabel = label
    this.lastZoomed = zoomed
    this.deps.hooks.zoomChanged(label, zoomed)
  }

  private openFilmMenuAt(item: LighttableItem): void {
    const film = this.filmOf(item)
    const origin = this.deps.stageOrigin()
    const center = worldToScreen({ x: item.x, y: item.y }, this.view)
    this.deps.hooks.openMenu('film', { x: center.x + origin.x, y: center.y + origin.y }, { touch: false, film: this.filmRect(film) })
  }

  // ── 内部：手势态 ──

  private setGesture(patch: Partial<RenderGesture>): void {
    this.gestureOut = { ...this.gestureOut, ...patch }
    this.deps.renderer.setGesture(this.gestureOut)
  }

  private setGestureFull(gesture: RenderGesture): void {
    this.gestureOut = gesture
    this.deps.renderer.setGesture(gesture)
  }

  /** 结束当前手势：先清手势态（draggingId 只保留拿起项），再由调用方提交 store */
  private endGesture(): void {
    this.gesture = null
    this.setGestureFull({ draggingId: this.held ? this.held.id : null, pressedId: null, transformingId: null })
  }

  private clearLongPress(): void {
    if (this.pressedTimer !== null) {
      this.deps.timers.clear(this.pressedTimer)
      this.pressedTimer = null
    }
    if (this.menuTimer !== null) {
      this.deps.timers.clear(this.menuTimer)
      this.menuTimer = null
    }
  }

  private notePointerPosition(p: PointerInput): void {
    this.pointerInside = true
    this.lastPos = { x: p.x, y: p.y }
    if (p.type === 'mouse') {
      this.deps.renderer.setPointer({ x: p.x, y: p.y })
      if (this.store.loupe) this.deps.renderer.setLoupe(true, false)
    } else if (this.store.loupe) {
      this.deps.renderer.setPointer({ x: p.x, y: p.y })
      this.deps.renderer.setLoupe(true, true)
    }
  }

  private pickUp(item: LighttableItem, pointerWorld: Vec2): void {
    this.held = { id: item.id, from: { x: item.x, y: item.y }, offset: { x: item.x - pointerWorld.x, y: item.y - pointerWorld.y } }
    this.setGesture({ draggingId: item.id })
    // 拿起是起手一次性动作：选中并置顶（参考站 tr 里的 rn/ W），否则拿起期间键盘会作用到旧选中
    this.deps.store.getState().bringToFront(item.id)
    this.select(item.id, false)
    this.deps.hooks.holdingChanged(true)
  }

  /** 放回原处：不提交 store，syncItems 收敛到提交值 */
  private releaseHold(): void {
    if (!this.held) return
    this.held = null
    this.endGesture()
    this.syncItems()
    this.deps.hooks.holdingChanged(false)
  }

  private dropHeld(p: PointerInput, world: Vec2): void {
    const held = this.held
    if (!held) return
    this.held = null
    this.endGesture()
    const item = this.findItem(held.id)
    if (!item || !item.onTable) {
      this.deps.hooks.holdingChanged(false)
      return
    }
    const center = p.type === 'touch' ? { x: world.x, y: world.y } : { x: world.x + held.offset.x, y: world.y + held.offset.y }
    this.deps.store.getState().transformItem(item.id, { x: center.x, y: center.y })
    this.select(item.id, false)
    this.deps.hooks.holdingChanged(false)
  }

  private armLongPress(start: PressStart, itemId: string): void {
    this.pressedTimer = this.deps.timers.set(() => {
      this.pressedTimer = null
      if (this.gesture !== start || start.moved) return
      this.setGesture({ pressedId: itemId })
    }, LONG_PRESS_PRESSED_MS)
    this.menuTimer = this.deps.timers.set(() => {
      this.menuTimer = null
      if (this.gesture !== start || start.moved) return
      const tracked = this.pointers.get(start.id)
      if (tracked) tracked.spent = true
      this.gesture = null
      // 点击模式下按下即拿起：长按开菜单前先放回原处，菜单作用于提交态的照片
      if (this.held && this.held.id === itemId) this.releaseHold()
      // 菜单已打开，按下外观随之结束（拖动模式没有 releaseHold 兜底，不在这里清会一直保持 pressed 态）
      this.setGesture({ pressedId: null })
      const current = this.findItem(itemId)
      if (!current || !current.onTable) return
      this.select(current.id, false)
      this.deps.hooks.openMenu('film', { x: start.clientX, y: start.clientY }, { touch: true, film: this.filmRect(this.filmOf(current)) })
      this.deps.vibrate(8)
    }, LONG_PRESS_MENU_MS)
  }

  /** 超过拖动阈值：按按下时的对象进入 drag-film / pan / corner-scale / rotate，或无事可做 */
  private startDrag(g: PressStart): void {
    g.moved = true
    this.clearLongPress()
    this.setGesture({ pressedId: null })
    const pressWorld = screenToWorld({ x: g.startX, y: g.startY }, this.view)
    if (g.handle) {
      const item = this.findItem(g.handle.itemId)
      if (!item || !item.onTable) {
        this.gesture = { kind: 'none', id: g.id }
        return
      }
      if (g.handle.kind === 'corner') {
        const base = baseFrameOf(item)
        this.gesture = {
          kind: 'corner-scale',
          id: g.id,
          itemId: item.id,
          corner: g.handle.corner,
          press: pressWorld,
          base,
          scaleAtPress: item.scale,
          scale: item.scale,
          x: item.x,
          y: item.y,
        }
      } else {
        this.gesture = {
          kind: 'rotate',
          id: g.id,
          itemId: item.id,
          center: { x: item.x, y: item.y },
          angle0: item.rotation,
          prev: Math.atan2(pressWorld.y - item.y, pressWorld.x - item.x),
          acc: 0,
          rotation: item.rotation,
        }
      }
      this.setGesture({ transformingId: item.id })
      return
    }
    if (g.itemId && !g.pickedUp && this.store.tool === 'drag') {
      const item = this.findItem(g.itemId)
      if (item && item.onTable) {
        this.gesture = { kind: 'drag-film', id: g.id, touch: g.touch, itemId: item.id, offsetX: item.x - pressWorld.x, offsetY: item.y - pressWorld.y, x: item.x, y: item.y }
        this.setGesture({ draggingId: item.id })
        // 起手即置顶（参考站 rn），拖动期间不会被压在下面；这是一次性动作，不属于高频 pointermove 纪律
        this.deps.store.getState().bringToFront(item.id)
        if (!g.touch) this.deps.hooks.setCursor('grabbing')
        return
      }
    }
    // 点击模式拿起后的移动只走跟随（follow），不能同时平移视口（契约 6.2：pan 只属于空白按下）
    if (this.zoomed && !g.pickedUp) {
      this.gesture = { kind: 'pan', id: g.id, startX: g.startX, startY: g.startY, cx0: g.cx0, cy0: g.cy0 }
      if (!g.touch) this.deps.hooks.setCursor('grabbing')
      return
    }
    this.gesture = { kind: 'none', id: g.id }
  }

  private applyMove(g: Gesture, p: PointerInput): void {
    const world = screenToWorld({ x: p.x, y: p.y }, this.view)
    switch (g.kind) {
      case 'drag-film': {
        const item = this.findItem(g.itemId)
        const half = item ? rotatedHalfOf(frameOf(item), item.rotation) : { x: 0, y: 0 }
        const c = clampToTable({ x: world.x + g.offsetX, y: world.y + g.offsetY }, half, this.view.orientation)
        g.x = c.x
        g.y = c.y
        this.deps.renderer.setTarget(g.itemId, { x: c.x, y: c.y })
        return
      }
      case 'pan': {
        const next: ViewState = { ...this.view, cx: g.cx0 - (p.x - g.startX) / this.view.pxPerMm, cy: g.cy0 + (p.y - g.startY) / this.view.pxPerMm }
        this.applyView(clampViewCenter(next, this.inset))
        this.follow(p.type, world)
        return
      }
      case 'corner-scale': {
        const item = this.findItem(g.itemId)
        if (!item || !item.onTable) return
        // geometry 的 resizeAtCorner 把 base 当 Vec2（x = 宽、y = 高）；吸附到 1 只对有画幅的照片（契约 5.6 同 store）
        const r = resizeAtCorner({ film: this.filmOf(item), corner: g.corner, base: { x: g.base.width, y: g.base.height }, scaleAtPress: g.scaleAtPress, press: g.press, pointer: world, limits: scaleLimits(g.base), snapToOne: item.format !== null })
        const frame = { width: g.base.width * r.scale, height: g.base.height * r.scale }
        const c = clampToTable(r.center, rotatedHalfOf(frame, item.rotation), this.view.orientation)
        g.scale = r.scale
        g.x = c.x
        g.y = c.y
        this.deps.renderer.setTarget(g.itemId, { x: c.x, y: c.y, width: frame.width, height: frame.height })
        this.deps.hooks.measureChanged(sizeLabel(frame))
        return
      }
      case 'rotate': {
        const angle = Math.atan2(world.y - g.center.y, world.x - g.center.x)
        g.acc += normalizeAngle(angle - g.prev)
        g.prev = angle
        g.rotation = snapRotation(g.angle0 + g.acc, p.shift, p.type === 'touch' ? ROTATE_SNAP_WINDOW_TOUCH : ROTATE_SNAP_WINDOW_MOUSE)
        this.deps.renderer.setTarget(g.itemId, { rotation: g.rotation })
        this.deps.hooks.measureChanged(angleLabel(g.rotation))
        return
      }
      default:
        this.follow(p.type, world)
    }
  }

  /** 点击模式拿起后，鼠标移动时照片保持抓取偏移跟随 */
  private follow(type: 'mouse' | 'touch', world: Vec2): void {
    const held = this.held
    if (!held || type !== 'mouse') return
    const item = this.findItem(held.id)
    if (!item || !item.onTable) return
    const half = rotatedHalfOf(frameOf(item), item.rotation)
    const c = clampToTable({ x: world.x + held.offset.x, y: world.y + held.offset.y }, half, this.view.orientation)
    this.deps.renderer.setTarget(held.id, { x: c.x, y: c.y })
  }

  private onHover(p: PointerInput): void {
    const world = screenToWorld({ x: p.x, y: p.y }, this.view)
    this.follow(p.type, world)
    this.updateCursor(world)
  }

  /** 按舞台坐标重算光标 */
  private cursorAt(x: number, y: number): void {
    this.updateCursor(screenToWorld({ x, y }, this.view))
  }

  /** 光标：放大镜 → none；拿起中 → default；缩放手柄内为缩放光标；角外为 rotate-n；点击模式照片中央 pointer，拖动模式 grab */
  private updateCursor(world: Vec2): void {
    if (this.store.loupe) {
      this.deps.hooks.setCursor('none')
      return
    }
    if (this.held) {
      this.deps.hooks.setCursor('default')
      return
    }
    const hit = this.hit(world, true)
    const clickMode = this.store.tool === 'click'
    let handle: HandleHit | null = null
    if (clickMode) handle = this.handleAt(world, false, hit)
    else if (hit) {
      const corner = cornerHandleAt(world, hit.film, this.view.pxPerMm, false)
      if (corner) handle = { kind: 'corner', itemId: hit.item.id, corner }
    }
    if (handle?.kind === 'corner') this.deps.hooks.setCursor(resizeCursorFor(this.filmOfItem(handle.itemId), handle.corner))
    else if (handle?.kind === 'rotate') this.deps.hooks.setCursor(rotateCursorFor(this.filmOfItem(handle.itemId), handle.angle))
    else if (hit) this.deps.hooks.setCursor(clickMode ? 'pointer' : 'grab')
    else this.deps.hooks.setCursor('default')
  }

  /** 指针在舞台内且有鼠标位置时重算光标 */
  private refreshCursor(): void {
    if (!this.pointerInside || !this.lastPos || this.lastPointerType !== 'mouse') return
    this.cursorAt(this.lastPos.x, this.lastPos.y)
  }

  private finishPress(g: PressStart, p: PointerInput, world: Vec2): void {
    if (g.handle) {
      // 手柄按下未移动就松开：拖动模式选中该照片，点击模式拿起（参考站 up 时 W(under) / tr(under)）
      const item = g.itemId !== null ? this.findItem(g.itemId) : undefined
      if (!g.moved && item && item.onTable) {
        if (this.store.tool === 'click' && !this.held) this.pickUp(item, world)
        else this.select(item.id, false)
      }
      this.endGesture()
      if (p.type === 'mouse') this.cursorAt(p.x, p.y)
      return
    }
    const clickMode = this.store.tool === 'click'
    if (clickMode) {
      // 本次按下就是拿起：松手保持拿起（endGesture 保留拿起项的 draggingId）
      if (g.pickedUp) {
        this.endGesture()
        return
      }
      if (this.held) {
        this.dropHeld(p, world)
        return
      }
      this.endGesture()
      this.select(null, false)
      return
    }
    this.endGesture()
    const item = g.itemId !== null ? this.findItem(g.itemId) : undefined
    this.select(item && item.onTable ? item.id : null, false)
    if (p.type === 'mouse') this.cursorAt(p.x, p.y)
  }

  private commitDrag(g: DragFilm, p: PointerInput): void {
    const item = this.findItem(g.itemId)
    this.endGesture()
    if (item && item.onTable) {
      if (this.deps.hooks.isOverTray({ x: p.clientX, y: p.clientY })) {
        this.deps.store.getState().takeOff(item.id)
        this.announce(`${itemCaption(item)} 已从观片台取下。`)
      } else {
        this.deps.store.getState().transformItem(item.id, { x: g.x, y: g.y })
        this.select(item.id, false)
      }
    }
    if (p.type === 'mouse') this.cursorAt(p.x, p.y)
  }

  private commitCornerScale(g: CornerScale): void {
    const item = this.findItem(g.itemId)
    this.endGesture()
    this.deps.hooks.measureChanged(null)
    if (!item || !item.onTable) return
    this.deps.store.getState().transformItem(item.id, { scale: g.scale, x: g.x, y: g.y })
    const after = this.findItem(item.id)
    if (after) this.announce(`${itemCaption(after)}，现在是 ${sizeLabel(frameOf(after))}。`)
  }

  private commitRotate(g: Rotate): void {
    const item = this.findItem(g.itemId)
    this.endGesture()
    this.deps.hooks.measureChanged(null)
    if (!item || !item.onTable) return
    this.deps.store.getState().transformItem(item.id, { rotation: g.rotation })
    this.announce(`${itemCaption(item)}，现在 ${angleLabel(g.rotation)}。`)
  }

  // ── 内部：双指 ──

  /** 第二根手指按下：先收场进行中的手势，清手势态，再进入 pinch-film / pinch-view */
  private beginPinch(p: PointerInput): void {
    this.clearLongPress()
    const g = this.gesture
    if (g) {
      if (g.kind === 'corner-scale') this.commitCornerScale(g)
      else if (g.kind === 'rotate') this.commitRotate(g)
      else if (g.kind === 'drag-film') {
        const item = this.findItem(g.itemId)
        this.endGesture()
        if (item && item.onTable) this.deps.store.getState().transformItem(item.id, { x: g.x, y: g.y })
      } else this.endGesture()
    }
    if (this.held) this.releaseHold()
    this.gesture = null
    this.setGestureFull(EMPTY_GESTURE)
    this.deps.renderer.setPointer(null)
    const first = [...this.pointers.values()][0]
    this.pointers.set(p.id, { x: p.x, y: p.y, type: p.type, spent: false, hitId: null })
    const [a, b] = [...this.pointers.values()]
    const geo = pinchGeometry(a, b)
    const target = this.store.tool === 'click' && !this.store.loupe && first && first.hitId !== null ? this.findItem(first.hitId) : undefined
    if (target && target.onTable) {
      this.gesture = {
        kind: 'pinch-film',
        itemId: target.id,
        prevAngle: geo.angle,
        turn: 0,
        r0: target.rotation,
        k0: target.scale,
        p0: { x: target.x, y: target.y },
        m0: screenToWorld(geo.midpoint, this.view),
        d0: geo.distance,
        sizing: false,
        d0s: geo.distance,
        rotation: target.rotation,
        scale: target.scale,
        x: target.x,
        y: target.y,
      }
      this.setGesture({ transformingId: target.id })
      return
    }
    this.gesture = { kind: 'pinch-view', d0: geo.distance, zoom0: this.zoom, w0: screenToWorld(geo.midpoint, this.view) }
  }

  private updatePinch(g: PinchFilm | PinchView): void {
    const pts = [...this.pointers.values()]
    if (pts.length < 2) return
    const geo = pinchGeometry(pts[0], pts[1])
    if (g.kind === 'pinch-view') {
      this.zoomAnim = null
      const px = clamp((g.zoom0 * geo.distance) / Math.max(1, g.d0), ZOOM_MIN, ZOOM_MAX) * this.fitPx
      const next: ViewState = {
        ...this.view,
        pxPerMm: px,
        cx: g.w0.x - (geo.midpoint.x - this.view.width / 2) / px,
        cy: g.w0.y + (geo.midpoint.y - this.view.height / 2) / px,
      }
      this.applyView(clampViewCenter(next, this.inset))
      this.notifyZoom()
      return
    }
    const item = this.findItem(g.itemId)
    if (!item || !item.onTable) return
    // 屏幕 y 向下：双指角度的增量取负才是逆时针为正的旋转
    g.turn += normalizeAngle(geo.angle - g.prevAngle)
    g.prevAngle = geo.angle
    g.rotation = snapRotation(g.r0 - g.turn, false, ROTATE_SNAP_WINDOW_TOUCH)
    if (!g.sizing && Math.abs(Math.log(geo.distance / Math.max(1, g.d0))) > PINCH_SCALE_THRESHOLD) {
      g.sizing = true
      g.d0s = geo.distance
    }
    const base = baseFrameOf(item)
    if (g.sizing) {
      // 以同一值作 previous：只钳范围并吸附到 1 附近，不做跨过 1 的吸附（双指连续缩放时跨过 1 不该被吸住）
      const raw = (g.k0 * geo.distance) / g.d0s
      const limits = scaleLimits(base)
      // 吸附到 1 只对有画幅的照片（契约 5.6 同 store）：自由照片只钳范围
      g.scale = item.format !== null ? snapScale(raw, raw, limits) : Math.min(limits.max, Math.max(limits.min, raw))
    }
    const mid = screenToWorld(geo.midpoint, this.view)
    const frame = { width: base.width * g.scale, height: base.height * g.scale }
    const c = clampToTable({ x: g.p0.x + mid.x - g.m0.x, y: g.p0.y + mid.y - g.m0.y }, rotatedHalfOf(frame, g.rotation), this.view.orientation)
    g.x = c.x
    g.y = c.y
    this.deps.renderer.setTarget(g.itemId, { x: c.x, y: c.y, rotation: g.rotation, width: frame.width, height: frame.height })
    this.deps.hooks.measureChanged(angleLabel(g.rotation))
  }

  /** 任一指抬起：pinch-film 提交，pinch-view 结束不提交；剩余指针被忽略直到 pointers 清空 */
  private endPinch(g: PinchFilm | PinchView): void {
    this.gesture = null
    if (g.kind === 'pinch-film') {
      const item = this.findItem(g.itemId)
      this.endGesture()
      this.deps.hooks.measureChanged(null)
      if (item && item.onTable) {
        this.deps.store.getState().transformItem(item.id, { rotation: g.rotation, scale: g.scale, x: g.x, y: g.y })
        const after = this.findItem(item.id)
        // 旋转了播报角度；只缩放未旋转播报尺寸
        if (after && normalizeAngle(g.rotation - g.r0) !== 0) this.announce(`${itemCaption(after)}，现在 ${angleLabel(g.rotation)}。`)
        else if (after && g.sizing) this.announce(`${itemCaption(after)}，现在是 ${sizeLabel(frameOf(after))}。`)
      }
    }
    this.ignoreUntilEmpty = this.pointers.size > 0
  }

  private onContextLost(): void {
    this.clearLongPress()
    this.gesture = null
    this.pointers.clear()
    this.ignoreUntilEmpty = false
    if (this.held) {
      this.held = null
      this.deps.hooks.holdingChanged(false)
    }
    this.deps.hooks.measureChanged(null)
    this.setGestureFull(EMPTY_GESTURE)
  }
}
