import type { FilmTemplate, PerfStyleId, Rect, StyleSettings } from '../templates/types'
import { computeCoverSourceRect, DEFAULT_TRANSFORM, type CellTransform } from './collage'
import { IMAGE_CORNER_MM, drawPerforationRects, roundedRectPath } from './render'
import { drawFrameEdgeMask, frameBleedRectMm } from './frameEdge'
import { withPerfSettings } from '../templates/geometry'
import { FILM_135_STRIP } from '../templates/presets'
import {
  applyStylePixels,
  applyStylePixelsAsync,
  isStyleActive,
  styleSeedFromId,
  type StyleAsyncOptions,
} from './filmStyle'

/**
 * 135胶片条的几何与渲染：窗口布局、孔位、像素换算、导出密度与降档、画窗口。
 *
 * 统一坐标（mm）：第 1 张画幅左缘记为 0，第 i 张画幅占 [帧距×i, 帧距×i + 画幅宽)，片宽恒 35。
 * 「拼接长图」「截取图」「长图预览的每一格」都是胶片条上的一段窗口（StripWindow），
 * 齿孔是按相位锚定的全局等距网格，任意窗口只取落在窗口内的孔，窗口边缘切到的孔由画布自然截断。
 * 几何常量全部从模板对象读出（stripGeometry），别处不再抄数字。
 */

/** 胶片条最少张数：不足时不能进入编辑页、不能导出 */
export const MIN_STRIP_PHOTOS = 3

/** 两侧保留宽度（占画幅宽度的百分比）：0–50、步长 1 */
export const STRIP_RETAIN_MIN = 0
export const STRIP_RETAIN_MAX = 50
/** 默认 14%（约 5mm） */
export const STRIP_RETAIN_DEFAULT = 14

/** 胶片条导出长边上限：只用于本模板的导出，拼图仍用 MAX_COLLAGE_CANVAS_EDGE（8192） */
export const MAX_STRIP_EXPORT_EDGE = 16384
/** 导出最多尝试次数：失败则长边上限减半重来（16384 → 8192 → 4096） */
export const STRIP_EXPORT_ATTEMPTS = 3

/**
 * 拼接长图首尾的黑色间隔条宽度（mm）：第一张画幅左缘之前、最后一张画幅右缘之后各留这么宽的纯黑片基，
 * 与画幅之间的黑缝等宽，首尾两张外侧看起来也有一道间隔。只影响拼接长图及其预览，截取图不变。
 * 齿孔网格相位锚定，这段黑边里落不进任何齿孔，保持纯黑。
 */
export const STRIP_END_PAD_MM = 2

/** 胶片条编辑页设置 */
export interface StripSettings {
  /** 两侧保留宽度：相邻图露出的宽度，占画幅宽度的百分比（0..50） */
  retainPct: number
  /** 首尾相连：首图左侧为尾图、尾图右侧为首图；只影响截取图，不影响拼接长图 */
  loop: boolean
  /** 齿孔样式（整条一个）：1 = 现有孔形，2 = 圆角竖长孔；孔色与样式1一致 */
  perfStyle: PerfStyleId
}

export const DEFAULT_STRIP_SETTINGS: StripSettings = {
  retainPct: STRIP_RETAIN_DEFAULT,
  // 首尾相连默认打开：首张的左邻居是尾张、尾张的右邻居是首张（只影响截取图）
  loop: true,
  perfStyle: 1,
}

/** 有效片条模板：把整条设置的齿孔样式物化进模板；样式1 恒等返回 FILM_135_STRIP */
export function effectiveStripTemplate(settings: Pick<StripSettings, 'perfStyle'> | undefined): FilmTemplate {
  return withPerfSettings(FILM_135_STRIP, settings ? { style: settings.perfStyle } : undefined)
}

/** 片条图片的视图：horizontal 横视图（现状），vertical 竖视图（顺时针转 90° 躺着放进 3:2 画幅） */
export type StripView = 'horizontal' | 'vertical'

/** 入库默认视图：显示尺寸高大于宽 = 竖视图；横图与正方形归横视图 */
export function defaultStripView(width: number, height: number): StripView {
  return height > width ? 'vertical' : 'horizontal'
}

/** 有效宽高：竖视图把图片宽高对调后照用现有取景算法 */
export function stripViewSize(
  view: StripView | undefined,
  width: number,
  height: number,
): { width: number; height: number } {
  return view === 'vertical' ? { width: height, height: width } : { width, height }
}

/**
 * 竖视图「旋转坐标系」（顺时针转 90° 后，宽 = 原高、高 = 原宽）里的矩形
 * 映射回原图坐标系：原图宽高为 srcW × srcH。
 * 逆映射：原图点 (ox, oy) ↦ 旋转图点 (srcH - oy, ox)。
 * 因而旋转矩形 (x, y, w, h) 在原图里是 (y, srcH - x - w, h, w)。
 * 该映射与顺时针旋转互逆（纯函数，不依赖画布）。
 */
