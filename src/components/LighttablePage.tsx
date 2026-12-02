/**
 * 观片台页面壳：顶栏（标题 / Tab / 工具条）、舞台、托盘、无障碍隐藏列表与播报。
 * 页面持有持久化实例与渲染器 deps，舞台负责渲染器 / 控制器与持久化接线，托盘负责导入与删除。
 */

import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { LighttableController } from '../lib/lighttable/controller'
import type { ImagePipelineDeps } from '../lib/lighttable/images'
import { LighttablePersistence } from '../lib/lighttable/persistence'
import { createIdbPhotoStore } from '../lib/lighttable/storage'
import { useLighttableStore } from '../store/lighttable'
import { ModeTabs, type WorkspaceTab } from './ModeTabs'
import { LighttableStage, lighttableListLabel } from './LighttableStage'
import { LighttableToolbar } from './LighttableToolbar'
import { LighttableTray } from './LighttableTray'

/** 会话级「首次操作提示」标记（每个会话只提示一次） */
const HINT_KEY = 'silverhalide.lighttable.hint'

/**
 * 持久化实例在模块级复用：Tab 往返会卸载页面组件，按组件实例新建会每次重复打开 IndexedDB 连接。
 * 它与模块级 store、会话恢复标记同一生命周期，惰性创建（模块导入时不碰 indexedDB）。
 */
let sharedPersistence: LighttablePersistence | null = null

function getPersistence(): LighttablePersistence {
  if (sharedPersistence === null) {
    sharedPersistence = new LighttablePersistence({
      store: createIdbPhotoStore(typeof indexedDB === 'undefined' ? undefined : indexedDB),
      timers: {
        set: (fn, ms) => window.setTimeout(fn, ms),
        clear: (handle) => window.clearTimeout(handle),
      },
      warn: (text) => useLighttableStore.getState().setStorageWarning(text),
    })
  }
  return sharedPersistence
}

interface LighttablePageProps {
  /** 切换顶部功能 Tab（入口 / 拼图 / 观片台） */
  onSwitchTab: (tab: WorkspaceTab) => void
  /** 安卓返回键：页面每次渲染把「关闭最上层浮层」写进这里，返回 true 表示页面自己消化了 */
  backRef?: MutableRefObject<(() => boolean) | null>
}

