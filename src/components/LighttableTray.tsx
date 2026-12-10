/** 观片台托盘：添加照片（按需解码，导入时不传 onSource）、缩略图打开画幅对话框 / 拖出、永久删除、铺开与清空 */

import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react'
import type { LighttableController } from '../lib/lighttable/controller'
import { FILM_FORMATS, getFormat } from '../lib/lighttable/formats'
import type { Vec2 } from '../lib/lighttable/geometry'
import { preparePhoto, type ImagePipelineDeps } from '../lib/lighttable/images'
import type { LighttablePersistence } from '../lib/lighttable/persistence'
import { toPictureRecord } from '../lib/lighttable/records'
import { RESTORE_NOTICE, useLighttableStore, type LighttableItem } from '../store/lighttable'
import { rememberPickerOpener } from './LighttableFormatPicker'
import { LoadingOverlay } from './LoadingOverlay'

/** 缩略图拖出的启动阈值（CSS px） */
const DRAG_THRESHOLD_PX = 6

interface LighttableTrayProps {
  controllerRef: MutableRefObject<LighttableController | null>
  depsRef: MutableRefObject<ImagePipelineDeps>
  persistence: LighttablePersistence
  /** 点击模式正在拿起一张照片：指针经过托盘高亮，点击托盘把它取下 */
  holding: boolean
}

interface Ghost {
  x: number
  y: number
  url: string
  /** 是否落在可放置区域（瓦片或舞台） */
  valid: boolean
}

