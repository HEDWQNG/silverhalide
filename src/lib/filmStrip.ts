import type { FilmTemplate, Rect } from '../templates/types'
import { computeCoverSourceRect, DEFAULT_TRANSFORM, type CellTransform } from './collage'
import { drawPerforationRects } from './render'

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
}

export const DEFAULT_STRIP_SETTINGS: StripSettings = {
  retainPct: STRIP_RETAIN_DEFAULT,
  loop: false,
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

/** 截取图文件名：<源文件名>_film-135-strip.<扩展名>（源文件名去掉扩展名，沿用逐张导出的命名惯例） */
export function cropExportName(sourceName: string, t: FilmTemplate, format: 'jpeg' | 'png'): string {
  return `${sourceName.replace(/\.[^.]+$/, '')}_${t.id}.${extName(format)}`
}

/* ---------- 画窗口：预览与导出共用同一套几何与绘制 ---------- */

/** 画进画幅的一张图：已解码的源 + 源尺寸 + 取景（与拼图的 RenderCellInput 同形） */
export interface StripRenderImage {
  source: CanvasImageSource
  srcW: number
  srcH: number
  transform: CellTransform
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

/**
 * 把一张图画进窗口的第 position 个画幅（与 window.frames 同序）：
 * 图按取景 cover 进「出血矩形」——名义画幅矩形四边各向外扩一个出血量（见 STRIP_FRAME_BLEED_MM）——
 * 再盖一层「黑底 + 羽化起伏洞」的边缘遮罩（见 frameEdgeMask），遮罩对齐出血矩形。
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
  const rect = layout.imageRects[position]
  if (!rect) return
  const bleed = frameBleedRectMm(t)
  const dest = {
    x: rect.x + bleed.x * layout.density,
    y: rect.y + bleed.y * layout.density,
    width: bleed.width * layout.density,
    height: bleed.height * layout.density,
  }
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
  // 边缘遮罩按帧序号取（同一帧每次画出来一样），从遮罩密度放大到窗口密度，对齐出血矩形，只贴画幅四周一圈
  const mask = frameEdgeMask(layout.frameIndices[position] ?? position, layout.density, t)
  const sw = mask.canvas.width
  const sh = mask.canvas.height
  const k = layout.density / mask.density
  const x0 = dest.x - mask.pad * k
  const y0 = dest.y - mask.pad * k
  // 圈的内沿对齐到整像素：分条贴图若在接缝处各覆盖半个像素，半透明区会出现一道深线
  const left = Math.round(x0 + mask.ring * k)
  const right = Math.round(x0 + (sw - mask.ring) * k)
  const top = Math.round(y0 + mask.ring * k)
  const bottom = Math.round(y0 + (sh - mask.ring) * k)
  if (right - left < 1 || bottom - top < 1) {
    // 画幅只有几个像素时圈占满了，整张贴
    ctx.drawImage(mask.canvas, 0, 0, sw, sh, x0, y0, sw * k, sh * k)
    return
  }
  const sx = (px: number) => (px - x0) / k
  const sy = (py: number) => (py - y0) / k
  // 上、下两条横带（全宽）
  ctx.drawImage(mask.canvas, 0, 0, sw, sy(top), x0, y0, sw * k, top - y0)
  ctx.drawImage(mask.canvas, 0, sy(bottom), sw, sh - sy(bottom), x0, bottom, sw * k, y0 + sh * k - bottom)
  // 左、右两条竖带（中间高度，不与横带重叠）
  ctx.drawImage(mask.canvas, 0, sy(top), sx(left), sy(bottom) - sy(top), x0, top, left - x0, bottom - top)
  ctx.drawImage(
    mask.canvas,
    sx(right),
    sy(top),
    sw - sx(right),
    sy(bottom) - sy(top),
    right,
    top,
    x0 + sw * k - right,
    bottom - top,
  )
}

/* ---------- 画幅边缘：起伏 + 柔化（只用于胶片条画幅；长图预览格、截取图舞台、导出走同一个函数） ---------- */

/** 画幅边缘的起伏幅度（mm）：相对基准线的最大偏移，相邻起伏的峰谷差最大约为它的 2 倍 */
export const STRIP_FRAME_EDGE_WAVE_MM = 0.08
/** 画幅边缘的起伏疏密（mm）：相邻两个起伏沿画幅周长的间距，36mm 长边约 3 个起伏、24mm 短边约 2 个 */
export const STRIP_FRAME_EDGE_WAVE_SPAN_MM = 12
/** 画幅边缘的柔化宽度（mm）：边缘亮度从 10% 过渡到 90% 的宽度 */
export const STRIP_FRAME_EDGE_SOFT_MM = 0.12
/** 画幅四角圆角半径（mm）：参考图四角接近直角，只留一点收口 */
export const STRIP_FRAME_CORNER_MM = 0.15
/**
 * 画幅边缘缺口的最深深度（mm）：叠在大起伏之上、只向内咬——像翻拍的胶片边缘被偶然啃掉的小缺口。
 * 向外不超过名义画幅矩形，所以不吃黑缝、也不占出血。
 */
export const STRIP_FRAME_EDGE_JAG_MM = 0.05
/** 有缺口的段落里，相邻两个缺口中心的最小间距（mm）：挨得最近时连成一片被啃过的边 */
export const STRIP_FRAME_EDGE_JAG_GAP_MIN_MM = 0.3
/** 有缺口的段落里，相邻两个缺口中心的最大间距（mm）；隔开有缺口段落的整段空白另算（见下面的光滑段长度） */
export const STRIP_FRAME_EDGE_JAG_GAP_MAX_MM = 3
/**
 * 光滑段（几乎没有缺口的一段边）的典型长度（mm）：每帧随机有 1–2 段长的（它的 0.8–2.2 倍），
 * 另有若干短的（它的 0.4–1 倍）；段数、长短、位置都以帧序号为种子随机。
 */
export const STRIP_FRAME_EDGE_JAG_CLEAR_MM = 10
/**
 * 画幅出血量（mm）= 起伏幅度 + 柔化宽度。图像画到名义画幅向外扩这么宽的「出血矩形」上（取景按 cover 对它算）：
 * 可见边缘在名义画幅矩形上 ± 起伏幅度，边缘的羽化尾巴也还在图像范围之内，不会露出出血矩形的硬边。
 * 可见画幅因此落回 36×24mm，画幅之间可见黑缝仍是 2mm（修正轮 1 向内收时约 2.65mm）。
 * 代价是图像相对名义密度放大约 1.7%（出血矩形高 24.4mm ÷ 24mm）；导出密度规则不变。
 */
export const STRIP_FRAME_BLEED_MM = STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_SOFT_MM
/**
 * 边缘路径的采样步长（mm）：直线段按它取点，圆角弧至少 6 段。
 * 必须远小于缺口最小间距（至少 5 个采样点），否则最窄的缺口会被采乱。
 */
const FRAME_EDGE_SAMPLE_MM = STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 6
/** 缺口半宽的范围（mm）：随机值取平方，多数偏窄，最宽的缺口接近 1mm */
const FRAME_EDGE_NICK_HALF_MIN_MM = STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 2
const FRAME_EDGE_NICK_HALF_MAX_MM = 0.7
/** 成簇时相邻缺口的间距上限（mm）：取间距范围的靠前一小段，簇里的缺口挨得近 */
const FRAME_EDGE_NICK_CLUSTER_GAP_MM =
  STRIP_FRAME_EDGE_JAG_GAP_MIN_MM + (STRIP_FRAME_EDGE_JAG_GAP_MAX_MM - STRIP_FRAME_EDGE_JAG_GAP_MIN_MM) * 0.22
/** 撒缺口时每走一步：留一段短空白的概率 / 开始一簇缺口的概率（其余是普通间隔） */
const FRAME_EDGE_NICK_CLEAR_CHANCE = 0.035
const FRAME_EDGE_NICK_CLUSTER_CHANCE = 0.32
/** 遮罩的像素密度下限 / 上限（px/mm）：预览与导出共用同一批缓存，过低会糊、过高白费 */
export const FRAME_EDGE_MASK_MIN_DENSITY = 8
export const FRAME_EDGE_MASK_MAX_DENSITY = 32
/**
 * 遮罩需要贴的圈宽（mm，从出血矩形外沿向内算）：洞落在出血矩形之内「柔化宽度」到
 * 「柔化 + 2 × 起伏 + 缺口深度」之间，再留 3 × 柔化宽度（约 7.7σ）给两侧的羽化尾巴，圈以内遮罩全透明，不必贴。
 */
const FRAME_EDGE_RING_MM = 4 * STRIP_FRAME_EDGE_SOFT_MM + 2 * STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM
/** 边缘遮罩缓存最多留几张（逐格绘制与逐张导出都是串行的，几帧足够来回滚动命中） */
const FRAME_EDGE_MASK_CACHE_MAX = 6

/** 画幅边缘的起伏剖面：沿周长等距的一圈法向偏移控制点，以帧序号为种子 */
export interface FrameEdgeProfile {
  /** 法向偏移控制点（mm，正值朝画幅外侧），沿周长首尾相接、正负交替，保证每一段都有起伏 */
  offsets: number[]
  /** 相邻控制点沿周长的间距（mm） */
  span: number
  /** 起伏基准线（名义画幅矩形，四角按圆角半径收角）的周长（mm） */
  perimeter: number
}

/** 确定性伪随机（mulberry32）：同一个种子每次得到同一串数，不依赖 Math.random */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 起伏基准线 = 名义画幅矩形本身（四角按圆角半径收口）：可见边缘沿外法向按起伏剖面位移，围绕它起伏，
 * 平均而言可见画幅就是 36×24mm。图像画到向外扩一个出血量的出血矩形上，
 * 起伏最大处加上羽化尾巴仍落在出血矩形之内，碰不到出血矩形的硬边（那里之外没有图像内容）。
 */
function frameEdgeBase(g: StripGeometry): { w: number; h: number; radius: number; perimeter: number } {
  const w = g.imageW
  const h = g.imageH
  const radius = Math.min(STRIP_FRAME_CORNER_MM, w / 2, h / 2)
  const perimeter = 2 * (w - 2 * radius) + 2 * (h - 2 * radius) + 2 * Math.PI * radius
  return { w, h, radius, perimeter }
}

/** 第 index 帧画幅边缘的起伏剖面：以帧序号为种子，同一帧每次算出来都一样（预览与导出一致、不闪烁） */
export function frameEdgeProfile(index: number, t: FilmTemplate): FrameEdgeProfile {
  if (!Number.isInteger(index) || index < 0) throw new Error(`画幅序号非法: ${index}`)
  const g = stripGeometry(t)
  const { perimeter } = frameEdgeBase(g)
  const count = Math.max(4, Math.round(perimeter / STRIP_FRAME_EDGE_WAVE_SPAN_MM))
  const rand = mulberry32(0x9e3779b9 ^ Math.imul(index + 1, 0x85ebca6b))
  const offsets = Array.from({ length: count }, (_, k) => {
    // 正负交替、幅度 40%–100% 随机：每一段都是一个起伏，起伏大小各不相同
    const magnitude = 0.4 + 0.6 * rand()
    return (k % 2 === 0 ? 1 : -1) * STRIP_FRAME_EDGE_WAVE_MM * magnitude
  })
  return { offsets, span: perimeter / count, perimeter }
}

/** 沿周长弧长 s 处的偏移（mm）：相邻控制点之间平滑插值（smoothstep），控制点首尾相接，结果落在相邻两个控制点之间 */
function cyclicAt(values: number[], span: number, s: number): number {
  const n = values.length
  const u = (((s / span) % n) + n) % n
  const k = Math.floor(u)
  const f = u - k
  const w = f * f * (3 - 2 * f)
  return values[k] * (1 - w) + values[(k + 1) % n] * w
}

/** 沿周长弧长 s 处的大起伏法向偏移（mm）：相邻控制点之间平滑插值（smoothstep），结果恒不超过起伏幅度 */
export function frameEdgeOffsetAt(profile: FrameEdgeProfile, s: number): number {
  return cyclicAt(profile.offsets, profile.span, s)
}

/** 画幅边缘的一个缺口：中心位置、深度、左右半宽与形状指数都以帧序号为种子随机 */
export interface FrameEdgeNick {
  /** 缺口最深处的弧长（mm，沿名义画幅矩形的周长，从上边左端起顺时针） */
  at: number
  /** 最深深度（mm，正数；实际偏移取负） */
  depth: number
  /** 中心左侧 / 右侧的半宽（mm）：两边不等 = 缺口是斜着咬的 */
  halfL: number
  halfR: number
  /** 底部指数（1–4）：1 = 尖底（V 形划痕），越大底部越平（像磨掉的一块） */
  flat: number
  /** 顶部指数（0.4–2.5）：越小缺口越敞（半椭圆咬口），越大越收窄（细划痕） */
  point: number
}

/**
 * 画幅边缘的缺口剖面：沿周长随机撒开的一圈缺口（按弧长升序），只向内咬，叠在大起伏之上。
 * 间距有成簇的、有稀疏的，深度多数很浅、少数接近上限，形状各不相同，另有几乎没有缺口的光滑段。
 */
export interface FrameEdgeJagProfile {
  nicks: FrameEdgeNick[]
  /** 所有缺口半宽的上界（mm）：求某处的偏移时只看这么多范围以内的缺口 */
  maxHalf: number
  /** 名义画幅矩形的周长（mm），与大起伏剖面同一条基准线 */
  perimeter: number
}

/**
 * 第 index 帧画幅边缘的缺口剖面：以帧序号为种子，同一帧每次算出来都一样（预览与导出一致、不闪烁）。
 * 先随机放 1–2 段长光滑段，再从随机起点沿周长走一圈撒缺口：
 * 每走一步要么在簇里小步挪（一簇最多 6 个），要么普通间隔（多数偏短），要么留一段短空白；
 * 每个缺口的深度取随机数的 4 次方（多数很浅、长尾到上限），半宽、左右倾斜、形状指数各自随机。
 */
export function frameEdgeJagProfile(index: number, t: FilmTemplate): FrameEdgeJagProfile {
  if (!Number.isInteger(index) || index < 0) throw new Error(`画幅序号非法: ${index}`)
  const { perimeter } = frameEdgeBase(stripGeometry(t))
  const rand = mulberry32(0x27d4eb2f ^ Math.imul(index + 1, 0x165667b1))
  const between = (lo: number, hi: number) => lo + (hi - lo) * rand()
  // 长光滑段：环形区间，记 [起点, 长度]
  const clears: Array<[number, number]> = []
  for (let n = 1 + Math.floor(rand() * 2); n > 0; n--) {
    clears.push([rand() * perimeter, STRIP_FRAME_EDGE_JAG_CLEAR_MM * between(0.8, 2.2)])
  }
  // s 落在某段光滑段里时返回那段的终点，否则返回 −1
  const clearEnd = (s: number): number => {
    let end = -1
    for (const [from, length] of clears) {
      const base = from + Math.floor((s - from) / perimeter) * perimeter
      if (s < base + length) end = end < 0 ? base + length : Math.min(end, base + length)
    }
    return end
  }
  const start = rand() * perimeter
  const nicks: FrameEdgeNick[] = []
  let s = start
  let cluster = 0
  while (s < start + perimeter) {
    const end = clearEnd(s)
    if (end >= 0) {
      // 光滑段里不撒缺口：走到段尾再继续
      s = end
      continue
    }
    const half = FRAME_EDGE_NICK_HALF_MIN_MM + (FRAME_EDGE_NICK_HALF_MAX_MM - FRAME_EDGE_NICK_HALF_MIN_MM) * rand() * rand()
    nicks.push({
      at: s - start,
      depth: STRIP_FRAME_EDGE_JAG_MM * (0.2 + 0.8 * rand() ** 4),
      halfL: half * between(0.6, 1.4),
      halfR: half * between(0.6, 1.4),
      flat: between(1, 4),
      point: between(0.4, 2.5),
    })
    if (cluster > 0) {
      cluster -= 1
      s += between(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM, FRAME_EDGE_NICK_CLUSTER_GAP_MM)
      continue
    }
    const roll = rand()
    const gapSpan = STRIP_FRAME_EDGE_JAG_GAP_MAX_MM - FRAME_EDGE_NICK_CLUSTER_GAP_MM
    if (roll < FRAME_EDGE_NICK_CLEAR_CHANCE) {
      s += STRIP_FRAME_EDGE_JAG_CLEAR_MM * between(0.4, 1)
    } else if (roll < FRAME_EDGE_NICK_CLEAR_CHANCE + FRAME_EDGE_NICK_CLUSTER_CHANCE) {
      cluster = Math.floor(rand() * 6)
      s += between(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM, FRAME_EDGE_NICK_CLUSTER_GAP_MM)
    } else {
      // 普通间隔：随机值取平方，偏短的多、偶尔拉得很开
      s += FRAME_EDGE_NICK_CLUSTER_GAP_MM + gapSpan * rand() * rand()
    }
  }
  // 绕回起点处首尾两口可能挨得太近：去掉浅的那口
  if (nicks.length > 1 && nicks[0].at + perimeter - nicks[nicks.length - 1].at < STRIP_FRAME_EDGE_JAG_GAP_MIN_MM * 0.85) {
    if (nicks[nicks.length - 1].depth > nicks[0].depth) nicks.shift()
    else nicks.pop()
  }
  return { nicks, maxHalf: FRAME_EDGE_NICK_HALF_MAX_MM * 1.4, perimeter }
}

/** 一个缺口在离中心 ds（mm）处的深度：按左右半宽归一后落在 (−1, 1) 之外为 0，中心为满深度 */
function nickDepthAt(nick: FrameEdgeNick, ds: number): number {
  const t = Math.abs(ds < 0 ? ds / nick.halfL : ds / nick.halfR)
  if (t >= 1) return 0
  return nick.depth * Math.pow(1 - Math.pow(t, nick.flat), nick.point)
}

/**
 * 弧长 s 处缺口的法向偏移（mm，恒 ≤ 0 = 只向内咬）：附近每个缺口的深度相加，封顶到缺口最深深度。
 * 缺口的影响范围可以跨过周长起点，弧长加上或减去一个周长结果不变。
 */
export function frameEdgeJagOffsetAt(jag: FrameEdgeJagProfile, s: number): number {
  const p = jag.perimeter
  const x = (((s % p) + p) % p)
  const nicks = jag.nicks
  // 二分找到第一个够得着 x 的缺口（中心 ≥ x − 最大半宽），向后累加到够不着为止
  let lo = 0
  let hi = nicks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (nicks[mid].at < x - jag.maxHalf) lo = mid + 1
    else hi = mid
  }
  let sum = 0
  for (let k = lo; k < nicks.length && nicks[k].at <= x + jag.maxHalf; k++) sum += nickDepthAt(nicks[k], x - nicks[k].at)
  // 周长首尾相接
  if (x < jag.maxHalf) {
    for (let k = nicks.length - 1; k >= 0 && nicks[k].at > p - jag.maxHalf; k--) sum += nickDepthAt(nicks[k], x + p - nicks[k].at)
  } else if (x > p - jag.maxHalf) {
    for (let k = 0; k < nicks.length && nicks[k].at < jag.maxHalf; k++) sum += nickDepthAt(nicks[k], x - p - nicks[k].at)
  }
  if (sum <= 0) return 0
  return sum > STRIP_FRAME_EDGE_JAG_MM ? -STRIP_FRAME_EDGE_JAG_MM : -sum
}

/**
 * 弧长 s 处画幅边缘的总法向偏移（mm，正 = 朝画幅外侧）：大起伏 + 缺口。
 * 向外不超过起伏幅度（可见边缘不超出名义画幅矩形），向内不超过 起伏 + 缺口深度。
 */
export function frameEdgeTotalOffsetAt(wave: FrameEdgeProfile, jag: FrameEdgeJagProfile, s: number): number {
  return frameEdgeOffsetAt(wave, s) + frameEdgeJagOffsetAt(jag, s)
}

/**
 * 第 index 帧画幅「可见边缘」的闭合路径（mm，原点在名义画幅矩形左上角，x 向右 y 向下，不闭合首尾点）：
 * 名义画幅矩形（四角按圆角半径收口）沿外法向按「大起伏 + 随机缺口」的总偏移位移后的采样点，从上边左端起顺时针走一圈。
 * 直边上的点落在名义画幅矩形的边上：向外不超过起伏幅度，向内最多再咬进一个缺口深度；预览与导出盖的是同一层遮罩。
 */
export function frameEdgePathMm(index: number, t: FilmTemplate): Array<[number, number]> {
  const g = stripGeometry(t)
  const profile = frameEdgeProfile(index, t)
  const jag = frameEdgeJagProfile(index, t)
  const { w, h, radius } = frameEdgeBase(g)
  const points: Array<[number, number]> = []
  let s = 0
  const put = (x: number, y: number, nx: number, ny: number, at: number) => {
    const d = frameEdgeTotalOffsetAt(profile, jag, at)
    points.push([x + nx * d, y + ny * d])
  }
  const line = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.max(1, Math.ceil(len / FRAME_EDGE_SAMPLE_MM))
    for (let k = 0; k < n; k++) {
      const f = k / n
      put(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, nx, ny, s + len * f)
    }
    s += len
  }
  const arc = (cx: number, cy: number, a0: number, a1: number) => {
    const len = radius * (a1 - a0)
    const n = Math.max(6, Math.ceil(len / (FRAME_EDGE_SAMPLE_MM / 4)))
    for (let k = 0; k < n; k++) {
      const a = a0 + (a1 - a0) * (k / n)
      put(cx + radius * Math.cos(a), cy + radius * Math.sin(a), Math.cos(a), Math.sin(a), s + len * (k / n))
    }
    s += len
  }
  line(radius, 0, w - radius, 0, 0, -1)
  arc(w - radius, radius, -Math.PI / 2, 0)
  line(w, radius, w, h - radius, 1, 0)
  arc(w - radius, h - radius, 0, Math.PI / 2)
  line(w - radius, h, radius, h, 0, 1)
  arc(radius, h - radius, Math.PI / 2, Math.PI)
  line(0, h - radius, 0, radius, -1, 0)
  arc(radius, radius, Math.PI, Math.PI * 1.5)
  return points
}

