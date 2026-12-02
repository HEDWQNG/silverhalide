/**
 * 图片管线：解码（createImageBitmap → <img> 回退）、降采样、缩略图、暗边检测、持久化副本。
 * 浏览器 API（createImageBitmap / 画布 / URL）经 ImagePipelineDeps 注入或在测试里 stubGlobal。
 */

import type { PreparedPhoto } from '../../store/lighttable'
import { isImageFile, loadImage } from '../image'
import { canvasToBlob } from '../render'
import { BORDER_SAMPLE_MAX, detectDarkBorder } from './detect'
import type { TextureSource } from './rendererApi'

/** 托盘缩略图最长边 */
export const THUMB_LONG_SIDE = 240
export const THUMB_JPEG_QUALITY = 0.86
export const STORE_JPEG_QUALITY = 0.92
/** 原文件不超过此大小时持久化副本直接用原文件 */
export const STORE_ORIGINAL_MAX_BYTES = 12_000_000
/** 纹理总像素上限 */
export const TEXTURE_MAX_PIXELS = 8_000_000

export interface ImagePipelineDeps {
  /** Math.min(4096, renderer.maxTextureSize) */
  maxTextureSize: number
  /** 缺省用全局 createImageBitmap */
  createImageBitmap?: (file: Blob, options?: ImageBitmapOptions) => Promise<ImageBitmap>
  /** 缺省 document.createElement('canvas')；测试注入记录型画布 */
  makeCanvas?: () => HTMLCanvasElement
}

/** 解码后尚未降采样的位图与原始像素尺寸（已应用 EXIF 方向） */
interface Decoded {
  source: TextureSource
  pxWidth: number
  pxHeight: number
}

/** 最长边 ≤ maxTextureSize 且总像素 ≤ 8,000,000 的目标尺寸（保持宽高比、取整、至少 1 px）；不需要缩小时返回 null */
export function textureFit(pxWidth: number, pxHeight: number, maxTextureSize: number): { width: number; height: number } | null {
  if (!(pxWidth > 0) || !(pxHeight > 0) || !Number.isFinite(pxWidth) || !Number.isFinite(pxHeight)) return null
  const s = Math.min(1, maxTextureSize / Math.max(pxWidth, pxHeight), Math.sqrt(TEXTURE_MAX_PIXELS / (pxWidth * pxHeight)))
  if (s >= 1) return null
  let width = Math.max(1, Math.round(pxWidth * s))
  let height = Math.max(1, Math.round(pxHeight * s))
  // 四舍五入可能让总像素略微越过硬上限（如 3000×2667）：先按宽度钳高度，再用钳后的高度回钳宽度
  if (width * height > TEXTURE_MAX_PIXELS) {
    height = Math.max(1, Math.min(height, Math.floor(TEXTURE_MAX_PIXELS / width)))
    width = Math.max(1, Math.min(width, Math.floor(TEXTURE_MAX_PIXELS / height)))
  }
  return { width, height }
}