export function LighttableTray({ controllerRef, depsRef, persistence, holding }: LighttableTrayProps) {
  const items = useLighttableStore((s) => s.items)
  const error = useLighttableStore((s) => s.error)
  const storageWarning = useLighttableStore((s) => s.storageWarning)
  const restoring = useLighttableStore((s) => s.restoring)
  const loading = useLighttableStore((s) => s.loading)
  const inputRef = useRef<HTMLInputElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const [trayHover, setTrayHover] = useState(false)

  const trayItems = items.filter((item) => !item.onTable)
  const hasTray = trayItems.length > 0

  // 组件卸载时移除仍在监听的拖出指针事件
  useEffect(() => {
    return () => {
      cleanupDragRef.current?.()
      cleanupDragRef.current = null
    }
  }, [])

  /** 导入：照片全部进托盘（纹理不上传，上台时才按需解码） */
  const importPhotos = async (files: File[]): Promise<void> => {
    const store = useLighttableStore.getState()
    // 按钮已禁用，但键盘 / 程序触发仍可能走到这里：恢复期间再守一道，避免与恢复项抢 id
    if (store.restoring) {
      store.setNotice(RESTORE_NOTICE)
      return
    }
    const { ids } = await store.addFiles(files, (file) => preparePhoto(file, depsRef.current))
    if (!ids.length) return
    // 同一批共用一个 added 时间，恢复时据此保持托盘顺序
    const added = Date.now()
    const current = useLighttableStore.getState().items
    const records = ids
      .map((id) => current.find((item) => item.id === id))
      .filter((item): item is LighttableItem => item !== undefined)
      .map((item) => toPictureRecord(item, added))
    void persistence.savePictures(records)
  }

  const removeItem = (id: string): void => {
    useLighttableStore.getState().deleteItems([id])
    void persistence.deletePictures([id], useLighttableStore.getState().items)
  }

  const clearTray = (): void => {
    const ids = useLighttableStore.getState().items.filter((item) => !item.onTable).map((item) => item.id)
    if (!ids.length) return
    useLighttableStore.getState().clearTray()
    void persistence.deletePictures(ids, useLighttableStore.getState().items)
  }

  /** 视口坐标 → 舞台坐标（菜单 / 对话框的落点共用这个口径） */
  const stagePointOf = (clientX: number, clientY: number): Vec2 | null => {
    const stage = document.querySelector<HTMLElement>('.lighttable__stage')
    if (!stage) return null
    const rect = stage.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  /** 指针下的画幅瓦片 */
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

  /** 拖出：6 px 后打开对话框（drag 模式）并显示跟随指针的拖影；move / up / cancel 统一挂在窗口上 */
  const startThumbDrag = (item: LighttableItem, event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return
    // 触控不做自定义拖出：否则手指轻微移动就会打开画幅对话框并阻止列表滚动。
    // 触控改用轻点上台（已选画幅直接放上，未选则打开画笔幅），列表保持浏览器原生滚动。
    if (event.pointerType === 'touch') return
    if (cleanupDragRef.current) return
    suppressClickRef.current = false
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    let started = false

    const showTile = (clientX: number, clientY: number): HTMLElement | null => {
      const tile = tileAt(clientX, clientY)
      for (const element of Array.from(document.querySelectorAll<HTMLElement>('.lt-tile.is-hover'))) {
        if (element !== tile) element.classList.remove('is-hover')
      }
      tile?.classList.add('is-hover')
      return tile
    }

    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== pointerId) return
      if (!started) {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < DRAG_THRESHOLD_PX) return
        started = true
        suppressClickRef.current = true
        // 拖出后取消（拖回托盘）不还原焦点：指针仍在舞台 / 托盘上
        rememberPickerOpener(null)
        useLighttableStore.getState().openPicker({
          mode: 'drag',
          itemId: item.id,
          pointer: stagePointOf(move.clientX, move.clientY),
        })
      }
      if (move.cancelable) move.preventDefault()
      const target = document.elementFromPoint(move.clientX, move.clientY)
      const tile = showTile(move.clientX, move.clientY)
      const overStage = target !== null && target.closest('.lighttable__stage') !== null
      const overTray = target !== null && target.closest('.lt-tray') !== null
      setTrayHover(overTray)
      setGhost({ x: move.clientX, y: move.clientY, url: item.thumbUrl, valid: tile !== null || overStage })
    }

    const cleanup = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      cleanupDragRef.current = null
      clearTileHover()
      setTrayHover(false)
      setGhost(null)
      // 拖出结束后浏览器可能补发一次 click；等这一轮事件处理完再解除抑制，
      // 否则拖到别处（不会在缩略图上产生 click）时会一直吞掉下一次正常点击
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }

    const finish = (up: PointerEvent, cancelled: boolean): void => {
      if (up.pointerId !== pointerId) return
      const target = document.elementFromPoint(up.clientX, up.clientY)
      const tile = target !== null ? target.closest<HTMLElement>('.lt-tile[data-format]') : null
      const point = target !== null && target.closest('.lighttable__stage') !== null ? stagePointOf(up.clientX, up.clientY) : null
      const store = useLighttableStore.getState()
      if (started && !cancelled) {
        const rawFormat = tile?.getAttribute('data-format') ?? null
        const format = rawFormat === null ? undefined : FILM_FORMATS.find((entry) => entry.id === rawFormat)
        if (format) {
          controllerRef.current?.placePicked(item.id, format.id, point)
        } else if (point !== null) {
          const current = store.items.find((entry) => entry.id === item.id)
          // 直接放到舞台空白处：已有画幅（例如从台上取下过）或自由照片才落子，否则留在托盘
          if (current && (current.format !== null || current.free)) {
            controllerRef.current?.placePicked(current.id, current.format, point)
          }
        }
      }
      if (store.picker?.mode === 'drag') store.closePicker()
      cleanup()
    }

    const onUp = (up: PointerEvent): void => finish(up, false)
    const onCancel = (up: PointerEvent): void => finish(up, true)

    cleanupDragRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  return (
    <aside
      ref={asideRef}
      className={`lt-tray${(holding || ghost !== null) && trayHover ? ' is-target' : ''}`}
      aria-label="照片托盘"
      onPointerEnter={() => setTrayHover(true)}
      onPointerLeave={() => setTrayHover(false)}
      onPointerDown={() => {
        // 点击模式拿起后点托盘：把这照片从观片台取下（回托盘，不删数据）
        if (holding) controllerRef.current?.dropHeldOnTray()
      }}
    >
      <div className="lt-tray__actions">
        <button
          type="button"
          className="btn btn--primary btn--small lt-tray__add"
          disabled={restoring}
          title={restoring ? RESTORE_NOTICE : undefined}
          onClick={() => inputRef.current?.click()}
        >
          添加照片…
        </button>
        <button
          type="button"
          className="btn btn--small lt-tray__spread"
          disabled={!hasTray}
          title="把托盘里的照片铺到观片台上"
          onClick={() => controllerRef.current?.spread()}
        >
          铺开
        </button>
        <button
          type="button"
          className="btn btn--small lt-tray__clear"
          disabled={!hasTray}
          aria-label="移除托盘里等待的全部照片"
          onClick={clearTray}
        >
          清空
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          hidden
          onChange={(event) => {
            // FileList 是实时的：先把文件拷成数组再清空 input.value，否则清空后数组也变空
            const list = event.currentTarget.files
            const files = list ? Array.from(list) : []
            event.currentTarget.value = ''
            if (files.length === 0) return
            void importPhotos(files)
          }}
        />
      </div>
      {error && (
        <p className="lt-tray__error" role="alert">
          {error}
        </p>
      )}
      {!hasTray && <p className="lt-tray__empty">台上的照片会按胶片画幅的真实尺寸摆放。</p>}
      <ul className="lt-tray__list" aria-label="待上架的照片">
        {trayItems.map((item) => {
          const format = item.format === null ? '' : getFormat(item.format).label
          return (
            <li key={item.id} className="lt-tray__item" data-id={item.id}>
              <button
                type="button"
                className="lt-tray__thumb"
                aria-label={`把 ${item.name} 放上观片台`}
                title={item.name}
                onPointerDown={(event) => startThumbDrag(item, event)}
                onDragStart={(event) => event.preventDefault()}
                onClick={(event) => {
                  // 拖出结束后浏览器可能补发一次 click：吞掉它，避免又弹一次对话框
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false
                    return
                  }
                  // 已经定过画幅（或自由照片）的不用再问一次，直接按上次的画幅放回台上
                  if (item.format !== null || item.free) {
                    controllerRef.current?.placePicked(item.id, item.format, null)
                    return
                  }
                  rememberPickerOpener(event.currentTarget)
                  useLighttableStore.getState().openPicker({ mode: 'pick', itemId: item.id, pointer: null })
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Delete' && event.key !== 'Backspace') return
                  event.preventDefault()
                  removeItem(item.id)
                }}
              >
                <img className="lt-tray__image" src={item.thumbUrl} alt="" draggable={false} />
                {format && <span className="lt-tray__badge">{format}</span>}
              </button>
              <button
                type="button"
                className="lt-tray__remove"
                aria-label={`永久删除 ${item.name}`}
                onClick={() => removeItem(item.id)}
              >
                ×
              </button>
            </li>
          )
        })}
      </ul>
      <p className="lt-tray__hint">向右旋转 R · 向左旋转 ⇧R</p>
      <p className="lt-tray__privacy">{storageWarning || '照片仅保存在这台设备的浏览器里，不会上传。'}</p>
      {ghost && (
        <div
          className={`lt-tray__ghost${ghost.valid ? '' : ' is-invalid'}`}
          style={{ left: `${ghost.x}px`, top: `${ghost.y}px` }}
          aria-hidden="true"
        >
          <img className="lt-tray__ghost-image" src={ghost.url} alt="" draggable={false} />
        </div>
      )}
      {/* 导入中（含逐张解码 + 片边检测）：托盘区盖遮罩；并发导入时 store 等最后一批结束才收起 */}
      {loading && <LoadingOverlay label="正在导入照片…" />}
    </aside>
  )
}