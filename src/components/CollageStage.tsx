import { useEffect, useRef, useState } from 'react'
import type { Rect } from '../templates/types'
import type { CellTransform } from '../lib/collage'
import { getPreviewImage } from '../lib/image'
import { isMobileUi } from '../lib/platform'
import type { CollagePhotoItem } from '../store/collage'

/** 滚轮一格的缩放步长（向上滚放大、向下滚缩小） */
const WHEEL_ZOOM_STEP = 0.12

export interface CollageStageProps {
  items: CollagePhotoItem[]
  selectedId: string | null
  /** 换位模式的源格（拼图 / 长拼图传入）；lockSwap 时忽略 */
  swapSourceId?: string | null
  /** 根据已解码的图片元素渲染预览画布并返回各槽位像素矩形；零尺寸的矩形不渲染命中框（该格不响应任何手势） */
  renderPreviewCanvas: (sources: HTMLImageElement[]) => { canvas: HTMLCanvasElement; rects: Rect[] }
  onSelect: (id: string) => void
  /** 跨格拖动换位；lockSwap 时不会被调用 */
  onSwap?: (idA: string, idB: string) => void
  onTransformChange: (id: string, patch: Partial<CellTransform>) => void
  onResetTransform: (id: string) => void
  /** 全屏编辑：铺满视口并去掉预览衬边 */
  fullscreen?: boolean
  /**
   * 锁定顺序：关掉长按 / 角标换位并隐藏序号角标（胶片条截取图用，顺序只由缩略图条调整）。
   * 取景手势仍作用于有命中框的格子。
   */
  lockSwap?: boolean
  /** 预览画布每画出一帧都会调用（父组件据此撤掉首帧「正在生成预览…」遮罩） */
  onPainted?: () => void
  /**
   * 预览解码失败（窗口里任一张图加载不出来，整幅不画）时调用，参数为失败的图片 id。
   * 胶片条据此撤掉首帧遮罩并提示（任何耗时操作失败也必须撤 loading）；拼图 / 长拼图不传，行为不变。
   */
  onDecodeError?: (failedIds: string[]) => void
}

