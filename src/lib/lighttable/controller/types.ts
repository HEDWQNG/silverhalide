/** 控制器的类型：输入对象（与 DOM 解耦）、hooks、依赖，以及内部的手势状态（对外类型由 controller.ts 转发导出） */

import type { useLighttableStore, LighttableItem } from '../../../store/lighttable'
import type { Corner, FilmBox, Rect, Vec2 } from '../geometry'
import type { RendererApi } from '../rendererApi'

/** 指针输入（舞台内 CSS px + 视口坐标），与 DOM 解耦 */
export interface PointerInput {
  x: number
  y: number
  /** pointerId */
  id: number
  /** pen 归入 touch */
  type: 'mouse' | 'touch'
  /** 0 左 / 1 中 / 2 右；pointermove 上恒为 −1，不可用于判断是否按下 */
  button: number
  /** 当前按下的键位掩码（左键为 1）；悬停移动为 0 */
  buttons: number
  clientX: number
  clientY: number
  shift: boolean
  ctrl: boolean
  meta: boolean
  alt: boolean
}

export interface WheelInput {
  x: number
  y: number
  deltaX: number
  deltaY: number
  deltaMode: 0 | 1 | 2
  ctrl: boolean
  meta: boolean
  shift: boolean
}

export interface KeyInput {
  key: string
  code: string
  shift: boolean
  ctrl: boolean
  meta: boolean
  alt: boolean
  repeat: boolean
}

export type LighttableCursor =
  | 'grab'
  | 'grabbing'
  | 'pointer'
  | 'ew-resize'
  | 'nwse-resize'
  | 'ns-resize'
  | 'nesw-resize'
  | 'none'
  | 'default'
  /** 旋转箭头，按 45° 分档 */
  | 'rotate-0'
  | 'rotate-1'
  | 'rotate-2'
  | 'rotate-3'
  | 'rotate-4'
  | 'rotate-5'
  | 'rotate-6'
  | 'rotate-7'

/** 右键 / 长按菜单的定位信息：touch 为真时菜单锚在照片下方（超出舞台上方的照片则上方） */
export interface MenuAnchor {
  touch: boolean
  /** 照片在视口坐标里的外接矩形 */
  film: Rect | null
}

export interface ControllerHooks {
  openMenu(kind: 'film' | 'table', client: Vec2, anchor: MenuAnchor): void
  /** 切工具 / 开始手势前关闭菜单 */
  closeOverlays(): void
  /** aria-live */
  announce(text: string): void
  /** 点击模式拿起 / 放下 */
  holdingChanged(holding: boolean): void
  /** 角点缩放 / 旋转进行中的尺寸气泡：'{W} × {H} mm' 或角度文案；null = 隐藏 */
  measureChanged(text: string | null): void
  /** 拖动松手时指针是否在托盘上 */
  isOverTray(client: Vec2): boolean
  /** ⌫ 取下后把焦点移到「添加照片」 */
  focusAddButton(): void
  /** 需要把焦点还给舞台时 */
  focusStage(): void
  /** 页面用它直接写舞台元素的 style.cursor；rotate-n 映射到自写的 8 个 SVG 光标 */
  setCursor(cursor: LighttableCursor): void
  /** 缩放文案或「是否已放大」变化时调用 */
  zoomChanged(label: string, zoomed: boolean): void
  /** 每次 setView 之后调用：页面据此重算焦点环等覆盖层 */
  viewChanged(): void
  /** WebGL 上下文恢复后：页面重新解码并上传全部照片 */
  reuploadTextures(): void
}

/** zustand store：控制器只用 getState */
export type LighttableStore = typeof useLighttableStore

export interface ControllerDeps {
  renderer: RendererApi
  store: LighttableStore
  hooks: ControllerHooks
  timers: { set(fn: () => void, ms: number): number; clear(handle: number): void }
  /** spread() 的随机源；页面传 Math.random */
  random: () => number
  reducedMotion: () => boolean
  /** 舞台左上角的视口坐标（页面用 getBoundingClientRect 实现） */
  stageOrigin: () => Vec2
  /** 触控长按；页面注入 navigator.vibrate 的安全封装 */
  vibrate: (ms: number) => void
}

