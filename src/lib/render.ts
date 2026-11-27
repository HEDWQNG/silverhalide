import type { FilmTemplate, Rect } from '../templates/types'
import {
  cappedScale,
  holeRects,
  imageRect,
  outputSize,
  perfArcRadius,
  perfSoftParams,
  squareLayout,
} from '../templates/geometry'

/** 创建离屏画布（无 2D 上下文的环境返回 null） */
function createCanvas(w: number, h: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  return canvas.getContext('2d') ? canvas : null
}

/**
 * KS-1866 齿孔路径（调用方负责 beginPath）：
 * 长边两侧平直，短边两端为外凸圆弧，弧高 arcRise。
 * horizontal=false：竖直孔，上下边为弧；horizontal=true：横向孔，左右边为弧。
 * 圆弧经过短边两端点与边中点，不是四角圆角矩形。
 */
function perfHolePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arcRise: number,
  horizontal = false,
): void {
  const short = horizontal ? h : w
  const a = Math.min(arcRise, (horizontal ? w : h) / 2)
  if (a <= 0.01) {
    ctx.rect(x, y, w, h)
    return
  }
  const half = short / 2
  const R = perfArcRadius(short, a)
  if (horizontal) {
    const cy = y + h / 2
    // 右弧圆心在右边左侧 R 处，端点相对圆心的角度
    const angT = Math.atan2(-half, R - a)
    const angB = Math.atan2(half, R - a)
    ctx.moveTo(x + a, y)
    ctx.lineTo(x + w - a, y) // 上侧直边
    ctx.arc(x + w - R, cy, R, angT, angB) // 右弧：上 → 下，经过右顶点
    ctx.lineTo(x + a, y + h) // 下侧直边
    ctx.arc(x + R, cy, R, Math.PI - angB, Math.PI - angT) // 左弧：下 → 上，经过左顶点
    ctx.closePath()
    return
  }
  const cx = x + w / 2
  // 上弧圆心在顶边下方 R 处，端点相对圆心的角度
  const angR = Math.atan2(a - R, half)
  const angL = Math.atan2(a - R, -half)
  ctx.moveTo(x, y + a)
  ctx.arc(cx, y + R, R, angL, angR) // 上弧：左 → 右，经过顶点
  ctx.lineTo(x + w, y + h - a) // 右侧直边
  ctx.arc(cx, y + h - R, R, -angR, Math.PI + angR) // 下弧：右 → 左，经过底点
  ctx.closePath() // 左侧直边
}

/**
 * 构建一张「高斯柔边白孔」sprite，全部齿孔复用（holeRects 保证孔几何全同）。
 *
 * 阴影离屏技巧：canvas 阴影是 σ=shadowBlur/2 的真高斯模糊，全浏览器支持
 * （含旧 iOS Safari，ctx.filter 则不可用）。把孔形本体移到画布左侧外、
 * 阴影精确落在 tile 内，得到孔内纯白、孔缘高斯渐变的单一轮廓——
 * 柔边本身即抗锯齿，无需超采样；σ 随孔宽线性缩放（极小尺寸受 σ 下限保护，预览略偏软）。
 * 不用独立外光层（宽白晕会形成「贴纸感」），也不用缩小再放大（锯齿根源）。
 */
function buildPerfSprite(
  template: FilmTemplate,
  pw: number,
  ph: number,
  arcRise: number,
  horizontal: boolean,
): { tile: HTMLCanvasElement; pad: number } | null {
  const { blur, pad } = perfSoftParams(Math.min(pw, ph))
  const tw = Math.ceil(pw) + pad * 2
  const th = Math.ceil(ph) + pad * 2
  const tile = createCanvas(tw, th)
  const tctx = tile?.getContext('2d')
  if (!tile || !tctx) return null
  const off = tw + pad // 本体整体移到画布左侧外，阴影恰好落在 (pad, pad)
  tctx.shadowColor = template.holeFill
  tctx.shadowBlur = blur // 规范：σ = shadowBlur / 2
  tctx.shadowOffsetX = off
  tctx.shadowOffsetY = 0
  tctx.fillStyle = template.holeFill
  tctx.beginPath()
  perfHolePath(tctx, pad - off, pad, pw, ph, arcRise, horizontal)
  tctx.fill()
  return { tile, pad }
}

