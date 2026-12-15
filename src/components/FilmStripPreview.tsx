import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  STRIP_PREVIEW_FILM_HEIGHT,
  STRIP_PREVIEW_FILM_HEIGHT_MOBILE,
  cellWindow,
  paintStripWindow,
  stripPreviewCells,
  stripPreviewDecodeScale,
  stripPreviewDecodeSize,
  stripPreviewDensity,
  stripScrollLeft,
  stripViewSize,
  type StripRenderImage,
} from '../lib/filmStrip'
import { getPreviewImage } from '../lib/image'
import { isMobileUi } from '../lib/platform'
import type { FilmTemplate } from '../templates/types'
import { getSelectedIndex, type FilmStripItem } from '../store/filmStrip'

/** 视口外多少像素内的格子提前画好、超出多少释放位图 */
const NEAR_MARGIN_PX = 240

/** 滚轮按行计时（Firefox 的 deltaMode = 1）一行折算的像素数 */
const WHEEL_LINE_PX = 16

/**
 * 长图预览的降采样解码：按格子的位图尺寸解码，不解码整张原图。
 * 优先 createImageBitmap 的缩放解码（显式应用 EXIF 方向，用完即 close）；
 * 该格式解码不了时回退预览 <img>（由预览缓存持有，无需释放）。
 */
async function decodePreviewImage(
  item: FilmStripItem,
  bitmapDensity: number,
  scale: number,
  template: FilmTemplate,
): Promise<{ image: StripRenderImage; release: () => void }> {
  if ('createImageBitmap' in window) {
    try {
      // 有效宽高（竖视图对调）算解码尺寸；位图保持原朝向，算完把宽高对调回来
      const eff = stripViewSize(item.view, item.width, item.height)
      const { width, height } = stripPreviewDecodeSize(eff.width, eff.height, bitmapDensity, template, scale)
      const resizeWidth = item.view === 'vertical' ? height : width
      const resizeHeight = item.view === 'vertical' ? width : height
      const bmp = await createImageBitmap(item.file, {
        imageOrientation: 'from-image',
        resizeWidth,
        resizeHeight,
      })
      return {
        image: {
          source: bmp,
          srcW: bmp.width,
          srcH: bmp.height,
          transform: item.transform,
          view: item.view,
          styleSettings: item.styleSettings,
          id: item.id,
        },
        release: () => bmp.close(),
      }
    } catch {
      // 该格式 createImageBitmap 解码不了（如 SVG）：回退 <img>
    }
  }
  const img = await getPreviewImage(item.url)
  return {
    image: {
      source: img,
      srcW: img.naturalWidth,
      srcH: img.naturalHeight,
      transform: item.transform,
      view: item.view,
      styleSettings: item.styleSettings,
      id: item.id,
    },
    release: () => {},
  }
}

/** 已画出的格子：记着画出时的图片项与解码放大系数，取景变了据此决定只重画还是重新解码 */
interface PaintedCell {
  item: FilmStripItem
  scale: number
  /** 解码时该图的视图：视图变了要按新有效宽高重新解码 */
  view: FilmStripItem['view']
  /** null = 解码失败，格子只画黑片基与齿孔 */
  image: StripRenderImage | null
  release: () => void
}

interface FilmStripPreviewProps {
  items: FilmStripItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** 有效片条模板（已物化整条设置的齿孔样式）：预览与导出统一传它 */
  template: FilmTemplate
  /** 导出期间禁用点选 */
  disabled?: boolean
  /** 第一格画出后调用一次（父组件据此撤掉「正在生成预览…」遮罩） */
  onFirstPaint: () => void
  /** 风格化预览失败提示（成功时传空串清掉）；不中断编辑 */
  onStyleError?: (message: string) => void
}

/**
 * 拼接长图预览：固定片高 + 横向滚动，每一帧一个小画布排成一行，格与格以黑片基相接。
 * 进视口（含两侧缓冲）才解码绘制，远离视口后释放位图；选中格高亮描边并自动滚进视野。
 * 点任意格切换当前选中图。位图按屏幕像素比放大，最多 2 倍，任何一边都远小于 8192px。
 */
