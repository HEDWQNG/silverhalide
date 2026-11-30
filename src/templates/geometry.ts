import type { FilmTemplate, Orientation, OrientationMode, Rect, SquareSpec } from './types'

/** 模板整框导出比例（宽/高） */
export function templateRatio(t: FilmTemplate): number {
  return t.frame.w / t.frame.h
}

/**
 * 裁剪比例（宽/高）：黑边模板取成像区比例，全齿孔模板回退整框比例。
 * 方形模板按朝向取源图比例的 max/min（横向 ≥1、纵向 ≤1，不旋转像素），
 * 缺源图尺寸时回退 1（正方形）。
 */
export function cropRatio(t: FilmTemplate, srcW?: number, srcH?: number): number {
  if (t.square) {
    if (!srcW || !srcH) return 1
    const r = srcW / srcH
    return t.orientation === 'portrait' ? Math.min(r, 1 / r) : Math.max(r, 1 / r)
  }
  return t.imageArea ? t.imageArea.w / t.imageArea.h : templateRatio(t)
}

/** 解析有效方向：auto 按源图长短边识别（正方形归横向），手动模式直接覆盖 */
export function resolveOrientation(mode: OrientationMode, imgW: number, imgH: number): Orientation {
  if (mode !== 'auto') return mode
  return imgH > imgW ? 'portrait' : 'landscape'
}

