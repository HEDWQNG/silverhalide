import { useEffect, useRef } from 'react'
import {
  colorWalkAspect,
  colorWalkPreviewSize,
  drawColorWalk,
  type ColorWalkSettings,
} from '../lib/colorWalk'
import { normToPixels, type NormRect } from '../lib/crop'
import { colorWalkPreviewMaxEdge, usePreviewViewport } from '../lib/previewQuality'

interface ColorWalkPreviewProps {
  /** 已解码的照片元素 */
  source: CanvasImageSource | null
  settings: ColorWalkSettings
  crop: NormRect
  mediaWidth: number
  mediaHeight: number
  /** 显式指定渲染长边（像素）；缺省按展示尺寸 × DPR 估算（不低于 1200） */
  maxEdge?: number
  className?: string
}

/** ColorWalk 实时预览：与导出共用 drawColorWalk，设置/裁剪变化时重绘 */
export function ColorWalkPreview({
  source,
  settings,
  crop,
  mediaWidth,
  mediaHeight,
  maxEdge,
  className,
}: ColorWalkPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewport = usePreviewViewport()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const cropRect = normToPixels(crop, mediaWidth, mediaHeight)
    const renderEdge =
      maxEdge ?? colorWalkPreviewMaxEdge(viewport, colorWalkAspect(cropRect, settings.split))
    // 画幅随裁剪比例与分割比例变化：预览长边封顶（大屏/高 DPR 档按展示尺寸提升），宽高比与导出一致
    const { w, h } = colorWalkPreviewSize(renderEdge, cropRect, settings.split)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    if (!source) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingQuality = 'high'
    drawColorWalk(ctx, source, { ...settings, crop: cropRect }, w, h)
  }, [source, settings, crop, mediaWidth, mediaHeight, maxEdge, viewport])

  return <canvas ref={canvasRef} className={className} />
}