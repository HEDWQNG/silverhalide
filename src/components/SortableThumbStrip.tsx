import { useEffect, useRef, useState } from 'react'
import type { CollagePhotoItem } from '../store/collage'

interface SortableThumbStripProps {
  items: CollagePhotoItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  onReorder: (fromIndex: number, toIndex: number) => void
  onRemove: (id: string) => void
  onAddClick: () => void
  /** 禁用：点选、排序、删除、加图全部不可用（胶片条导出期间） */
  disabled?: boolean
}

/** 一次按住的拖拽会话：按下即建立，松开 / 取消时结束 */
interface DragSession {
  /** 按下的缩略图节点：松开时判「还按在它上面」 */
  el: Element
  id: string
  pointerId: number
  startX: number
  startY: number
  currentIndex: number
  /** 是否已激活拖拽排序：鼠标与拖拽条按下即激活；触屏按在缩略图主体上要长按 170ms */
  active: boolean
  /** 触屏长按激活前是否已滑动（判定为滚动列表：取消长按、松开不选中） */
  moved: boolean
  /** 是否进入排序拖拽：只看横向位移，纵向拖离不排序 */
  sorting: boolean
  holdTimer: number | null
  anchorX: number
}

/** 横向位移超过它才进入排序拖拽 */
const MOVE_X_PX = 4
/** 触屏尚未长按激活时，位移超过它判为滚动列表 */
const SCROLL_SLOP_PX = 8

/**
 * 支持鼠标直接按住拖拽 & 手机触屏拖拽（长按或按住底部拖拽条 ⠿）实时调序的缩略图队列。
 * 基于 Pointer Events 实现，兼容 macOS / Windows 鼠标触控板与 iPhone / Android 触屏。
 *
 * 拖拽会话的移动 / 松开 / 取消在 window 上接，不依赖节点自己的指针捕获：
 * 排序时 React 会移动被按住的节点，浏览器随即释放指针捕获（lostpointercapture），
 * 之后的事件只落在指针下方的元素上；靠节点自己的处理器收尾，在条外或别的缩略图上松开就会卡在拖拽态。
 */
