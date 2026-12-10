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
import { drawCameraFrame, loadCameraImage } from './cameraFrame'

/** 创建离屏画布（无 2D 上下文的环境返回 null） */
function createCanvas(w: number, h: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  return canvas.getContext('2d') ? canvas : null
}

/**
 * KS-1866 齿孔路径（调用方负责 beginPath）：
 * 长边两侧平直，短边两端为外凸圆弧（弧高 arcRise），四角带冲孔模具微圆角过渡（Fillet），
 * 消除直边与浅圆弧硬交产生的数码折角感。
 * horizontal=false：竖直孔，上下边为弧；horizontal=true：横向孔，左右边为弧。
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
  const long = horizontal ? w : h
  const a = Math.min(arcRise, long / 2)
  if (a <= 0.01) {
    ctx.rect(x, y, w, h)
    return
  }
  const half = short / 2
  const R = perfArcRadius(short, a)
  if (horizontal) {
    const cy = y + h / 2
    const angT = Math.atan2(-half, R - a)
    const angB = Math.atan2(half, R - a)
    const d = Math.min(short * 0.085, (w - 2 * a) * 0.25, R * (angB - angT) * 0.18)
    if (d <= 0.05) {
      ctx.moveTo(x + a, y)
      ctx.lineTo(x + w - a, y)
      ctx.arc(x + w - R, cy, R, angT, angB)
      ctx.lineTo(x + a, y + h)
      ctx.arc(x + R, cy, R, Math.PI - angB, Math.PI - angT)
      ctx.closePath()
      return
    }
    const dAng = d / R
    const rT1 = angT + dAng
    const rB1 = angB - dAng
    const lB1 = Math.PI - angB + dAng
    const lT1 = Math.PI - angT - dAng
    const rCx = x + w - R
    const lCx = x + R
    ctx.moveTo(x + a + d, y)
    ctx.lineTo(x + w - a - d, y)
    ctx.quadraticCurveTo(x + w - a, y, rCx + R * Math.cos(rT1), cy + R * Math.sin(rT1))
    ctx.arc(rCx, cy, R, rT1, rB1)
    ctx.quadraticCurveTo(x + w - a, y + h, x + w - a - d, y + h)
    ctx.lineTo(x + a + d, y + h)
    ctx.quadraticCurveTo(x + a, y + h, lCx + R * Math.cos(lB1), cy + R * Math.sin(lB1))
    ctx.arc(lCx, cy, R, lB1, lT1)
    ctx.quadraticCurveTo(x + a, y, x + a + d, y)
    ctx.closePath()
    return
  }
  const cx = x + w / 2
  const angR = Math.atan2(a - R, half)
  const angL = Math.atan2(a - R, -half)
  const d = Math.min(short * 0.085, (h - 2 * a) * 0.25, R * (angR - angL) * 0.18)
  if (d <= 0.05) {
    ctx.moveTo(x, y + a)
    ctx.arc(cx, y + R, R, angL, angR)
    ctx.lineTo(x + w, y + h - a)
    ctx.arc(cx, y + h - R, R, -angR, Math.PI + angR)
    ctx.closePath()
    return
  }
  const dAng = d / R
  const angL1 = angL + dAng
  const angR1 = angR - dAng
  const botR1 = -angR + dAng
  const botL1 = Math.PI + angR - dAng
  const tCy = y + R
  const bCy = y + h - R
  ctx.moveTo(x, y + a + d)
  ctx.quadraticCurveTo(x, y + a, cx + R * Math.cos(angL1), tCy + R * Math.sin(angL1))
  ctx.arc(cx, tCy, R, angL1, angR1)
  ctx.quadraticCurveTo(x + w, y + a, x + w, y + a + d)
  ctx.lineTo(x + w, y + h - a - d)
  ctx.quadraticCurveTo(x + w, y + h - a, cx + R * Math.cos(botR1), bCy + R * Math.sin(botR1))
  ctx.arc(cx, bCy, R, botR1, botL1)
  ctx.quadraticCurveTo(x, y + h - a, x, y + h - a - d)
  ctx.closePath()
}

/**
 * 构建一张「双层光学柔边齿孔」sprite，全部齿孔复用（holeRects 保证孔几何全同）。
 *
 * 阴影离屏技巧：canvas 阴影是 σ=shadowBlur/2 的真高斯模糊，全浏览器支持（含旧 iOS Safari）。
 * 把孔形本体移到画布左侧外、阴影精确落在 tile 内：
 * 1) 底层微漫射光晕（haloAlpha + 较宽 haloBlur）：模拟扫描仪背光在冲孔片基边缘的光学散射；
 * 2) 表层核心切口羽化（不透明 + 适中 blur）：孔内纯白饱满、孔缘平滑过渡，彻底告别刀切硬边。
 */