export function viewRectToSourceRect(rect: Rect, srcW: number, srcH: number): Rect {
  // 原图宽度虽然不直接出现在坐标公式里，仍是该映射定义域的一部分（旋转图宽 = 原图高）
  void srcW
  return {
    x: rect.y,
    y: srcH - (rect.x + rect.width),
    width: rect.height,
    height: rect.width,
  }
}

/** 保留百分比钳制到 0–50 的整数；非法值回落默认 */
export function clampRetainPct(value: number): number {
  if (!Number.isFinite(value)) return STRIP_RETAIN_DEFAULT
  return Math.min(STRIP_RETAIN_MAX, Math.max(STRIP_RETAIN_MIN, Math.round(value)))
}

/** 胶片条几何规格（mm）：逐项读自模板对象 */
export interface StripGeometry {
  /** 帧距：相邻两张画幅左缘的间距（= 模板整框宽） */
  pitch: number
  /** 片宽（= 模板整框高），胶片条恒为这一高度 */
  filmWidth: number
  /** 画幅宽高（= 模板成像区） */
  imageW: number
  imageH: number
  /** 画幅上缘到片边的黑带（画幅垂直居中） */
  imageY: number
  /** 画幅之间的黑缝 = 帧距 − 画幅宽 */
  gap: number
  /** 齿孔宽高 */
  perfW: number
  perfH: number
  /** 孔距 */
  perfPitch: number
  /** 孔外缘距片边 */
  perfMargin: number
  /** 每帧齿孔数（上下各一排） */
  perfCount: number
  /**
   * 孔网格相位：全局第 1 孔左缘到第 1 张画幅左缘的距离（mm）。
   * 每帧孔排居中于画幅（画幅又居中于帧），故相位 = (画幅宽 − 孔排长) / 2。
   */
  perfPhase: number
}

/** 取胶片条模板的几何规格；非胶片条模板抛中文错误 */
export function stripGeometry(t: FilmTemplate): StripGeometry {
  const perf = t.perf
  const area = t.imageArea
  if (!t.strip || !perf || !area) throw new Error(`非胶片条模板: ${t.id}`)
  const perfSpan = (perf.count - 1) * perf.pitch + perf.w
  return {
    pitch: t.frame.w,
    filmWidth: t.frame.h,
    imageW: area.w,
    imageH: area.h,
    imageY: (t.frame.h - area.h) / 2,
    gap: t.frame.w - area.w,
    perfW: perf.w,
    perfH: perf.h,
    perfPitch: perf.pitch,
    perfMargin: perf.edgeMargin,
    perfCount: perf.count,
    perfPhase: (area.w - perfSpan) / 2,
  }
}

/** 窗口内要画的一张画幅：图片下标与画幅左缘（mm，统一坐标） */
export interface StripWindowFrame {
  /** 图片在列表里的下标 */
  index: number
  /** 画幅左缘（mm）；首尾相连时邻居画在窗口旁的虚拟位置上 */
  x: number
}

/** 胶片条上的一段窗口（mm，统一坐标）：高恒为片宽，由 x 与 width 确定 */
export interface StripWindow {
  /** 窗口左缘（mm） */
  x: number
  /** 窗口宽度（mm） */
  width: number
  /** 窗口内要画的画幅（x 升序）；留空的槽位没有条目，落在窗口外的部分由画布截掉 */
  frames: StripWindowFrame[]
}

/** 截取图的一个槽位（mm 区间 [x, x + width)）及它取哪张图 */
export interface StripSlot {
  x: number
  width: number
  /** 该槽位露出的图片下标；null = 留空（只保留黑片基与齿孔） */
  imageIndex: number | null
}

export interface StripCropSlots {
  /** 左槽：第 i−1 张的最右侧一段 */
  left: StripSlot
  /** 中间画幅：第 i 张完整画幅 */
  center: StripSlot
  /** 右槽：第 i+1 张的最左侧一段 */
  right: StripSlot
}

/** 截取图窗口：以选中画幅为中心，「左槽 r ｜ 黑缝 ｜ 画幅 ｜ 黑缝 ｜ 右槽 r」 */
export interface StripCropWindow extends StripWindow {
  /** r：相邻图露出的宽度（mm）= 画幅宽 × 保留百分比 */
  retain: number
  slots: StripCropSlots
}

/**
 * 拼接长图窗口：两端各带一段与黑缝等宽的黑色间隔条——
 * 从「−首尾间隔」起，到「最后一张画幅右缘 + 首尾间隔」止，宽 = 帧距 × n − 黑缝 + 2 × 首尾间隔。
 * 两端不露相邻图；首尾黑边里没有齿孔（孔网格相位锚定），保持纯黑。
 */
