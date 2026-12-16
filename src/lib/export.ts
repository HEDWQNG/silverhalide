import JSZip from 'jszip'
import type { FilmTemplate, Rect } from '../templates/types'
import {
  orientTemplate,
  resolveOrientation,
  withCameraSettings,
  withPerfSettings,
  withSquareSettings,
  withStyleSettings,
} from '../templates/geometry'
import { getTemplate } from '../templates/presets'
import { effectiveCameraSettings } from './cameraSettings'
import { normToPixels } from './crop'
import { canvasToBlob, loadRenderAssets, renderFramedAsync } from './render'
import { defaultStyleSettingsForTemplate, styleSeedFromId } from './filmStyle'
import { saveOutput, tryShareBatchOnIosWeb, type SaveTarget } from './save'
import { isIosWeb, isNativeApp } from './platform'
import { PREVIEW_BASE_LONG_EDGE } from './previewQuality'
import type { ImageItem } from '../store/useStore'

/** 旧版预览长边基准；实际内联预览按展示尺寸 × DPR 估算（见 lib/previewQuality） */
export const PREVIEW_MAX_EDGE = PREVIEW_BASE_LONG_EDGE
/** 导出比例：固定 1，按裁剪区原始像素导出（不再提供缩放滑块） */
export const EXPORT_SCALE = 1
/** 逐张下载之间的间隔：给浏览器逐个处理下载的时间，降低被合并/丢弃的概率 */
export const DOWNLOAD_GAP_MS = 300

export type ExportFormat = 'jpeg' | 'png'
/** 批量输出方式：逐张落盘（文件夹/逐个下载）或打包 ZIP */
export type BatchMode = 'files' | 'zip'

export interface ExportOptions {
  format: ExportFormat
  /** 输出比例：固定 1（按裁剪区原始像素导出），保留参数以备将来扩展 */
  scale: number
  /** JPG 编码质量 0.5..1；PNG 无损，忽略该值。压缩只减体积，不改像素数 */
  quality: number
}

/** 取裁剪区（源图像素）；调用方须保证图片已解码（status==='ready'），尺寸缺失快速失败 */
export function effectiveCrop(item: ImageItem): Rect {
  if (!item.width || !item.height) {
    throw new Error(`图片尺寸缺失，无法计算裁剪区：${item.name}`)
  }
  return normToPixels(item.crop, item.width, item.height)
}

function extName(format: ExportFormat): string {
  return format === 'jpeg' ? 'jpg' : 'png'
}

/**
 * 成图是否竖向（用于导出文件名的 -p 后缀）：胶片 / 方形模板看模板朝向；
 * 相机相框的朝向描述的是照片区块——左右分栏（portrait）的成图变宽、上下分栏（landscape）的成图变高，
 * 关闭原图区块后成图方向才与照片区块一致。
 */
function outputIsPortrait(template: FilmTemplate): boolean {
  if (!template.camera) return template.orientation === 'portrait'
  return template.camera.showOriginal
    ? template.orientation === 'landscape'
    : template.orientation === 'portrait'
}

/** 导出文件名：源文件名 + 模板 id；成图为竖向时追加 -p，区分同模板下的横/竖产物 */
export function outName(item: ImageItem, template: FilmTemplate, format: ExportFormat): string {
  const base = item.name.replace(/\.[^.]+$/, '')
  const portrait = outputIsPortrait(template) ? '-p' : ''
  return `${base}_${template.id}${portrait}.${extName(format)}`
}

/** 批量导出 zip 名后缀：同批模板一致时用模板 id，混合时标注 mixed */
export function zipSuffix(items: ImageItem[]): string {
  const kinds = new Set(items.map((i) => i.templateId))
  return kinds.size === 1 ? [...kinds][0] : 'mixed'
}

/**
 * 按 item 自身边框与方向解析最终片框（批量导出逐张解析，支持混合边框/横竖图）；
 * 方形/齿孔滑块与相机相框的覆盖值一并物化（相机相框无覆盖值时由该图 EXIF 推导默认文案）
 */
export function itemTemplate(item: ImageItem): FilmTemplate {
  const t = orientTemplate(getTemplate(item.templateId), resolveOrientation(item.orientation, item.width, item.height))
  return withCameraSettings(
    withStyleSettings(
      withPerfSettings(withSquareSettings(t, item.squareSettings), item.perfSettings),
      item.styleSettings ?? defaultStyleSettingsForTemplate(item.templateId),
      styleSeedFromId(item.id),
    ),
    effectiveCameraSettings(item),
  )
}