export function LighttablePage({ onSwitchTab, backRef }: LighttablePageProps) {
  const items = useLighttableStore((s) => s.items)
  const selectedId = useLighttableStore((s) => s.selectedId)
  const tool = useLighttableStore((s) => s.tool)
  const loupe = useLighttableStore((s) => s.loupe)
  const loupeZoom = useLighttableStore((s) => s.loupeZoom)
  const lampOn = useLighttableStore((s) => s.lampOn)
  const notice = useLighttableStore((s) => s.notice)

  const rootRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<LighttableController | null>(null)
  const depsRef = useRef<ImagePipelineDeps>({ maxTextureSize: 4096 })
  const listRef = useRef<HTMLUListElement>(null)
  const ringRefreshRef = useRef<(() => void) | null>(null)
  /** 舞台写入的「关闭最上层浮层」实现（菜单由舞台持有状态，画幅对话框在 store 里） */
  const overlayBackRef = useRef<(() => boolean) | null>(null)

  const [zoomLabel, setZoomLabel] = useState('适合窗口')
  const [zoomed, setZoomed] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  /** 全屏右上工具条：默认淡入后自动隐去，指针靠近右上角或悬停 / 聚焦时再出现 */
  const [fsControlsShown, setFsControlsShown] = useState(false)
  const fsToolsRef = useRef<HTMLDivElement>(null)
  const fsHideTimerRef = useRef<number | null>(null)
  const [holding, setHolding] = useState(false)
  const [glError, setGlError] = useState<string | null>(null)
  const [hint, setHint] = useState('')

  // 模块级单例：组件重挂载不新建实例，也就不重复打开 IndexedDB 连接
  const [persistence] = useState(getPersistence)

  // 全屏观看：优先用浏览器全屏；不支持或被拒绝（iOS 等）时退化成隐藏工具条与托盘的沉浸模式
  const enterFullscreen = (): void => {
    setFullscreen(true)
    const root = rootRef.current
    if (!root || typeof root.requestFullscreen !== 'function' || document.fullscreenElement !== null) return
    void root.requestFullscreen({ navigationUI: 'hide' }).catch((e) => {
      console.warn('观片台：浏览器全屏不可用，改用沉浸模式', e)
    })
  }
  const exitFullscreen = (): void => {
    setFullscreen(false)
    if (document.fullscreenElement !== null) {
      void document.exitFullscreen().catch((e) => {
        console.warn('观片台：退出全屏失败', e)
      })
    }
  }
  const toggleFullscreen = (): void => {
    if (fullscreen) exitFullscreen()
    else enterFullscreen()
  }

  const clearFsHide = (): void => {
    if (fsHideTimerRef.current !== null) {
      window.clearTimeout(fsHideTimerRef.current)
      fsHideTimerRef.current = null
    }
  }
  const scheduleFsHide = (): void => {
    clearFsHide()
    fsHideTimerRef.current = window.setTimeout(() => {
      fsHideTimerRef.current = null
      // 指针正停在工具条上或焦点还在里面时不收起
      const el = fsToolsRef.current
      if (el && (el.matches(':hover') || el.contains(document.activeElement))) return
      setFsControlsShown(false)
    }, 2400)
  }

  // 全屏工具条的出现 / 消失：刚进入时先露一下，指针进入右上角区域再唤出
  useEffect(() => {
    if (!fullscreen) {
      setFsControlsShown(false)
      return
    }
    setFsControlsShown(true)
    scheduleFsHide()
    const onMove = (event: PointerEvent): void => {
      if (event.clientY < 160 && event.clientX > window.innerWidth - 460) {
        setFsControlsShown(true)
        scheduleFsHide()
      }
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      clearFsHide()
    }
    // scheduleFsHide / clearFsHide 只读写 ref，不随渲染变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen])

  // 用户按 Esc / 系统退出真实全屏时同步状态（CSS 沉浸模式没有 fullscreenchange，由下面的键盘监听收尾）
  useEffect(() => {
    const onChange = (): void => {
      setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === rootRef.current)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  useEffect(() => {
    if (!fullscreen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // 菜单 / 画幅对话框打开时，Esc 先关浮层（由舞台的键盘处理），不直接退出全屏
      if (document.querySelector('.lt-menu, .lt-picker') !== null) return
      exitFullscreen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  // 离开观片台时退出真实全屏（浏览器不会替我们保留页面内的全屏状态）
  useEffect(() => {
    return () => {
      if (document.fullscreenElement !== null) {
        void document.exitFullscreen().catch(() => undefined)
      }
    }
  }, [])

  // 安卓返回键：先关最上层浮层（菜单 / 画幅对话框）；都没有可关的才交还给 App 切换页面。
  // 每次渲染后重新赋值（StrictMode 的挂载 → 清理 → 再挂载也能恢复），闭包通过 ref 与 store.getState() 读最新状态。
  useEffect(() => {
    if (!backRef) return
    backRef.current = () => {
      // 全屏时返回键先退出全屏，不直接离开观片台
      if (fullscreen) {
        exitFullscreen()
        return true
      }
      if (overlayBackRef.current?.()) return true
      const store = useLighttableStore.getState()
      if (store.picker !== null) {
        store.closePicker()
        return true
      }
      return false
    }
    return () => {
      backRef.current = null
    }
  })

  // 首次放上照片后提示一次拖动 / 点击操作；悬停设备 900 ms 后显示，4.2 s 后淡出
  const hintShownRef = useRef(false)
  const hintTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current)
        hintTimerRef.current = null
      }
    }
  }, [])
  useEffect(() => {
    if (hintShownRef.current) return
    if (!items.some((item) => item.onTable)) return
    hintShownRef.current = true
    let seen = false
    try {
      seen = window.sessionStorage.getItem(HINT_KEY) === '1'
    } catch (e) {
      console.warn('观片台：读取提示标记失败', e)
    }
    if (seen) return
    try {
      window.sessionStorage.setItem(HINT_KEY, '1')
    } catch (e) {
      console.warn('观片台：写入提示标记失败', e)
    }
    const text =
      tool === 'click'
        ? '点一下照片拿起 · 右键可旋转或取下'
        : '拖动照片来移动，拖动角来缩放 · 右键可旋转或取下'
    hintTimerRef.current = window.setTimeout(() => {
      setHint(text)
      hintTimerRef.current = window.setTimeout(() => {
        setHint('')
        hintTimerRef.current = null
      }, 4200)
    }, 900)
  }, [items, tool])

  // 鼠标选中一张照片后把焦点移到隐藏列表里对应的按钮，让 R / 方向键 / ⌫ 立即可用
  useEffect(() => {
    if (selectedId === null) return
    const controller = controllerRef.current
    if (!controller || controller.isKeySelected()) return
    // 菜单 / 画幅对话框打开时不要把焦点抢到隐藏列表（长按菜单刚把焦点放在首项）
    if (document.querySelector('.lt-menu, .lt-picker') !== null) return
    const list = listRef.current
    if (!list) return
    const button = list.querySelector<HTMLButtonElement>(`button[data-id="${selectedId}"]`)
    if (button && button !== document.activeElement) button.focus({ preventScroll: true })
  }, [selectedId])

  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
  const hintText = holding ? (coarse ? '轻点要放的位置' : '在要放的位置点一下 · Esc 放回原处') : hint

  // 台上照片自顶向下（items 末尾是最上层）
  const onTableItems = items.filter((item) => item.onTable).slice().reverse()

  return (
    <div
      ref={rootRef}
      className={`lighttable${fullscreen ? ' is-fullscreen' : ''}`}
      role="region"
      aria-label="观片台"
    >
      <header className="lighttable__bar">
        <h1 className="header__title lighttable__title">Silverhalide</h1>
        <ModeTabs active="lighttable" onChange={onSwitchTab} />
        {!glError && (
          <LighttableToolbar
            controllerRef={controllerRef}
            tool={tool}
            loupe={loupe}
            loupeZoom={loupeZoom}
            lampOn={lampOn}
            zoomLabel={zoomLabel}
            zoomed={zoomed}
            fullscreen={fullscreen}
            onToggleFullscreen={toggleFullscreen}
          />
        )}
      </header>

      {glError ? (
        <div className="lighttable__fallback" role="alert">
          <p className="lighttable__fallback-text">{glError}</p>
          <button type="button" className="btn btn--small" onClick={() => onSwitchTab('entry')}>
            返回入口
          </button>
        </div>
      ) : (
        <div className="lighttable__body">
          <LighttableStage
            controllerRef={controllerRef}
            depsRef={depsRef}
            persistence={persistence}
            onZoomChanged={(label, isZoomed) => {
              setZoomLabel(label)
              setZoomed(isZoomed)
            }}
            onHoldingChanged={setHolding}
            onGlError={setGlError}
            hint={hintText}
            refreshRingRef={ringRefreshRef}
            overlayBackRef={overlayBackRef}
          />
          <LighttableTray
            controllerRef={controllerRef}
            depsRef={depsRef}
            persistence={persistence}
            holding={holding}
          />
        </div>
      )}

      {fullscreen && !glError && (
        <div
          ref={fsToolsRef}
          className={`lighttable__fs-tools${fsControlsShown ? '' : ' is-hidden'}`}
          role="toolbar"
          aria-label="全屏工具"
          onPointerEnter={() => {
            setFsControlsShown(true)
            clearFsHide()
          }}
          onPointerLeave={scheduleFsHide}
          onFocus={() => {
            setFsControlsShown(true)
            clearFsHide()
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) scheduleFsHide()
          }}
        >
          <button
            type="button"
            className={`btn btn--small lt-tool${loupe ? ' is-active' : ''}`}
            aria-pressed={loupe}
            aria-keyshortcuts="L"
            title="观片镜 (L)"
            onClick={() => controllerRef.current?.toggleLoupe()}
          >
            观片镜
          </button>
          <button
            type="button"
            className={`btn btn--small lt-tool${lampOn ? ' is-active' : ''}`}
            aria-pressed={lampOn}
            aria-keyshortcuts="P"
            title={lampOn ? '关掉台面灯光 (P)' : '点亮台面灯光 (P)'}
            onClick={() => controllerRef.current?.toggleLamp()}
          >
            {lampOn ? '关灯' : '开灯'}
          </button>
          <button
            type="button"
            className="btn btn--small"
            title="退出全屏（Esc）"
            onClick={exitFullscreen}
          >
            退出全屏
          </button>
        </div>
      )}

      <div className="lighttable__live" role="status" aria-live="polite">
        {notice}
      </div>

      <ul
        ref={listRef}
        className="lighttable__list"
        aria-label="观片台上的照片，从最上面一张开始"
      >
        {onTableItems.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              data-id={item.id}
              onFocus={() => {
                controllerRef.current?.selectFromKeyboard(item.id)
                // selectFromKeyboard 在 store 订阅之后才把 keySelected 置真，补一次焦点环刷新
                ringRefreshRef.current?.()
              }}
            >
              {lighttableListLabel(item)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}