/** 绘制全部齿孔：建一次 sprite，逐孔 1:1 合成（分数坐标只做亚像素平移，无锯齿） */
function drawPerforations(
  ctx: CanvasRenderingContext2D,
  template: FilmTemplate,
  w: number,
  h: number,
): void {
  if (!template.perf) return // 方形模板无齿孔
  const rects = holeRects(template, w, h)
  if (!rects.length) return
  const s = w / template.frame.w
  const sprite = buildPerfSprite(
    template,
    template.perf.w * s,
    template.perf.h * s,
    template.perf.arcRise * s,
    template.orientation === 'portrait',
  )
  if (!sprite) return
  const { tile, pad } = sprite
  for (const r of rects) {
    ctx.drawImage(tile, 0, 0, tile.width, tile.height, r.x - pad, r.y - pad, tile.width, tile.height)
  }
}

export interface RenderOptions {
  /** 输出缩放比例（0..1，相对裁剪区分辨率，不放大） */
  scale: number
}

/** 成像区四角圆角半径（mm）：胶片片门扫描观感，参考 ex2/ex3 四角小圆弧（各扫描约 0.15–1.4mm，取中值） */
export const IMAGE_CORNER_MM = 0.5

/** 圆角矩形路径（arcTo 四角，调用方负责 beginPath）；半径钳制到短边一半防自交 */
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/**
 * 渲染带边框成品。
 * 全齿孔模板：白底 → 铺满成像区（含齿孔区）→ 高斯柔边白色齿孔；
 * 黑边模板：黑色片基 → 居中标准比例成像（四角圆角）→ 黑带内外裁齿孔，无边字。
 * 方形模板：白底 → 黑线矩形（边框一）→ 成像 contain 居中，直角无圆角、无齿孔无边字。
 * crop 为源图像素坐标；输出尺寸由整框比例与 scale 决定（方形恒 1:1）。
 */
export function renderFramed(
  source: CanvasImageSource,
  crop: Rect,
  template: FilmTemplate,
  opts: RenderOptions,
): HTMLCanvasElement {
  const { w, h } = outputSize(template, crop.width, opts.scale, crop.height)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')

  ctx.imageSmoothingQuality = 'high'
  if (template.square) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    const { photo, line } = squareLayout(template, w, crop.width / crop.height)
    if (line) {
      ctx.fillStyle = '#000'
      ctx.fillRect(line.x, line.y, line.width, line.height)
    }
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, photo.x, photo.y, photo.width, photo.height)
  } else if (template.imageArea) {
    ctx.fillStyle = template.baseFill ?? '#000'
    ctx.fillRect(0, 0, w, h)
    const r = imageRect(template, w, h)
    // 成像区四角小圆角（片门扫描观感）：圆角裁剪只作用于成像，齿孔在裁剪外绘制
    ctx.save()
    ctx.beginPath()
    roundedRectPath(ctx, r.x, r.y, r.width, r.height, IMAGE_CORNER_MM * (w / template.frame.w))
    ctx.clip()
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, r.x, r.y, r.width, r.height)
    ctx.restore()
    // 外裁齿孔：负坐标 drawImage 由画布自然裁切，仅露内侧段
    drawPerforations(ctx, template, w, h)
  } else {
    ctx.fillStyle = template.holeFill
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h)
    drawPerforations(ctx, template, w, h)
  }
  return canvas
}

/**
 * 预览渲染：整框长边封顶到 maxEdge（不放大）。内联/全屏预览与入口页示例共用。
 * 按整框长边（而非裁剪区长边）封顶：黑边画布长边 = 成像长边 × 整框/成像比，
 * 只除裁剪区长边会让画布突破上限；纵向模板同理，由 cappedScale 统一反解。
 */
export function renderPreview(
  source: CanvasImageSource,
  crop: Rect,
  template: FilmTemplate,
  maxEdge: number,
): HTMLCanvasElement {
  return renderFramed(source, crop, template, { scale: cappedScale(template, crop.width, maxEdge, crop.height) })
}

/** JPG 默认编码质量：0.90 视觉近无损，同时明显小于 0.95（像素尺寸不变，只压缩数据量） */
export const DEFAULT_JPEG_QUALITY = 0.9
/** 画质下限：低于 0.5 压缩痕迹明显，UI 也以此为下限 */
export const MIN_JPEG_QUALITY = 0.5

/** 质量钳制到 [0.5, 1]；非法值回落默认 */
export function clampJpegQuality(quality: number): number {
  if (!Number.isFinite(quality)) return DEFAULT_JPEG_QUALITY
  return Math.min(1, Math.max(MIN_JPEG_QUALITY, quality))
}

/** canvas → Blob（JPG 白底 / PNG 无损）；quality 只作用于 JPG，不影响输出像素数 */
export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: 'jpeg' | 'png',
  quality: number = DEFAULT_JPEG_QUALITY,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('图片编码失败'))),
      `image/${format}`,
      format === 'jpeg' ? clampJpegQuality(quality) : undefined,
    )
  })
}
