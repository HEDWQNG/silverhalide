/**
 * 观片台舞台：创建 WebGL 2 渲染器与交互控制器，翻译指针 / 滚轮 / 右键 / 双击 / Safari 手势事件，
 * 负责按需解码上传纹理、持久化接线（恢复 / 防抖写摆位 / pagehide flush）与焦点环、尺寸气泡、光标等覆盖层。
 * 组件层不做手势与几何计算，全部交给控制器。
 */

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react'
import { FILM_FORMATS, frameOf, itemCaption, type FormatId } from '../lib/lighttable/formats'
import { worldToScreen, type Rect, type Vec2 } from '../lib/lighttable/geometry'
import { decodeForTexture, preparePhoto, releaseTextureSource, type ImagePipelineDeps } from '../lib/lighttable/images'
import type { LighttablePersistence } from '../lib/lighttable/persistence'
import { toPictureRecord } from '../lib/lighttable/records'
import { LighttableRenderer } from '../lib/lighttable/gl/renderer'
import {
  LighttableController,
  type ControllerHooks,
  type LighttableCursor,
  type PointerInput,
  type WheelInput,
} from '../lib/lighttable/controller'
import type { TextureSource } from '../lib/lighttable/rendererApi'
import { RESTORE_NOTICE, useLighttableStore, type LighttableItem } from '../store/lighttable'
import { LighttableFormatPicker, focusPickerOpener, rememberPickerOpener } from './LighttableFormatPicker'
import { LighttableMenus, type LighttableMenuState } from './LighttableMenus'

/** 舞台四周均匀留白（CSS px）：顶栏与托盘都在舞台外，没有常驻遮挡 */
export const LIGHTTABLE_STAGE_INSET: Rect = { x: 16, y: 16, width: 16, height: 16 }

/** 页面内解码纹理的上限：渲染器给出的最大纹理尺寸与 4096 取小 */
const TEXTURE_MAX = 4096

/** 整个会话只恢复一次（StrictMode 下挂载副作用跑两遍；Tab 来回切换也不能把照片再加一份） */
let sessionRestored = false

const TOOL_KEY = 'silverhalide.lighttable.tool'
const LOUPE_KEY = 'silverhalide.lighttable.loupe'
const LOUPE_ZOOM_KEY = 'silverhalide.lighttable.loupeZoom'
const LAMP_KEY = 'silverhalide.lighttable.lamp'

/** rotate-n 映射到自写的 8 个内联 SVG 光标（热点 12 12，回退 grab） */
function rotateCursor(index: number): string {
  const deg = index * 45
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
    `<g transform="rotate(${deg} 12 12)" fill="none" stroke="#1f1f1f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M5 14a7 7 0 0 1 12-5"/><path d="M17 4.6 17.4 9 13 8.7"/></g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`
}

/** LighttableCursor → CSS cursor 字符串 */
function cursorCss(cursor: LighttableCursor): string {
  if (cursor.startsWith('rotate-')) return rotateCursor(Number(cursor.slice('rotate-'.length)))
  return cursor
}

/** 读取 localStorage 偏好；失败时告警但不阻断页面 */
function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch (e) {
    console.warn(`观片台：读取本地设置「${key}」失败`, e)
    return null
  }
}

/** 写入 localStorage 偏好；失败时告警但不阻断页面 */
function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch (e) {
    console.warn(`观片台：写入本地设置「${key}」失败`, e)
  }
}

/** 舞台左上角的视口坐标 */
function originOf(stage: HTMLElement): Vec2 {
  const rect = stage.getBoundingClientRect()
  return { x: rect.left, y: rect.top }
}

/** 指针在托盘上：直接按视口坐标判定，拖动松手时可跨组件 */
function isOverTray(client: Vec2): boolean {
  if (typeof document.elementFromPoint !== 'function') return false
  const el = document.elementFromPoint(client.x, client.y)
  return el !== null && el.closest('.lt-tray') !== null
}

