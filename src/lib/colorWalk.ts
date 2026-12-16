import type { NormRect } from './crop'
import type { Rect } from '../templates/types'

/** ColorWalk 设计基准宽度（px）：字号按 width / 1000 缩放；输出高度由裁剪比例动态决定 */
export const COLOR_WALK_BASE_W = 1000
/** 输出宽度范围（px）：不低于设计宽、最高 3000，避免超大裁剪区生成过量画布 */
export const COLOR_WALK_MIN_W = COLOR_WALK_BASE_W
export const COLOR_WALK_MAX_W = 3000
/** 输出长边上限（px）：竖幅长图按比例缩到该高度，控制移动端画布内存 */
export const COLOR_WALK_MAX_EDGE = 4800

/** 标题默认值（用户可清空） */
export const COLOR_WALK_DEFAULT_TITLE = 'Colors, Moments'
/** 取色失败时的兜底配色（暖 / 冷） */
export const COLOR_WALK_DEFAULT_COLOR_1 = '#c9bba8'
export const COLOR_WALK_DEFAULT_COLOR_2 = '#8b9dc3'

/** 分割比例 / 字号 / 渐变比例滑块范围（与参考实现一致） */
export const SPLIT_MIN = 0.2
export const SPLIT_MAX = 0.75
export const FONT_SIZE_MIN = 12
export const FONT_SIZE_MAX = 72
export const FONT_SIZE_DEFAULT = 40
export const COLOR_RATIO_DEFAULT = 0.5
/** 成品宽/高下限（9:16）：竖图初始化时据此收窄分割比例，仍过长则居中裁剪原图 */
export const COLOR_WALK_MIN_ASPECT = 9 / 16

/** 海报衬线字体栈：Playfair 有则用，退回系统宋体/衬线，避免联网加载字体 */
export const COLOR_WALK_FONT = '"Playfair Display", "Songti SC", "SimSun", Georgia, serif'

/** ColorWalk 的可编辑排版设置（画布像素基准，随输出尺寸等比缩放） */
export interface ColorWalkSettings {
  /** 标题，可留空（留空只画日期/设备） */
  title: string
  /** 日期 ISO（YYYY-MM-DD），默认照片 EXIF 拍摄日期，留空隐藏 */
  date: string
  /** 是否显示拍摄设备行 */
  showDevice: boolean
  /** 拍摄设备名称（默认来自 EXIF，可自定义） */
  device: string
  /** 上半渐变区占画布高度比例（0.2–0.75） */
  split: number
  /** 标题字号（1000px 基准画布下的 px） */
  fontSize: number
  /** 渐变色起点（画布顶部） */
  color1: string
  /** 渐变色终点（按 colorRatio 与 color1 混合） */
  color2: string
  /** 渐变终点混合比例 0..1 */
  colorRatio: number
}

/** 渲染 ColorWalk 所需的全部参数（crop 为源图像素坐标） */
export interface ColorWalkRenderOptions extends ColorWalkSettings {
  crop: Rect
}

export interface Rgb {
  r: number
  g: number
  b: number
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** #rgb / #rrggbb → RGB；非法值退回黑色，供 luminance 等兜底 */
export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return { r: 0, g: 0, b: 0 }
  const raw = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1]
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  }
}

