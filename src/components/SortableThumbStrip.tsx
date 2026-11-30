import { useRef, useState } from 'react'
import type { CollagePhotoItem } from '../store/collage'

interface SortableThumbStripProps {
  items: CollagePhotoItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  onReorder: (fromIndex: number, toIndex: number) => void
  onRemove: (id: string) => void
  onAddClick: () => void
}

/**
 * 支持鼠标直接按住拖拽 & 手机触屏拖拽（长按或按住底部拖拽条 ⠿）实时调序的缩略图队列。
 * 基于 Pointer Events 实现，兼容 macOS / Windows 鼠标触控板与 iPhone / Android 触屏。
 */
export function SortableThumbStrip({
  items,
  selectedId,
  onSelect,
  onReorder,
  onRemove,
  onAddClick,
}: SortableThumbStripProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragTranslateX, setDragTranslateX] = useState(0)

  const sessionRef = useRef<{
    id: string
    pointerId: number
    startX: number
    startY: number
    currentIndex: number
    active: boolean
    moved: boolean
    holdTimer: number | null
    anchorX: number
  } | null>(null)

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

  return (
    <div ref={stripRef} className="thumb-strip collage-thumbs" aria-label="拼图照片顺序列表（可拖动排序）">
      {items.map((it, idx) => {
        const isDragging = draggingId === it.id
        return (
          <div
            key={it.id}
            data-thumb-idx={idx}
            className={
              'thumb thumb--sortable' +
              (it.id === selectedId ? ' is-active' : '') +
              (isDragging ? ' is-dragging-sort' : '')
            }
            style={isDragging ? { transform: `translateX(${dragTranslateX}px) scale(1.06)`, zIndex: 10 } : undefined}
            role="button"
            tabIndex={0}
            title="按住左右拖动可调整顺序 · 点击选中"
            onKeyDown={(e) => {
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
              // 忽略删除按钮点击
              if ((e.target as HTMLElement).closest('.thumb__remove')) return
              const isHandle = Boolean((e.target as HTMLElement).closest('.thumb__drag-bar'))
              const isMouse = e.pointerType === 'mouse'
              const el = e.currentTarget

              clearHoldTimer()
              const session = {
                id: it.id,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                currentIndex: idx,
                active: isMouse || isHandle,
                moved: false,
                holdTimer: null as number | null,
                anchorX: e.clientX,
              }
              sessionRef.current = session

              if (session.active) {
                el.setPointerCapture(e.pointerId)
                if (isHandle) {
                  setDraggingId(it.id)
                  setDragTranslateX(0)
                }
              } else {
                // 触屏按在缩略图主体上：长按 170ms 激活拖拽排序，快速横滑仍可正常滚动缩略图条
                session.holdTimer = window.setTimeout(() => {
                  if (sessionRef.current?.id === it.id && !sessionRef.current.moved) {
                    sessionRef.current.active = true
                    try {
                      el.setPointerCapture(e.pointerId)
                    } catch {
                      /* ignore */
                    }
                    navigator.vibrate?.(12)
                    setDraggingId(it.id)
                    setDragTranslateX(0)
                  }
                }, 170)
              }
            }}
            onPointerMove={(e) => {
              const s = sessionRef.current
              if (!s || s.id !== it.id || s.pointerId !== e.pointerId) return
              const dx = e.clientX - s.startX
              const dy = e.clientY - s.startY

              if (!s.active) {
                // 触屏尚未触发长按就大幅滑动：判定为滚动列表，取消长按计时
                if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
                  s.moved = true
                  clearHoldTimer()
                }
                return
              }

              if (!s.moved && Math.abs(dx) > 4) {
                s.moved = true
                setDraggingId(it.id)
              }
              if (!s.moved) return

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
            }}
            onPointerUp={(e) => {
              const s = sessionRef.current
              clearHoldTimer()
              if (s && s.id === it.id && s.pointerId === e.pointerId) {
                if (!s.moved) {
                  onSelect(it.id)
                }
                sessionRef.current = null
              }
              setDraggingId(null)
              setDragTranslateX(0)
            }}
            onPointerCancel={() => {
              clearHoldTimer()
              sessionRef.current = null
              setDraggingId(null)
              setDragTranslateX(0)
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
        title="继续添加更多照片"
      >
        + 加图
      </button>
    </div>
  )
}
