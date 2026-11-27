import { useEffect, useRef } from 'react'
import type { FilmTemplate } from '../templates/types'
import { effectiveCrop } from '../lib/export'
import { getPreviewImage } from '../lib/image'
import { renderPreview } from '../lib/render'
import type { ImageItem } from '../store/useStore'

interface FramedCanvasProps {
  item: ImageItem
  template: FilmTemplate
  /** 渲染长边（像素）：内联预览与全屏预览共用同一管线，仅清晰度不同 */
  maxEdge: number
  className?: string
}

/** 实时渲染带边框成品到 canvas（与导出共用 renderFramed 管线） */
export function FramedCanvas({ item, template, maxEdge, className }: FramedCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lastIdRef = useRef<string | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    // 切换图片时先清空画布，避免解码/防抖期间残留上一张成品
    if (canvas && lastIdRef.current !== item.id) {
      lastIdRef.current = item.id
      canvas.width = 0
      canvas.height = 0
    }

    let cancelled = false
    // 轻微防抖：连续拖动裁剪框时只渲染最后一帧
    const timer = window.setTimeout(async () => {
      try {
        const img = await getPreviewImage(item.url)
        if (cancelled) return
        const framed = renderPreview(img, effectiveCrop(item), template, maxEdge)
        const el = canvasRef.current
        if (!el) return
        el.width = framed.width
        el.height = framed.height
        el.getContext('2d')?.drawImage(framed, 0, 0)
      } catch {
        // 预览失败清空画布，避免误把上一张成品当成当前图片
        const el = canvasRef.current
        if (el) {
          el.width = 0
          el.height = 0
        }
      }
    }, 100)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [item, template, maxEdge])

  return <canvas ref={canvasRef} className={className} />
}
