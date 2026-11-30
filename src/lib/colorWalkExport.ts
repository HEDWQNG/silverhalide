import type { NormRect } from './crop'
import { normToPixels } from './crop'
import {
  colorWalkFileName,
  colorWalkOutputSize,
  drawColorWalk,
  type ColorWalkSettings,
} from './colorWalk'
import type { ColorWalkMedia } from './colorWalkMedia'
import { canvasToBlob } from './render'
import { saveOutput, type SaveTarget } from './save'

export interface ColorWalkImageOptions {
  format: 'jpeg' | 'png'
  /** JPG 编码质量 0.5..1（PNG 忽略） */
  quality: number
}

export interface ColorWalkExportResult {
  target: SaveTarget
  name: string
}

/** 创建离屏画布（带 2D 上下文），失败快速抛出 */
function createExportCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/**
 * 导出 Color Walk 图片：按裁剪区原始像素反解输出尺寸（与既有导出「不放大」一致），
 * 再走既有 canvasToBlob + saveOutput 落盘（浏览器下载 / 安卓相册）。
 */
export async function exportColorWalkImage(
  source: CanvasImageSource,
  media: ColorWalkMedia,
  settings: ColorWalkSettings,
  crop: NormRect,
  opts: ColorWalkImageOptions,
): Promise<ColorWalkExportResult> {
  const cropRect = normToPixels(crop, media.width, media.height)
  const { w, h } = colorWalkOutputSize(cropRect, settings.split)
  const { canvas, ctx } = createExportCanvas(w, h)
  drawColorWalk(ctx, source, { ...settings, crop: cropRect }, w, h)
  const blob = await canvasToBlob(canvas, opts.format, opts.quality)
  const name = colorWalkFileName(settings.title, opts.format === 'jpeg' ? 'jpg' : 'png')
  return { target: await saveOutput(blob, name), name }
}