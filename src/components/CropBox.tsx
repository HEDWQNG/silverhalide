import { useCallback, useEffect, useRef, useState } from 'react'
import type { Rect } from '../templates/types'
import type { DragMode, NormRect } from '../lib/crop'
import { MIN_CROP_SIZE, applyDrag, defaultCrop, fitBox } from '../lib/crop'

interface CropBoxProps {
  image: string
  imgW: number
  imgH: number
  /** 锁定比例（宽/高）；自由裁剪时可省略 */
  aspect?: number
  crop: NormRect
  onChange: (crop: NormRect) => void
  /** 自由裁剪：四边/四角独立缩放，不锁定比例（Color Walk） */
  free?: boolean
}

/** 边/角命中容差（显示像素） */
const HANDLE_HIT = 20
/** 手柄可视尺寸（显示像素） */
const HANDLE_SIZE = 12
/** 图片四周留白，保证贴边的裁剪手柄不被容器裁掉 */
const STAGE_PAD = 14

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** 判断指针落在裁剪框的哪个部位 */
function hitTest(x: number, y: number, r: Rect): DragMode | null {
  if (x < r.x - HANDLE_HIT || x > r.x + r.width + HANDLE_HIT) return null
  if (y < r.y - HANDLE_HIT || y > r.y + r.height + HANDLE_HIT) return null

  const onL = Math.abs(x - r.x) <= HANDLE_HIT
  const onR = Math.abs(x - (r.x + r.width)) <= HANDLE_HIT
  const onT = Math.abs(y - r.y) <= HANDLE_HIT
  const onB = Math.abs(y - (r.y + r.height)) <= HANDLE_HIT

  if (onL && onT) return 'nw'
  if (onR && onT) return 'ne'
  if (onL && onB) return 'sw'
  if (onR && onB) return 'se'
  if (onL) return 'w'
  if (onR) return 'e'
  if (onT) return 'n'
  if (onB) return 's'

  const inside = x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height
  return inside ? 'move' : null
}

const CURSORS: Record<DragMode, string> = {
  move: 'move',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
}

/**
 * 自定义裁剪框：拖动内部平移，拖动四边/四角缩放（锁定模板比例）。
 * 裁剪结果以归一化坐标回传，保证与源图像素尺寸无关。
 */
export function CropBox({ image, imgW, imgH, aspect, crop, onChange, free = false }: CropBoxProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cursor, setCursor] = useState('default')
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    mode: DragMode
    startX: number
    startY: number
    startRect: Rect
    box: { x: number; y: number; width: number; height: number }
  } | null>(null)

  // 容器尺寸跟随布局变化
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 拖拽途中切换边框/方向/图片会改变目标比例：作废在途拖拽，避免用旧比例写回裁剪框
  useEffect(() => {
    dragRef.current = null
    setDragging(false)
  }, [aspect, imgW, imgH, image])

  const inner = fitBox(
    Math.max(1, size.w - STAGE_PAD * 2),
    Math.max(1, size.h - STAGE_PAD * 2),
    imgW,
    imgH,
  )
  const box = { x: inner.x + STAGE_PAD, y: inner.y + STAGE_PAD, width: inner.width, height: inner.height }
  const rect: Rect = {
    x: crop.x * box.width,
    y: crop.y * box.height,
    width: crop.w * box.width,
    height: crop.h * box.height,
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!box.width || !box.height) return
    const area = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - area.left - box.x
    const y = e.clientY - area.top - box.y
    const mode = hitTest(x, y, rect)
    if (!mode) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 合成事件或指针已失效时忽略
    }
    dragRef.current = { mode, startX: e.clientX, startY: e.clientY, startRect: rect, box }
    setDragging(true)
    setCursor(CURSORS[mode])
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d) {
      if (!box.width || !box.height) return
      const area = e.currentTarget.getBoundingClientRect()
      const mode = hitTest(e.clientX - area.left - box.x, e.clientY - area.top - box.y, rect)
      setCursor(mode ? CURSORS[mode] : 'default')
      return
    }
    if (!d.box.width || !d.box.height) return
    const next = applyDrag(
      d.startRect,
      d.mode,
      e.clientX - d.startX,
      e.clientY - d.startY,
      { width: d.box.width, height: d.box.height },
      Math.min(MIN_CROP_SIZE, d.box.width, d.box.height),
      !free,
    )
    onChange({
      x: clamp01(next.x / d.box.width),
      y: clamp01(next.y / d.box.height),
      w: clamp01(next.width / d.box.width),
      h: clamp01(next.height / d.box.height),
    })
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(false)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // 忽略无效指针
    }
  }

  const reset = useCallback(() => {
    // 自由裁剪复位到整张照片（Color Walk 默认展示完整画面）；锁定比例时复位到模板裁剪框
    onChange(free ? { x: 0, y: 0, w: 1, h: 1 } : defaultCrop(imgW, imgH, aspect ?? 1))
  }, [imgW, imgH, aspect, onChange, free])

  return (
    <div
      ref={wrapRef}
      className={`cropbox ${dragging ? 'is-dragging' : ''}`}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={reset}
    >
      {box.width > 0 && (
        <img
          className="cropbox__img"
          src={image}
          alt=""
          draggable={false}
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      )}

      {box.width > 0 && (
        <>
          {/* 裁剪区外压暗 */}
          <div className="cropbox__shade" style={{ left: box.x, top: box.y, width: box.width, height: rect.y }} />
          <div
            className="cropbox__shade"
            style={{
              left: box.x,
              top: box.y + rect.y + rect.height,
              width: box.width,
              height: Math.max(0, box.height - rect.y - rect.height),
            }}
          />
          <div
            className="cropbox__shade"
            style={{ left: box.x, top: box.y + rect.y, width: rect.x, height: rect.height }}
          />
          <div
            className="cropbox__shade"
            style={{
              left: box.x + rect.x + rect.width,
              top: box.y + rect.y,
              width: Math.max(0, box.width - rect.x - rect.width),
              height: rect.height,
            }}
          />

          {/* 裁剪框与三分线 */}
          <div
            className="cropbox__frame"
            style={{ left: box.x + rect.x, top: box.y + rect.y, width: rect.width, height: rect.height }}
          >
            <span className="cropbox__grid cropbox__grid--v1" />
            <span className="cropbox__grid cropbox__grid--v2" />
            <span className="cropbox__grid cropbox__grid--h1" />
            <span className="cropbox__grid cropbox__grid--h2" />
          </div>

          {/* 四角与四边手柄 */}
          {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as DragMode[]).map((m) => (
            <span key={m} className={`cropbox__handle cropbox__handle--${m}`} style={handleStyle(m, box, rect)} />
          ))}
        </>
      )}
    </div>
  )
}

/** 手柄定位（相对容器） */
function handleStyle(
  mode: DragMode,
  box: Rect,
  rect: Rect,
): { left: number; top: number; width: number; height: number } {
  const half = HANDLE_SIZE / 2
  const x0 = box.x + rect.x
  const y0 = box.y + rect.y
  const x1 = x0 + rect.width
  const y1 = y0 + rect.height
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2

  switch (mode) {
    case 'nw':
      return { left: x0 - half, top: y0 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 'n':
      return { left: cx - half, top: y0 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 'ne':
      return { left: x1 - half, top: y0 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 'e':
      return { left: x1 - half, top: cy - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 'se':
      return { left: x1 - half, top: y1 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 's':
      return { left: cx - half, top: y1 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    case 'sw':
      return { left: x0 - half, top: y1 - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
    default:
      return { left: x0 - half, top: cy - half, width: HANDLE_SIZE, height: HANDLE_SIZE }
  }
}
