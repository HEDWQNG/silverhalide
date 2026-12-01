import { useEffect, useRef, useState } from 'react'
import type { Rect } from '../templates/types'
import type { CellTransform } from '../lib/collage'
import { getPreviewImage } from '../lib/image'
import { isMobileUi } from '../lib/platform'
import type { CollagePhotoItem } from '../store/collage'

export interface CollageStageProps {
  items: CollagePhotoItem[]
  selectedId: string | null
  swapSourceId: string | null
  /** 根据已解码的图片元素渲染预览画布并返回各槽位像素矩形 */
  renderPreviewCanvas: (sources: HTMLImageElement[]) => { canvas: HTMLCanvasElement; rects: Rect[] }
  onSelect: (id: string) => void
  onSwap: (idA: string, idB: string) => void
  onTransformChange: (id: string, patch: Partial<CellTransform>) => void
  onResetTransform: (id: string) => void
  /** 全屏编辑：铺满视口并去掉预览衬边 */
  fullscreen?: boolean
}

/**
 * 拼图与长拼图共用的交互式画布舞台：
 * 1) 拖动左上角「⠿ 序号」角标（或在格内长按 320ms 不动）→ 直接跨格拖动互换两张图片位置！
 * 2) 在已选中格子内单指/鼠标拖拽 → 平移构图（未选中格在手机上保留上下滚屏手势，不卡页面滚动）
 * 3) 手机双指捏合 / 电脑滚轮 → 缩放画面（1.0×~4.0×），双击复位居中
 */
