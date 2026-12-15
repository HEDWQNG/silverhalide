import type { FilmTemplate } from '../templates/types'
import {
  createStripSurface,
  cropBaseDensity,
  cropExportName,
  cropWindow,
  drawStripFrameAsync,
  drawStripHoles,
  exportSteps,
  stripBaseDensity,
  stripExportName,
  stripViewSize,
  stripWindow,
  type StripExportStep,
  type StripRenderImage,
  type StripSettings,
  type StripSurface,
  type StripWindow,
} from './filmStrip'
import { DOWNLOAD_GAP_MS, uniqueFileName } from './export'
import { getPreviewImage } from './image'
import { isIosWeb, isNativeApp } from './platform'
import { canvasToBlob } from './render'
import { saveOutput, tryShareBatchOnIosWeb, type SaveTarget } from './save'
import type { FilmStripItem } from '../store/filmStrip'

/**
 * 135胶片条的导出：拼接长图整条一张；截取图可只导出当前选中的一张，也可按当前顺序批量导出全部。
 * 三种导出共用一条流程：按降档序列逐档尝试——建画布铺黑片基 → 自检 → 逐张解码原图、画完立即释放、
 * 串行绘制 → 齿孔 → 编码；任一环失败就换下一档。16384 上限只用于这里，拼图仍是 8192。
 */

/** 回读像素判「不透明黑」的 RGB 容差：片基是纯黑 #000，留少量余量防颜色管理抖动 */
const BLACK_TOLERANCE = 8

/** 像素是否为不透明黑（alpha 255 且 RGB 都不超过容差） */
export function isOpaqueBlack(rgba: ArrayLike<number>): boolean {
  return rgba[3] === 255 && rgba[0] <= BLACK_TOLERANCE && rgba[1] <= BLACK_TOLERANCE && rgba[2] <= BLACK_TOLERANCE
}

/**
 * 导出自检：画布宽高回读与期望一致，且铺完黑片基后四角与中心都是不透明黑。
 * iOS Safari 遇到超大画布可能不报错只出空白（透明或全白），只靠抛错抓不到，靠回读识别。
 */
export function verifyStripSurface(surface: StripSurface): boolean {
  const { canvas, ctx, layout } = surface
  if (canvas.width !== layout.width || canvas.height !== layout.height) return false
  const w = canvas.width
  const h = canvas.height
  const points: Array<[number, number]> = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
    [Math.floor(w / 2), Math.floor(h / 2)],
  ]
  for (const [x, y] of points) {
    try {
      if (!isOpaqueBlack(ctx.getImageData(x, y, 1, 1).data)) return false
    } catch {
      return false
    }
  }
  return true
}

/** 导出时逐张解码出来的一张图；release 在画完后立即调用，释放解码位图 */
export interface StripExportImage extends StripRenderImage {
  release?: () => void
}

/** renderStripExport 的绘制选项 */
export interface StripExportRenderOptions {
  /** 竖视图截取图：编码前把整张画布逆时针转回 90°（宽高对调） */
  rotateToPortrait?: boolean
}

export interface StripExportHooks {
  /**
   * 每档开始时调用（降档重试会再调）。previousReason 是上一档的失败原因（首档为 undefined）：
   * 调用方据此如实显示为什么降档，避免把解码失败等与尺寸无关的原因误报成「尺寸过大」。
   */
  onAttempt?: (attempt: number, step: StripExportStep, previousReason?: string) => void
  /** 每画完一张（拼接长图用来显示「第 i / N 张」） */
  onFrame?: (done: number, total: number) => void
}

export interface StripExportResult {
  blob: Blob
  width: number
  height: number
  /** 实际成功的是第几档（0 起；大于 0 说明降档过） */
  attempt: number
}

