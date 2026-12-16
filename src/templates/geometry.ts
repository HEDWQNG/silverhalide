import type {
  CameraBlurType,
  CameraScreenMode,
  CameraSettings,
  FilmTemplate,
  Orientation,
  OrientationMode,
  PerfSpec,
  PerfStyleId,
  Rect,
  SquareSpec,
  StyleSettings,
} from './types'
import { CAMERA_BLUR_MAX, cameraParamSegments, getCameraModel } from './cameras'
import { PERF_SOFTNESS_DEFAULT, PERF_STYLES, PERF_STYLE_PITCH } from './presets'

/** 模板整框导出比例（宽/高） */
export function templateRatio(t: FilmTemplate): number {
  return t.frame.w / t.frame.h
}

/**
 * 裁剪比例（宽/高）：黑边模板取成像区比例，全齿孔模板回退整框比例。
 * 方形与相机相框模板按朝向取源图比例的 max/min（横向 ≥1、纵向 ≤1，不旋转像素），
 * 缺源图尺寸时回退 1（正方形）。
 */
export function cropRatio(t: FilmTemplate, srcW?: number, srcH?: number): number {
  if (t.square || t.camera) {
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
 * 胶片模板沿用 ratioLabel（成像区/整框比例）；方形与相机相框模板按源图长短边约分
 * （横向 = 长:短、纵向 = 短:长），缺源图尺寸时回退 1:1。
 */
export function cropRatioLabel(t: FilmTemplate, srcW?: number, srcH?: number): string {
  if (!t.square && !t.camera) return ratioLabel(t)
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
 * 相机相框：区块 = 裁剪区像素，保留原图时沿分栏轴并排放两块（见 cameraOutputSize）。
 */
export function outputSize(
  t: FilmTemplate,
  cropW: number,
  scale: number,
  cropH?: number,
): { w: number; h: number } {
  if (t.camera) {
    const panelW = Math.max(1, Math.round(cropW * scale))
    const panelH = Math.max(1, Math.round((cropH ?? cropW) * scale))
    return cameraOutputSize(t.camera.showOriginal, t.orientation, panelW, panelH)
  }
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
 * 相机相框：整图长边 = 区块沿分栏轴的长度 ×（保留原图时 2）与区块跨栏边二者取大，
 * 沿分栏轴以 floor(maxEdge / 区块数) 封顶，保证取整后仍不超限。
 */
export function cappedScale(t: FilmTemplate, cropW: number, maxEdge: number, cropH?: number): number {
  if (t.camera) {
    const portrait = t.orientation === 'portrait'
    const along = portrait ? cropW : (cropH ?? cropW)
    const cross = portrait ? (cropH ?? cropW) : cropW
    const panels = t.camera.showOriginal ? 2 : 1
    const s = cross >= along * panels ? maxEdge / cross : Math.floor(maxEdge / panels) / along
    return Math.min(1, s)
  }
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

/** 每图齿孔覆盖值：柔化度与齿孔样式 */
export interface PerfMaterialSettings {
  softness?: number
  style?: PerfStyleId
}

/** 柔化度有变化时随样式一并写入的覆盖值 */
type SoftnessPatch = { softness: number } | {}

/** 重新物化任一齿孔样式前的 perf 副本：去掉圆角孔字段（shape / radius），孔宽高由调用方按样式规格重写 */
function basePerf(perf: PerfSpec): PerfSpec {
  const next = { ...perf }
  delete next.shape
  delete next.radius
  return next
}

/**
 * 把每图齿孔设置物化进 perf 规格（含齿孔的胶片模板生效；方形模板恒等返回）。
 * 有效样式 = settings.style ?? 模板默认样式（perf.style，缺省 1）。
 * - 默认样式1 的模板选样式1（或不传设置）：与原来完全相同的路径——只在柔化度有变化时改写 softness，
 *   不动孔形/孔色，否则恒等返回原对象。
 * - 样式2（含默认样式2 的模板不传设置，如 135 黑边 / XPan 黑边）：孔宽高 / 圆角 / 孔形 / 孔色按 PERF_STYLES[2] 写入；
 *   宽高与圆角按「该模板孔距 ÷ 4.75」缩放，模板方向为纵向时宽高对调（孔变成横向长条，排在左右两侧）；
 *   孔距/边距/孔数/外裁不变。
 * - 默认样式2 的模板显式选样式1：还原 PERF_STYLES[1] 几何——去掉 shape/radius，宽高按同一比例缩放（纵向对调），
 *   走原 KS-1866 弧边路径。
 * 物化结果都写回 style，UI 可直接从模板读取当前有效样式；柔化度有变化时两条物化路径都会一并写入。
 */
export function withPerfSettings(
  t: FilmTemplate,
  settings?: PerfMaterialSettings,
): FilmTemplate {
  if (!t.perf) return t
  // 运行时非法样式按样式1处理（与旧实现「非2即1」的容错一致）
  const requestedStyle = settings?.style ?? t.perf.style ?? 1
  const style: PerfStyleId = requestedStyle === 2 ? 2 : 1
  const softness = settings?.softness
  const softnessChanged = softness !== undefined && softness !== (t.perf.softness ?? PERF_SOFTNESS_DEFAULT)
  const softnessPatch: SoftnessPatch = softnessChanged ? { softness } : {}
  if (style === 1 && (t.perf.style ?? 1) === 1) {
    return softnessChanged ? { ...t, perf: { ...t.perf, ...softnessPatch } } : t
  }
  const spec = PERF_STYLES[style]
  const base = basePerf(t.perf)
  const k = base.pitch / PERF_STYLE_PITCH
  const swap = t.orientation === 'portrait'
  const perf: PerfSpec = {
    ...base,
    ...softnessPatch,
    style,
    w: (swap ? spec.h : spec.w) * k,
    h: (swap ? spec.w : spec.h) * k,
    ...(spec.radius !== undefined ? { shape: 'rounded' as const, radius: spec.radius * k } : {}),
  }
  return { ...t, perf, holeFill: spec.fill }
}

/**
 * 把每图风格化覆盖值物化进模板（仅含齿孔的胶片模板生效）。
 * 模板无齿孔、未给设置或所有实际生效的开关全关时恒等返回；边缘仿真只在有成像区的黑边类模板生效
 * （全孔模板即使带着 edgeSimulation=true 也不生效）。seed 由调用方按图片 id 派生。
 */
export function withStyleSettings(
  t: FilmTemplate,
  settings?: StyleSettings,
  seed?: number,
): FilmTemplate {
  if (!t.perf || !settings) return t
  const colorOn = settings.hdf || settings.halation || settings.grain
  const edgeOn = !!settings.edgeSimulation && !!t.imageArea
  if (!colorOn && !edgeOn) return t
  return { ...t, styleSettings: { ...settings }, ...(seed !== undefined ? { styleSeed: seed } : {}) }
}

/** 把每图相机相框设置物化进 camera 规格（仅相机相框模板生效；其他模板/缺省设置恒等返回） */
export function withCameraSettings(t: FilmTemplate, settings?: CameraSettings): FilmTemplate {
  if (!t.camera || !settings) return t
  return { ...t, camera: { ...t.camera, ...settings } }
}

/**
 * 相机相框整图尺寸：区块 = 裁剪区像素，保留原图时沿分栏轴并排放两块——
 * portrait（照片区块竖向）左右并排、landscape（横向）上下堆叠；关闭原图区块时只输出相机区块。
 */
export function cameraOutputSize(
  showOriginal: boolean,
  orientation: Orientation,
  panelW: number,
  panelH: number,
): { w: number; h: number } {
  if (!showOriginal) return { w: panelW, h: panelH }
  return orientation === 'portrait' ? { w: panelW * 2, h: panelH } : { w: panelW, h: panelH * 2 }
}

/* 相机相框版式常量：均以 u = 相机区块短边为单位 */
/**
 * 相机素材盒：沿区块长轴 / 跨栏轴的上限（素材 contain 居中）。
 * 三台机型的素材宽高比不同（1.82 / 1.47 / 1.72），取 0.66 × 0.42 这个盒子后
 * 各自的可见长边落在 0.62–0.66u、对角线 0.75±0.01u，切换机型时观感大小基本一致。
 */
export const CAMERA_BOX_ALONG = 0.66
export const CAMERA_BOX_CROSS = 0.42
/** 相机名 / 拍摄参数行字号（ex5 实测字高 88 / 82 px ÷ 字高占比 0.72） */
export const CAMERA_NAME_SIZE = 0.0295
export const CAMERA_PARAM_SIZE = 0.0275
/** 大写字母与数字的字高占字号比例（基线定位用；两行均无下伸部） */
export const CAMERA_CAP_RATIO = 0.72
/** 相机底边 → 首行字顶 / 上一行基线 → 下一行字顶（ex5 实测 162 / 79 px） */
export const CAMERA_GAP_FIRST = 0.039
export const CAMERA_GAP_LINE = 0.019
/** 屏幕照片在屏幕洞内的内缩（占洞短边比例；ex5 实测上下各留 5.5%，整张照片可见） */
export const CAMERA_SCREEN_INSET = 0.055
/** 模糊 100% 时的强度尺度 = 0.6 × 模糊轴上的区块边长（线性拖影即长度，高斯为直径；默认 50% = 0.3×） */
export const CAMERA_BLUR_FULL = 0.6

/** 相机相框里的一行文字：区块中线上水平居中 */
export interface CameraTextLine {
  /** 居中 x */
  x: number
  /** 基线 y（textBaseline = alphabetic） */
  baseline: number
  /** 字号（px） */
  size: number
}

/** 相机相框布局（画布像素坐标） */
export interface CameraLayout {
  /** 原图区块；关闭「保留原图区块」时为 null */
  original: Rect | null
  /** 相机区块（动态模糊背景 + 相机 + 文字） */
  panel: Rect
  /**
   * 背景模糊：type 为模糊类型；axis 为两个区块的排列方向（线性拖影沿它）；length 为强度尺度（px，<1 视为不模糊）。
   * 线性拖影：length = 拖影长度；高斯：length 为模糊直径（σ = length / 2）。
   */
  blur: { type: CameraBlurType; axis: 'x' | 'y'; length: number }
  /** 相机素材绘制矩形 */
  camera: Rect
  /** 素材是否逆时针旋转 90°（照片区块竖向时，素材顶板朝左） */
  rotated: boolean
  /** 屏幕与素材的关系：hole 照片在素材下层经洞露出，overlay 照片盖在素材上层 */
  screenMode: CameraScreenMode
  /** 屏幕区：hole 为向四周外扩少许的洞（垫在不透明边框下），overlay 为液晶屏矩形本身 */
  screen: Rect
  /** 屏幕里的照片：整张裁剪区 contain 居中 */
  photo: Rect
  /** 相机名行；不显示或文案为空时为 null */
  name: CameraTextLine | null
  /** 拍摄参数行；不显示或四项全空时为 null */
  params: CameraTextLine | null
}

function insetRect(r: Rect, inset: number): Rect {
  return { x: r.x + inset, y: r.y + inset, width: r.width - 2 * inset, height: r.height - 2 * inset }
}

/** 按比例 contain 居中到盒内（不裁切） */
function containRect(box: Rect, aspect: number): Rect {
  const safe = aspect > 0 ? aspect : 1
  const width = box.height * safe >= box.width ? box.width : box.height * safe
  const height = width / safe
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
}

/**
 * 相机相框布局：portrait 左原图右相机（沿宽并排），landscape 上原图下相机（沿高堆叠）；
 * 相机素材 contain 进「长轴 0.66u × 跨栏 0.38u」的盒子并居中于区块中心，文字自相机底边向下顺排，
 * 隐藏的行跳过、后续行上移。输出画布沿分栏轴恒为区块的整数倍（outputSize 保证）。
 * 竖向分栏时素材逆时针旋转 90°：素材像素点 (ax, ay) ↦ (ay, W - ax)，
 * 故屏幕区 (x, y, w, h) ↦ (y, 1 - x - w, h, w)（比例坐标）。
 * 屏幕模式决定照片与素材的叠放顺序（见 CameraScreenMode）：hole 先照片后素材，overlay 先素材后照片。
 */
export function cameraLayout(t: FilmTemplate, w: number, h: number, cropAspect: number): CameraLayout {
  const settings = t.camera
  if (!settings) throw new Error(`非相机相框模板: ${t.id}`)
  const portrait = t.orientation === 'portrait'
  const half = settings.showOriginal

  const original: Rect | null = half
    ? portrait
      ? { x: 0, y: 0, width: w / 2, height: h }
      : { x: 0, y: 0, width: w, height: h / 2 }
    : null
  const panel: Rect = portrait
    ? { x: half ? w / 2 : 0, y: 0, width: half ? w / 2 : w, height: h }
    : { x: 0, y: half ? h / 2 : 0, width: w, height: half ? h / 2 : h }

  // 背景模糊：线性拖影沿两个区块的排列方向（左右分栏水平、上下分栏竖直）
  const blurPct = Number.isFinite(settings.blur)
    ? Math.min(CAMERA_BLUR_MAX, Math.max(0, settings.blur))
    : 0
  const blurAxis = portrait ? 'x' : 'y'
  const blurLength =
    (blurPct / CAMERA_BLUR_MAX) * CAMERA_BLUR_FULL * (portrait ? panel.width : panel.height)

  // 相机素材：长边沿区块长轴、短边沿跨栏轴（素材的高恒沿跨栏轴、宽恒沿区块长轴——
  // 竖向分栏时素材逆时针转 90°），contain 进盒子后居中于区块中心。
  // 版式与 ex5 的竖向构图互为旋转对称：相机占区块短边的比例在两种分栏下一致。
  const model = getCameraModel(settings.cameraId)
  const u = Math.min(panel.width, panel.height)
  const k = Math.min((CAMERA_BOX_CROSS * u) / model.height, (CAMERA_BOX_ALONG * u) / model.width)
  const cameraWidth = (portrait ? model.height : model.width) * k
  const cameraHeight = (portrait ? model.width : model.height) * k
  const camera: Rect = {
    x: panel.x + (panel.width - cameraWidth) / 2,
    y: panel.y + (panel.height - cameraHeight) / 2,
    width: cameraWidth,
    height: cameraHeight,
  }

  const s = model.screen
  const screenMode = model.screenMode ?? 'hole'
  const target: Rect = portrait
    ? {
        x: camera.x + s.y * camera.width,
        y: camera.y + (1 - s.x - s.w) * camera.height,
        width: s.h * camera.width,
        height: s.w * camera.height,
      }
    : {
        x: camera.x + s.x * camera.width,
        y: camera.y + s.y * camera.height,
        width: s.w * camera.width,
        height: s.h * camera.height,
      }
  // hole：黑底与照片向洞外垫出一点（藏在不透明边框下），避免洞缘半透明过渡环处露出背景；
  // overlay：屏幕是不透光的液晶屏，按矩形原样覆盖，不外扩（否则会压到机身边框）
  const screen =
    screenMode === 'hole' ? insetRect(target, -Math.max(1, 0.02 * Math.min(target.width, target.height))) : target
  const photoInset = screenMode === 'hole' ? CAMERA_SCREEN_INSET * Math.min(target.width, target.height) : 0
  const photo = containRect(insetRect(target, photoInset), cropAspect)

  // 文字：自相机底边向下顺排，隐藏或无内容的行跳过
  const centerX = panel.x + panel.width / 2
  let cursor = camera.y + camera.height
  let lines = 0
  const nextLine = (sizeRatio: number): CameraTextLine => {
    const size = Math.max(1, Math.round(sizeRatio * u))
    const gap = lines === 0 ? CAMERA_GAP_FIRST : CAMERA_GAP_LINE
    const line = { x: centerX, baseline: cursor + gap * u + CAMERA_CAP_RATIO * size, size }
    cursor = line.baseline
    lines++
    return line
  }
  const name = settings.showName && settings.name.trim() ? nextLine(CAMERA_NAME_SIZE) : null
  const params = cameraParamSegments(settings).length ? nextLine(CAMERA_PARAM_SIZE) : null

  return {
    original,
    panel,
    blur: { type: settings.blurType, axis: blurAxis, length: blurLength },
    camera,
    rotated: portrait,
    screenMode,
    screen,
    photo,
    name,
    params,
  }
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