export function CollageStage({
  items,
  selectedId,
  swapSourceId,
  renderPreviewCanvas,
  onSelect,
  onSwap,
  onTransformChange,
  onResetTransform,
  fullscreen = false,
}: CollageStageProps) {
  const stageInnerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mobile = isMobileUi()

  const [layoutMeta, setLayoutMeta] = useState<{ w: number; h: number; rects: Rect[] }>({
    w: 1,
    h: 1,
    rects: [],
  })

  // 画布内拖拽换位浮层状态
  const [cellDrag, setCellDrag] = useState<{
    sourceId: string
    sourceIdx: number
    overId: string | null
    clientX: number
    clientY: number
  } | null>(null)

  const [decodedMap, setDecodedMap] = useState<Map<string, HTMLImageElement>>(new Map())

  useEffect(() => {
    let cancelled = false
    void Promise.all(
      items.map(async (it) => {
        const img = await getPreviewImage(it.url)
        return [it.id, img] as const
      }),
    )
      .then((entries) => {
        if (!cancelled) setDecodedMap(new Map(entries))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [items])

  useEffect(() => {
    const el = canvasRef.current
    if (!el || items.length === 0) return
    const sources: HTMLImageElement[] = []
    for (const it of items) {
      const img = decodedMap.get(it.id)
      if (!img) return
      sources.push(img)
    }
    const { canvas: offscreen, rects } = renderPreviewCanvas(sources)
    el.width = offscreen.width
    el.height = offscreen.height
    const ctx = el.getContext('2d')
    ctx?.drawImage(offscreen, 0, 0)
    setLayoutMeta({ w: offscreen.width, h: offscreen.height, rects })
  }, [items, decodedMap, renderPreviewCanvas])

  // 记录某格当前按下的多指触点（用于双指捏合缩放）
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ id: string; startDist: number; startZoom: number } | null>(null)

  const gestureRef = useRef<{
    mode: 'pan' | 'swap'
    id: string
    idx: number
    pointerId: number
    startX: number
    startY: number
    basePanX: number
    basePanY: number
    boxW: number
    boxH: number
    moved: boolean
    holdTimer: number | null
  } | null>(null)

  const clearHold = () => {
    if (gestureRef.current?.holdTimer) {
      window.clearTimeout(gestureRef.current.holdTimer)
      gestureRef.current.holdTimer = null
    }
  }

  /** 根据屏幕坐标命中画布上的目标格子 id */
  const hitTestCellId = (clientX: number, clientY: number): string | null => {
    const inner = stageInnerRef.current
    if (!inner) return null
    const box = inner.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0) return null
    const relX = ((clientX - box.left) / box.width) * layoutMeta.w
    const relY = ((clientY - box.top) / box.height) * layoutMeta.h
    for (let i = 0; i < Math.min(items.length, layoutMeta.rects.length); i++) {
      const r = layoutMeta.rects[i]
      if (relX >= r.x && relX <= r.x + r.width && relY >= r.y && relY <= r.y + r.height) {
        return items[i].id
      }
    }
    return null
  }

  return (
    <div className={`collage-stage${fullscreen ? ' collage-stage--fullscreen' : ''}`}>
      <div ref={stageInnerRef} className="collage-stage__inner">
        <canvas ref={canvasRef} className="collage-stage__canvas" />
        {layoutMeta.rects.slice(0, items.length).map((r, idx) => {
          const item = items[idx]
          if (!item) return null
          const isSelected = item.id === selectedId
          const isSwapSource = item.id === swapSourceId || cellDrag?.sourceId === item.id
          const isSwapTargetCandidate =
            Boolean(swapSourceId && swapSourceId !== item.id) ||
            Boolean(cellDrag && cellDrag.overId === item.id && cellDrag.sourceId !== item.id)

          const style = {
            left: `${(r.x / layoutMeta.w) * 100}%`,
            top: `${(r.y / layoutMeta.h) * 100}%`,
            width: `${(r.width / layoutMeta.w) * 100}%`,
            height: `${(r.height / layoutMeta.h) * 100}%`,
            // 手机上仅已选中的格子拦截全向平移，未选中的格子允许自然上下滚屏，彻底解决长拼图滑不动页面的痛点
            touchAction: !mobile || isSelected ? ('none' as const) : ('pan-y' as const),
          }

          return (
            <div
              key={item.id}
              data-cell-id={item.id}
              style={style}
              className={
                'collage-slot-hit' +
                (isSelected ? ' is-selected' : '') +
                (isSwapSource ? ' is-swap-source' : '') +
                (isSwapTargetCandidate ? ' is-swap-target' : '')
              }
              title={
                isSwapTargetCandidate
                  ? `松手/点击与第 ${idx + 1} 张互换位置`
                  : '拖动左上角标可跨格换位 · 格内拖动平移构图 · 双指/滚轮缩放 · 双击复位'
              }
              onDoubleClick={(e) => {
                e.stopPropagation()
                onResetTransform(item.id)
              }}
              onWheel={(e) => {
                e.preventDefault()
                const nextZoom = item.transform.zoom + (e.deltaY < 0 ? 0.12 : -0.12)
                onTransformChange(item.id, { zoom: nextZoom })
              }}
              onPointerDown={(e) => {
                if (swapSourceId) {
                  onSelect(item.id)
                  return
                }
                const fromHandle = Boolean((e.target as HTMLElement).closest('.collage-slot-hit__index'))
                const el = e.currentTarget
                const box = el.getBoundingClientRect()

                pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
                try {
                  el.setPointerCapture(e.pointerId)
                } catch {
                  /* ignore */
                }

                // 双指按下：切换为双指捏合缩放模式
                if (pointersRef.current.size === 2) {
                  clearHold()
                  gestureRef.current = null
                  setCellDrag(null)
                  const pts = Array.from(pointersRef.current.values())
                  const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
                  pinchRef.current = { id: item.id, startDist: dist, startZoom: item.transform.zoom }
                  onSelect(item.id)
                  return
                }

                // 直接按住左上角「⠿ 序号」角标：立即进入跨格拖拽换位模式
                if (fromHandle && items.length > 1) {
                  clearHold()
                  onSelect(item.id)
                  gestureRef.current = {
                    mode: 'swap',
                    id: item.id,
                    idx,
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    basePanX: item.transform.panX,
                    basePanY: item.transform.panY,
                    boxW: Math.max(20, box.width),
                    boxH: Math.max(20, box.height),
                    moved: true,
                    holdTimer: null,
                  }
                  navigator.vibrate?.(10)
                  setCellDrag({
                    sourceId: item.id,
                    sourceIdx: idx,
                    overId: null,
                    clientX: e.clientX,
                    clientY: e.clientY,
                  })
                  return
                }

                clearHold()
                const gesture = {
                  mode: 'pan' as 'pan' | 'swap',
                  id: item.id,
                  idx,
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  basePanX: item.transform.panX,
                  basePanY: item.transform.panY,
                  boxW: Math.max(20, box.width),
                  boxH: Math.max(20, box.height),
                  moved: false,
                  holdTimer: null as number | null,
                }
                gestureRef.current = gesture
                onSelect(item.id)

                // 长按 320ms 未移动：自动升级为跨格拖拽换位模式（手机/电脑均适用）
                if (items.length > 1) {
                  gesture.holdTimer = window.setTimeout(() => {
                    if (gestureRef.current?.id === item.id && !gestureRef.current.moved && pointersRef.current.size === 1) {
                      gestureRef.current.mode = 'swap'
                      gestureRef.current.moved = true
                      navigator.vibrate?.(15)
                      setCellDrag({
                        sourceId: item.id,
                        sourceIdx: idx,
                        overId: null,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      })
                    }
                  }, 320)
                }
              }}
              onPointerMove={(e) => {
                if (pointersRef.current.has(e.pointerId)) {
                  pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
                }

                // 双指捏合缩放处理
                if (pinchRef.current && pinchRef.current.id === item.id && pointersRef.current.size >= 2) {
                  const pts = Array.from(pointersRef.current.values())
                  const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y))
                  const nextZoom = pinchRef.current.startZoom * (dist / pinchRef.current.startDist)
                  onTransformChange(item.id, { zoom: nextZoom })
                  return
                }

                const g = gestureRef.current
                if (!g || g.id !== item.id || g.pointerId !== e.pointerId) return

                if (g.mode === 'swap') {
                  const overId = hitTestCellId(e.clientX, e.clientY)
                  setCellDrag({
                    sourceId: g.id,
                    sourceIdx: g.idx,
                    overId: overId && overId !== g.id ? overId : null,
                    clientX: e.clientX,
                    clientY: e.clientY,
                  })
                  return
                }

                const dx = e.clientX - g.startX
                const dy = e.clientY - g.startY
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                  g.moved = true
                  clearHold()
                }
                if (!g.moved) return
                // 手机上若该格刚被点击尚未选中时滑过，仅选中不误挪构图
                if (mobile && !isSelected) return

                const sensitivity = 2.2
                onTransformChange(item.id, {
                  panX: g.basePanX - (dx / g.boxW) * sensitivity,
                  panY: g.basePanY - (dy / g.boxH) * sensitivity,
                })
              }}
              onPointerUp={(e) => {
                pointersRef.current.delete(e.pointerId)
                if (pointersRef.current.size < 2) pinchRef.current = null
                clearHold()

                const g = gestureRef.current
                if (g && g.pointerId === e.pointerId) {
                  if (g.mode === 'swap') {
                    const overId = hitTestCellId(e.clientX, e.clientY)
                    if (overId && overId !== g.id) {
                      onSwap(g.id, overId)
                    }
                    setCellDrag(null)
                  }
                  gestureRef.current = null
                }
              }}
              onPointerCancel={(e) => {
                pointersRef.current.delete(e.pointerId)
                pinchRef.current = null
                clearHold()
                gestureRef.current = null
                setCellDrag(null)
              }}
            >
              <span
                className="collage-slot-hit__index"
                title={items.length > 1 ? '按住此角标拖到其他格子可互换顺序' : undefined}
              >
                {items.length > 1 ? `⠿ ${idx + 1}` : `${idx + 1}`}
              </span>
              {isSwapTargetCandidate && <span className="collage-slot-hit__swap-tip">松手互换位置</span>}
            </div>
          )
        })}
      </div>

      {cellDrag && (
        <div
          className="collage-drag-ghost"
          style={{ left: cellDrag.clientX, top: cellDrag.clientY }}
        >
          正在移动第 {cellDrag.sourceIdx + 1} 张 · 拖到目标格松手互换
        </div>
      )}
    </div>
  )
}