export function stripWindow(count: number, t: FilmTemplate): StripWindow {
  if (!Number.isInteger(count) || count < 1) throw new Error(`胶片条张数非法: ${count}`)
  const g = stripGeometry(t)
  return {
    x: -STRIP_END_PAD_MM,
    width: count * g.pitch - g.gap + 2 * STRIP_END_PAD_MM,
    frames: Array.from({ length: count }, (_, index) => ({ index, x: index * g.pitch })),
  }
}

/**
 * 长图预览的一格：以该帧画幅为中心，两侧各带半条黑缝（宽 38）；
 * 第一格向左、最后一格向右再各带上首尾黑色间隔条，
 * 格与格在黑缝正中相接，恰好铺满拼接长图，不出现缝或重叠。
 * 切在黑缝正中而不是画幅左缘：图像要向外出血、边缘遮罩还带一段羽化边（见 STRIP_FRAME_BLEED_MM），
 * 都得整段落在本格里——贴着画幅左缘切，左缘的出血与羽化会被画布截成一条直边。
 */
export function cellWindow(index: number, count: number, t: FilmTemplate): StripWindow {
  const g = stripGeometry(t)
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error(`预览格下标非法: ${index} / ${count}`)
  }
  const strip = stripWindow(count, t)
  const x = index * g.pitch
  const half = g.gap / 2
  const left = index === 0 ? strip.x : x - half
  const right = index === count - 1 ? strip.x + strip.width : x + g.imageW + half
  return { x: left, width: right - left, frames: [{ index, x }] }
}

/**
 * 截取图窗口：宽 = 画幅宽 + 2 × 黑缝 + 2r，高 35。
 * 左槽取第 i−1 张经取景后的最右侧 r 段、右槽取第 i+1 张的最左侧 r 段；
 * 首尾相连时首张的左邻居是尾张、尾张的右邻居是首张（画在窗口旁的虚拟位置），
 * 未勾选且该侧没有图时该槽留空；保留 0% 时两侧槽位宽 0，邻居画幅整体落在窗口外，不画。
 * 只剩 1 张时没有相邻图，首尾相连不生效、两侧留空（否则左右槽都是它自己，露边会变成可操作）。
 */
export function cropWindow(
  index: number,
  count: number,
  retainPct: number,
  loop: boolean,
  t: FilmTemplate,
): StripCropWindow {
  const g = stripGeometry(t)
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error(`截取窗口的下标非法: ${index} / ${count}`)
  }
  const retain = (clampRetainPct(retainPct) / 100) * g.imageW
  const x = index * g.pitch
  const leftIndex = index > 0 ? index - 1 : loop && count > 1 ? count - 1 : null
  const rightIndex = index < count - 1 ? index + 1 : loop && count > 1 ? 0 : null
  const left: StripSlot = { x: x - g.gap - retain, width: retain, imageIndex: leftIndex }
  const center: StripSlot = { x, width: g.imageW, imageIndex: index }
  const right: StripSlot = { x: x + g.imageW + g.gap, width: retain, imageIndex: rightIndex }
  // 左槽露出邻居的最右段：邻居画幅右缘对齐槽位右缘；中槽与右槽的画幅左缘即槽位左缘
  const frames: StripWindowFrame[] = []
  for (const [slot, frameX] of [
    [left, left.x + left.width - g.imageW],
    [center, center.x],
    [right, right.x],
  ] as const) {
    if (slot.imageIndex !== null && slot.width > 0) frames.push({ index: slot.imageIndex, x: frameX })
  }
  return { x: left.x, width: 2 * retain + 2 * g.gap + g.imageW, frames, retain, slots: { left, center, right } }
}

/** 窗口内的孔矩形（窗口本地 mm）：上下两排，取全局孔网格里与窗口相交的孔 */
function holeRectsMm(window: StripWindow, g: StripGeometry): Rect[] {
  // 全局第 j 孔左缘 = 相位 + j × 孔距；j 可为负（首张画幅左侧的黑片基上孔照画）
  const first = Math.floor((window.x - g.perfPhase - g.perfW) / g.perfPitch)
  const last = Math.ceil((window.x + window.width - g.perfPhase) / g.perfPitch)
  const rects: Rect[] = []
  for (const y of [g.perfMargin, g.filmWidth - g.perfMargin - g.perfH]) {
    for (let j = first; j <= last; j++) {
      const x = g.perfPhase + j * g.perfPitch - window.x
      // 与窗口没有正宽度交集的孔不取（恰好在窗口边缘外的孔不算被切到）
      if (x + g.perfW <= 0 || x >= window.width) continue
      rects.push({ x, y, width: g.perfW, height: g.perfH })
    }
  }
  return rects
}

/** 窗口的像素布局：画布尺寸与各画幅、各孔的像素矩形 */
export interface StripWindowLayout {
  /** 画布宽（px）；取整只在这里做一次 */
  width: number
  /** 画布高（px） */
  height: number
  /** 实际采用的密度（px/mm） */
  density: number
  /** 各画幅的像素矩形（与 window.frames 同序，分数坐标）：可见边缘的平均位置；图像实际画到它外扩一个出血量的出血矩形上 */
  imageRects: Rect[]
  /** 各画幅对应的图片下标（与 window.frames 同序）：画幅边缘起伏以它做种子 */
  frameIndices: number[]
  /** 上下两排孔的像素矩形（窗口本地，边缘的孔可为负坐标由画布截掉） */
  holeRects: Rect[]
}