/**
 * 渲染并编码一张胶片条导出图：按 steps 依次尝试（首次尺寸 → 长边减半 → 再减半）。
 * 每档：建画布铺黑片基 → 自检 → 逐张解码原图、画完立即释放、串行进行 → 齿孔 → 编码。
 * 以下任一情况判该档失败并换下一档：拿不到 2D 上下文、宽高回读不符、片基回读不是不透明黑、
 * 解码抛错、编码为空或抛错。全部失败抛中文错误并带上最后一次尝试的尺寸，不落盘。
 */
export async function renderStripExport(
  window: StripWindow,
  steps: ReadonlyArray<StripExportStep>,
  t: FilmTemplate,
  decode: (imageIndex: number) => Promise<StripExportImage>,
  encode: (canvas: HTMLCanvasElement) => Promise<Blob | null>,
  hooks: StripExportHooks = {},
  renderOptions: StripExportRenderOptions = {},
): Promise<StripExportResult> {
  if (!steps.length) throw new Error('没有可用的导出尺寸')
  const reasons: string[] = []
  for (let attempt = 0; attempt < steps.length; attempt++) {
    const step = steps[attempt]
    hooks.onAttempt?.(attempt, step, reasons[reasons.length - 1])
    let surface: StripSurface | undefined
    let rotated: HTMLCanvasElement | undefined
    try {
      surface = createStripSurface(window, step.density, t, { willReadFrequently: true })
      if (!verifyStripSurface(surface)) throw new Error('画布自检未通过（宽高不符或片基不是不透明黑）')
      const total = window.frames.length
      for (let position = 0; position < total; position++) {
        const frame = window.frames[position]
        let image: StripExportImage
        try {
          image = await decode(frame.index)
        } catch (e) {
          // 带上图片序号：与画布尺寸无关的确定性失败（某张图本身损坏）三档都败在同一个地方时，
          // 最终报错要让用户能定位是哪一张，而不是只说「导出失败」
          throw new Error(`第 ${frame.index + 1} 张图片解码失败（${e instanceof Error ? e.message : String(e)}）`)
        }
        try {
          await drawStripFrameAsync(surface.ctx, surface.layout, position, image, t)
        } finally {
          image.release?.()
        }
        hooks.onFrame?.(position + 1, total)
      }
      drawStripHoles(surface.ctx, surface.layout, t)
      // 竖视图截取图：整张（含两侧露边与齿孔）在编码前逆时针转回 90°，原画布立即置零释放。
      // 旋转放进降档循环内：失败（多为内存不足）按该档失败处理，自动换下一档重来。
      let outCanvas = surface.canvas
      if (renderOptions.rotateToPortrait) {
        rotated = rotateCounterClockwise(surface.canvas)
        outCanvas = rotated
      }
      const blob = await encode(outCanvas)
      if (!blob || blob.size === 0) throw new Error('编码结果为空')
      return { blob, width: outCanvas.width, height: outCanvas.height, attempt }
    } catch (e) {
      // 立即释放这一档的画布位图：降档多发生在内存紧张的设备上，不能等 GC 回收后再建下一档
      if (rotated) {
        rotated.width = 0
        rotated.height = 0
      }
      if (surface) {
        surface.canvas.width = 0
        surface.canvas.height = 0
      }
      reasons.push(`${step.width}×${step.height}：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const last = steps[steps.length - 1]
  throw new Error(
    `导出失败（已尝试 ${steps.length} 档尺寸，最后一次 ${last.width}×${last.height}）：${reasons[reasons.length - 1]}`,
  )
}

/** 新建一张宽高对调的画布，把原画布逆时针转 90° 贴入；贴完立即把原画布置零释放 */
function rotateCounterClockwise(source: HTMLCanvasElement): HTMLCanvasElement {
  const rotated = document.createElement('canvas')
  rotated.width = source.height
  rotated.height = source.width
  const ctx = rotated.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(0, source.width)
  ctx.rotate(-Math.PI / 2)
  ctx.drawImage(source, 0, 0)
  source.width = 0
  source.height = 0
  return rotated
}

/** 导出进度：attempt 为当前档（0 起，大于 0 说明已降档）；done / total 为逐张进度（done 0 = 该档刚开始） */
export interface StripExportProgress {
  attempt: number
  width: number
  height: number
  done: number
  total: number
  /** 上一档的失败原因（降档重试时才有）：界面据此如实显示为什么降档 */
  previousReason?: string
}

export interface FilmStripExportOptions {
  format: 'jpeg' | 'png'
  /** JPG 画质 0.5–1；PNG 无损，忽略 */
  quality: number
  onProgress?: (progress: StripExportProgress) => void
}

export interface FilmStripExportOutcome {
  target: SaveTarget
  name: string
  width: number
  height: number
  attempt: number
}

/**
 * 逐张解码原图：与逐张导出同一套——优先 createImageBitmap 并显式应用 EXIF 方向，用完即 close；
 * 该格式 createImageBitmap 解码不了（如 SVG）时回退到预览 <img>（由预览缓存持有，无需释放）。
 */
async function decodeForExport(item: FilmStripItem): Promise<StripExportImage> {
  const common = {
    transform: item.transform,
    view: item.view,
    styleSettings: item.styleSettings,
    id: item.id,
  }
  if ('createImageBitmap' in window) {
    try {
      const bmp = await createImageBitmap(item.file, { imageOrientation: 'from-image' })
      return { source: bmp, srcW: bmp.width, srcH: bmp.height, ...common, release: () => bmp.close() }
    } catch {
      // 回退 <img>
    }
  }
  const img = await getPreviewImage(item.url)
  return { source: img, srcW: img.naturalWidth, srcH: img.naturalHeight, ...common }
}

/** 两种导出共用的落盘流程：渲染编码 → 按实际尺寸取名 → saveOutput（浏览器下载 / 相册 / 分享面板） */
async function runExport(
  window: StripWindow,
  steps: ReadonlyArray<StripExportStep>,
  items: ReadonlyArray<FilmStripItem>,
  t: FilmTemplate,
  opts: FilmStripExportOptions,
  nameOf: (width: number, height: number) => string,
  rotateToPortrait = false,
): Promise<FilmStripExportOutcome> {
  let currentAttempt = 0
  let currentStep = steps[0]
  // 竖视图截取图会在编码前把整张画布转回竖图：进度 / 预计尺寸按最终宽高报告
  const displaySize = (step: StripExportStep) =>
    rotateToPortrait ? { width: step.height, height: step.width } : { width: step.width, height: step.height }
  const { blob, width, height, attempt } = await renderStripExport(
    window,
    steps,
    t,
    (index) => {
      const item = items[index]
      if (!item) throw new Error(`第 ${index + 1} 张图片不存在`)
      return decodeForExport(item)
    },
    (canvas) => canvasToBlob(canvas, opts.format, opts.quality),
    {
      onAttempt: (n, step, previousReason) => {
        currentAttempt = n
        currentStep = step
        const size = displaySize(step)
        opts.onProgress?.({
          attempt: n,
          width: size.width,
          height: size.height,
          done: 0,
          total: window.frames.length,
          previousReason,
        })
      },
      onFrame: (done, total) => {
        const size = displaySize(currentStep)
        opts.onProgress?.({
          attempt: currentAttempt,
          width: size.width,
          height: size.height,
          done,
          total,
        })
      },
    },
    { rotateToPortrait },
  )
  const name = nameOf(width, height)
  const target = await saveOutput(blob, name)
  return { target, name, width, height, attempt }
}

/** 一种导出的方案：窗口与降档序列（首档即导出条上显示的预计尺寸） */
export interface StripExportPlan {
  window: StripWindow
  steps: StripExportStep[]
}

/** 拼接长图的导出方案：两端带黑色间隔条、宽 = 38n − 2 + 2 × 首尾间隔 的窗口 + 按各图最小裁剪区高度定的密度与降档序列 */
export function stripExportPlan(items: ReadonlyArray<FilmStripItem>, t: FilmTemplate): StripExportPlan {
  const window = stripWindow(items.length, t)
  const steps = exportSteps(
    window,
    stripBaseDensity(
      items.map((it) => {
        const eff = stripViewSize(it.view, it.width, it.height)
        return { width: eff.width, height: eff.height }
      }),
      t,
    ),
    t,
  )
  return { window, steps }
}

/** 截取图的导出方案：以选中画幅为中心的窗口 + 按选中图取景后裁剪区高度定的密度与降档序列 */
export function cropExportPlan(
  items: ReadonlyArray<FilmStripItem>,
  selectedIndex: number,
  settings: StripSettings,
  t: FilmTemplate,
): StripExportPlan {
  const selected = items[selectedIndex]
  if (!selected) throw new Error('没有选中的图片，无法导出截取图')
  const window = cropWindow(selectedIndex, items.length, settings.retainPct, settings.loop, t)
  const eff = stripViewSize(selected.view, selected.width, selected.height)
  const steps = exportSteps(
    window,
    cropBaseDensity({ width: eff.width, height: eff.height }, selected.transform, t),
    t,
  )
  return { window, steps }
}

/** 导出拼接长图：整条一张。items 是调用方做好的一批快照，导出全程只读它 */
export async function exportFilmStrip(
  items: ReadonlyArray<FilmStripItem>,
  t: FilmTemplate,
  opts: FilmStripExportOptions,
): Promise<FilmStripExportOutcome> {
  const { window, steps } = stripExportPlan(items, t)
  return runExport(
    window,
    steps,
    items,
    t,
    opts,
    (width, height) => stripExportName(width, height, Date.now(), opts.format),
  )
}

/** 导出当前选中图的截取图：选中图居中、两侧露出相邻图，只导出这一张 */
export async function exportFilmStripCrop(
  items: ReadonlyArray<FilmStripItem>,
  selectedIndex: number,
  settings: StripSettings,
  t: FilmTemplate,
  opts: FilmStripExportOptions,
): Promise<FilmStripExportOutcome> {
  const { window, steps } = cropExportPlan(items, selectedIndex, settings, t)
  const selected = items[selectedIndex]
  const portrait = selected.view === 'vertical'
  return runExport(
    window,
    steps,
    items,
    t,
    opts,
    () => cropExportName(selected.name, t, opts.format, portrait),
    portrait,
  )
}

/** 批量导出截取图：单张失败记录（index 为 0 起的列表顺序，提示时用 index + 1） */
export interface CropBatchFailure {
  index: number
  reason: string
}

export interface CropBatchOutcome {
  /** 实际落盘成功的张数（全部失败时函数抛错，不会返回） */
  saved: number
  total: number
  failures: CropBatchFailure[]
  /** 每张成功落盘的去向（目录写入记为 download） */
  targets: SaveTarget[]
}

export interface CropBatchOptions {
  format: 'jpeg' | 'png'
  quality: number
  /** 桌面浏览器选定的目标文件夹；不传或 null 时走逐张下载 / 相册 / 分享面板 */
  directory?: FileSystemDirectoryHandle | null
  /** 逐张进度：done 为当前正在导出的第几张（1 起），total 为总张数 */
  onProgress?: (done: number, total: number) => void
}

/** 渲染一张截取图（不落盘）：该图自己的取景与当前设置，仍走现有的自检与降档重试 */
async function renderFilmStripCrop(
  items: ReadonlyArray<FilmStripItem>,
  index: number,
  settings: StripSettings,
  t: FilmTemplate,
  opts: { format: 'jpeg' | 'png'; quality: number },
): Promise<{ blob: Blob; width: number; height: number; attempt: number }> {
  const { window, steps } = cropExportPlan(items, index, settings, t)
  const portrait = items[index].view === 'vertical'
  return renderStripExport(
    window,
    steps,
    t,
    (imageIndex) => {
      const item = items[imageIndex]
      if (!item) throw new Error(`第 ${imageIndex + 1} 张图片不存在`)
      return decodeForExport(item)
    },
    (canvas) => canvasToBlob(canvas, opts.format, opts.quality),
    {},
    { rotateToPortrait: portrait },
  )
}

/**
 * 批量导出全部截取图：按当前顺序逐张导出，每张用该图自己的取景与当前设置。
 * 落盘方式复用现有批量机制：iOS Web 一次性拉起分享面板；桌面选了文件夹就写入文件夹；
 * 其余逐张 saveOutput（浏览器下载 / 原生壳相册 / macOS 桥接），浏览器逐张下载之间留间隔。
 * 单张失败记录序号后继续其余张，全部失败才抛错；逐张渲染、画完立即释放、串行执行。
 * 同名源文件（如 a.jpg 与 a.png）的输出名用 uniqueFileName 追加 _2、_3，避免互相覆盖。
 */
export async function exportFilmStripCrops(
  items: ReadonlyArray<FilmStripItem>,
  settings: StripSettings,
  t: FilmTemplate,
  opts: CropBatchOptions,
): Promise<CropBatchOutcome> {
  const total = items.length
  if (!total) throw new Error('没有可导出的图片')
  const used = new Set<string>()
  const failures: CropBatchFailure[] = []
  const targets: SaveTarget[] = []
  let saved = 0

  const nameOf = (index: number) => {
    const name = uniqueFileName(
      used,
      cropExportName(items[index].name, t, opts.format, items[index].view === 'vertical'),
    )
    used.add(name)
    return name
  }
  const fail = (index: number, e: unknown) => {
    failures.push({ index, reason: e instanceof Error ? e.message : String(e) })
  }

  if (isIosWeb()) {
    // iPhone / iPad：先全部渲染，再一次性拉起分享面板「存储 N 张图像」（与逐张批量的 iOS 分支一致）
    const rendered: Array<{ index: number; blob: Blob; name: string }> = []
    for (let i = 0; i < total; i++) {
      opts.onProgress?.(i + 1, total)
      try {
        const result = await renderFilmStripCrop(items, i, settings, t, opts)
        rendered.push({ index: i, blob: result.blob, name: nameOf(i) })
      } catch (e) {
        fail(i, e)
      }
    }
    if (!rendered.length) throw allCropsFailed(total, failures)
    if (await tryShareBatchOnIosWeb(rendered)) {
      saved = rendered.length
      targets.push(...rendered.map(() => 'share' as SaveTarget))
    } else {
      for (let i = 0; i < rendered.length; i++) {
        try {
          targets.push(await saveOutput(rendered[i].blob, rendered[i].name))
          saved += 1
        } catch (e) {
          fail(rendered[i].index, e)
        }
        if (i < rendered.length - 1) await new Promise((r) => setTimeout(r, DOWNLOAD_GAP_MS))
      }
    }
  } else {
    // 原生壳逐张写相册不需要留间隔；浏览器连续触发下载才留间隔
    const gap = isNativeApp() ? 0 : DOWNLOAD_GAP_MS
    for (let i = 0; i < total; i++) {
      opts.onProgress?.(i + 1, total)
      try {
        const result = await renderFilmStripCrop(items, i, settings, t, opts)
        const name = nameOf(i)
        if (opts.directory) {
          const handle = await opts.directory.getFileHandle(name, { create: true })
          const writable = await handle.createWritable()
          await writable.write(result.blob)
          await writable.close()
          targets.push('download')
        } else {
          targets.push(await saveOutput(result.blob, name))
        }
        saved += 1
      } catch (e) {
        fail(i, e)
      }
      if (gap && i < total - 1) await new Promise((r) => setTimeout(r, gap))
    }
  }

  if (!saved) throw allCropsFailed(total, failures)
  return { saved, total, failures, targets }
}

/** 全部失败时的中文错误：带总张数与第一张的失败原因 */
function allCropsFailed(total: number, failures: CropBatchFailure[]): Error {
  const first = failures[0]
  return new Error(
    `批量导出截取图失败：${total} 张全部失败${first ? `（第 ${first.index + 1} 张：${first.reason}）` : ''}`,
  )
}
