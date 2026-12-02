/**
 * 观片台右键菜单：底片菜单（旋转 / 更改画幅 / 实际尺寸 / 片边 / 取下）与观片台菜单（添加 / 铺开 / 适合窗口 / 清空）。
 * 受控浮层：打开时首项聚焦，↑↓ / Home / End 移动，Esc / Tab 关闭并把焦点还给舞台，点击外部或窗口失焦也关闭。
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from 'react'
import type { LighttableController, MenuAnchor } from '../lib/lighttable/controller'
import { chooseFrame, getFormat } from '../lib/lighttable/formats'
import type { Vec2 } from '../lib/lighttable/geometry'
import { useLighttableStore } from '../store/lighttable'

export interface LighttableMenuState {
  kind: 'film' | 'table'
  /** 打开菜单的视口坐标（鼠标右键点 / 长按点） */
  client: Vec2
  anchor: MenuAnchor
}

interface LighttableMenusProps {
  menu: LighttableMenuState
  controllerRef: MutableRefObject<LighttableController | null>
  /** 关闭菜单；focusStage 为真时把焦点还给舞台 */
  onClose: (focusStage: boolean) => void
  onAddPhotos: () => void
  onChangeFormat: (itemId: string) => void
}

/** 视口边距与菜单上翻的阈值 */
const VIEWPORT_MARGIN = 8