/** 窗口 → 像素：画布宽高各取整一次，画幅与孔保持分数坐标不逐帧累加取整 */
export function stripWindowLayout(window: StripWindow, density: number, t: FilmTemplate): StripWindowLayout {
  if (!Number.isFinite(density) || density <= 0) throw new Error(`密度非法: ${density}`)
  const g = stripGeometry(t)
  const toPx = (r: Rect): Rect => ({
    x: r.x * density,
    y: r.y * density,
    width: r.width * density,
    height: r.height * density,
  })
  return {
    width: Math.max(1, Math.round(window.width * density)),
    height: Math.max(1, Math.round(g.filmWidth * density)),
    density,
    imageRects: window.frames.map((f) =>
      toPx({ x: f.x - window.x, y: g.imageY, width: g.imageW, height: g.imageH }),
    ),
    frameIndices: window.frames.map((f) => f.index),
    holeRects: holeRectsMm(window, g).map(toPx),
  }
}

/**
 * 单张图按取景 cover 进名义 3:2 画幅后的密度：裁剪区高度 ÷ 画幅高。
 * 只用来定导出密度，规则不变；图像实际画到出血矩形上，相对这个密度会略放大（约 2%，见 STRIP_FRAME_BLEED_MM）。
 */
function coverDensity(srcW: number, srcH: number, transform: CellTransform, g: StripGeometry): number {
  return computeCoverSourceRect(srcW, srcH, g.imageW, g.imageH, transform).height / g.imageH
}

/**
 * 拼接长图的基准密度：各图未缩放（默认取景）时 cover 进 3:2 画幅的裁剪区高度的最小值 ÷ 画幅高。
 * 取最小值避免某张偏小的图被放大（一张小图会拉低整条长图）。
 */
export function stripBaseDensity(
  sizes: ReadonlyArray<{ width: number; height: number }>,
  t: FilmTemplate,
): number {
  if (!sizes.length) throw new Error('没有可导出的图片')
  const g = stripGeometry(t)
  return Math.min(...sizes.map((s) => coverDensity(s.width, s.height, DEFAULT_TRANSFORM, g)))
}

/** 截取图的基准密度：选中图按其取景 cover 进画幅的裁剪区高度 ÷ 画幅高（放大取景则密度同比下降） */
export function cropBaseDensity(
  size: { width: number; height: number },
  transform: CellTransform,
  t: FilmTemplate,
): number {
  return coverDensity(size.width, size.height, transform, stripGeometry(t))
}

/** 一档导出尝试的密度与输出尺寸 */
export interface StripExportStep {
  density: number
  width: number
  height: number
}

/**
 * 导出密度与降档序列：每档密度 = min(基准密度, 本档长边上限 ÷ 窗口宽)，
 * 长边上限依次为 16384 / 8192 / 4096（最多三档）。基准密度已低于本档上限时尺寸不变，
 * 不按原尺寸重复尝试，序列相应缩短。
 */
export function exportSteps(window: StripWindow, baseDensity: number, t: FilmTemplate): StripExportStep[] {
  if (!Number.isFinite(baseDensity) || baseDensity <= 0) throw new Error(`密度非法: ${baseDensity}`)
  const steps: StripExportStep[] = []
  let cap = MAX_STRIP_EXPORT_EDGE
  for (let attempt = 0; attempt < STRIP_EXPORT_ATTEMPTS; attempt++) {
    const density = Math.min(baseDensity, cap / window.width)
    if (!steps.length || density < steps[steps.length - 1].density * (1 - 1e-9)) {
      const { width, height } = stripWindowLayout(window, density, t)
      steps.push({ density, width, height })
    }
    cap /= 2
  }
  return steps
}

function extName(format: 'jpeg' | 'png'): string {
  return format === 'jpeg' ? 'jpg' : 'png'
}

/** 拼接长图文件名：silverhalide_strip_<宽>x<高>_<时间戳>.<扩展名>（沿用长拼图的命名惯例） */
export function stripExportName(width: number, height: number, timestamp: number, format: 'jpeg' | 'png'): string {
  return `silverhalide_strip_${width}x${height}_${timestamp}.${extName(format)}`
}

/**
 * 截取图文件名：<源文件名>_film-135-strip[-p].<扩展名>（源文件名去掉扩展名）。
 * portrait=true（竖视图截取图已转回竖图）追加 -p，与编辑页竖向产物的命名惯例一致；
 * 横视图与现状逐字符相同。
 */
export function cropExportName(
  sourceName: string,
  t: FilmTemplate,
  format: 'jpeg' | 'png',
  portrait = false,
): string {
  return `${sourceName.replace(/\.[^.]+$/, '')}_${t.id}${portrait ? '-p' : ''}.${extName(format)}`
}

