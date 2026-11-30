/** 从照片 EXIF 读出的拍摄信息（缺失时为空串） */
export interface PhotoExif {
  /** 拍摄日期 YYYY-MM-DD */
  date: string
  /** 拍摄设备（厂商 + 型号去重） */
  device: string
}

const pad2 = (v: number): string => String(v).padStart(2, '0')

/**
 * EXIF 日期 → YYYY-MM-DD。
 * exifr 在 translateValues=false 时返回原始字符串（形如 2024:05:20 10:30:00），
 * 也兼容 Date 与 YYYY-MM-DD。非法值返回空串。
 */
export function normalizeExifDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`
  }
  if (typeof value === 'string') {
    // 兼容个别相机不补零的写法（2023:7:4）
    const m = /^(\d{4})[:\-](\d{1,2})[:\-](\d{1,2})/.exec(value.trim())
    if (!m) return ''
    const month = Number(m[2])
    const day = Number(m[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return ''
    return `${m[1]}-${pad2(month)}-${pad2(day)}`
  }
  return ''
}

/** 清理 EXIF 文本：去引号、压缩空白 */
function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\0/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^["']+|["']+$/g, '')
    .trim()
}

/**
 * 合并厂商与型号：型号已含厂商首词（Canon EOS R5 / NIKON D850）时不再重复；
 * 否则拼成「Apple iPhone 15 Pro」。缺失任一侧时取另一侧。
 */
export function combineDevice(makeRaw: unknown, modelRaw: unknown): string {
  const make = cleanText(makeRaw)
  const model = cleanText(modelRaw)
  if (make && model) {
    const firstMakeWord = make.split(' ')[0].toLowerCase()
    if (firstMakeWord && model.toLowerCase().includes(firstMakeWord)) return model
    return `${make} ${model}`
  }
  return model || make
}

/**
 * 读取照片 EXIF 的拍摄日期与设备。
 * 取 DateTimeOriginal → CreateDate（DateTimeDigitized）→ ModifyDate（DateTime）兜底；
 * 非 JPEG/无 EXIF/解析失败都返回空串，不阻断导入。
 */
export async function readPhotoExif(file: File): Promise<PhotoExif> {
  try {
    const { parse } = await import('exifr')
    const data = await parse(file, {
      pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'Make', 'Model'],
      translateValues: false,
    })
    return {
      date: normalizeExifDate(data?.DateTimeOriginal ?? data?.CreateDate ?? data?.ModifyDate),
      device: combineDevice(data?.Make, data?.Model),
    }
  } catch {
    return { date: '', device: '' }
  }
}