/** 手柄命中：角点缩放（按下点在某角的手柄半径内）或旋转（点击模式、鼠标、角外 20 px 内） */
export type HandleHit = { kind: 'corner'; itemId: string; corner: Corner } | { kind: 'rotate'; itemId: string; angle: number }

/** 按下尚未超过拖动阈值 */
export interface PressStart {
  kind: 'press'
  id: number
  touch: boolean
  startX: number
  startY: number
  clientX: number
  clientY: number
  /** 按下时命中的照片（拖动 / 拿起 / 长按的对象）；空白为 null */
  itemId: string | null
  /** 本次按下即拿起：松手时保持拿起，不当作「空白处放下」 */
  pickedUp: boolean
  handle: HandleHit | null
  cx0: number
  cy0: number
  moved: boolean
}

export interface DragFilm {
  kind: 'drag-film'
  id: number
  touch: boolean
  itemId: string
  offsetX: number
  offsetY: number
  x: number
  y: number
}

export interface Pan {
  kind: 'pan'
  id: number
  startX: number
  startY: number
  cx0: number
  cy0: number
}

export interface CornerScale {
  kind: 'corner-scale'
  id: number
  itemId: string
  corner: Corner
  press: Vec2
  /** scale = 1 时的宽高 */
  base: { width: number; height: number }
  scaleAtPress: number
  scale: number
  x: number
  y: number
}

export interface Rotate {
  kind: 'rotate'
  id: number
  itemId: string
  center: Vec2
  angle0: number
  prev: number
  acc: number
  rotation: number
}

export interface PinchFilm {
  kind: 'pinch-film'
  itemId: string
  prevAngle: number
  turn: number
  r0: number
  k0: number
  p0: Vec2
  m0: Vec2
  d0: number
  /** 距离之比的对数变化超过阈值后才开始缩放；d0s 为开始缩放那一刻的距离 */
  sizing: boolean
  d0s: number
  rotation: number
  scale: number
  x: number
  y: number
}

export interface PinchView {
  kind: 'pinch-view'
  d0: number
  zoom0: number
  /** 开始时双指中点下的世界点 */
  w0: Vec2
}

/** 触控 + 放大镜：按住显示、抬起隐藏 */
export interface LoupePress {
  kind: 'loupe'
  id: number
}

/** 超过阈值但无事可做的按下（未放大时拖空白、点击模式下按在照片上拖动） */
export interface DeadGesture {
  kind: 'none'
  id: number
}

export type Gesture = PressStart | DragFilm | Pan | CornerScale | Rotate | PinchFilm | PinchView | LoupePress | DeadGesture

/** 双指手势（不绑定单个指针 id） */
export function isPinch(g: Gesture | null): g is PinchFilm | PinchView {
  return g !== null && (g.kind === 'pinch-film' || g.kind === 'pinch-view')
}

export interface TrackedPointer {
  x: number
  y: number
  type: 'mouse' | 'touch'
  /** 长按菜单已触发：本次触摸的后续 move / up 忽略，直到抬起 */
  spent: boolean
  /** 按下时命中的照片（双指变换照片时用它决定对象） */
  hitId: string | null
}

/** 点击模式的「拿起」 */
export interface Held {
  id: string
  from: Vec2
  /** 照片中心 − 指针（世界坐标） */
  offset: Vec2
}

export interface ZoomAnimation {
  from: number
  toZoom: number
  anchor: Vec2
  anchorWorld: Vec2
  elapsed: number
}

export interface SafariGesture {
  ignored: boolean
  zoom0: number
  w0: Vec2
}

export interface TableFilm {
  item: LighttableItem
  film: FilmBox
}