/** 解码位图 → 最长边 ≤ maxLong 的画布（不放大） */
function drawScaled(source: TextureSource, maxLong: number, deps: ImagePipelineDeps): HTMLCanvasElement {
  const size = sizeOf(source)
  const s = Math.min(1, maxLong / Math.max(size.width, size.height))
  const canvas = newCanvas(deps, Math.max(1, Math.round(size.width * s)), Math.max(1, Math.round(size.height * s)))
  const ctx = ctx2d(canvas)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

function sizeOf(source: TextureSource): { width: number; height: number } {
  if ('naturalWidth' in source) return { width: source.naturalWidth, height: source.naturalHeight }
  return { width: source.width, height: source.height }
}

function newCanvas(deps: ImagePipelineDeps, width: number, height: number): HTMLCanvasElement {
  const canvas = deps.makeCanvas ? deps.makeCanvas() : document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  return ctx
}

/** 解码：createImageBitmap（应用 EXIF 方向、高质量缩放）→ 失败回退 <img>（用完 revoke）；再失败返回 null */
async function decodeBitmap(file: Blob, deps: ImagePipelineDeps): Promise<Decoded | null> {
  const create = deps.createImageBitmap ?? globalThis.createImageBitmap
  if (typeof create === 'function') {
    try {
      const bitmap = await create(file, { imageOrientation: 'from-image', resizeQuality: 'high' })
      return { source: bitmap, pxWidth: bitmap.width, pxHeight: bitmap.height }
    } catch {
      // 位图解码失败（如不支持的格式）：走下面的 <img> 回退，两路都失败才算无法解码
    }
  }
  let url: string
  try {
    url = URL.createObjectURL(file)
  } catch {
    return null
  }
  try {
    const img = await loadImage(url)
    return { source: img, pxWidth: img.naturalWidth, pxHeight: img.naturalHeight }
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 按 textureFit 降采样到画布并关闭原位图；不需要时 source 就是位图本身（调用方用完负责 close） */
function fitToTexture(decoded: Decoded, deps: ImagePipelineDeps): { source: TextureSource; canvas: HTMLCanvasElement | null } {
  const fit = textureFit(decoded.pxWidth, decoded.pxHeight, deps.maxTextureSize)
  if (!fit) return { source: decoded.source, canvas: null }
  let canvas: HTMLCanvasElement
  try {
    canvas = newCanvas(deps, fit.width, fit.height)
    const ctx = ctx2d(canvas)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(decoded.source, 0, 0, fit.width, fit.height)
  } catch (e) {
    // 画布 / 上下文不可用：先释放整张解码位图再向上抛，不让它以「还没赋值给 source」的方式漏掉
    releaseTextureSource(decoded.source)
    throw e
  }
  releaseTextureSource(decoded.source)
  return { source: canvas, canvas }
}

/** 恢复持久化照片 / 上台前按需解码：只做解码与降采样；无法解码返回 null */
export async function decodeForTexture(
  file: Blob,
  deps: ImagePipelineDeps,
): Promise<{ source: TextureSource; pxWidth: number; pxHeight: number } | null> {
  const decoded = await decodeBitmap(file, deps)
  if (!decoded) return null
  const fitted = fitToTexture(decoded, deps)
  return { source: fitted.source, pxWidth: decoded.pxWidth, pxHeight: decoded.pxHeight }
}

/** 从已解码的图生成托盘缩略图 URL（最长边 240 px、JPEG 0.86、objectURL，失败回退 dataURL） */
export async function makeThumbUrl(source: TextureSource, deps: ImagePipelineDeps): Promise<string> {
  const canvas = drawScaled(source, THUMB_LONG_SIDE, deps)
  try {
    const blob = await canvasToBlob(canvas, 'jpeg', THUMB_JPEG_QUALITY)
    return URL.createObjectURL(blob)
  } catch (e) {
    console.warn('观片台：缩略图编码失败，回退 dataURL', e)
  }
  return canvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY)
}

/** 释放解码位图：只有 ImageBitmap 有 close()，canvas / HTMLImageElement 什么都不做（上传纹理后调用） */
export function releaseTextureSource(source: TextureSource): void {
  if ('close' in source && typeof source.close === 'function') source.close()
}

/** 暗边检测：最长边 ≤ 192 px 的画布取像素 */
function detectBorder(source: TextureSource, deps: ImagePipelineDeps): boolean {
  const canvas = drawScaled(source, BORDER_SAMPLE_MAX, deps)
  return detectDarkBorder(ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height))
}

/** 持久化副本：不需要降采样且原文件 ≤ 12 MB → 原文件；否则用降采样画布（或原尺寸画布）重编码 JPEG 0.92 */
async function makeStoreCopy(file: File, canvas: HTMLCanvasElement | null, source: TextureSource, deps: ImagePipelineDeps): Promise<Blob> {
  if (!canvas && file.size <= STORE_ORIGINAL_MAX_BYTES) return file
  // Infinity = 不缩小：按原尺寸画（此时图 ≤ 8 MP）
  return canvasToBlob(canvas ?? drawScaled(source, Number.POSITIVE_INFINITY, deps), 'jpeg', STORE_JPEG_QUALITY)
}

/**
 * 导入：一步完成解码、降采样、缩略图、暗边检测与持久化副本；无法解码返回 null。
 * 其它步骤抛错不吞：向上抛带文件名的 Error（「无法解码 xxx.jpg」），由调用方决定提示。
 */
export async function preparePhoto(file: File, deps: ImagePipelineDeps): Promise<PreparedPhoto | null> {
  if (!isImageFile(file)) return null
  const decoded = await decodeBitmap(file, deps)
  if (!decoded) return null
  let source: TextureSource | null = null
  let thumbUrl: string | null = null
  try {
    const fitted = fitToTexture(decoded, deps)
    const textureSource = fitted.source
    source = textureSource
    thumbUrl = await makeThumbUrl(textureSource, deps)
    const border = detectBorder(textureSource, deps)
    const copy = await makeStoreCopy(file, fitted.canvas, textureSource, deps)
    return {
      item: {
        name: file.name.replace(/\.[^.]+$/, ''),
        file: copy,
        thumbUrl,
        pxWidth: decoded.pxWidth,
        pxHeight: decoded.pxHeight,
        border,
        format: null,
        kinds: null,
        free: false,
        scale: 1,
        rotation: 0,
        onTable: false,
        x: 0,
        y: 0,
      },
      source: textureSource,
      // 调用方不接管位图时（照片进托盘）由 store 调用，释放这张解码位图
      release: () => releaseTextureSource(textureSource),
    }
  } catch (e) {
    // 失败时不让解码位图与已生成的缩略图 objectURL 泄漏
    if (source) releaseTextureSource(source)
    if (thumbUrl) URL.revokeObjectURL(thumbUrl)
    throw new Error(`无法解码 ${file.name}（${e instanceof Error ? e.message : String(e)}）`)
  }
}