const channelHex = (v: number): string =>
  Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${channelHex(r)}${channelHex(g)}${channelHex(b)}`
}

/** 两色线性插值（t=0 取 c1，t=1 取 c2） */
export function lerpColor(c1: string, c2: string, t: number): string {
  const a = hexToRgb(c1)
  const b = hexToRgb(c2)
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1)
  return rgbToHex({
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  })
}

/** 背景亮度 → 文字色：与参考实现同一阈值（0.52），深色底用米白、浅色底用近黑 */
export function getTextColor(hex: string): string {
  const { r, g, b } = hexToRgb(hex)
  const yiq = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return yiq > 0.52 ? '#1c1917' : '#faf9f7'
}

/** 暖度（r-b）排序，取最暖/最冷两色作为渐变两端；单色时两端同色 */
export function pickColorPair(colors: string[]): { color1: string; color2: string } {
  const valid = colors.filter((c) => /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c.trim()))
  if (!valid.length) {
    return { color1: COLOR_WALK_DEFAULT_COLOR_1, color2: COLOR_WALK_DEFAULT_COLOR_2 }
  }
  let warmest = valid[0]
  let coolest = valid[0]
  let maxWarmth = -Infinity
  let minWarmth = Infinity
  for (const hex of valid) {
    const { r, b } = hexToRgb(hex)
    const warmth = r - b
    if (warmth > maxWarmth) {
      maxWarmth = warmth
      warmest = hex
    }
    if (warmth < minWarmth) {
      minWarmth = warmth
      coolest = hex
    }
  }
  return { color1: warmest, color2: coolest }
}

/** HSL（0..360 / 0..1 / 0..1）→ hex */
function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2
  let rgb: [number, number, number]
  if (hue < 60) rgb = [c, x, 0]
  else if (hue < 120) rgb = [x, c, 0]
  else if (hue < 180) rgb = [0, c, x]
  else if (hue < 240) rgb = [0, x, c]
  else if (hue < 300) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  return rgbToHex({
    r: (rgb[0] + m) * 255,
    g: (rgb[1] + m) * 255,
    b: (rgb[2] + m) * 255,
  })
}

/**
 * 随机配色：优先从自动取色的色板里抽两个不同颜色；
 * 色板不足时用暖/冷两组随机色兜底，保证「随机」始终有变化。
 */
export function randomColorPair(
  palette: string[],
  random: () => number = Math.random,
): { color1: string; color2: string } {
  const colors = palette.filter(Boolean)
  if (colors.length >= 2) {
    const i = Math.floor(random() * colors.length) % colors.length
    let j = Math.floor(random() * (colors.length - 1)) % (colors.length - 1)
    if (j >= i) j++
    return { color1: colors[i], color2: colors[j] }
  }
  const base = colors[0]
  const warm = hslToHex(15 + random() * 55, 0.24 + random() * 0.16, 0.58 + random() * 0.12)
  const cool = hslToHex(185 + random() * 80, 0.2 + random() * 0.16, 0.56 + random() * 0.12)
  if (base) return { color1: random() < 0.5 ? base : warm, color2: cool }
  return { color1: warm, color2: cool }
}

/** 本地日期 → YYYY-MM-DD（不用 toISOString，避免时区把日期推到前一天） */
export function todayIso(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const MONTH_NAMES = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
]

/** ISO 日期 → `NOVEMBER 30,2026`；空值/非法值返回空串（隐藏日期） */
export function formatColorWalkDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim())
  if (!m) return ''
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${MONTH_NAMES[month - 1]} ${day},${m[1]}`
}

/** 分割后的上下区高度（按输出高度切分，取整保证两段相加等于总高） */
export function splitHeights(height: number, split: number): { topH: number; botH: number } {
  const topH = Math.round(height * clamp(split, SPLIT_MIN, SPLIT_MAX))
  return { topH, botH: height - topH }
}

/**
 * 成品宽高比（宽/高）：裁剪区照片完整铺入下半区，上半渐变区占 split，
 * 故总高 = 照片高 / (1 - split)，即宽高比 = 裁剪区宽高比 × (1 - split)。
 */
export function colorWalkAspect(crop: Rect, split: number): number {
  const cropAspect = crop.width / Math.max(1, crop.height)
  return cropAspect * (1 - clamp(split, SPLIT_MIN, SPLIT_MAX))
}

/** 按画布宽度反推高度（与 colorWalkAspect 一致） */
export function colorWalkHeight(width: number, crop: Rect, split: number): number {
  return Math.max(1, Math.round(width / colorWalkAspect(crop, split)))
}

/** 初始化布局比较用的浮点容差：刚好卡在 9:16 时不因舍入误差误入裁剪分支 */
const LAYOUT_ASPECT_EPSILON = 1e-9

/** 导入照片 / 重置时的初始布局：分割比例 + 归一化裁剪框 */
export interface ColorWalkLayout {
  /** 上半渐变区占比（已钳制到 SPLIT_MIN..SPLIT_MAX） */
  split: number
  /** 相对整张照片的归一化裁剪框 */
  crop: NormRect
}

