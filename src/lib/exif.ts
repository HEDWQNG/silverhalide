/** 从照片 EXIF 读出的拍摄信息（缺失时为空串） */
export interface PhotoExif {
  /** 拍摄日期 YYYY-MM-DD */
  date: string
  /** 拍摄设备（厂商 + 型号去重） */
  device: string
  /** 焦段展示文案（如「56 mm」，优先 35mm 等效） */
  focal: string
  /** 光圈展示文案（如「f/2.2」） */
  aperture: string
  /** 快门展示文案（如「1/900 s」「2 s」） */
  shutter: string
  /** 感光度展示文案（如「ISO 320」） */
  iso: string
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
 * 任意 EXIF 原始值 → 有限正数；缺失或非法一律返回 NaN。
 * exifr 在解析阶段就把 RATIONAL 做完除法，count=1 时直接给 number（56/1 → 56，11/5 → 2.2），
 * 分母为 0 时得 NaN（0/0）或 Infinity（n/0），都不是可用值；
 * count>1 时给数组（分数）或 TypedArray（整数，如老相机把 ISOSpeedRatings 写成 count=2 → Uint16Array(2)），两者都取首元素。
 * 真实文件里 ISO 与 35mm 等效焦段会写 0 表示「未知」，所以 0 也算缺失。
 * 字符串只作防御（exifr 对数值标签不会返回字符串），按数字解析。
 */
export function exifNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : NaN
  if (typeof value === 'string') {
    const text = value.trim()
    return text ? exifNumber(Number(text)) : NaN
  }
  if (Array.isArray(value)) return exifNumber(value[0])
  if (ArrayBuffer.isView(value)) {
    // strict 下 ArrayBufferView 没有索引签名，不能直接 [0]，先断言为可按索引读取的形态
    return exifNumber((value as unknown as ArrayLike<number>)[0])
  }
  return NaN
}

/**
 * 保留至多 1 位小数并去掉尾零：56 → "56"，23.5 → "23.5"。
 * EXIF 分数相除带来的浮点噪声（63000002/10⁷ → 6.300000190736682）也靠这一步收敛成 "6.3"。
 */
function trim1(n: number): string {
  return String(Number(n.toFixed(1)))
}

/** 焦段文案：56 → "56 mm"，23.5 → "23.5 mm"；缺失 → "" */
export function formatFocal(mm: unknown): string {
  const n = exifNumber(mm)
  return Number.isNaN(n) ? '' : `${trim1(n)} mm`
}

/** 光圈文案：2.2 → "f/2.2"，8 → "f/8"，6.300000190736682 → "f/6.3"；缺失 → "" */
export function formatAperture(f: unknown): string {
  const n = exifNumber(f)
  return Number.isNaN(n) ? '' : `f/${trim1(n)}`
}

/**
 * 快门写成分数形式的容差：1/t 四舍五入后的相对误差低于此值才写 "1/N s"。
 * 真实快门档位（1/60、1/250、1/900、1/8000…）的偏差只是浮点噪声（约 1e-16），
 * 而 0.3 s 这类非整分母秒数与最近整数的偏差都在 10% 以上，2% 足以把两类分开。
 */
const SHUTTER_FRACTION_TOLERANCE = 0.02

/**
 * 快门文案。ExposureTime 是已除好的秒数：
 * t ≥ 1 → "2 s" / "1.3 s"（至多一位小数）；
 * t < 1 → 分母 = 1/t，四舍五入后相对误差 < 2% 写 "1/900 s"，否则退回小数秒（0.3 → "0.3 s"）；缺失 → ""。
 */
export function formatShutter(seconds: unknown): string {
  const t = exifNumber(seconds)
  if (Number.isNaN(t)) return ''
  if (t >= 1) return `${trim1(t)} s`
  const denominator = 1 / t
  const rounded = Math.round(denominator)
  return Math.abs(denominator - rounded) / rounded < SHUTTER_FRACTION_TOLERANCE
    ? `1/${rounded} s`
    : `${trim1(t)} s`
}

/** 感光度文案：320 → "ISO 320"，51200 → "ISO 51200"；缺失 → "" */
export function formatIso(iso: unknown): string {
  const n = exifNumber(iso)
  return Number.isNaN(n) ? '' : `ISO ${Math.round(n)}`
}

/** 依次尝试候选值，取第一个有效正数（规则见 exifNumber）；全部缺失时返回 NaN */
function firstValidNumber(...candidates: unknown[]): number {
  for (const candidate of candidates) {
    const n = exifNumber(candidate)
    if (!Number.isNaN(n)) return n
  }
  return NaN
}

/**
 * 一次 parse 读取的标签。exifr 的 Filter 类型是可变数组 (string | number)[]，标成 as const 会报 TS2345。
 * 键名必须是 exifr 字典里的精确大小写（ISO 而非 PhotographicSensitivity、FocalLengthIn35mmFormat 而非 …Film），
 * 拼错的键会被静默忽略；pick 只认这些键名，所以 ISOSpeed / RecommendedExposureIndex 要显式列出才能当兜底。
 */
const EXIF_PICK: string[] = [
  'DateTimeOriginal',
  'CreateDate',
  'ModifyDate',
  'Make',
  'Model',
  'FocalLength',
  'FocalLengthIn35mmFormat',
  'FNumber',
  'ExposureTime',
  'ISO',
  'ISOSpeed',
  'RecommendedExposureIndex',
]

/** 全部缺失的占位结果；每次失败都返回它的浅拷贝，避免调用方改动共享对象 */
const EMPTY_EXIF: PhotoExif = { date: '', device: '', focal: '', aperture: '', shutter: '', iso: '' }

/**
 * 读取照片 EXIF 的拍摄日期、设备与拍摄参数。
 * 日期取 DateTimeOriginal → CreateDate（DateTimeDigitized）→ ModifyDate（DateTime）兜底；
 * 焦段优先 35mm 等效，缺失或非法时回退实际焦段；ISO 依次取 ISO → ISOSpeed → RecommendedExposureIndex。
 * 非 JPEG/无 EXIF（resolve undefined）、损坏数据（resolve 只含 errors 的对象）、解析失败（reject）
 * 都返回全空串，不阻断导入。parse 的返回对象不整体透出，只逐项取值。
 */
export async function readPhotoExif(file: File): Promise<PhotoExif> {
  try {
    const { parse } = await import('exifr')
    const data = (await parse(file, { pick: EXIF_PICK, translateValues: false })) as
      | Record<string, unknown>
      | undefined
    return {
      date: normalizeExifDate(data?.DateTimeOriginal ?? data?.CreateDate ?? data?.ModifyDate),
      device: combineDevice(data?.Make, data?.Model),
      focal: formatFocal(firstValidNumber(data?.FocalLengthIn35mmFormat, data?.FocalLength)),
      aperture: formatAperture(data?.FNumber),
      shutter: formatShutter(data?.ExposureTime),
      iso: formatIso(firstValidNumber(data?.ISO, data?.ISOSpeed, data?.RecommendedExposureIndex)),
    }
  } catch {
    return { ...EMPTY_EXIF }
  }
}