interface LighttableStageProps {
  controllerRef: MutableRefObject<LighttableController | null>
  /** 由舞台写入实际的最大纹理尺寸，托盘导入时复用同一个 deps */
  depsRef: MutableRefObject<ImagePipelineDeps>
  persistence: LighttablePersistence
  /** 缩放文案与是否已放大（工具条按钮文案） */
  onZoomChanged: (label: string, zoomed: boolean) => void
  /** 点击模式拿起 / 放下（提示条） */
  onHoldingChanged: (holding: boolean) => void
  /** WebGL 2 不可用时的提示文案；null = 正常（提示态由页面统一展示） */
  onGlError: (message: string | null) => void
  /** 舞台中央的提示条文案（空串 = 隐藏） */
  hint: string
  /** 页面把焦点移到隐藏列表按钮后调用，让控制器刚置上的 keySelected 立刻反映到焦点环 */
  refreshRingRef: MutableRefObject<(() => void) | null>
  /** 安卓返回键：页面每次渲染把「关闭最上层浮层」写进这里，返回 true 表示观片台消化了 */
  overlayBackRef: MutableRefObject<(() => boolean) | null>
}

export function LighttableStage({
  controllerRef,
  depsRef,
  persistence,
  onZoomChanged,
  onHoldingChanged,
  onGlError,
  hint,
  refreshRingRef,
  overlayBackRef,
}: LighttableStageProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ringRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  /** 指针最近位置（舞台坐标）：pointerdown / pointermove / wheel 都更新，尺寸气泡据此跟随 */
  const pointerRef = useRef<Vec2 | null>(null)
  /** 当前的右键 / 长按菜单（受控浮层；打开与关闭都由控制器 hooks 与本组件协调） */
  const [menu, setMenu] = useState<LighttableMenuState | null>(null)
  const picker = useLighttableStore((s) => s.picker)

  /** 关闭菜单；focusStage 为真时把焦点还给舞台 */
  const closeMenu = (focusStage: boolean): void => {
    setMenu(null)
    if (focusStage) stageRef.current?.focus()
  }

  /** 关闭画幅对话框；取消类关闭把焦点还给打开它的缩略图，其余情况回舞台 */
  const closePicker = (restoreFocus: boolean): void => {
    const state = useLighttableStore.getState()
    state.closePicker()
    if (restoreFocus) {
      // 等对话框卸载、inert 清理完成后再把焦点还给打开它的缩略图（inert 元素 focus 会被忽略）
      window.requestAnimationFrame(() => focusPickerOpener(() => stageRef.current?.focus()))
    } else {
      rememberPickerOpener(null)
      stageRef.current?.focus()
    }
  }

  /** 「更改画幅…」：关闭菜单后以 change 模式打开对话框（取消时焦点没有可还原的缩略图，回舞台） */
  const openChangePicker = (itemId: string): void => {
    setMenu(null)
    rememberPickerOpener(null)
    useLighttableStore.getState().openPicker({ mode: 'change', itemId, pointer: null })
  }

  /** 观片台菜单的「添加照片…」：复用托盘里的隐藏文件选择框 */
  const openAddPhotos = (): void => {
    setMenu(null)
    const input = document.querySelector<HTMLInputElement>('.lt-tray input[type="file"]')
    input?.click()
  }

  // 安卓返回键：每次渲染后重新赋值，闭包读到的是最新的菜单 / 对话框状态
  useEffect(() => {
    if (!overlayBackRef) return
    overlayBackRef.current = () => {
      if (menu !== null) {
        closeMenu(true)
        return true
      }
      if (useLighttableStore.getState().picker !== null) {
        closePicker(true)
        return true
      }
      return false
    }
    return () => {
      overlayBackRef.current = null
    }
  })

  // 回调放进 ref：挂载副作用只跑一次，不因父组件重渲染重建控制器
  const onZoomRef = useRef(onZoomChanged)
  onZoomRef.current = onZoomChanged
  const onHoldingRef = useRef(onHoldingChanged)
  onHoldingRef.current = onHoldingChanged
  const onGlErrorRef = useRef(onGlError)
  onGlErrorRef.current = onGlError

  useLayoutEffect(() => {
    const stage = stageRef.current
    const canvas = canvasRef.current
    if (!stage || !canvas) return

    let renderer: LighttableRenderer
    try {
      // 上下文由构造函数自己创建；页面不要先 getContext
      renderer = new LighttableRenderer(canvas)
    } catch (e) {
      const message = e instanceof Error ? e.message : '观片台需要 WebGL 2，这个浏览器没有开启。'
      // 页面收到提示后切到页级 fallback 并卸载本组件，这里不再保留第二套提示态
      onGlErrorRef.current(message)
      return
    }
    onGlErrorRef.current(null)
    const deps: ImagePipelineDeps = { maxTextureSize: Math.min(TEXTURE_MAX, renderer.maxTextureSize) }
    depsRef.current = deps

    let disposed = false
    /** 已把纹理交给渲染器的照片 id；上下文丢失 / 重新挂载会清空 */
    const uploaded = new Set<string>()
    let measureText: string | null = null
    let textureFrame: number | null = null
    let decoding = false

    const updateRing = (): void => {
      const ring = ringRef.current
      if (!ring) return
      const state = useLighttableStore.getState()
      const item = state.selectedId === null ? undefined : state.items.find((i) => i.id === state.selectedId)
      if (!item || !item.onTable || !controller.isKeySelected()) {
        ring.style.display = 'none'
        return
      }
      const view = controller.getView()
      const center = worldToScreen({ x: item.x, y: item.y }, view)
      const frame = frameOf(item)
      const width = frame.width * view.pxPerMm + 8
      const height = frame.height * view.pxPerMm + 8
      ring.style.display = 'block'
      ring.style.width = `${width}px`
      ring.style.height = `${height}px`
      ring.style.left = `${center.x}px`
      ring.style.top = `${center.y}px`
      ring.style.transform = `translate(-50%, -50%) rotate(${(-item.rotation * 180) / Math.PI}deg)`
    }

    const positionMeasure = (): void => {
      const el = measureRef.current
      const pointer = pointerRef.current
      if (!el || !pointer || measureText === null) return
      const stageWidth = stage.clientWidth
      const stageHeight = stage.clientHeight
      const w = el.offsetWidth
      const h = el.offsetHeight
      const left = Math.min(Math.max(pointer.x + 18, 0), Math.max(0, stageWidth - w))
      const top = Math.min(Math.max(pointer.y + 18, 0), Math.max(0, stageHeight - h))
      el.style.left = `${left}px`
      el.style.top = `${top}px`
    }

    // 页面在鼠标选中并聚焦隐藏列表按钮后调用：selectFromKeyboard 刚把 keySelected 置真，
    // 而 store 的 selectedId 订阅已经先跑过 updateRing，需要再刷一次焦点环
    refreshRingRef.current = updateRing

    /** 按需解码上传：每帧处理一张，位图用完即释放（不常驻内存） */
    const ensureTextures = (): void => {
      if (disposed || decoding || textureFrame !== null) return
      textureFrame = window.requestAnimationFrame(() => {
        textureFrame = null
        void uploadOne()
      })
    }

    const uploadOne = async (): Promise<void> => {
      if (disposed) return
      const state = useLighttableStore.getState()
      const alive = new Set(state.items.map((i) => i.id))
      for (const id of [...uploaded]) if (!alive.has(id)) uploaded.delete(id)
      const item = state.items.find((i) => i.onTable && !uploaded.has(i.id))
      if (!item) return
      decoding = true
      let decoded: { source: TextureSource; pxWidth: number; pxHeight: number } | null = null
      try {
        decoded = await decodeForTexture(item.file, deps)
      } catch (e) {
        // 解码抛错与返回 null 同样按失败处理：标记后继续队列，不让一张坏图卡住后面的照片
        console.warn(`观片台：解码照片「${item.name}」的纹理失败`, e)
        decoded = null
      } finally {
        decoding = false
      }
      if (disposed) {
        if (decoded) releaseTextureSource(decoded.source)
        return
      }
      if (!decoded) {
        // 解码失败的本会话不再重试（上下文恢复时清空集合会再试一次），继续处理队列里的下一张
        uploaded.add(item.id)
        ensureTextures()
        return
      }
      const still = useLighttableStore.getState().items.some((i) => i.id === item.id && i.onTable)
      try {
        if (still) {
          renderer.uploadTexture(item.id, decoded.source)
          uploaded.add(item.id)
        }
      } catch (e) {
        // 上传失败也标记为已处理，避免同一张照片反复失败形成死循环
        uploaded.add(item.id)
        console.warn(`观片台：上传照片「${item.name}」的纹理失败`, e)
      } finally {
        releaseTextureSource(decoded.source)
      }
      ensureTextures()
    }

    const hooks: ControllerHooks = {
      openMenu: (kind, client, anchor) => setMenu({ kind, client, anchor }),
      closeOverlays: () => {
        setMenu(null)
        const state = useLighttableStore.getState()
        if (state.picker !== null) state.closePicker()
      },
      announce: (text) => useLighttableStore.getState().setNotice(text),
      holdingChanged: (holding) => onHoldingRef.current(holding),
      measureChanged: (text) => {
        measureText = text
        const el = measureRef.current
        if (!el) return
        el.textContent = text ?? ''
        el.style.display = text === null ? 'none' : 'block'
        if (text !== null) positionMeasure()
      },
      isOverTray,
      focusAddButton: () => {
        const button = document.querySelector<HTMLButtonElement>('.lt-tray__add')
        button?.focus()
      },
      focusStage: () => stage.focus(),
      setCursor: (cursor) => {
        stage.style.cursor = cursorCss(cursor)
      },
      zoomChanged: (label, zoomed) => onZoomRef.current(label, zoomed),
      viewChanged: () => {
        updateRing()
        positionMeasure()
      },
      reuploadTextures: () => {
        uploaded.clear()
        ensureTextures()
      },
    }

    const controller = new LighttableController({
      renderer,
      store: useLighttableStore,
      hooks,
      timers: {
        set: (fn, ms) => window.setTimeout(fn, ms),
        clear: (handle) => window.clearTimeout(handle),
      },
      random: Math.random,
      reducedMotion: () =>
        typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      stageOrigin: () => originOf(stage),
      vibrate: (ms) => {
        if (typeof navigator.vibrate === 'function') navigator.vibrate(ms)
      },
    })
    controllerRef.current = controller
    renderer.setReducedMotion(
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    )

    // 先量尺寸再恢复：否则 getView().orientation 还是初值，会把错误的横竖标志写进持久化记录
    const rect = stage.getBoundingClientRect()
    controller.resize(rect.width, rect.height, LIGHTTABLE_STAGE_INSET)
    renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1)
    controller.syncItems()
    renderer.start((dt) => controller.tick(dt))

    // 工具、观片镜与灯光偏好：挂载时恢复，之后变化时写回
    const savedTool = readPref(TOOL_KEY)
    if (savedTool === 'drag' || savedTool === 'click') controller.setTool(savedTool)
    controller.setLoupe(readPref(LOUPE_KEY) === '1')
    const savedZoom = Number(readPref(LOUPE_ZOOM_KEY))
    controller.setLoupeZoom(savedZoom === 2 || savedZoom === 4 ? savedZoom : 3)
    // 默认是点亮的稳定态（渲染器初值），只有上次关过灯才需要熄灭，避免每次进入都闪一下
    if (readPref(LAMP_KEY) === '0') controller.setLamp(false)

    // 持久化：只恢复一次；恢复出来的照片进 store，纹理由 ensureTextures 按需解码上传
    const ready = { current: false }
    const unsubscribe = useLighttableStore.subscribe((state, prev) => {
      if (state.items !== prev.items) {
        controller.syncItems()
        ensureTextures()
        updateRing()
        if (ready.current) persistence.schedulePlaces(state.items, controller.getView().orientation)
      }
      if (state.selectedId !== prev.selectedId) updateRing()
      if (state.tool !== prev.tool) writePref(TOOL_KEY, state.tool)
      if (state.loupe !== prev.loupe) writePref(LOUPE_KEY, state.loupe ? '1' : '0')
      if (state.loupeZoom !== prev.loupeZoom) writePref(LOUPE_ZOOM_KEY, String(state.loupeZoom))
      if (state.lampOn !== prev.lampOn) writePref(LAMP_KEY, state.lampOn ? '1' : '0')
    })

    // 持久化：只恢复一次。sessionRestored 在发起恢复前同步置真并同时关上门禁，
    // 堵住「IndexedDB 还没打开、恢复尚未开始」这段窗口里导入与恢复项抢同一批 id。
    const shouldRestore = !sessionRestored
    if (shouldRestore) {
      sessionRestored = true
      useLighttableStore.getState().setRestoring(true)
      useLighttableStore.getState().setNotice(RESTORE_NOTICE)
    }
    void persistence.init().then(async () => {
      if (!shouldRestore) return
      try {
        await persistence.restore({
          orientation: controller.getView().orientation,
          deps,
          onItem: (item, source) => {
            // 纹理不在恢复时上传：位图立即释放，等照片上台后由 ensureTextures 按需解码
            useLighttableStore.getState().addPrepared([item])
            releaseTextureSource(source)
          },
        })
      } catch (e) {
        console.warn('观片台：恢复上次的照片失败', e)
      } finally {
        const store = useLighttableStore.getState()
        store.setRestoring(false)
        // 恢复提示只在仍是它的时候清掉，不覆盖期间产生的其它播报
        if (store.notice === RESTORE_NOTICE) store.setNotice('')
      }
    })

    const observer = new ResizeObserver(() => {
      const box = stage.getBoundingClientRect()
      controller.resize(box.width, box.height, LIGHTTABLE_STAGE_INSET)
      renderer.resize(box.width, box.height, window.devicePixelRatio || 1)
      updateRing()
    })
    observer.observe(stage)

    const flush = (): void => {
      void persistence.flush()
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    const offContextLost = renderer.onContextLost(() => uploaded.clear())

    // 存量照片（StrictMode 重挂载 / 从别的 Tab 回来）也要补上传纹理
    ensureTextures()

    ready.current = true

    // ── 事件翻译（全部 passive: false 的手势类监听用原生挂，清理时成对移除）──
    const pointerFrom = (
      clientX: number,
      clientY: number,
      pointerId: number,
      type: 'mouse' | 'touch',
      button: number,
      buttons: number,
      modifiers: { shift: boolean; ctrl: boolean; meta: boolean; alt: boolean },
    ): PointerInput => {
      const box = stage.getBoundingClientRect()
      return {
        x: clientX - box.left,
        y: clientY - box.top,
        id: pointerId,
        type,
        button,
        buttons,
        clientX,
        clientY,
        shift: modifiers.shift,
        ctrl: modifiers.ctrl,
        meta: modifiers.meta,
        alt: modifiers.alt,
      }
    }

    const onWheel = (event: WheelEvent): void => {
      // 画幅对话框打开时让内容区自己滚动，舞台不抢滚轮（原生监听先于 React 冒泡，需按事件目标再挡一层）
      if (useLighttableStore.getState().picker !== null) return
      if (event.target instanceof Element && event.target.closest('.lt-menu, .lt-picker') !== null) return
      event.preventDefault()
      const box = stage.getBoundingClientRect()
      pointerRef.current = { x: event.clientX - box.left, y: event.clientY - box.top }
      const input: WheelInput = {
        x: pointerRef.current.x,
        y: pointerRef.current.y,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode === 1 ? 1 : event.deltaMode === 2 ? 2 : 0,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey,
      }
      controller.wheel(input)
    }

    const onContextMenu = (event: MouseEvent): void => {
      if (useLighttableStore.getState().picker !== null) return
      if (event.target instanceof Element && event.target.closest('.lt-menu, .lt-picker') !== null) return
      event.preventDefault()
      // 键盘的 ContextMenu / Shift+F10 已由 controller.keyDown 打开底片菜单；
      // 浏览器随后补发的 contextmenu 事件 button 为 0，不要再按指针空白处理成观片台菜单
      if (event.button !== 2) return
      controller.contextMenu(
        pointerFrom(event.clientX, event.clientY, 0, 'mouse', 2, 0, {
          shift: event.shiftKey,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          alt: event.altKey,
        }),
      )
    }

    interface SafariGestureLike extends UIEvent {
      scale: number
      clientX: number
      clientY: number
    }

    const gesturePointer = (event: SafariGestureLike): PointerInput =>
      pointerFrom(event.clientX, event.clientY, 0, 'touch', 0, 0, {
        shift: false,
        ctrl: false,
        meta: false,
        alt: false,
      })

    const onGestureStart = (event: Event): void => {
      if (useLighttableStore.getState().picker !== null) return
      event.preventDefault()
      controller.gestureStart(gesturePointer(event as SafariGestureLike))
    }
    const onGestureChange = (event: Event): void => {
      if (useLighttableStore.getState().picker !== null) return
      event.preventDefault()
      const gesture = event as SafariGestureLike
      controller.gestureChange(gesture.scale, gesturePointer(gesture))
    }
    const onGestureEnd = (event: Event): void => {
      if (useLighttableStore.getState().picker !== null) return
      event.preventDefault()
      controller.gestureEnd()
    }

    // ── 系统拖放文件（OS 拖放）：窗口级计数式 dragenter / dragleave，drop 只在窗口这一处处理 ──
    /** dragenter / dragleave 的深度计数：跨子元素冒泡会反复触发，归零才是真正拖离窗口 */
    let dragDepth = 0

    const isFileDrag = (event: DragEvent): boolean => {
      const transfer = event.dataTransfer
      if (!transfer) return false
      return Array.from(transfer.types).includes('Files')
    }

    const stagePointOf = (clientX: number, clientY: number): Vec2 | null => {
      const rect = stage.getBoundingClientRect()
      const point = { x: clientX - rect.left, y: clientY - rect.top }
      if (point.x < 0 || point.y < 0 || point.x > rect.width || point.y > rect.height) return null
      return point
    }

    /** 指针下的画幅瓦片（拖到瓦片上即选定该画幅） */
    const tileAt = (clientX: number, clientY: number): HTMLElement | null => {
      if (typeof document.elementFromPoint !== 'function') return null
      const element = document.elementFromPoint(clientX, clientY)
      return element ? element.closest<HTMLElement>('.lt-tile[data-format]') : null
    }

    const clearTileHover = (): void => {
      for (const element of Array.from(document.querySelectorAll<HTMLElement>('.lt-tile.is-hover'))) {
        element.classList.remove('is-hover')
      }
    }

    /** 只把本批新增项写入持久化（与托盘的导入共用同一规则） */
    const saveNewPictures = (ids: readonly string[]): void => {
      const added = Date.now()
      const current = useLighttableStore.getState().items
      const records = ids
        .map((id) => current.find((item) => item.id === id))
        .filter((item): item is LighttableItem => item !== undefined)
        .map((item) => toPictureRecord(item, added))
      if (records.length) void persistence.savePictures(records)
    }

    /** 拖文件进窗口：全部进托盘；落在画幅瓦片上时逐张以该落点为首选点上台（防重叠由 store 负责） */
    const importDroppedFiles = async (files: File[], format: FormatId | null, point: Vec2 | null): Promise<void> => {
      const state = useLighttableStore.getState()
      if (state.restoring) {
        state.setNotice(RESTORE_NOTICE)
        state.closePicker()
        return
      }
      try {
        const { ids } = await state.addFiles(files, (file) => preparePhoto(file, deps))
        if (ids.length) {
          saveNewPictures(ids)
          if (format !== null) {
            for (const id of ids) controller.placePicked(id, format, point)
          }
        }
      } finally {
        const after = useLighttableStore.getState()
        if (after.picker?.mode === 'files') after.closePicker()
        stage.focus()
      }
    }

    const onDragEnter = (event: DragEvent): void => {
      if (!isFileDrag(event)) return
      // 取消默认行为，浏览器才会继续派发 dragover（悬停瓦片高亮依赖它）
      event.preventDefault()
      dragDepth += 1
      if (dragDepth !== 1) return
      const state = useLighttableStore.getState()
      // 已在拖放文件对话框里就不重复打开；其它浮层打开时忽略本次系统拖放
      if (state.picker === null) state.openPicker({ mode: 'files', itemId: '', pointer: null })
    }

    const onDragOver = (event: DragEvent): void => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      const tile = tileAt(event.clientX, event.clientY)
      for (const element of Array.from(document.querySelectorAll<HTMLElement>('.lt-tile.is-hover'))) {
        if (element !== tile) element.classList.remove('is-hover')
      }
      tile?.classList.add('is-hover')
    }

    const onDragLeave = (): void => {
      // dragleave 上 dataTransfer.types 可能为空，不能按类型过滤，只按进入时的计数收尾
      if (dragDepth === 0) return
      dragDepth = Math.max(0, dragDepth - 1)
      if (dragDepth !== 0) return
      clearTileHover()
      const state = useLighttableStore.getState()
      if (state.picker?.mode === 'files') state.closePicker()
    }

    /** 拖放结束（含用户按 Esc / 拖到窗口外取消）：浏览器不保证再派发 dragleave，统一在这里收尾 */
    const onDragEnd = (): void => {
      dragDepth = 0
      clearTileHover()
      const state = useLighttableStore.getState()
      if (state.picker?.mode === 'files') state.closePicker()
    }

    const onDrop = (event: DragEvent): void => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      dragDepth = 0
      clearTileHover()
      const state = useLighttableStore.getState()
      if (state.picker?.mode !== 'files') return
      const transfer = event.dataTransfer
      if (!transfer) {
        state.closePicker()
        return
      }
      const files = Array.from(transfer.files)
      const tile = tileAt(event.clientX, event.clientY)
      const rawFormat = tile?.getAttribute('data-format') ?? null
      const found = rawFormat === null ? undefined : FILM_FORMATS.find((format) => format.id === rawFormat)
      const point = stagePointOf(event.clientX, event.clientY)
      void importDroppedFiles(files, found ? found.id : null, point)
    }

    // 快捷键挂在 document；表单元素与浮层 / 顶栏 / 托盘内的按键不劫持（隐藏列表不在排除之列）
    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false
      if (target.isContentEditable) return true
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return true
      return target.closest('.lt-menu, .lt-picker, .lt-share, .lighttable__bar, .lt-tray') !== null
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditable(event.target)) return
      const handled = controller.keyDown({
        key: event.key,
        code: event.code,
        shift: event.shiftKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        alt: event.altKey,
        repeat: event.repeat,
      })
      if (handled) event.preventDefault()
    }

    stage.addEventListener('wheel', onWheel, { passive: false })
    stage.addEventListener('contextmenu', onContextMenu, { passive: false })
    stage.addEventListener('gesturestart', onGestureStart, { passive: false })
    stage.addEventListener('gesturechange', onGestureChange, { passive: false })
    stage.addEventListener('gestureend', onGestureEnd, { passive: false })
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', onDragEnd)

    return () => {
      disposed = true
      if (textureFrame !== null) {
        window.cancelAnimationFrame(textureFrame)
        textureFrame = null
      }
      unsubscribe()
      observer.disconnect()
      refreshRingRef.current = null
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      offContextLost()
      stage.removeEventListener('wheel', onWheel)
      stage.removeEventListener('contextmenu', onContextMenu)
      stage.removeEventListener('gesturestart', onGestureStart)
      stage.removeEventListener('gesturechange', onGestureChange)
      stage.removeEventListener('gestureend', onGestureEnd)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', onDragEnd)
      controller.destroy()
      renderer.stop()
      renderer.dispose()
      controllerRef.current = null
      if (overlayBackRef) overlayBackRef.current = null
    }
  }, [controllerRef, depsRef, persistence, overlayBackRef])

  /** 按视口坐标构造控制器输入；React 的鼠标 / 指针事件共用同一套换算 */
  const makeInput = (
    clientX: number,
    clientY: number,
    pointerId: number,
    type: 'mouse' | 'touch',
    button: number,
    buttons: number,
    modifiers: { shift: boolean; ctrl: boolean; meta: boolean; alt: boolean },
  ): PointerInput | null => {
    const stage = stageRef.current
    if (!stage) return null
    const box = stage.getBoundingClientRect()
    return {
      x: clientX - box.left,
      y: clientY - box.top,
      id: pointerId,
      type,
      button,
      buttons,
      clientX,
      clientY,
      shift: modifiers.shift,
      ctrl: modifiers.ctrl,
      meta: modifiers.meta,
      alt: modifiers.alt,
    }
  }

  /** React 指针事件 → 控制器输入（几何换算只在这里做坐标平移） */
  const sendPointer = (
    event: ReactPointerEvent<HTMLDivElement>,
    call: (controller: LighttableController, input: PointerInput) => void,
  ): void => {
    // 画幅对话框打开期间舞台不响应指针（拖出 / 系统拖放的落点由托盘与窗口监听处理）
    if (useLighttableStore.getState().picker !== null) return
    const controller = controllerRef.current
    if (!controller) return
    const input = makeInput(
      event.clientX,
      event.clientY,
      event.pointerId,
      event.pointerType === 'mouse' ? 'mouse' : 'touch',
      event.button,
      event.buttons,
      { shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey },
    )
    if (!input) return
    // 尺寸气泡跟随最近一次指针位置：down / move / up / cancel 都记下来
    pointerRef.current = { x: input.x, y: input.y }
    call(controller, input)
  }

  return (
    <div
      ref={stageRef}
      className="lighttable__stage"
      tabIndex={0}
      aria-label="观片台台面"
      onPointerDown={(event) => {
        if (useLighttableStore.getState().picker !== null) return
        sendPointer(event, (controller, input) => controller.pointerDown(input))
        if (event.button === 0) {
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch (e) {
            console.warn('观片台：指针捕获失败', e)
          }
        }
      }}
      onPointerMove={(event) => {
        sendPointer(event, (controller, input) => controller.pointerMove(input))
      }}
      onPointerUp={(event) => {
        sendPointer(event, (controller, input) => controller.pointerUp(input))
      }}
      onPointerCancel={(event) => {
        sendPointer(event, (controller, input) => controller.pointerCancel(input))
      }}
      onPointerLeave={() => {
        controllerRef.current?.pointerLeave()
      }}
      onDoubleClick={(event) => {
        if (useLighttableStore.getState().picker !== null) return
        const controller = controllerRef.current
        if (!controller) return
        // 双击只用到舞台坐标与修饰键；鼠标事件没有 pointerId，用 0 占位
        const input = makeInput(event.clientX, event.clientY, 0, 'mouse', 0, 0, {
          shift: event.shiftKey,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          alt: event.altKey,
        })
        if (input) controller.doubleClick(input)
      }}
    >
      <canvas ref={canvasRef} className="lighttable__canvas" aria-hidden="true" />
      <div ref={ringRef} className="lighttable__ring" aria-hidden="true" />
      <div ref={measureRef} className="lt-measure" aria-hidden="true" />
      <div className={`lighttable__hint${hint ? ' is-visible' : ''}`} aria-hidden="true">
        {hint}
      </div>
      {picker && <LighttableFormatPicker controllerRef={controllerRef} onClose={closePicker} />}
      {menu && (
        <LighttableMenus
          menu={menu}
          controllerRef={controllerRef}
          onClose={closeMenu}
          onAddPhotos={openAddPhotos}
          onChangeFormat={openChangePicker}
        />
      )}
    </div>
  )
}

/** 隐藏列表 / 无障碍用的照片标题与尺寸文案（页面与托盘共用） */
export function lighttableListLabel(item: Parameters<typeof itemCaption>[0]): string {
  const frame = frameOf(item)
  return `${itemCaption(item)}，${frame.width.toFixed(1)} × ${frame.height.toFixed(1)} 毫米`
}