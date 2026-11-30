import { readPhotoExif } from './exif'
import { decodeSize, isHeic, isImageFile } from './image'

/** Color Walk 的单张照片：objectURL、尺寸与 EXIF 拍摄信息 */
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

/** node-vibrant 取色：传入图片 URL，返回去重后的 hex 色板（失败返回空数组） */
export async function extractPalette(src: string): Promise<string[]> {
  try {
    const { Vibrant } = await import('node-vibrant/browser')
    const palette = await Vibrant.from(src).maxColorCount(12).getPalette()
    const keys = ['Vibrant', 'LightVibrant', 'DarkVibrant', 'Muted', 'LightMuted', 'DarkMuted']
    const colors = keys
      .map((k) => palette[k]?.hex)
      .filter((hex): hex is string => typeof hex === 'string' && hex.length > 0)
    return [...new Set(colors)]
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
 * 导入 Color Walk 照片：校验格式 → 建 objectURL → 读尺寸与 EXIF → 自动取色。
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