/**
 * 导入照片 / 重置时的初始布局：以 defaultSplit（默认 50:50）为基准，让成品宽高比
 * （裁剪区宽高比 × 照片区占比）不低于 COLOR_WALK_MIN_ASPECT：
 * 1. 先压低分割比例（不低于 SPLIT_MIN）——横图保持 defaultSplit + 整张照片，
 *    3:4 竖图降到 25:75，正方形降到 1 - 9/16；
 * 2. 分割比例触底（20%）后仍过长时，居中裁掉上下多余高度，使输出恰为 9:16。
 * 只调整初始化值，不影响用户之后的手动分割 / 裁剪。
 */
export function initialColorWalkLayout(
  width: number,
  height: number,
  defaultSplit = COLOR_RATIO_DEFAULT,
): ColorWalkLayout {
  const baseSplit = clamp(Number.isFinite(defaultSplit) ? defaultSplit : COLOR_RATIO_DEFAULT, SPLIT_MIN, SPLIT_MAX)
  // 尺寸非法（未解码 / 为 0）时无法推导比例，退回默认分割 + 整图
  if (!(width > 0) || !(height > 0)) {
    return { split: baseSplit, crop: { x: 0, y: 0, w: 1, h: 1 } }
  }
  const cropAspect = width / height
  const split = clamp(Math.min(baseSplit, 1 - COLOR_WALK_MIN_ASPECT / cropAspect), SPLIT_MIN, SPLIT_MAX)
  if (cropAspect * (1 - split) >= COLOR_WALK_MIN_ASPECT - LAYOUT_ASPECT_EPSILON) {
    return { split, crop: { x: 0, y: 0, w: 1, h: 1 } }
  }
  // 只裁高度：裁剪区需满足 targetAspect = 9:16 / 照片区占比，宽度保持整张
  const targetAspect = COLOR_WALK_MIN_ASPECT / (1 - split)
  const h = cropAspect / targetAspect
  return { split, crop: { x: 0, y: (1 - h) / 2, w: 1, h } }
}

/**
 * 导出尺寸：宽度取自裁剪区原图（1000–3000px），高度按成品宽高比推导；
 * 长边超过 4800px 时等比缩小。照片区不二次裁切，导出即裁剪区全部内容。
 */
export function colorWalkOutputSize(crop: Rect, split: number): { w: number; h: number } {
  let w = Math.round(clamp(crop.width, COLOR_WALK_MIN_W, COLOR_WALK_MAX_W))
  let h = colorWalkHeight(w, crop, split)
  if (h > COLOR_WALK_MAX_EDGE) {
    w = Math.max(1, Math.round((w * COLOR_WALK_MAX_EDGE) / h))
    h = COLOR_WALK_MAX_EDGE
  }
  return { w, h }
}

/** 预览尺寸：长边封顶（不放大），宽高比与成品一致 */
export function colorWalkPreviewSize(
  maxEdge: number,
  crop: Rect,
  split: number,
): { w: number; h: number } {
  const aspect = colorWalkAspect(crop, split)
  const edge = Math.max(1, Math.round(maxEdge))
  if (aspect >= 1) {
    return { w: edge, h: Math.max(1, Math.round(edge / aspect)) }
  }
  return { w: Math.max(1, Math.round(edge * aspect)), h: edge }
}

