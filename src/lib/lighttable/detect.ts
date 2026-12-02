/** 观片台暗片边检测：对缩到最长边 ≤ 192 px 的 RGBA 像素做纯计算，判断照片四边是否有深色片边（缩放与取像素由调用方负责） */

/** RGBA 像素：每像素 4 个分量 */
export interface Raster {
  data: ArrayLike<number>
  width: number
  height: number
}

/** 调用方先把图缩到最长边 ≤ 192 px */
export const BORDER_SAMPLE_MAX = 192
/** 边的中位亮度低于此值视为暗边 */
export const BORDER_LUMA_THRESHOLD = 0.16
/** 采样线离边缘的距离 px */
const SAMPLE_INSET_PX = 4
/** 至少这么多条边暗才判为有暗片边 */
const DARK_EDGES_NEEDED = 3

/** 第 index 个像素的 Rec.709 亮度（0..1），忽略 alpha */
function lumaAt(raster: Raster, index: number): number {
  const i = index * 4
  return (0.2126 * raster.data[i] + 0.7152 * raster.data[i + 1] + 0.0722 * raster.data[i + 2]) / 255
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 第 line 行（vertical = false）或第 line 列（vertical = true）的中位亮度 */
function lineLuma(raster: Raster, line: number, vertical: boolean): number {
  const count = vertical ? raster.height : raster.width
  const values: number[] = []
  for (let i = 0; i < count; i++) {
    const x = vertical ? line : i
    const y = vertical ? i : line
    values.push(lumaAt(raster, y * raster.width + x))
  }
  return median(values)
}

/**
 * 四条边各取向内 4 px 的整行 / 列求中位亮度（Rec.709），至少 3 条边 < 0.16 则判为有暗片边。
 * 任一边不足 10 px（放不下两条相距 4 px 的不同采样线；恰好 9 px 时首尾采样线重合）时无法判断，按没有暗片边处理。
 */
export function detectDarkBorder(raster: Raster): boolean {
  const { width, height } = raster
  if (width < 2 * SAMPLE_INSET_PX + 2 || height < 2 * SAMPLE_INSET_PX + 2) return false
  const edges = [
    lineLuma(raster, SAMPLE_INSET_PX, false),
    lineLuma(raster, height - 1 - SAMPLE_INSET_PX, false),
    lineLuma(raster, SAMPLE_INSET_PX, true),
    lineLuma(raster, width - 1 - SAMPLE_INSET_PX, true),
  ]
  let dark = 0
  for (const luma of edges) {
    if (luma < BORDER_LUMA_THRESHOLD) dark += 1
  }
  return dark >= DARK_EDGES_NEEDED
}