/** 批量导出只处理已解码图片；没有可用图片快速失败 */
function readyItems(items: ImageItem[]): ImageItem[] {
  const ready = items.filter((i) => i.status === 'ready')
  if (!ready.length) throw new Error('没有可导出的图片')
  return ready
}

/** 按导出比例渲染单张（解码原始文件，用完即释放） */
async function renderFull(
  item: ImageItem,
  template: FilmTemplate,
  scale: number,
): Promise<HTMLCanvasElement> {
  const crop = effectiveCrop(item)
  // 相机相框素材先于大图解码加载：加载失败直接抛中文错误，不白费一次解码；其他模板无素材立即返回
  const assets = await loadRenderAssets(template)
  if ('createImageBitmap' in window) {
    let bmp: ImageBitmap | null = null
    try {
      // 显式应用 EXIF 方向，与 decodeSize/预览 <img> 一致
      bmp = await createImageBitmap(item.file, { imageOrientation: 'from-image' })
    } catch {
      // 该格式 createImageBitmap 无法解码（如 SVG）时回退到 <img>，与 decodeSize 行为一致
    }
    if (bmp) {
      try {
        return await renderFramedAsync(bmp, crop, template, { scale, cameraImage: assets.cameraImage })
      } finally {
        bmp.close()
      }
    }
  }
  // 独立 objectURL：不依赖 item.url（导出期间缩略图移除会撤销它）
  const url = URL.createObjectURL(item.file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片加载失败'))
      el.src = url
    })
    return await renderFramedAsync(img, crop, template, { scale, cameraImage: assets.cameraImage })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 渲染并编码单张（JPG 质量只影响体积，像素尺寸由 scale 与裁剪区决定） */
async function renderBlob(
  item: ImageItem,
  template: FilmTemplate,
  opts: ExportOptions,
): Promise<Blob> {
  const canvas = await renderFull(item, template, opts.scale)
  return canvasToBlob(canvas, opts.format, opts.quality)
}

/** 批量导出文件名去重：同名源文件（如 a.jpg 与 a.png）避免 zip 条目 / 落盘文件互相覆盖 */
export function uniqueFileName(used: Set<string>, name: string): string {
  if (!used.has(name)) return name
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let n = 2
  while (used.has(`${base}_${n}${ext}`)) n++
  return `${base}_${n}${ext}`
}

/** 导出当前单张，返回最终去向（浏览器下载 / 原生壳相册或分享面板） */
export async function exportSingle(item: ImageItem, opts: ExportOptions): Promise<SaveTarget> {
  const t = itemTemplate(item)
  const blob = await renderBlob(item, t, opts)
  return saveOutput(blob, outName(item, t, opts.format))
}

/** 批量导出：串行渲染打包 zip，避免内存峰值；逐张按自身边框/方向旋转模板 */
export async function exportAll(
  items: ImageItem[],
  opts: ExportOptions,
  onProgress: (done: number, total: number) => void,
  onItemError?: (index: number, reason: string) => void,
): Promise<SaveTarget> {
  const ready = readyItems(items)
  const zip = new JSZip()
  const used = new Set<string>()
  let saved = 0
  let firstReason = ''
  for (let i = 0; i < ready.length; i++) {
    try {
      const t = itemTemplate(ready[i])
      const blob = await renderBlob(ready[i], t, opts)
      const name = uniqueFileName(used, outName(ready[i], t, opts.format))
      used.add(name)
      zip.file(name, blob)
      saved += 1
    } catch (e) {
      // 单张失败（如风格化失败）：记录序号与原因后继续其余张
      const reason = e instanceof Error ? e.message : String(e)
      if (!firstReason) firstReason = reason
      onItemError?.(i, reason)
    }
    onProgress(i + 1, ready.length)
  }
  if (!saved) throw new Error(`批量导出失败：${firstReason || '没有可导出的图片'}`)
  const zipBlob = await zip.generateAsync({ type: 'blob' })
  return saveOutput(zipBlob, `silverhalide_${zipSuffix(ready)}_${Date.now()}.zip`)
}

/** File System Access API 的目录选择器不在标准 DOM 类型里，按可选能力探测 */
interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

/** 浏览器是否支持「选择文件夹」逐张落盘（桌面 Chromium 系；移动端与 Firefox 通常不支持） */
export function canPickDirectory(): boolean {
  return typeof window !== 'undefined' && typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function'
}

/**
 * 批量逐张导出前是否需要拉起目录选择器：只有桌面端使用。
 * 移动端即使 WebView 暴露了 showDirectoryPicker 也不走目录选择——原生壳直接写相册、
 * 移动浏览器逐个下载；否则不弹窗的 picker 会以「用户取消」收场，整批导出看起来毫无反应。
 */