/**
 * 画幅出血矩形（mm，原点在名义画幅矩形左上角）：名义画幅四边各向外扩一个出血量。
 * 图像按取景 cover 画到这里，边缘遮罩盖住它、洞（可见边缘）围绕名义画幅矩形；预览解码尺寸同样按它算。
 */
export function frameBleedRectMm(t: FilmTemplate): Rect {
  const g = stripGeometry(t)
  return {
    x: -STRIP_FRAME_BLEED_MM,
    y: -STRIP_FRAME_BLEED_MM,
    width: g.imageW + 2 * STRIP_FRAME_BLEED_MM,
    height: g.imageH + 2 * STRIP_FRAME_BLEED_MM,
  }
}

/**
 * 边缘遮罩的像素密度（px/mm）：目标密度钳到 8–32 并按 4 取整。
 * 取整是为了不同密度（预览、截取图、导出）尽量共用同一张缓存；形状以 mm 定义，放大后观感一致。
 */
export function frameEdgeMaskDensity(density: number): number {
  if (!Number.isFinite(density) || density <= 0) throw new Error(`密度非法: ${density}`)
  const clamped = Math.min(FRAME_EDGE_MASK_MAX_DENSITY, Math.max(FRAME_EDGE_MASK_MIN_DENSITY, density))
  return Math.min(FRAME_EDGE_MASK_MAX_DENSITY, Math.ceil(clamped / 4) * 4)
}

