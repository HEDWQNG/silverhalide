/**
 * 画幅对话框：用户显式点选画幅（pick / change），或作为托盘拖出（drag）与系统拖放文件（files）的落点。
 * 一律不预选画幅、不按图片比例自动判断片边；瓦片按真实比例（mm → px）绘制，内容区可滚动、「取消」固定在底部。
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from 'react'
import type { LighttableController } from '../lib/lighttable/controller'
import {
  FILM_FORMATS,
  FORMAT_GROUPS,
  formatSizeLabel,
  type FilmFormat,
  type FormatId,
} from '../lib/lighttable/formats'
import { splitRows, tileScale } from '../lib/lighttable/picker'
import { useLighttableStore } from '../store/lighttable'

/** 打开对话框的元素：关闭后把焦点还给它（元素已不在文档里时由调用方回退到舞台） */
let pickerOpener: HTMLElement | null = null

export function rememberPickerOpener(element: HTMLElement | null): void {
  pickerOpener = element
}

/** 把焦点还给打开者；打开者不可用时交给 fallback（通常是舞台） */
export function focusPickerOpener(fallback: () => void): void {
  const opener = pickerOpener
  pickerOpener = null
  if (opener && opener.isConnected) {
    opener.focus({ preventScroll: true })
    return
  }
  fallback()
}

/** 三组画幅（135 / 120 / 宽幅），顺序即对话框里的顺序 */
const GROUPS = FORMAT_GROUPS.map((group) => ({
  id: group.id,
  label: group.label,
  formats: FILM_FORMATS.filter((format) => format.group === group.id),
}))

/** 每组一行时的瓦片组；tileScale 只关心画幅框的宽高 */
const TILE_GROUPS = GROUPS.map((group) => ({
  tiles: group.formats.map((format) => ({ width: format.gate[0], height: format.gate[1] })),
}))

interface Measure {
  k: number
  wrapped: boolean
}

interface LighttableFormatPickerProps {
  controllerRef: MutableRefObject<LighttableController | null>
  /** 关闭对话框：restoreFocus 为真时把焦点还给打开者（取消 / Esc / 点遮罩），否则由调用方决定焦点 */
  onClose: (restoreFocus: boolean) => void
}

/** CSS 像素的数值解析：空串回落到 0（避免 NaN 进入比例尺计算） */
function px(value: string): number {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : 0
}

/** 按字段拆组内行：wrapped 时用 picker 的拆行规则，否则整组一行 */
function rowsOf(formats: readonly FilmFormat[], wrapped: boolean): FilmFormat[][] {
  if (!wrapped || formats.length === 0) return [formats.slice()]
  const counts = splitRows([{ tiles: formats.map((format) => ({ width: format.gate[0], height: format.gate[1] })) }]).map(
    (row) => row.tiles.length,
  )
  const rows: FilmFormat[][] = []
  let offset = 0
  for (const count of counts) {
    rows.push(formats.slice(offset, offset + count))
    offset += count
  }
  return rows
}

