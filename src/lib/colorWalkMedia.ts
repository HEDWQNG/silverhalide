import { lerpColor } from './colorWalk'
import { readPhotoExif } from './exif'
import { decodeSize, isHeic, isImageFile } from './image'

/** 自动取色色块数量：优先用画面主色，不足时用明暗变体补足 */
export const COLOR_WALK_SWATCH_COUNT = 10
/** 补足色块时的白/黑混合比例（由浅到深交替生成） */
const SWATCH_MIX_STEPS = [0.08, 0.16, 0.24, 0.32, 0.4, 0.48, 0.56, 0.64, 0.72, 0.8, 0.88, 0.96]

/**
 * 把色板补足到目标数量：保留已有颜色顺序，依次混入白色/黑色生成明暗变体，
 * 去重直到达到 target。画面颜色很少（甚至纯色）时也能得到完整的一行色块。
 */
export function expandPalette(colors: string[], target = COLOR_WALK_SWATCH_COUNT): string[] {
  const out = [...new Set(colors.filter(Boolean))].slice(0, target)
  if (!out.length || out.length >= target) return out
  const bases = [...out]
  for (const step of SWATCH_MIX_STEPS) {
    for (const base of bases) {
      if (out.length >= target) return out
      const light = lerpColor(base, '#ffffff', step)
      if (!out.includes(light)) out.push(light)
      if (out.length >= target) return out
      const dark = lerpColor(base, '#000000', step)
      if (!out.includes(dark)) out.push(dark)
    }
  }
  return out
}

/** ColorWalk 的单张照片：objectURL、尺寸与 EXIF 拍摄信息 */
export interface ColorWalkMedia {
  file: File
  /** objectURL，供预览/裁剪/取色复用；替换媒体时释放 */
  url: string
  name: string
  width: number
  height: number
  /** EXIF 拍摄日期 YYYY-MM-DD；无则空串 */
  exifDate: string
  /** EXIF 拍摄设备（厂商 + 型号）；无则空串 */
  exifDevice: string
}

/** 量化器输出色块（只用到 hex 与像素占比） */
interface QuantizedSwatch {
  hex: string
  population: number
}

/**
 * node-vibrant 取色：六类主色调在前，再按像素占比补入量化主色，
 * 最后用明暗变体补足到 10 个（失败返回空数组）。
 */
export async function extractPalette(src: string): Promise<string[]> {
  try {
    const { Vibrant } = await import('node-vibrant/browser')
    const vibrant = Vibrant.from(src).maxColorCount(16).build()
    const palette = await vibrant.getPalette()
    const keys = ['Vibrant', 'LightVibrant', 'DarkVibrant', 'Muted', 'LightMuted', 'DarkMuted']
    const curated = keys
      .map((k) => palette[k]?.hex)
      .filter((hex): hex is string => typeof hex === 'string' && hex.length > 0)
    // getPalette 已把量化结果写入 result.colors；按像素占比降序补足主色
    const quantized = (vibrant.result?.colors ?? []) as QuantizedSwatch[]
    const dominant = quantized
      .slice()
      .sort((a, b) => b.population - a.population)
      .map((swatch) => swatch.hex)
    return expandPalette([...curated, ...dominant])
  } catch (e) {
    // 取色失败不阻断导入：调用方回退默认/手动配色
    console.warn('自动取色失败', e)
    return []
  }
}

/** 重新从当前照片提取色板 */
export async function extractMediaPalette(media: ColorWalkMedia): Promise<string[]> {
  return extractPalette(media.url)
}

/**
 * 导入 ColorWalk 照片：校验格式 → 建 objectURL → 读尺寸与 EXIF → 自动取色。
 * 失败时释放 objectURL，抛出可直接展示的中文错误。
 */
export async function prepareColorWalkMedia(
  file: File,
): Promise<{ media: ColorWalkMedia; palette: string[] }> {
  if (!isImageFile(file)) throw new Error('请选择照片文件')
  const url = URL.createObjectURL(file)
  try {
    // 尺寸/EXIF/取色互不依赖，并行读取缩短导入等待；macOS / iOS 原生支持解码 HEIC
    const [size, exif, palette] = await Promise.all([
      decodeSize(file),
      readPhotoExif(file),
      extractPalette(url),
    ])
    const media: ColorWalkMedia = {
      file,
      url,
      name: file.name,
      width: size.width,
      height: size.height,
      exifDate: exif.date,
      exifDevice: exif.device,
    }
    return { media, palette }
  } catch (e) {
    URL.revokeObjectURL(url)
    if (isHeic(file)) {
      throw new Error('当前环境不支持直接解码 HEIC/HEIF，建议在 Mac / iPhone 打开或先转为 JPG')
    }
    throw e instanceof Error ? e : new Error('照片加载失败')
  }
}