/* ---------- 画窗口：预览与导出共用同一套几何与绘制 ---------- */

/** 画进画幅的一张图：已解码的源 + 源尺寸 + 取景（与拼图的 RenderCellInput 同形） */
export interface StripRenderImage {
  source: CanvasImageSource
  srcW: number
  srcH: number
  transform: CellTransform
  /** 视图；缺省 horizontal（现状） */
  view?: StripView
  /** 每张图自己的风格化设置；缺省或全关不建瓦片、不读像素 */
  styleSettings?: StyleSettings
  /** 图片项 id：用于派生颗粒种子（同一张图每次渲染一致） */
  id?: string
  /** 显式种子（缺省由 id 派生） */
  styleSeed?: number
}

/** 建好的胶片条画布：导出逐张解码时在它上面分步绘制 */
export interface StripSurface {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  layout: StripWindowLayout
}

/**
 * 建画布并铺黑片基：窗口渲染的起点。
 * 预览接着一次性画完；导出在这里先自检（回读四角与中心是否不透明黑），
 * 再逐张解码原图 drawStripFrame，最后 drawStripHoles。
 * 导出传 willReadFrequently：自检要回读像素，软件画布免去整块位图回读，也不受 GPU 纹理尺寸上限影响。
 */
export function createStripSurface(
  window: StripWindow,
  density: number,
  t: FilmTemplate,
  opts: { willReadFrequently?: boolean } = {},
): StripSurface {
  const layout = stripWindowLayout(window, density, t)
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d', opts.willReadFrequently ? { willReadFrequently: true } : undefined)
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = t.baseFill ?? '#000'
  ctx.fillRect(0, 0, layout.width, layout.height)
  return { canvas, ctx, layout }
}

/** 第 position 个画幅的出血矩形（px，窗口坐标）：图像与风格化瓦片都画到这里 */
export function stripFrameDest(
  layout: StripWindowLayout,
  position: number,
  t: FilmTemplate,
): Rect | null {
  const rect = layout.imageRects[position]
  if (!rect) return null
  const bleed = frameBleedRectMm(t)
  return {
    x: rect.x + bleed.x * layout.density,
    y: rect.y + bleed.y * layout.density,
    width: bleed.width * layout.density,
    height: bleed.height * layout.density,
  }
}

/**
 * 把一张图按取景 cover 进 dest（出血矩形）：
 * - 横视图：现状，按 srcW × srcH 算 cover 后直接 drawImage；
 * - 竖视图：按宽高对调后的有效尺寸算 cover，取景矩形映射回原图坐标系，
 *   再用画布变换顺时针旋转 90° 画出（不预先生成旋转位图）。
 */
export function drawStripPhoto(ctx: CanvasRenderingContext2D, dest: Rect, image: StripRenderImage): void {
  if (image.view !== 'vertical') {
    const srcRect = computeCoverSourceRect(image.srcW, image.srcH, dest.width, dest.height, image.transform)
    ctx.drawImage(
      image.source,
      srcRect.x,
      srcRect.y,
      srcRect.width,
      srcRect.height,
      dest.x,
      dest.y,
      dest.width,
      dest.height,
    )
    return
  }
  const eff = stripViewSize(image.view, image.srcW, image.srcH)
  const effRect = computeCoverSourceRect(eff.width, eff.height, dest.width, dest.height, image.transform)
  const srcRect = viewRectToSourceRect(effRect, image.srcW, image.srcH)
  ctx.save()
  // 顺时针转 90°：原图左上角落到目标矩形右上角
  ctx.translate(dest.x + dest.width, dest.y)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(image.source, srcRect.x, srcRect.y, srcRect.width, srcRect.height, 0, 0, dest.height, dest.width)
  ctx.restore()
}

/** 在已经画好照片的出血矩形上盖一层画幅边缘遮罩（黑底 + 羽化起伏洞） */
export function drawStripFrameMask(
  ctx: CanvasRenderingContext2D,
  layout: StripWindowLayout,
  position: number,
  t: FilmTemplate,
  destRect?: Rect,
): void {
  const dest = destRect ?? stripFrameDest(layout, position, t)
  if (!dest) return
  drawFrameEdgeMask(ctx, dest, layout.density, t, layout.frameIndices[position] ?? position)
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0
  canvas.height = 0
}

function styleFailure(e: unknown): Error {
  const reason = e instanceof Error ? e.message : String(e)
  return new Error(`风格化失败：${reason}`)
}

interface StyleTile {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  width: number
  height: number
}

/**
 * 建与出血矩形等大的离屏瓦片并画好照片：截取图两侧露出的相邻画幅有一半在窗口外，
 * 直接读窗口画布会读到被截断的照片；在完整瓦片上处理再贴回窗口，光晕与拼接长图一致。
 * 瓦片会被回读改写像素，创建上下文时带 willReadFrequently。
 */
