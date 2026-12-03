import { useEffect, useRef } from 'react'
import type { FilmTemplate } from '../templates/types'
import { effectiveCrop } from '../lib/export'
import { getPreviewImage } from '../lib/image'
import { loadRenderAssets, renderPreview } from '../lib/render'
import type { ImageItem } from '../store/useStore'

interface FramedCanvasProps {
  item: ImageItem
  template: FilmTemplate
  /** 渲染长边（像素）：内联预览与全屏预览共用同一管线，仅清晰度不同 */
  maxEdge: number
  className?: string
  /** 渲染结果回传：失败给中文原因（如相机素材加载失败），成功传空串以清掉先前的错误 */
  onError?: (message: string) => void
}

/** 实时渲染带边框成品到 canvas（与导出共用 renderFramed 管线） */
export function FramedCanvas({ item, template, maxEdge, className, onError }: FramedCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lastIdRef = useRef<string | null>(null)
  // 回调经 ref 转发：父组件传内联函数也不会让渲染 effect 重跑
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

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
        // 相机相框素材（其他模板无素材立即返回）：每次 await 之后都检查 cancelled，避免把过期结果画到新图上
        const assets = await loadRenderAssets(template)
        if (cancelled) return
        const framed = renderPreview(img, effectiveCrop(item), template, maxEdge, assets.cameraImage)
        const el = canvasRef.current
        if (!el) return
        el.width = framed.width
        el.height = framed.height
        el.getContext('2d')?.drawImage(framed, 0, 0)
        onErrorRef.current?.('')
      } catch (e) {
        // 已被新一轮渲染取代：不报错、不动画布
        if (cancelled) return
        // 预览失败清空画布，避免误把上一张成品当成当前图片
        const el = canvasRef.current
        if (el) {
          el.width = 0
          el.height = 0
        }
        onErrorRef.current?.(e instanceof Error ? e.message : '预览渲染失败')
      }
    }, 100)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [item, template, maxEdge])

  return <canvas ref={canvasRef} className={className} />
}