function buildPerfSprite(
  template: FilmTemplate,
  pw: number,
  ph: number,
  arcRise: number,
  horizontal: boolean,
): { tile: HTMLCanvasElement; pad: number } | null {
  const softness = template.perf?.softness ?? 50
  const { blur, haloBlur, haloAlpha, pad } = perfSoftParams(Math.min(pw, ph), softness)
  const tw = Math.ceil(pw) + pad * 2
  const th = Math.ceil(ph) + pad * 2
  const tile = createCanvas(tw, th)
  const tctx = tile?.getContext('2d')
  if (!tile || !tctx) return null
  const off = tw + pad // 本体整体移到画布左侧外，阴影恰好落在 (pad, pad)
  tctx.fillStyle = template.holeFill
  tctx.shadowColor = template.holeFill
  tctx.shadowOffsetX = off
  tctx.shadowOffsetY = 0

  // 第一层：扫描背光边缘微漫射层（低透明度柔和光晕）
  if (haloAlpha > 0 && haloBlur > 0) {
    tctx.save()
    tctx.globalAlpha = haloAlpha
    tctx.shadowBlur = haloBlur
    tctx.beginPath()
    perfHolePath(tctx, pad - off, pad, pw, ph, arcRise, horizontal)
    tctx.fill()
    tctx.restore()
  }

  // 第二层：物理切口主体羽化层（孔心不透明纯白，边缘自然柔化）
  tctx.shadowBlur = blur
  tctx.beginPath()
  perfHolePath(tctx, pad - off, pad, pw, ph, arcRise, horizontal)
  tctx.fill()
  return { tile, pad }
}

/**
 * 按孔矩形列表绘制柔边齿孔：建一次 sprite（同一模板的孔几何全同），逐孔 1:1 合成
 * （分数坐标只做亚像素平移，无锯齿）。pxPerMm 为「像素 / 毫米」，决定 sprite 里孔的像素尺寸。
 * 齿孔观感的唯一出口：既有模板经 drawPerforations 调用，胶片条（lib/filmStrip）按窗口孔位直接调用。
 */
export function drawPerforationRects(
  ctx: CanvasRenderingContext2D,
  template: FilmTemplate,
  rects: ReadonlyArray<Rect>,
  pxPerMm: number,
): void {
  if (!template.perf || !rects.length) return
  const sprite = buildPerfSprite(
    template,
    template.perf.w * pxPerMm,
    template.perf.h * pxPerMm,
    template.perf.arcRise * pxPerMm,
    template.orientation === 'portrait',
  )
  if (!sprite) return
  const { tile, pad } = sprite
  for (const r of rects) {
    ctx.drawImage(tile, 0, 0, tile.width, tile.height, r.x - pad, r.y - pad, tile.width, tile.height)
  }
}

/** 绘制整框画布的全部齿孔：按 holeRects 居中排布的孔位调 drawPerforationRects（旧模板行为不变） */
function drawPerforations(
  ctx: CanvasRenderingContext2D,
  template: FilmTemplate,
  w: number,
  h: number,
): void {
  if (!template.perf) return // 方形模板无齿孔
  const rects = holeRects(template, w, h)
  if (!rects.length) return
  drawPerforationRects(ctx, template, rects, w / template.frame.w)
}

export interface RenderOptions {
  /** 输出缩放比例（0..1，相对裁剪区分辨率，不放大） */
  scale: number
  /** 相机素材（相机相框模板必填；由 loadRenderAssets 预载后传入，缺失则渲染报错） */
  cameraImage?: CanvasImageSource
}

/** 成像区四角圆角半径（mm）：胶片片门扫描观感，参考 ex2/ex3 四角小圆弧（各扫描约 0.15–1.4mm，取中值） */
export const IMAGE_CORNER_MM = 0.5

/** 圆角矩形路径（arcTo 四角，调用方负责 beginPath）；半径钳制到短边一半防自交。胶片条画幅裁剪同样复用 */
export function roundedRectPath(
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
 * 相机相框模板：原图区块 + 相机区块（动态模糊背景 → 压暗 → 屏幕嵌图 → 相机素材 → 两行文字），
 *   见 drawCameraFrame；素材缺失直接抛错，不会落到其他分支。
 * 全齿孔模板：白底 → 铺满成像区（含齿孔区）→ 高斯柔边白色齿孔；
 * 黑边模板：黑色片基 → 居中标准比例成像（四角圆角）→ 黑带内外裁齿孔，无边字。
 * 方形模板：白底 → 黑线矩形（边框一）→ 成像 contain 居中，直角无圆角、无齿孔无边字。
 * crop 为源图像素坐标；输出尺寸由整框比例与 scale 决定（方形恒 1:1，相机相框按分栏数翻倍）。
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
  if (template.camera) {
    if (!opts.cameraImage) throw new Error('相机素材未加载，无法渲染相机相框')
    drawCameraFrame(ctx, w, h, source, crop, template, opts.cameraImage)
  } else if (template.square) {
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
 * cameraImage 为相机相框素材（经 loadRenderAssets 预载），其他模板忽略。
 */
export function renderPreview(
  source: CanvasImageSource,
  crop: Rect,
  template: FilmTemplate,
  maxEdge: number,
  cameraImage?: CanvasImageSource,
): HTMLCanvasElement {
  return renderFramed(source, crop, template, {
    scale: cappedScale(template, crop.width, maxEdge, crop.height),
    cameraImage,
  })
}

/**
 * 预载渲染所需素材：相机相框模板返回 { cameraImage }（加载失败 reject 中文错误），
 * 其他模板无素材返回 {}。渲染前 await 本函数，素材缓存按机型去重。
 */
export async function loadRenderAssets(template: FilmTemplate): Promise<Pick<RenderOptions, 'cameraImage'>> {
  if (!template.camera) return {}
  return { cameraImage: await loadCameraImage(template.camera.cameraId) }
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