export function SortableThumbStrip({
  items,
  selectedId,
  onSelect,
  onReorder,
  onRemove,
  onAddClick,
  disabled = false,
}: SortableThumbStripProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragTranslateX, setDragTranslateX] = useState(0)
  const sessionRef = useRef<DragSession | null>(null)

  const clearHoldTimer = () => {
    if (sessionRef.current?.holdTimer) {
      window.clearTimeout(sessionRef.current.holdTimer)
      sessionRef.current.holdTimer = null
    }
  }

  const findIndexAtClientX = (clientX: number, fallbackIdx: number): number => {
    const strip = stripRef.current
    if (!strip) return fallbackIdx
    const nodes = Array.from(strip.querySelectorAll<HTMLElement>('[data-thumb-idx]'))
    for (let i = 0; i < nodes.length; i++) {
      const box = nodes[i].getBoundingClientRect()
      const mid = box.left + box.width / 2
      if (clientX < mid) return i
    }
    return Math.max(0, nodes.length - 1)
  }

  /** 结束会话：清长按计时、复位拖拽态；select 为真时选中（没排序且松开时还按在这张缩略图上） */
  const finishSession = (s: DragSession, select: boolean) => {
    clearHoldTimer()
    if (sessionRef.current === s) sessionRef.current = null
    if (select) onSelect(s.id)
    setDraggingId(null)
    setDragTranslateX(0)
  }

  /** 松开点是否还在按下的那张缩略图上（与原生按钮一致：移出再移回、在它上面松开仍算点击） */
  const releasedOnThumb = (el: Element, e: PointerEvent): boolean => {
    const box = el.getBoundingClientRect()
    return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom
  }

  // 每次渲染重建的会话处理器（读最新的回调与列表）；window 上的原生监听固定不变，经 ref 调用
  const handlersRef = useRef<{
    move: (e: PointerEvent) => void
    up: (e: PointerEvent) => void
    cancel: (e: PointerEvent) => void
  }>({ move: () => {}, up: () => {}, cancel: () => {} })
  handlersRef.current = {
    move: (e) => {
      const s = sessionRef.current
      if (!s || s.pointerId !== e.pointerId) return
      const dx = e.clientX - s.startX
      const dy = e.clientY - s.startY

      if (!s.active) {
        // 触屏尚未触发长按就大幅滑动：判定为滚动列表，取消长按计时
        if (Math.abs(dx) > SCROLL_SLOP_PX || Math.abs(dy) > SCROLL_SLOP_PX) {
          s.moved = true
          clearHoldTimer()
        }
        return
      }

      // 鼠标在窗口外松开后回到页面：收不到 pointerup，按键已松开就按取消收尾
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        finishSession(s, false)
        return
      }

      // 已激活的会话只按横向位移进入排序；纵向拖离不排序，松开时按「还按在这张缩略图上」判点选
      if (!s.sorting && Math.abs(dx) > MOVE_X_PX) {
        s.sorting = true
        setDraggingId(s.id)
      }
      if (!s.sorting) return

      e.preventDefault()
      const targetIdx = findIndexAtClientX(e.clientX, s.currentIndex)
      if (targetIdx !== s.currentIndex) {
        onReorder(s.currentIndex, targetIdx)
        s.currentIndex = targetIdx
        s.anchorX = e.clientX
        setDragTranslateX(0)
      } else {
        setDragTranslateX((e.clientX - s.anchorX) * 0.45)
      }
    },
    up: (e) => {
      const s = sessionRef.current
      if (!s || s.pointerId !== e.pointerId) return
      // 排序过的松开不选中；已激活的会话按「松开点还在这张缩略图上」判点选，
      // 长按尚未激活的触屏会话没有滚动过才算点选
      const select = !s.sorting && (s.active ? releasedOnThumb(s.el, e) : !s.moved)
      finishSession(s, select)
    },
    cancel: (e) => {
      const s = sessionRef.current
      if (s && s.pointerId === e.pointerId) finishSession(s, false)
    },
  }

  // 会话的移动 / 松开 / 取消一律在 window 捕获阶段接：指针落在哪个节点上都收得到
  useEffect(() => {
    const onMove = (e: PointerEvent) => handlersRef.current.move(e)
    const onUp = (e: PointerEvent) => handlersRef.current.up(e)
    const onCancel = (e: PointerEvent) => handlersRef.current.cancel(e)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    return () => {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
    }
  }, [])

  /** 捕获指针；合成事件与已失效的指针会抛错，捕获不到也不影响（会话不依赖它） */
  const capturePointer = (el: Element, pointerId: number) => {
    try {
      el.setPointerCapture(pointerId)
    } catch {
      /* ignore */
    }
  }

  return (
    <div
      ref={stripRef}
      className="thumb-strip collage-thumbs"
      aria-label="拼图照片顺序列表（可拖动排序）"
      aria-busy={disabled || undefined}
    >
      {items.map((it, idx) => {
        const isDragging = draggingId === it.id
        return (
          <div
            key={it.id}
            data-thumb-idx={idx}
            className={
              'thumb thumb--sortable' +
              (it.id === selectedId ? ' is-active' : '') +
              (isDragging ? ' is-dragging-sort' : '') +
              (disabled ? ' is-disabled' : '')
            }
            style={isDragging ? { transform: `translateX(${dragTranslateX}px) scale(1.06)`, zIndex: 10 } : undefined}
            role="button"
            tabIndex={0}
            title="按住左右拖动可调整顺序 · 点击选中"
            onKeyDown={(e) => {
              if (disabled) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect(it.id)
              } else if (e.key === 'ArrowLeft' && idx > 0) {
                e.preventDefault()
                onReorder(idx, idx - 1)
              } else if (e.key === 'ArrowRight' && idx < items.length - 1) {
                e.preventDefault()
                onReorder(idx, idx + 1)
              }
            }}
            onPointerDown={(e) => {
              if (disabled) return
              // 忽略删除按钮点击
              if ((e.target as HTMLElement).closest('.thumb__remove')) return
              const isHandle = Boolean((e.target as HTMLElement).closest('.thumb__drag-bar'))
              const isMouse = e.pointerType === 'mouse'
              const el = e.currentTarget

              clearHoldTimer()
              const session: DragSession = {
                el,
                id: it.id,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                currentIndex: idx,
                active: isMouse || isHandle,
                moved: false,
                sorting: false,
                holdTimer: null,
                anchorX: e.clientX,
              }
              sessionRef.current = session

              if (session.active) {
                capturePointer(el, e.pointerId)
                if (isHandle) {
                  setDraggingId(it.id)
                  setDragTranslateX(0)
                }
              } else {
                // 触屏按在缩略图主体上：长按 170ms 激活拖拽排序，快速横滑仍可正常滚动缩略图条
                session.holdTimer = window.setTimeout(() => {
                  if (sessionRef.current?.id === it.id && !sessionRef.current.moved) {
                    sessionRef.current.active = true
                    capturePointer(el, e.pointerId)
                    navigator.vibrate?.(12)
                    setDraggingId(it.id)
                    setDragTranslateX(0)
                  }
                }, 170)
              }
            }}
          >
            <img src={it.url} alt={it.name} draggable={false} />
            <span className="thumb__meta thumb__drag-bar" title="按住拖动排序">
              ⠿ #{idx + 1}
            </span>
            <button
              type="button"
              className="thumb__remove"
              aria-label={`移除 ${it.name}`}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation()
                onRemove(it.id)
              }}
            >
              ×
            </button>
          </div>
        )
      })}
      <button
        type="button"
        className="collage-add-thumb"
        onClick={onAddClick}
        disabled={disabled}
        title="继续添加更多照片"
      >
        + 加图
      </button>
    </div>
  )
}