function createStyleTile(dest: Rect, image: StripRenderImage): StyleTile {
  const width = Math.max(1, Math.round(dest.width))
  const height = Math.max(1, Math.round(dest.height))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.imageSmoothingQuality = 'high'
  drawStripPhoto(ctx, { x: 0, y: 0, width, height }, image)
  return { canvas, ctx, width, height }
}

function frameStyle(image: StripRenderImage): { settings: StyleSettings; seed: number } | null {
  const settings = image.styleSettings
  if (!settings || !isStyleActive(settings)) return null
  return { settings, seed: image.styleSeed ?? styleSeedFromId(image.id ?? '') }
}

/** 片条画幅默认保留边缘仿真；只有明确把 edgeSimulation 关掉才画干净圆角矩形 */
function stripEdgeSimulationOn(image: StripRenderImage): boolean {
  return image.styleSettings?.edgeSimulation !== false
}

/** 关闭边缘仿真时，按黑边模板同款 0.5mm 圆角把照片裁进名义画幅矩形 */
function clipStripPhotoRect(
  ctx: CanvasRenderingContext2D,
  dest: Rect,
  density: number,
  paint: () => void,
): void {
  ctx.save()
  ctx.beginPath()
  roundedRectPath(ctx, dest.x, dest.y, dest.width, dest.height, IMAGE_CORNER_MM * density)
  ctx.clip()
  paint()
  ctx.restore()
}

/**
 * 把一张图画进窗口的第 position 个画幅（与 window.frames 同序），分三步：
 * 1. 取景画照片（竖视图：宽高对调算 cover、画布旋转 90°）；
 * 2. 风格化开启时在出血矩形等大的离屏瓦片上处理，再贴回窗口（全关不建瓦片、不读像素）；
 * 3. 盖「黑底 + 羽化起伏洞」边缘遮罩（对齐出血矩形）。
 * 于是洞的起伏围绕名义画幅矩形：可见画幅落回 36×24mm，画幅之间可见黑缝仍是 2mm。
 * 落在窗口外的部分由画布截掉。齿孔在全部画幅之后统一绘制。
 */
export function drawStripFrame(
  ctx: CanvasRenderingContext2D,
  layout: StripWindowLayout,
  position: number,
  image: StripRenderImage,
  t: FilmTemplate,
): void {
  const edgeOn = stripEdgeSimulationOn(image)
  const dest = edgeOn ? stripFrameDest(layout, position, t) : layout.imageRects[position]
  if (!dest) return
  const style = frameStyle(image)
  if (style) {
    let tile: StyleTile | undefined
    try {
      tile = createStyleTile(dest, image)
      const img = tile.ctx.getImageData(0, 0, tile.width, tile.height)
      applyStylePixels(img.data, tile.width, tile.height, style.settings, style.seed)
      tile.ctx.putImageData(img, 0, 0)
      const pasted = () =>
        ctx.drawImage(tile!.canvas, 0, 0, tile!.width, tile!.height, dest.x, dest.y, dest.width, dest.height)
      if (edgeOn) pasted()
      else clipStripPhotoRect(ctx, dest, layout.density, pasted)
    } catch (e) {
      if (tile) releaseCanvas(tile.canvas)
      throw styleFailure(e)
    }
    releaseCanvas(tile.canvas)
  } else {
    if (edgeOn) drawStripPhoto(ctx, dest, image)
    else clipStripPhotoRect(ctx, dest, layout.density, () => drawStripPhoto(ctx, dest, image))
  }
  if (edgeOn) drawStripFrameMask(ctx, layout, position, t, dest)
}

/** 导出用的异步分步绘制：与 drawStripFrame 一致，只是瓦片上的风格化分条处理并让出主线程 */
export async function drawStripFrameAsync(
  ctx: CanvasRenderingContext2D,
  layout: StripWindowLayout,
  position: number,
  image: StripRenderImage,
  t: FilmTemplate,
  styleOptions: StyleAsyncOptions = {},
): Promise<void> {
  const edgeOn = stripEdgeSimulationOn(image)
  const dest = edgeOn ? stripFrameDest(layout, position, t) : layout.imageRects[position]
  if (!dest) return
  const style = frameStyle(image)
  if (style) {
    let tile: StyleTile | undefined
    try {
      tile = createStyleTile(dest, image)
      const img = tile.ctx.getImageData(0, 0, tile.width, tile.height)
      await applyStylePixelsAsync(img.data, tile.width, tile.height, style.settings, style.seed, styleOptions)
      tile.ctx.putImageData(img, 0, 0)
      const pasted = () =>
        ctx.drawImage(tile!.canvas, 0, 0, tile!.width, tile!.height, dest.x, dest.y, dest.width, dest.height)
      if (edgeOn) pasted()
      else clipStripPhotoRect(ctx, dest, layout.density, pasted)
    } catch (e) {
      if (tile) releaseCanvas(tile.canvas)
      throw styleFailure(e)
    }
    releaseCanvas(tile.canvas)
  } else {
    if (edgeOn) drawStripPhoto(ctx, dest, image)
    else clipStripPhotoRect(ctx, dest, layout.density, () => drawStripPhoto(ctx, dest, image))
  }
  if (edgeOn) drawStripFrameMask(ctx, layout, position, t, dest)
}