export function needsDirectoryPicker(batchMode: BatchMode, dirSupported: boolean, mobile: boolean): boolean {
  return batchMode === 'files' && dirSupported && !mobile
}

/** 拉起目录选择器；用户取消返回 null（不算失败） */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const pick = (window as DirectoryPickerWindow).showDirectoryPicker
  if (!pick) return null
  try {
    return await pick.call(window, { mode: 'readwrite' })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null
    throw e
  }
}

/** 批量导出：逐张渲染后写入用户选定的文件夹（支持该 API 时优先使用，无多文件下载拦截） */
export async function exportAllToDirectory(
  items: ImageItem[],
  dir: FileSystemDirectoryHandle,
  opts: ExportOptions,
  onProgress: (done: number, total: number) => void,
  onItemError?: (index: number, reason: string) => void,
): Promise<void> {
  const ready = readyItems(items)
  const used = new Set<string>()
  let saved = 0
  let firstReason = ''
  for (let i = 0; i < ready.length; i++) {
    try {
      const t = itemTemplate(ready[i])
      const blob = await renderBlob(ready[i], t, opts)
      const name = uniqueFileName(used, outName(ready[i], t, opts.format))
      used.add(name)
      // 同名已存在时 create:true 取回原句柄，createWritable 默认截断覆盖
      const handle = await dir.getFileHandle(name, { create: true })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      saved += 1
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      if (!firstReason) firstReason = reason
      onItemError?.(i, reason)
    }
    onProgress(i + 1, ready.length)
  }
  if (!saved) throw new Error(`批量导出失败：${firstReason || '没有可导出的图片'}`)
}

/**
 * 批量导出：逐张调用落盘入口（不支持目录选择器时使用）。
 * 浏览器逐个触发下载；原生壳逐张写相册、失败的走分享面板。
 * 返回每张的最终去向，供界面提示「已存 N 张到相册」。
 */
export async function exportAllPerImage(
  items: ImageItem[],
  opts: ExportOptions,
  onProgress: (done: number, total: number) => void,
  onItemError?: (index: number, reason: string) => void,
): Promise<SaveTarget[]> {
  const ready = readyItems(items)
  const used = new Set<string>()
  const targets: SaveTarget[] = []
  let firstReason = ''
  const noteError = (index: number, e: unknown) => {
    const reason = e instanceof Error ? e.message : String(e)
    if (!firstReason) firstReason = reason
    onItemError?.(index, reason)
  }

  // iPhone / iPad Safari & PWA：先全部渲染，再一次性拉起分享面板「存储 N 张图像」
  if (isIosWeb()) {
    const rendered: Array<{ index: number; blob: Blob; name: string }> = []
    for (let i = 0; i < ready.length; i++) {
      try {
        const t = itemTemplate(ready[i])
        const blob = await renderBlob(ready[i], t, opts)
        const name = uniqueFileName(used, outName(ready[i], t, opts.format))
        used.add(name)
        rendered.push({ index: i, blob, name })
      } catch (e) {
        noteError(i, e)
      }
      onProgress(i + 1, ready.length)
    }
    if (!rendered.length) throw new Error(`批量导出失败：${firstReason || '没有可导出的图片'}`)
    if (await tryShareBatchOnIosWeb(rendered)) {
      return rendered.map(() => 'share')
    }
    for (let i = 0; i < rendered.length; i++) {
      try {
        targets.push(await saveOutput(rendered[i].blob, rendered[i].name))
      } catch (e) {
        noteError(rendered[i].index, e)
      }
      if (i < rendered.length - 1) await new Promise((r) => setTimeout(r, DOWNLOAD_GAP_MS))
    }
    if (!targets.length) throw new Error(`批量导出失败：${firstReason || '没有可导出的图片'}`)
    return targets
  }

  // 下载间隔只对浏览器有意义；原生壳逐张写相册不需要留间隔
  const gap = isNativeApp() ? 0 : DOWNLOAD_GAP_MS
  for (let i = 0; i < ready.length; i++) {
    try {
      const t = itemTemplate(ready[i])
      const blob = await renderBlob(ready[i], t, opts)
      const name = uniqueFileName(used, outName(ready[i], t, opts.format))
      used.add(name)
      targets.push(await saveOutput(blob, name))
    } catch (e) {
      noteError(i, e)
    }
    onProgress(i + 1, ready.length)
    // 连续触发下载：留出浏览器处理间隔，降低被批量下载策略合并/丢弃的概率
    if (gap && i < ready.length - 1) await new Promise((r) => setTimeout(r, gap))
  }
  if (!targets.length) throw new Error(`批量导出失败：${firstReason || '没有可导出的图片'}`)
  return targets
}
