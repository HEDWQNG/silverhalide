/** 判断是否为 HEIC/HEIF（MVP 不支持，导入时拦截提示） */
export function isHeic(file: File): boolean {
  return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
}

/** 判断是否为可处理的图片文件（含 HEIC：放行后由 isHeic 标记不支持，避免空 MIME 被静默丢弃） */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name)
}

/** 解码图片获取原始尺寸（优先 createImageBitmap，省内存） */
export async function decodeSize(file: File): Promise<{ width: number; height: number }> {
  if ('createImageBitmap' in window) {
    try {
      // 显式应用 EXIF 方向，与预览 <img> 及导出解码保持一致（方向自动识别依赖显示尺寸）
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const size = { width: bmp.width, height: bmp.height }
      bmp.close()
      return size
    } catch {
      // 回退到 <img> 解码
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    return { width: img.naturalWidth, height: img.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 加载 <img> 元素（用于预览渲染） */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = url
  })
}

/** 预览用图片缓存（同一 objectURL 只解码一次） */
const previewCache = new Map<string, Promise<HTMLImageElement>>()

export function getPreviewImage(url: string): Promise<HTMLImageElement> {
  let p = previewCache.get(url)
  if (!p) {
    p = loadImage(url)
    previewCache.set(url, p)
  }
  return p
}

export function releasePreviewImage(url: string): void {
  previewCache.delete(url)
}