export function LighttableFormatPicker({ controllerRef, onClose }: LighttableFormatPickerProps) {
  const picker = useLighttableStore((s) => s.picker)
  const items = useLighttableStore((s) => s.items)
  const scrimRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [measure, setMeasure] = useState<Measure>({ k: 0, wrapped: false })
  /** 对话框高度按舞台实际可用高度算（顶栏换行 / 底部托盘都会改变舞台高度，不能只看视口） */
  const [boxHeight, setBoxHeight] = useState<number | null>(null)

  const mode = picker?.mode ?? 'pick'
  const itemId = picker?.itemId ?? ''
  const item = itemId ? items.find((i) => i.id === itemId) : undefined
  const interactive = mode === 'pick' || mode === 'change'
  const showCancel = interactive

  // 对话框内按 Esc 关闭、方向键在瓦片间移动；拖动 / 文件模式没有可操作项，只吞掉 Esc 之外的气泡
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      if (showCancel) {
        event.preventDefault()
        event.stopPropagation()
        onClose(true)
      }
      return
    }
    if (!interactive) return
    const root = dialogRef.current
    if (!root) return
    const tiles = Array.from(root.querySelectorAll<HTMLButtonElement>('.lt-tile'))
    if (tiles.length === 0) return
    const current = tiles.indexOf(document.activeElement as HTMLButtonElement)
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % tiles.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = current < 0 ? tiles.length - 1 : (current - 1 + tiles.length) % tiles.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tiles.length - 1
    if (next < 0) return
    event.preventDefault()
    tiles[next].focus()
  }

  // 打开时把焦点放进对话框本身（不落到任何瓦片上，避免看起来像预选）
  useLayoutEffect(() => {
    dialogRef.current?.focus()
  }, [])

  // 对话框高度 = 舞台上实际可用高度（扣掉遮罩内边距），短视口 / 顶栏换行时也不会溢出舞台
  useLayoutEffect(() => {
    const scrim = scrimRef.current
    if (!scrim) return
    const update = (): void => {
      const style = window.getComputedStyle(scrim)
      const available = scrim.clientHeight - px(style.paddingTop) - px(style.paddingBottom)
      if (available <= 0) return
      setBoxHeight(Math.min(820, Math.max(200, available)))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(scrim)
    return () => observer.disconnect()
  }, [])

  // pick / change / files 期间让顶栏、托盘与隐藏列表暂时不可交互；drag 不设 inert（拖出起源于托盘）
  useEffect(() => {
    if (mode === 'drag') return
    const elements = Array.from(document.querySelectorAll<HTMLElement>('.lighttable__bar, .lt-tray, .lighttable__list'))
    for (const element of elements) element.setAttribute('inert', '')
    return () => {
      for (const element of elements) element.removeAttribute('inert')
    }
  }, [mode])

  // 内容区尺寸 → 统一比例尺；窗口 / 内容区变化时重算
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const update = (): void => {
      const style = window.getComputedStyle(element)
      const width = Math.max(0, element.clientWidth - px(style.paddingLeft) - px(style.paddingRight))
      const height = Math.max(0, element.clientHeight - px(style.paddingTop) - px(style.paddingBottom))
      // 首帧尚未布局（尺寸为 0）时保持 k = 0，等 ResizeObserver 再算
      if (width <= 0 || height <= 0) return
      const pxPerMm = Math.max(2, window.devicePixelRatio || 1)
      const scale = tileScale({ width, height }, TILE_GROUPS, pxPerMm)
      setMeasure({ k: scale.k, wrapped: scale.wrapped })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  if (!picker) return null

  const k = measure.k
  const currentFormat = mode === 'change' && item ? item.format : null

  const choose = (format: FormatId): void => {
    const controller = controllerRef.current
    if (mode === 'pick') {
      if (controller && item) controller.placePicked(item.id, format, null)
    } else if (mode === 'change') {
      useLighttableStore.getState().setFormat(itemId, format)
    } else {
      return
    }
    onClose(false)
  }

  const renderTile = (format: FilmFormat) => {
    const isCurrent = currentFormat === format.id
    return (
      <button
        key={format.id}
        type="button"
        className="lt-tile"
        data-format={format.id}
        aria-current={isCurrent ? 'true' : undefined}
        tabIndex={interactive ? 0 : -1}
        onClick={interactive ? () => choose(format.id) : undefined}
      >
        <span
          className="lt-tile__gate"
          style={{ width: `${format.gate[0] * k}px`, height: `${format.gate[1] * k}px` }}
        >
          {interactive && item && <img className="lt-tile__preview" src={item.thumbUrl} alt="" draggable={false} />}
        </span>
        <span className="lt-tile__name">
          {format.label}
          {isCurrent && <span className="lt-tile__dot" aria-hidden="true" />}
        </span>
        <span className="lt-tile__size">{formatSizeLabel(format)}</span>
      </button>
    )
  }

  return (
    <div
      ref={scrimRef}
      className="lt-picker-scrim"
      data-mode={mode}
      onClick={(event) => {
        if (!showCancel) return
        if (event.target === event.currentTarget) onClose(true)
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        ref={dialogRef}
        className="lt-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-picker-title"
        tabIndex={-1}
        style={boxHeight === null ? undefined : { height: `${boxHeight}px` }}
        onKeyDown={onKeyDown}
      >
        <div ref={scrollRef} className="lt-picker__scroll">
          <h2 id="lt-picker-title" className="lt-picker__title">
            这张是什么画幅？
          </h2>
          <p className="lt-picker__lead">拖到它的画幅上，观片台会按这种胶片的实际尺寸把它摆好。</p>
          {GROUPS.map((group) => {
            const rows = rowsOf(group.formats, measure.wrapped)
            return (
              <section key={group.id} className="lt-picker__group" aria-labelledby={`lt-picker-group-${group.id}`}>
                <h3 id={`lt-picker-group-${group.id}`} className="lt-picker__group-title">
                  {group.label}
                </h3>
                {rows.map((row, index) => (
                  <div className="lt-picker__row" key={index}>
                    {row.map(renderTile)}
                  </div>
                ))}
              </section>
            )
          })}
        </div>
        {showCancel && (
          <div className="lt-picker__foot">
            <button type="button" className="btn btn--small lt-picker__cancel" onClick={() => onClose(true)}>
              取消
            </button>
          </div>
        )}
      </div>
    </div>
  )
}