/* ---------- 画幅边缘：实现见 frameEdge.ts（135片条与黑边模板的成像区共用） ---------- */

export {
  STRIP_FRAME_EDGE_WAVE_MM,
  STRIP_FRAME_EDGE_WAVE_SPAN_MM,
  STRIP_FRAME_EDGE_SOFT_MM,
  STRIP_FRAME_CORNER_MM,
  STRIP_FRAME_EDGE_JAG_MM,
  STRIP_FRAME_EDGE_JAG_GAP_MIN_MM,
  STRIP_FRAME_EDGE_JAG_GAP_MAX_MM,
  STRIP_FRAME_EDGE_JAG_CLEAR_MM,
  STRIP_FRAME_BLEED_MM,
  FRAME_EDGE_MASK_MIN_DENSITY,
  FRAME_EDGE_MASK_MAX_DENSITY,
  frameEdgeProfile,
  frameEdgeOffsetAt,
  frameEdgeJagProfile,
  frameEdgeJagOffsetAt,
  frameEdgeTotalOffsetAt,
  frameEdgePathMm,
  frameBleedRectMm,
  frameEdgeMaskDensity,
  frameEdgeMask,
  clearFrameEdgeMasks,
  drawFrameEdgeMask,
} from './frameEdge'
export type {
  FrameEdgeProfile,
  FrameEdgeNick,
  FrameEdgeJagProfile,
  FrameEdgeMask,
} from './frameEdge'

/** 画窗口内的全部齿孔：复用 render.ts 的柔边 sprite 算法，孔的像素尺寸按窗口密度换算 */
export function drawStripHoles(ctx: CanvasRenderingContext2D, layout: StripWindowLayout, t: FilmTemplate): void {
  drawPerforationRects(ctx, t, layout.holeRects, layout.density)
}

/** 画窗口里的全部画幅：images 按图片下标传入，缺的跳过不画（预览解码未完成时只露黑片基） */
function paintStripFrames(
  ctx: CanvasRenderingContext2D,
  layout: StripWindowLayout,
  window: StripWindow,
  images: ReadonlyArray<StripRenderImage | undefined>,
  t: FilmTemplate,
): void {
  window.frames.forEach((frame, position) => {
    const image = images[frame.index]
    if (image) drawStripFrame(ctx, layout, position, image, t)
  })
}

/**
 * 一步到位画一段窗口：黑片基 → 各画幅（取景 + 边缘遮罩）→ 齿孔。
 * images 按图片下标传入，缺的画幅跳过不画（预览解码未完成时只露黑片基，齿孔照画）。
 * 导出逐张解码原图时改用 createStripSurface + drawStripFrame + drawStripHoles 分步绘制。
 */
export function renderStripWindow(
  window: StripWindow,
  density: number,
  images: ReadonlyArray<StripRenderImage | undefined>,
  t: FilmTemplate,
): HTMLCanvasElement {
  const { canvas, ctx, layout } = createStripSurface(window, density, t)
  paintStripFrames(ctx, layout, window, images, t)
  drawStripHoles(ctx, layout, t)
  return canvas
}

/**
 * 在一张已有的画布上重画一段窗口（长图预览的格子复用同一块位图，不每次新建画布）：
 * 尺寸对齐窗口布局（改尺寸会清空画布，只在变化时赋值），绘制序列与 renderStripWindow 一致。
 * 拿不到 2D 上下文时什么都不画。
 */
export function paintStripWindow(
  canvas: HTMLCanvasElement,
  window: StripWindow,
  density: number,
  images: ReadonlyArray<StripRenderImage | undefined>,
  t: FilmTemplate,
): void {
  const layout = stripWindowLayout(window, density, t)
  if (canvas.width !== layout.width) canvas.width = layout.width
  if (canvas.height !== layout.height) canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = t.baseFill ?? '#000'
  ctx.fillRect(0, 0, layout.width, layout.height)
  paintStripFrames(ctx, layout, window, images, t)
  drawStripHoles(ctx, layout, t)
}

/* ---------- 预览：长图预览的格子与截取图舞台的像素换算 ---------- */

/** 长图预览固定片高（CSS px）：电脑 260 */
export const STRIP_PREVIEW_FILM_HEIGHT = 260
/** 长图预览固定片高（CSS px）：手机 180 */
export const STRIP_PREVIEW_FILM_HEIGHT_MOBILE = 180
/** 预览位图按屏幕像素比放大，最多 3 倍（DPR 3 的大屏手机也不发虚） */
export const STRIP_PREVIEW_MAX_DPR = 3
/** 截取图预览长边（px）：截取窗口的宽恒为长边 */
export const CROP_PREVIEW_LONG_EDGE = 1200