export function FilmStripPreview({
  items,
  selectedId,
  onSelect,
  template,
  disabled = false,
  onFirstPaint,
  onStyleError,
}: FilmStripPreviewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const paintedRef = useRef(new Map<string, PaintedCell>())
  const pendingRef = useRef(new Set<string>())
  const nearRef = useRef(new Set<string>())
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const aliveRef = useRef(true)
  const firstPaintRef = useRef(false)
  const firstScrollRef = useRef(true)
  // 最新列表与密度给排队的绘制任务读（解码期间列表可能已变）
  const itemsRef = useRef(items)
  itemsRef.current = items
  const onFirstPaintRef = useRef(onFirstPaint)
  onFirstPaintRef.current = onFirstPaint
  const onStyleErrorRef = useRef(onStyleError)
  onStyleErrorRef.current = onStyleError
  // 每格各自的风格化失败原因：某格恢复成功或离屏后，其余格的原因仍留在提示里
  const styleErrorsRef = useRef(new Map<string, string>())
  const flushStyleErrors = useCallback(() => {
    onStyleErrorRef.current?.(Array.from(new Set(styleErrorsRef.current.values())).join('；'))
  }, [])
  const templateRef = useRef(template)
  templateRef.current = template

  const filmHeight = isMobileUi() ? STRIP_PREVIEW_FILM_HEIGHT_MOBILE : STRIP_PREVIEW_FILM_HEIGHT
  const density = useMemo(
    () => stripPreviewDensity(filmHeight, window.devicePixelRatio, template),
    [filmHeight, template],
  )
  const densityRef = useRef(density)
  densityRef.current = density
  const cells = useMemo(
    () => stripPreviewCells(items.length, density.css, template),
    [items.length, density, template],
  )
  const selectedIndex = getSelectedIndex(items, selectedId)

  const releaseCell = useCallback((id: string) => {
    const entry = paintedRef.current.get(id)
    if (!entry) return
    entry.release()
    paintedRef.current.delete(id)
    if (styleErrorsRef.current.delete(id)) flushStyleErrors()
    // 缩到 1×1 释放位图占的内存；格子离屏后只剩按钮自己的黑底
    const canvas = scrollerRef.current?.querySelector<HTMLCanvasElement>(`[data-strip-cell="${id}"] canvas`)
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
    }
  }, [flushStyleErrors])

  /**
   * 画一格：串行执行（同一时刻只解码一张）；位图够用只重画，取景放大倍数变了才重新解码。
   * 同一格已在排队时不重复入队——排到它时自然按最新状态画。
   */
  const paintCell = useCallback((id: string) => {
    if (pendingRef.current.has(id)) return
    pendingRef.current.add(id)
    queueRef.current = queueRef.current
      .then(async () => {
        pendingRef.current.delete(id)
        if (!aliveRef.current || !nearRef.current.has(id)) return
        const indexOf = () => itemsRef.current.findIndex((it) => it.id === id)
        let index = indexOf()
        if (index < 0) return
        const { bitmap } = densityRef.current
        const current = itemsRef.current[index]
        const scale = stripPreviewDecodeScale(current.transform.zoom)
        const view = current.view
        let entry = paintedRef.current.get(id)
        if (!entry || !entry.image || entry.scale !== scale || entry.view !== view) {
          entry?.release()
          let image: StripRenderImage | null = null
          let release: () => void = () => {}
          try {
            const decoded = await decodePreviewImage(itemsRef.current[index], bitmap, scale, templateRef.current)
            image = decoded.image
            release = decoded.release
          } catch {
            // 解码失败：这一格只画黑片基与齿孔，不留空白
          }
          // 解码期间列表或视口可能已变：重新定位，不在附近或已删掉就撤掉刚解码的位图
          index = indexOf()
          if (!aliveRef.current || index < 0 || !nearRef.current.has(id)) {
            release()
            return
          }
          entry = { item: itemsRef.current[index], scale, view, image, release }
        }
        const item = itemsRef.current[index]
        entry.item = item
        const images: (StripRenderImage | undefined)[] = []
        if (entry.image) {
          images[index] = {
            ...entry.image,
            transform: item.transform,
            view: item.view,
            styleSettings: item.styleSettings,
            id: item.id,
          }
        }
        const canvas = scrollerRef.current?.querySelector<HTMLCanvasElement>(`[data-strip-cell="${id}"] canvas`)
        if (canvas) {
          const w = cellWindow(index, itemsRef.current.length, templateRef.current)
          try {
            paintStripWindow(canvas, w, bitmap, images, templateRef.current)
            styleErrorsRef.current.delete(id)
            flushStyleErrors()
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e)
            if (!message.startsWith('风格化失败')) throw e
            // 风格化失败：保留未风格化画面并报告原因，不中断预览
            const plain = images.map((im) => (im ? { ...im, styleSettings: undefined } : im))
            paintStripWindow(canvas, w, bitmap, plain, templateRef.current)
            styleErrorsRef.current.set(id, message)
            flushStyleErrors()
          }
        }
        paintedRef.current.set(id, entry)
        if (!firstPaintRef.current) {
          firstPaintRef.current = true
          onFirstPaintRef.current()
        }
      })
      .catch(() => {
        // 单格绘制意外失败不能拖垮整条队列：链保持可继续，后续格子照常上画
      })
  }, [flushStyleErrors])

  // 鼠标滚轮横向滚动胶片条（向下滚 → 向右），并且不带着整页上下滚。
  // React 的 onWheel 是被动监听，preventDefault() 不生效，必须用原生非被动监听。
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const onWheel = (e: WheelEvent) => {
      // 内容没有溢出（不需要滚动）时不拦截，页面正常滚
      const max = scroller.scrollWidth - scroller.clientWidth
      if (max <= 0) return
      // 触控板的横向手势（deltaX 为主）保持原生行为
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      // Firefox 的滚轮可能按行（deltaMode 1）或按页（deltaMode 2）计：换算成像素
      const unit = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? scroller.clientHeight : 1
      const delta = e.deltaY * unit
      if (delta === 0) return
      // 已经滚到头、还要继续往同方向滚：不拦截，交给页面滚
      const atEnd = delta > 0 ? scroller.scrollLeft >= max - 1 : scroller.scrollLeft <= 1
      if (atEnd) return
      e.preventDefault()
      scroller.scrollLeft += delta
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [])

  // 选中变化时自动滚到该格（首次进入直接就位，之后平滑滚动；系统开启「减少动态效果」时不做动画）
  // 放在观察格子之前声明：先就位再判定哪些格子在附近，免得先画一遍旧位置附近的格子
  useEffect(() => {
    const scroller = scrollerRef.current
    const cell = selectedIndex >= 0 ? cells[selectedIndex] : undefined
    if (!scroller || !cell) return
    const last = cells[cells.length - 1]
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    scroller.scrollTo({
      left: stripScrollLeft(cell.left, cell.width, scroller.clientWidth, last.left + last.width),
      behavior: firstScrollRef.current || reduceMotion ? 'auto' : 'smooth',
    })
    firstScrollRef.current = false
  }, [selectedIndex, cells])

  // 进视口才画、远离视口就释放：一个 IntersectionObserver 盯全部格子。
  // 只在格子集合变化（增删 / 排序）时重建，取景与选中变化不触发。
  const cellKey = items.map((it) => it.id).join('|')
  useEffect(() => {
    const scroller = scrollerRef.current
    const ids = cellKey ? cellKey.split('|') : []
    if (!scroller || ids.length === 0) return
    // 列表里已经不存在的格子：释放位图
    const alive = new Set(ids)
    for (const id of [...paintedRef.current.keys()]) {
      if (!alive.has(id)) releaseCell(id)
    }
    if (typeof IntersectionObserver === 'undefined') {
      // 不支持 IntersectionObserver：全部当作在附近，画完不释放
      nearRef.current = new Set(ids)
      for (const id of ids) paintCell(id)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.stripCell
          if (!id) continue
          if (entry.isIntersecting) {
            nearRef.current.add(id)
            paintCell(id)
          } else if (nearRef.current.delete(id)) {
            releaseCell(id)
          }
        }
      },
      { root: scroller, rootMargin: `0px ${NEAR_MARGIN_PX}px 0px ${NEAR_MARGIN_PX}px`, threshold: 0 },
    )
    scroller.querySelectorAll<HTMLElement>('[data-strip-cell]').forEach((el) => observer.observe(el))
    return () => {
      observer.disconnect()
      nearRef.current.clear()
    }
  }, [cellKey, paintCell, releaseCell])

  // 取景变了（拖动 / 缩放 / 复位）：已画出的格子按新取景重画
  useEffect(() => {
    for (const [id, entry] of paintedRef.current) {
      const item = items.find((it) => it.id === id)
      if (item && item !== entry.item) paintCell(id)
    }
  }, [items, paintCell])

  // 齿孔样式（有效模板）变了：已画出的格子按新模板重画
  useEffect(() => {
    for (const id of paintedRef.current.keys()) paintCell(id)
  }, [template, paintCell])

  // 卸载：放掉全部位图，排队中的任务不再落笔
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      for (const id of [...paintedRef.current.keys()]) releaseCell(id)
    }
  }, [releaseCell])

  return (
    <div
      ref={scrollerRef}
      className="strip-preview__scroll"
      aria-label="拼接长图预览（点击格子切换当前选中图）"
      aria-busy={disabled || undefined}
    >
      {cells.map((cell) => {
        const item = items[cell.index]
        const selected = item.id === selectedId
        return (
          <button
            key={item.id}
            type="button"
            data-strip-cell={item.id}
            className={`strip-cell${selected ? ' is-selected' : ''}`}
            style={{ width: cell.width, height: filmHeight }}
            title={`第 ${cell.index + 1} 张${selected ? '（当前选中）' : ''}`}
            aria-label={`第 ${cell.index + 1} 张${selected ? '（当前选中）' : ''}`}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onSelect(item.id)}
          >
            <canvas />
          </button>
        )
      })}
    </div>
  )
}