export function LighttableMenus({ menu, controllerRef, onClose, onAddPhotos, onChangeFormat }: LighttableMenusProps) {
  const items = useLighttableStore((s) => s.items)
  const selectedId = useLighttableStore((s) => s.selectedId)
  const rootRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Vec2>({ x: menu.client.x, y: menu.client.y })

  const target = selectedId === null ? undefined : items.find((item) => item.id === selectedId && item.onTable)
  const trayItems = items.filter((item) => !item.onTable)
  const tableItems = items.filter((item) => item.onTable)
  const zoomed = (controllerRef.current?.getZoom() ?? 1) > 1.01

  // 定位：鼠标锚在指针处；触控长按锚在照片下方（放不下则上方）；一律钳进视口
  useLayoutEffect(() => {
    const element = rootRef.current
    if (!element) return
    const width = element.offsetWidth
    const height = element.offsetHeight
    const viewWidth = window.innerWidth
    const viewHeight = window.innerHeight
    let left = menu.client.x
    let top = menu.client.y
    const film = menu.anchor.touch ? menu.anchor.film : null
    if (film) {
      left = film.x
      top = film.y + film.height + VIEWPORT_MARGIN
      if (top + height > viewHeight - VIEWPORT_MARGIN) top = film.y - height - VIEWPORT_MARGIN
    } else if (top + height > viewHeight - VIEWPORT_MARGIN) {
      top = menu.client.y - height
    }
    left = Math.min(Math.max(VIEWPORT_MARGIN, left), Math.max(VIEWPORT_MARGIN, viewWidth - width - VIEWPORT_MARGIN))
    top = Math.min(Math.max(VIEWPORT_MARGIN, top), Math.max(VIEWPORT_MARGIN, viewHeight - height - VIEWPORT_MARGIN))
    setPosition({ x: left, y: top })
  }, [menu])

  // 打开时首项聚焦
  useLayoutEffect(() => {
    const first = rootRef.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]')
    first?.focus()
  }, [menu])

  // 点击外部 / 窗口失焦关闭（不强制把焦点拉到舞台）
  useEffect(() => {
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current
      if (!root) return
      if (event.target instanceof Node && root.contains(event.target)) return
      onClose(false)
    }
    const onBlur = (): void => onClose(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [onClose])

  const run = (action: () => void): void => {
    onClose(true)
    action()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
    const root = rootRef.current
    if (!root) return
    const entries = Array.from(root.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'))
    if (entries.length === 0) return
    const current = entries.indexOf(document.activeElement as HTMLButtonElement)
    let next = 0
    if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % entries.length
    else if (event.key === 'ArrowUp') next = current <= 0 ? entries.length - 1 : current - 1
    else if (event.key === 'End') next = entries.length - 1
    event.preventDefault()
    entries[next].focus()
  }

  // 底片菜单：片边开关的当前状态按外框类型判断（整条 / 单格 = 开）
  const edgeOn =
    target !== undefined &&
    target.format !== null &&
    chooseFrame({
      format: getFormat(target.format),
      width: target.pxWidth,
      height: target.pxHeight,
      border: target.border,
      kinds: target.kinds,
    }).kind !== 'plain'
  const showFilmExtra = target !== undefined
  const showActual = target !== undefined && target.format !== null && target.scale !== 1
  const showEdge = target !== undefined && target.format !== null
  const showClear = tableItems.length > 0
  const showSpread = trayItems.length > 0
  const showFit = zoomed

  const stopStage = (event: { stopPropagation: () => void }): void => {
    event.stopPropagation()
  }

  return (
    <div
      ref={rootRef}
      className={`lt-menu${menu.anchor.touch ? ' lt-menu--touch' : ''}`}
      role="menu"
      data-menu={menu.kind}
      aria-label={menu.kind === 'film' ? '底片' : '观片台'}
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      onKeyDown={onKeyDown}
      onPointerDown={stopStage}
      onPointerMove={stopStage}
      onPointerUp={stopStage}
      onWheel={stopStage}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onDoubleClick={stopStage}
    >
      {menu.kind === 'film' ? (
        <>
          <button
            type="button"
            className="lt-menu__item"
            role="menuitem"
            onClick={() => run(() => controllerRef.current?.rotateSelected(true))}
          >
            <span>向右旋转</span>
            <kbd className="lt-kbd">R</kbd>
          </button>
          <button
            type="button"
            className="lt-menu__item"
            role="menuitem"
            onClick={() => run(() => controllerRef.current?.rotateSelected(false))}
          >
            <span>向左旋转</span>
            <kbd className="lt-kbd">⇧R</kbd>
          </button>
          {showFilmExtra && <div className="lt-menu__sep" role="separator" />}
          {showFilmExtra && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitem"
              onClick={() => {
                if (target) onChangeFormat(target.id)
                else onClose(true)
              }}
            >
              <span>更改画幅…</span>
            </button>
          )}
          {showActual && target && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitem"
              onClick={() => run(() => controllerRef.current?.actualSizeSelected())}
            >
              <span>实际尺寸</span>
            </button>
          )}
          {showEdge && target && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitemcheckbox"
              aria-checked={edgeOn}
              onClick={() => run(() => useLighttableStore.getState().toggleEdge(target.id))}
            >
              <span>片边</span>
              <span className="lt-menu__check" aria-hidden="true">
                {edgeOn ? '✓' : ''}
              </span>
            </button>
          )}
          {showFilmExtra && <div className="lt-menu__sep" role="separator" />}
          <button
            type="button"
            className="lt-menu__item"
            role="menuitem"
            onClick={() => run(() => controllerRef.current?.takeOffSelected())}
          >
            <span>从观片台取下</span>
            <kbd className="lt-kbd">⌫</kbd>
          </button>
        </>
      ) : (
        <>
          <button type="button" className="lt-menu__item" role="menuitem" onClick={() => run(onAddPhotos)}>
            <span>添加照片…</span>
          </button>
          {showSpread && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitem"
              onClick={() => run(() => controllerRef.current?.spread())}
            >
              <span>铺开照片</span>
            </button>
          )}
          {showFit && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitem"
              onClick={() => run(() => controllerRef.current?.fit(true))}
            >
              <span>缩放到适合窗口</span>
              <kbd className="lt-kbd">0</kbd>
            </button>
          )}
          {showClear && <div className="lt-menu__sep" role="separator" />}
          {showClear && (
            <button
              type="button"
              className="lt-menu__item"
              role="menuitem"
              onClick={() => run(() => useLighttableStore.getState().clearTable())}
            >
              <span>清空观片台</span>
            </button>
          )}
        </>
      )}
    </div>
  )
}