/** 旋转到目标方向：纵向交换 frame/perf/imageArea 宽高（齿孔改沿左右边竖直排列）；横向恒等返回。方形模板无 perf，只改朝向标记 */
export function orientTemplate(t: FilmTemplate, orientation: Orientation): FilmTemplate {
  if (orientation === 'landscape') return t
  return {
    ...t,
    frame: { w: t.frame.h, h: t.frame.w },
    ...(t.perf ? { perf: { ...t.perf, w: t.perf.h, h: t.perf.w } } : {}),
    ...(t.imageArea ? { imageArea: { w: t.imageArea.h, h: t.imageArea.w } } : {}),
    orientation: 'portrait',
  }
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/**
 * 最简整数比标签（基于裁剪比例，小数感知）：两值×100 取整后约分，
 * 如 36.75:35→3675:3500→21:20、13:7、3:2、65:24。
 * Math.round 消除浮点误差（如 2.79×100=278.999…）。
 */
export function ratioLabel(t: FilmTemplate): string {
  const area = t.imageArea ?? t.frame
  const w = Math.round(area.w * 100)
  const h = Math.round(area.h * 100)
  const g = gcd(w, h)
  return `${w / g}:${h / g}`
}

/**
 * 裁剪面板标题比例标签：与裁剪框实际锁定的比例（cropRatio）一致。
 * 胶片模板沿用 ratioLabel（成像区/整框比例）；方形模板按源图长短边约分
 * （横向 = 长:短、纵向 = 短:长），缺源图尺寸时回退 1:1。
 */
export function cropRatioLabel(t: FilmTemplate, srcW?: number, srcH?: number): string {
  if (!t.square) return ratioLabel(t)
  if (!srcW || !srcH) return '1:1'
  const g = gcd(srcW, srcH)
  const long = Math.max(srcW, srcH) / g
  const short = Math.min(srcW, srcH) / g
  return t.orientation === 'portrait' ? `${short}:${long}` : `${long}:${short}`
}

/** 成像区像素矩形（画布内居中）；全齿孔模板返回整幅画布 */
export function imageRect(t: FilmTemplate, w: number, h: number): Rect {
  if (!t.imageArea) return { x: 0, y: 0, width: w, height: h }
  const s = w / t.frame.w
  const iw = t.imageArea.w * s
  const ih = t.imageArea.h * s
  return { x: (w - iw) / 2, y: (h - ih) / 2, width: iw, height: ih }
}

/**
 * 计算齿孔矩形阵列，所有 mm 参数按 canvasW / frame.w 统一换算为像素。
 * landscape：上下两排、水平居中；portrait：左右两列、竖直居中（孔已旋转为横向长条）。
 * edgeCut>0（外裁样式）：孔排整体外移，外侧 edgeCut 落画布外由绘制自然裁切，
 * 仅露内侧：landscape 露出高度 h-edgeCut，portrait 露出宽度 w-edgeCut（宽高已交换）；
 * 缺省走 edgeMargin 完整孔形排布（旧模板逐像素不变）。
 */
export function holeRects(t: FilmTemplate, canvasW: number, canvasH: number): Rect[] {
  if (!t.perf) return [] // 方形模板无齿孔
  const s = canvasW / t.frame.w
  const pw = t.perf.w * s
  const ph = t.perf.h * s
  const pitch = t.perf.pitch * s
  const margin = t.perf.edgeMargin * s
  const cut = (t.perf.edgeCut ?? 0) * s
  const rects: Rect[] = []
  if (t.orientation === 'portrait') {
    const span = (t.perf.count - 1) * pitch + ph
    const startY = (canvasH - span) / 2
    const cols = cut > 0 ? [-cut, canvasW - pw + cut] : [margin, canvasW - margin - pw]
    for (const x of cols) {
      for (let i = 0; i < t.perf.count; i++) {
        rects.push({ x, y: startY + i * pitch, width: pw, height: ph })
      }
    }
    return rects
  }
  const span = (t.perf.count - 1) * pitch + pw
  const startX = (canvasW - span) / 2
  const rows = cut > 0 ? [-cut, canvasH - ph + cut] : [margin, canvasH - margin - ph]
  for (const y of rows) {
    for (let i = 0; i < t.perf.count; i++) {
      rects.push({ x: startX + i * pitch, y, width: pw, height: ph })
    }
  }
  return rects
}

/**
 * KS-1866 齿孔上下边圆弧半径。
 * 圆弧经过孔宽两端点与边中点，arcRise 为弧高（拱起高度，须大于 0）。
 * 由 (w/2)² + (R - arcRise)² = R² 解出 R。
 */
export function perfArcRadius(holeW: number, arcRise: number): number {
  const half = holeW / 2
  return (half * half + arcRise * arcRise) / (2 * arcRise)
}

/** 方形有效黑线百分比：line=false 时黑线不参与画布换算 */
function squareLinePct(spec: SquareSpec): number {
  return spec.line ? spec.linePct : 0
}

/** 方形成像区占画布边长比例：1 - 2×(窄白边+黑线)%（两端各扣一份） */
function squareContentRatio(spec: SquareSpec): number {
  return 1 - (2 * (spec.marginPct + squareLinePct(spec))) / 100
}

/**
 * 导出尺寸：成像宽 = 裁剪区宽度 × scale（0..1，不放大），无长边封顶。
 * 黑边模板按 像素/mm = 成像宽/imageArea.w 换算整框画布；
 * 全齿孔模板（imageArea 缺省）高度严格按整框比例，与旧行为完全一致。
 * 方形模板恒 1:1：S = round(裁剪区长边×scale / (1-2×(m+L)%))，cropH 缺省回退 cropW。
 */
export function outputSize(
  t: FilmTemplate,
  cropW: number,
  scale: number,
  cropH?: number,
): { w: number; h: number } {
  if (t.square) {
    const long = Math.max(cropW, cropH ?? cropW)
    const content = Math.max(1, Math.round(long * scale))
    const s = Math.max(1, Math.round(content / squareContentRatio(t.square)))
    return { w: s, h: s }
  }
  const contentW = Math.max(1, Math.round(cropW * scale))
  if (!t.imageArea) {
    const h = Math.max(1, Math.round(contentW / templateRatio(t)))
    return { w: contentW, h }
  }
  const s = contentW / t.imageArea.w
  const w = Math.max(1, Math.round(t.frame.w * s))
  const h = Math.max(1, Math.round(t.frame.h * s))
  return { w, h }
}

/**
 * 预览长边封顶缩放：按整框长边（而非裁剪区长边）反解 scale。
 * 黑边画布长边 = 成像宽 × max(frame.w, frame.h) / imageArea.w，只封顶成像长边
 * 会让画布超出上限整框/成像比（135 黑边 ≈5.6%、XPan 黑边 ≈3.1%）；
 * 全齿孔模板成像宽对应 frame.w，公式退化为旧的长边封顶行为。
 * 方形模板按裁剪区长边同式反解：成像长边 = floor(maxEdge × 成像占比)。
 * floor 保证取整后画布长边不超 maxEdge；不放大（scale ≤ 1）。
 */
export function cappedScale(t: FilmTemplate, cropW: number, maxEdge: number, cropH?: number): number {
  if (t.square) {
    const long = Math.max(cropW, cropH ?? cropW)
    const content = Math.floor(maxEdge * squareContentRatio(t.square))
    return Math.min(1, content / long)
  }
  const contentMmW = t.imageArea ? t.imageArea.w : t.frame.w
  const longMm = Math.max(t.frame.w, t.frame.h)
  const contentW = Math.floor((maxEdge * contentMmW) / longMm)
  return Math.min(1, contentW / cropW)
}

/**
 * 方形布局（画布边长 S，裁剪比例 cropAspect）：
 * m/L 取整像素；内窗 = S-2m，成像盒 = 内窗-2L；成像按裁剪比例 contain 居中于成像盒；
 * 黑线矩形 = 成像外扩 L（line=false 或 L<=0 时无黑线，返回 null）。
 */
export function squareLayout(
  t: FilmTemplate,
  S: number,
  cropAspect: number,
): { photo: Rect; line: Rect | null } {
  const spec = t.square
  if (!spec) throw new Error(`非方形模板: ${t.id}`)
  const m = Math.round((spec.marginPct / 100) * S)
  const L = spec.line ? Math.round((spec.linePct / 100) * S) : 0
  const box = S - 2 * m - 2 * L
  const pw = cropAspect >= 1 ? box : box * cropAspect
  const ph = cropAspect >= 1 ? box / cropAspect : box
  const photo: Rect = { x: (S - pw) / 2, y: (S - ph) / 2, width: pw, height: ph }
  const line =
    spec.line && L > 0
      ? { x: photo.x - L, y: photo.y - L, width: pw + 2 * L, height: ph + 2 * L }
      : null
  return { photo, line }
}

/** 把每图滑块覆盖值物化进 square 规格（仅方形模板生效；胶片模板/缺省覆盖值恒等返回） */
export function withSquareSettings(
  t: FilmTemplate,
  settings?: { marginPct: number; linePct: number },
): FilmTemplate {
  if (!t.square || !settings) return t
  return { ...t, square: { ...t.square, marginPct: settings.marginPct, linePct: settings.linePct } }
}

/** 把每图齿孔柔化覆盖值物化进 perf 规格（仅含齿孔的胶片模板生效；方形模板/缺省覆盖值恒等返回） */
export function withPerfSettings(
  t: FilmTemplate,
  settings?: { softness: number },
): FilmTemplate {
  if (!t.perf || !settings) return t
  return { ...t, perf: { ...t.perf, softness: settings.softness } }
}

/** 默认柔化度（50）下孔缘羽化 σ 占孔宽比例（约 2.2%）：呈现自然冲孔羽化过渡，消除生硬数码感 */
export const PERF_SOFT_RATIO = 0.022
/** σ 下限（像素）：极小输出时防止 shadowBlur 趋近 0 退化为硬边阴影 */
export const PERF_SOFT_MIN = 0.5

export interface PerfSoftResult {
  /** 核心切口边缘高斯羽化 σ（px） */
  sigma: number
  /** 核心切口 shadowBlur（= 2σ） */
  blur: number
  /** 扫描背光漫射微光晕 σ（px，softness=0 时为 0） */
  haloSigma: number
  /** 漫射微光晕 shadowBlur（= 2×haloSigma） */
  haloBlur: number
  /** 漫射微光晕不透明度（0..0.28） */
  haloAlpha: number
  /** tile 安全边距，完整容纳 3σ 高斯尾部，保证柔光不被截断 */
  pad: number
}

/**
 * 孔缘光学柔化参数（双层模型：核心物理切口羽化 + 背光漫射微光晕）：
 * - softness 取值 0..100，默认 50（k = softness / 50 = 1）
 * - k=0（最锐利）仅保留极细微抗锯齿过渡；k=1（默认）呈现自然胶片透扫边缘；k=2（柔和）增强背光漫射感
 */
export function perfSoftParams(holeWidthPx: number, softness = 50): PerfSoftResult {
  const clamped = Number.isFinite(softness) ? Math.min(100, Math.max(0, softness)) : 50
  const k = clamped / 50 // 0..2，默认 50 时 k=1
  const minRatio = 0.005
  const edgeRatio = minRatio + (PERF_SOFT_RATIO - minRatio) * k
  const sigma = Math.max(PERF_SOFT_MIN, holeWidthPx * edgeRatio)
  const haloRatio = 0.028 * k
  const haloSigma = k > 0 ? Math.max(PERF_SOFT_MIN, holeWidthPx * haloRatio) : 0
  const haloAlpha = Math.min(0.28, 0.14 * k)
  const maxSigma = Math.max(sigma, haloSigma)
  return {
    sigma,
    blur: sigma * 2,
    haloSigma,
    haloBlur: haloSigma * 2,
    haloAlpha,
    pad: Math.ceil(maxSigma * 3) + 1,
  }
}

/** 按目标比例计算源图居中裁剪区（像素） */
export function computeCenterCrop(srcW: number, srcH: number, ratio: number): Rect {
  let cw: number
  let ch: number
  if (srcW / srcH > ratio) {
    ch = srcH
    cw = srcH * ratio
  } else {
    cw = srcW
    ch = srcW / ratio
  }
  cw = Math.round(cw)
  ch = Math.round(ch)
  return {
    x: Math.round((srcW - cw) / 2),
    y: Math.round((srcH - ch) / 2),
    width: cw,
    height: ch,
  }
}