/**
 * 拼图与长拼图共用的交互式画布舞台：
 * 1) 拖动左上角「⠿ 序号」角标（或在格内长按 320ms 不动）→ 直接跨格拖动互换两张图片位置！
 * 2) 在已选中格子内单指/鼠标拖拽 → 平移构图（未选中格在手机上保留上下滚屏手势，不卡页面滚动）
 * 3) 手机双指捏合 / 电脑滚轮 → 缩放画面（1.0×~4.0×），双击复位居中；
 *    鼠标滚轮落在格子上只缩放、不滚动页面，落在格子之外页面照常滚
 * lockSwap（胶片条截取图）：没有换位与序号角标，只有给了命中矩形的格子响应取景手势。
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
  lockSwap = false,
  onPainted,
  onDecodeError,
}: CollageStageProps) {
  const stageInnerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mobile = isMobileUi()
  // 回调走 ref：手势期间每次指针移动都会重渲染，不因父组件传入新的函数而重画
  const onPaintedRef = useRef(onPainted)
  onPaintedRef.current = onPainted
  const onDecodeErrorRef = useRef(onDecodeError)
  onDecodeErrorRef.current = onDecodeError
  // 锁定顺序时一律按「不在换位模式」处理
  const swapSource = lockSwap ? null : (swapSourceId ?? null)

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
        try {
          return [it.id, await getPreviewImage(it.url)] as const
        } catch {
          return [it.id, null] as const
        }
      }),
    )
      .then((entries) => {
        if (cancelled) return
        const decoded = new Map<string, HTMLImageElement>()
        const failed: string[] = []
        for (const [id, img] of entries) {
          if (img) decoded.set(id, img)
          else failed.push(id)
        }
        // 任一张失败：整幅不画（与原行为一致），但必须告知调用方——
        // 胶片条据此撤掉首帧遮罩并提示；拼图 / 长拼图不传 onDecodeError，行为不变
        if (failed.length) {
          onDecodeErrorRef.current?.(failed)
          return
        }
        setDecodedMap(decoded)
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
    onPaintedRef.current?.()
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
      // 零尺寸矩形 = 只展示、不响应任何手势的格子（胶片条两侧露出的相邻图），不算命中
      if (r.width <= 0 || r.height <= 0) continue
      if (relX >= r.x && relX <= r.x + r.width && relY >= r.y && relY <= r.y + r.height) {
        return items[i].id
      }
    }
    return null
  }

  // 滚轮缩放：命中格子才缩放并返回 true（调用方据此阻止页面滚动）。
  // 每次渲染重建，读到的是最新的命中区与取景；原生滚轮监听经 ref 调用
  const wheelZoomRef = useRef<(clientX: number, clientY: number, deltaY: number) => boolean>(() => false)
  wheelZoomRef.current = (clientX, clientY, deltaY) => {
    const id = hitTestCellId(clientX, clientY)
    const item = items.find((it) => it.id === id)
    if (!item) return false
    onTransformChange(item.id, { zoom: item.transform.zoom + (deltaY < 0 ? WHEEL_ZOOM_STEP : -WHEEL_ZOOM_STEP) })
    return true
  }

  // 舞台上鼠标滚轮只缩放、不滚动页面——宫格拼图 / 长拼图 / 全屏编辑 / 胶片条截取图一律如此：
  // 指针落在有命中框的格子上才缩放并拦截；格子之外（间隙、画布空白）不拦截，页面照常滚。
  // React 的 onWheel 是被动监听，preventDefault() 不生效，必须用原生非被动监听
  useEffect(() => {
    const inner = stageInnerRef.current
    if (!inner) return
    const onWheel = (e: WheelEvent) => {
      if (wheelZoomRef.current(e.clientX, e.clientY, e.deltaY)) e.preventDefault()
    }
    inner.addEventListener('wheel', onWheel, { passive: false })
    return () => inner.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div
      className={`collage-stage${fullscreen ? ' collage-stage--fullscreen' : ''}${lockSwap ? ' collage-stage--lock-swap' : ''}`}
    >
      <div ref={stageInnerRef} className="collage-stage__inner">
        <canvas ref={canvasRef} className="collage-stage__canvas" />
        {layoutMeta.rects.slice(0, items.length).map((r, idx) => {
          const item = items[idx]
          // 零尺寸矩形 = 该格只展示、不响应任何手势（胶片条截取图两侧露出的相邻图）
          if (!item || r.width <= 0 || r.height <= 0) return null
          const isSelected = item.id === selectedId
          const isSwapSource = item.id === swapSource || cellDrag?.sourceId === item.id
          const isSwapTargetCandidate =
            Boolean(swapSource && swapSource !== item.id) ||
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
                lockSwap
                  ? '拖动平移取景 · 双指/滚轮缩放 · 双击复位'
                  : isSwapTargetCandidate
                    ? `松手/点击与第 ${idx + 1} 张互换位置`
                    : '拖动左上角标可跨格换位 · 格内拖动平移构图 · 双指/滚轮缩放 · 双击复位'
              }
              onDoubleClick={(e) => {
                e.stopPropagation()
                onResetTransform(item.id)
              }}
              onPointerDown={(e) => {
                if (swapSource) {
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

                // 长按 320ms 未移动：自动升级为跨格拖拽换位模式（手机/电脑均适用）；锁定顺序时不开计时
                if (!lockSwap && items.length > 1) {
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
                      onSwap?.(g.id, overId)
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
              {!lockSwap && (
                <span
                  className="collage-slot-hit__index"
                  title={items.length > 1 ? '按住此角标拖到其他格子可互换顺序' : undefined}
                >
                  {items.length > 1 ? `⠿ ${idx + 1}` : `${idx + 1}`}
                </span>
              )}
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