/** 导出文件名：标题转 slug（保留中文），空格→连字符 */
export function colorWalkFileName(title: string, ext: string): string {
  const slug = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${slug || 'color-walk'}.${ext}`
}

type LetterSpacingCtx = CanvasRenderingContext2D & { letterSpacing?: string }

/** 设置字距：仅 Chromium/Safari 新版支持，旧环境静默跳过 */
function setLetterSpacing(ctx: CanvasRenderingContext2D, value: string): void {
  const c = ctx as LetterSpacingCtx
  if ('letterSpacing' in c) c.letterSpacing = value
}

/**
 * 文案换行：优先按空格分词，单个词超宽时按字符拆（中文标题没有空格，
 * 整段会被拆成单字，保证不溢出）。ctx 需已设置好字号。
 */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    const units = paragraph.match(/[^\s]+/g) ?? []
    let line = ''
    for (const word of units) {
      const candidate = line ? `${line} ${word}` : word
      if (ctx.measureText(candidate).width <= maxW) {
        line = candidate
        continue
      }
      if (line) {
        lines.push(line)
        line = ''
      }
      if (ctx.measureText(word).width <= maxW) {
        line = word
        continue
      }
      // 单词本身超宽（长英文单词 / 中文整句）：逐字符断行
      for (const ch of word) {
        if (line && ctx.measureText(line + ch).width > maxW) {
          lines.push(line)
          line = ''
        }
        line += ch
      }
    }
    if (line) lines.push(line)
  }
  return lines
}

/** 多行文字垂直居中绘制，返回最后一行基线 */
function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  centerY: number,
  lineHeight: number,
): number {
  if (!lines.length) return centerY
  const startY = centerY - (lines.length * lineHeight) / 2 + lineHeight / 2
  lines.forEach((line, i) => ctx.fillText(line, x, startY + i * lineHeight))
  return startY + (lines.length - 1) * lineHeight
}

/**
 * 在给定画布上绘制 ColorWalk 成品：
 * 上半部垂直渐变（color1 → lerp(color1,color2,colorRatio)）承载标题/日期，
 * 下半部完整绘制裁剪区照片（调用方按 colorWalkAspect 传入画布高度，故不会二次裁切）；
 * 文字色按 color1 亮度自动取黑/白。所有尺寸按 width/1000 等比缩放，
 * 预览与导出共用同一套绘制逻辑。
 */
export function drawColorWalk(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  opts: ColorWalkRenderOptions,
  width: number,
  height: number,
): void {
  const s = width / COLOR_WALK_BASE_W
  const { topH, botH } = splitHeights(height, opts.split)

  const gradient = ctx.createLinearGradient(0, 0, 0, topH)
  gradient.addColorStop(0, opts.color1)
  gradient.addColorStop(1, lerpColor(opts.color1, opts.color2, opts.colorRatio))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, topH)

  // 照片区：裁剪后的完整画面铺入下半区。画布高度已由裁剪比例与分割比例推导，
  // 下半区宽高比与裁剪区一致，这里直接铺满即可，不再 cover 裁切。
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, topH, width, botH)
  ctx.clip()
  const crop = opts.crop
  ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, topH, width, botH)
  ctx.restore()

  const textColor = getTextColor(opts.color1)
  ctx.fillStyle = textColor
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fontSize = clamp(opts.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX) * s
  ctx.font = `400 ${fontSize}px ${COLOR_WALK_FONT}`
  setLetterSpacing(ctx, `${6 * s}px`)
  const lines = wrapText(ctx, opts.title, width * 0.7)
  const lineHeight = fontSize * 1.5
  const lastBaseline = drawLines(ctx, lines, width / 2, topH * 0.46, lineHeight)

  const dateText = formatColorWalkDate(opts.date)
  const deviceText = opts.showDevice ? opts.device.trim() : ''
  if (dateText || deviceText) {
    const ruleY = lastBaseline + 32 * s
    ctx.strokeStyle = textColor
    ctx.globalAlpha = 0.3
    ctx.lineWidth = Math.max(0.5, 0.5 * s)
    ctx.beginPath()
    ctx.moveTo(width / 2 - 40 * s, ruleY)
    ctx.lineTo(width / 2 + 40 * s, ruleY)
    ctx.stroke()
    ctx.globalAlpha = 1

    let metaY = ruleY + 28 * s
    if (dateText) {
      ctx.font = `400 ${Math.max(14, Math.round(opts.fontSize * 0.7)) * s}px ${COLOR_WALK_FONT}`
      setLetterSpacing(ctx, `${4 * s}px`)
      ctx.globalAlpha = 0.55
      ctx.fillText(dateText, width / 2, metaY)
      ctx.globalAlpha = 1
      // 设备与日期之间留出更大的呼吸空间
      metaY += 52 * s
    }

    if (deviceText) {
      const deviceFont = Math.max(12, Math.round(opts.fontSize * 0.55)) * s
      ctx.font = `400 ${deviceFont}px ${COLOR_WALK_FONT}`
      setLetterSpacing(ctx, `${3 * s}px`)
      ctx.globalAlpha = 0.5
      const deviceLines = wrapText(ctx, deviceText, width * 0.7)
      const deviceLineHeight = deviceFont * 1.45
      deviceLines.forEach((line, i) => ctx.fillText(line, width / 2, metaY + i * deviceLineHeight))
      ctx.globalAlpha = 1
    }
  }
  setLetterSpacing(ctx, '0px')
}

