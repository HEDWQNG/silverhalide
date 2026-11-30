import { useEffect, useRef } from 'react'
import {
  colorWalkPreviewSize,
  drawColorWalk,
  type ColorWalkSettings,
} from '../lib/colorWalk'
import { normToPixels, type NormRect } from '../lib/crop'

interface ColorWalkPreviewProps {
  /** 已解码的照片元素 */
  source: CanvasImageSource | null
  settings: ColorWalkSettings
  crop: NormRect
  mediaWidth: number
  mediaHeight: number
  /** 渲染长边（像素）；内联预览默认 1200 */
  maxEdge?: number
  className?: string
}

/** Color Walk 实时预览：与导出共用 drawColorWalk，设置/裁剪变化时重绘 */
export function ColorWalkPreview({
  source,
  settings,
  crop,
  mediaWidth,
  mediaHeight,
  maxEdge = 1200,
  className,
}: ColorWalkPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const cropRect = normToPixels(crop, mediaWidth, mediaHeight)
    // 画幅随裁剪比例与分割比例变化：预览长边封顶，宽高比与导出一致
    const { w, h } = colorWalkPreviewSize(maxEdge, cropRect, settings.split)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    if (!source) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingQuality = 'high'
    drawColorWalk(ctx, source, { ...settings, crop: cropRect }, w, h)
  }, [source, settings, crop, mediaWidth, mediaHeight, maxEdge])

  return <canvas ref={canvasRef} className={className} />
}