/**
 * 画幅边缘遮罩：黑底 + 羽化起伏洞的小画布。遮罩覆盖出血矩形，pad 是出血矩形之外留出的边（px），给羽化尾巴用
 */
export interface FrameEdgeMask {
  canvas: HTMLCanvasElement
  /** 遮罩的像素密度（px/mm） */
  density: number
  pad: number
  /** 需要贴的圈宽（px，含 pad）：圈以内遮罩全透明，不必贴 */
  ring: number
}

const frameEdgeMaskCache = new Map<string, FrameEdgeMask>()

/**
 * 取第 index 帧画幅的边缘遮罩（黑底，中间是羽化后的起伏画幅洞），盖在已画好的出血矩形上：
 * 洞外是黑片基、洞缘亮度渐变，画幅边缘因此略有起伏并带柔化，起伏围绕名义画幅矩形。
 * 遮罩按「帧序号 @ 遮罩密度」缓存，先在低分辨率生成、绘制时放大到窗口密度（36 张导出与逐格预览不卡）。
 */
export function frameEdgeMask(index: number, density: number, t: FilmTemplate): FrameEdgeMask {
  const maskDensity = frameEdgeMaskDensity(density)
  const key = `${index}@${maskDensity}`
  const cached = frameEdgeMaskCache.get(key)
  if (cached) {
    // 最近用过的放到末尾，淘汰时从最久未用的开始
    frameEdgeMaskCache.delete(key)
    frameEdgeMaskCache.set(key, cached)
    return cached
  }
  const bleed = frameBleedRectMm(t)
  // 阴影模糊量 = 2σ；10%–90% 的过渡宽度 ≈ 2.56σ = 1.28 × 模糊量
  const blur = (STRIP_FRAME_EDGE_SOFT_MM * maskDensity) / 1.28
  const pad = Math.ceil(blur) + 1
  const canvas = document.createElement('canvas')
  // 遮罩盖住整个出血矩形：画幅之外多画的那一圈图像落在遮罩的纯黑区里，只会从洞里露出来
  canvas.width = Math.ceil(bleed.width * maskDensity) + pad * 2
  canvas.height = Math.ceil(bleed.height * maskDensity) + pad * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.fillStyle = t.baseFill ?? '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // 在黑底上抠出画幅洞：本体移到画布左侧外，只有阴影（羽化后的画幅形状）落在画布上
  ctx.globalCompositeOperation = 'destination-out'
  ctx.shadowColor = '#fff'
  ctx.shadowBlur = blur
  const off = canvas.width + pad
  ctx.shadowOffsetX = off
  ctx.beginPath()
  // 洞 = 可见边缘路径（原点在名义画幅矩形左上角）画进出血矩形坐标系：原点落在出血矩形内 (−x, −y) 处
  frameEdgePathMm(index, t).forEach(([x, y], k) => {
    const px = pad + (x - bleed.x) * maskDensity - off
    const py = pad + (y - bleed.y) * maskDensity
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
  ctx.fill()
  const ring = Math.min(pad + Math.ceil(FRAME_EDGE_RING_MM * maskDensity), (canvas.width - 2) / 2, (canvas.height - 2) / 2)
  const mask = { canvas, density: maskDensity, pad, ring }
  frameEdgeMaskCache.set(key, mask)
  while (frameEdgeMaskCache.size > FRAME_EDGE_MASK_CACHE_MAX) {
    const oldest = frameEdgeMaskCache.keys().next().value
    if (oldest === undefined) break
    frameEdgeMaskCache.delete(oldest)
  }
  return mask
}

/** 清空边缘遮罩缓存（单测隔离用） */
export function clearFrameEdgeMasks(): void {
  frameEdgeMaskCache.clear()
}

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
/** 预览位图按屏幕像素比放大，最多 2 倍 */
export const STRIP_PREVIEW_MAX_DPR = 2
/** 截取图预览长边（px）：截取窗口的宽恒为长边 */
export const CROP_PREVIEW_LONG_EDGE = 1200

/**
 * 长图预览的密度（px/mm）：css 用来排格子与滚动，bitmap 用来画位图
 * （按屏幕像素比放大，最多 2 倍；非法像素比按 1）。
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

/** 截取图预览密度：预览长边 1200px（截取窗口的宽恒为长边） */
export function cropPreviewDensity(window: StripWindow): number {
  return CROP_PREVIEW_LONG_EDGE / window.width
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