/**
 * 长图预览的密度（px/mm）：css 用来排格子与滚动，bitmap 用来画位图
 * （按屏幕像素比放大，最多 3 倍；非法像素比按 1）。
 */
export function stripPreviewDensity(
  filmHeightCss: number,
  dpr: number,
  t: FilmTemplate,
): { css: number; bitmap: number } {
  const g = stripGeometry(t)
  if (!Number.isFinite(filmHeightCss) || filmHeightCss <= 0) throw new Error(`预览片高非法: ${filmHeightCss}`)
  const ratio = Number.isFinite(dpr) ? Math.min(STRIP_PREVIEW_MAX_DPR, Math.max(1, dpr)) : 1
  const css = filmHeightCss / g.filmWidth
  return { css, bitmap: css * ratio }
}

/** 长图预览的一格在滚动容器里的 CSS 像素区间 */
export interface StripPreviewCell {
  index: number
  /** 格左缘（CSS px） */
  left: number
  width: number
}

/**
 * 长图预览各格的 CSS 像素区间：边界各取整一次（整条长图的右缘也取整一次），
 * 格与格在黑缝正中以黑片基相接，不出现缝或重叠；第一格含首端黑色间隔条、最后一格含末端黑色间隔条，
 * 与导出的拼接长图所见一致。
 */
export function stripPreviewCells(count: number, cssDensity: number, t: FilmTemplate): StripPreviewCell[] {
  const strip = stripWindow(count, t)
  const at = (mm: number) => Math.round((mm - strip.x) * cssDensity)
  const cells: StripPreviewCell[] = []
  for (let i = 0; i < count; i++) {
    const cell = cellWindow(i, count, t)
    const left = i === 0 ? 0 : at(cell.x)
    const right = i === count - 1 ? at(strip.x + strip.width) : at(cell.x + cell.width)
    cells.push({ index: i, left, width: Math.max(1, right - left) })
  }
  return cells
}

/** 选中格自动滚动：格子居中于视口，并钳制在可滚动范围内（内容比视口窄时不滚） */
export function stripScrollLeft(cellLeft: number, cellWidth: number, viewportWidth: number, contentWidth: number): number {
  const max = Math.max(0, contentWidth - viewportWidth)
  return Math.min(max, Math.max(0, cellLeft + cellWidth / 2 - viewportWidth / 2))
}

/** 预览解码的放大系数：取景放大后格子里的采样区变小，按放大倍数提高解码分辨率，最多 2 倍（非法值按 1） */
export function stripPreviewDecodeScale(zoom: number): number {
  return Number.isFinite(zoom) ? Math.min(2, Math.max(1, zoom)) : 1
}

/**
 * 长图预览的降采样解码尺寸：刚好够 cover 进画幅出血矩形（按位图密度 × 放大系数），不放大原图。
 * 宽高比不小于出血矩形（约 3:2）的图按出血矩形高定高、宽随比例；更窄的图按出血矩形宽定宽、高随比例。
 * 按出血矩形而不是名义画幅算：图像要向外多画一圈，按名义画幅解码会再多放大一点、略糊。
 */
export function stripPreviewDecodeSize(
  srcW: number,
  srcH: number,
  bitmapDensity: number,
  t: FilmTemplate,
  scale = 1,
): { width: number; height: number } {
  const bleed = frameBleedRectMm(t)
  const s = stripPreviewDecodeScale(scale)
  const aspect = Math.max(1, srcW) / Math.max(1, srcH)
  let width: number
  let height: number
  if (aspect >= bleed.width / bleed.height) {
    height = bleed.height * bitmapDensity * s
    width = height * aspect
  } else {
    width = bleed.width * bitmapDensity * s
    height = width / aspect
  }
  // 不放大：原图任一边比需要的还小，就整体缩到原尺寸
  const k = Math.min(1, srcW / width, srcH / height)
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

/** 截取图预览密度：预览长边（默认 1200px；高清档按展示尺寸 × DPR 传入更大值；截取窗口的宽恒为长边） */
export function cropPreviewDensity(window: StripWindow, longEdge: number = CROP_PREVIEW_LONG_EDGE): number {
  const edge = Number.isFinite(longEdge) && longEdge > 0 ? longEdge : CROP_PREVIEW_LONG_EDGE
  return edge / window.width
}

/**
 * 截取图舞台的命中区（与 window.frames 同序）：中间画幅给完整画幅矩形，
 * 两侧露边给零尺寸矩形——舞台不渲染零尺寸的命中框，露边因此不响应点击与手势。
 */
export function cropStageRects(window: StripCropWindow, layout: StripWindowLayout): Rect[] {
  return window.frames.map((frame, position) =>
    frame.index === window.slots.center.imageIndex
      ? layout.imageRects[position]
      : { x: 0, y: 0, width: 0, height: 0 },
  )
}
