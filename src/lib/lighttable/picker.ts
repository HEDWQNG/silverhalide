/** 画幅对话框的瓦片比例尺：按对话框内容区尺寸为三组画幅框求统一的 px/mm（纯函数，参考站 §3.5 的 Mn()） */

/** 每张瓦片除画幅框外的宽度（卡片左右内边距 + 边框） */
export const TILE_CHROME_PX = 26
/** 瓦片间距 */
export const TILE_GAP_PX = 10
/** 标题、副题、组名、文字、底部按钮合计占用的高度 */
export const PICKER_RESERVED_HEIGHT_PX = 192
/** 换行后每多一行额外占用的高度（瓦片的名称与尺寸两行文字） */
export const TILE_ROW_EXTRA_PX = 32
/** 换行时一行里画幅框的宽度之和上限（mm）：据此 120 组拆成 3 + 2、宽幅组拆成 2 + 1 */
export const TILE_ROW_MAX_MM = 200
/** 每行最多瓦片数 */
const TILES_PER_ROW = 3
/** 低于此比例尺换行 */
const WRAP_THRESHOLD = 0.95
/** 换行后比例尺下限 */
const WRAP_MIN_K = 0.45

export interface TileGroup {
  tiles: readonly { width: number; height: number }[]
}

export interface TileRow {
  tiles: readonly { width: number; height: number }[]
}

export interface TileScale {
  /** 统一比例尺（px/mm） */
  k: number
  /** 是否换行（分组内超过 3 张或过宽时拆成多行） */
  wrapped: boolean
}

type Tile = { width: number; height: number }

const sumWidth = (tiles: readonly Tile[]): number => tiles.reduce((acc, t) => acc + t.width, 0)
const maxHeight = (tiles: readonly Tile[]): number => tiles.reduce((acc, t) => Math.max(acc, t.height), 0)
/** 一组拆成多行后，该组占的高度 = 组内最高行的画幅框高度 */
const tallestRowHeight = (rows: readonly TileRow[]): number => rows.reduce((acc, r) => Math.max(acc, maxHeight(r.tiles)), 0)

/** 一行瓦片放进内容区宽度时的比例尺 */
function rowWidthK(boxWidth: number, tiles: readonly Tile[]): number {
  const n = tiles.length
  return (boxWidth - n * TILE_CHROME_PX - (n - 1) * TILE_GAP_PX) / sumWidth(tiles)
}

/**
 * 把每组瓦片按顺序拆成行：每行不超过 3 张，且画幅框宽度之和不超过 TILE_ROW_MAX_MM（单张超宽的独占一行）。
 * 每组一行时等价于原分组。
 */
export function splitRows(groups: readonly TileGroup[]): TileRow[] {
  const rows: TileRow[] = []
  for (const group of groups) {
    let current: Tile[] = []
    let width = 0
    for (const tile of group.tiles) {
      if (current.length && (current.length === TILES_PER_ROW || width + tile.width > TILE_ROW_MAX_MM)) {
        rows.push({ tiles: current })
        current = []
        width = 0
      }
      current.push(tile)
      width += tile.width
    }
    if (current.length) rows.push({ tiles: current })
  }
  return rows
}

/**
 * 返回统一比例尺 k（px/mm）与是否需要换行：
 * 1. 每组一行时 k = min(各组 min(宽度约束, 高度约束), 2 × pxPerMm)，高度约束按组内画幅框最大高度计；
 * 2. k < 0.95 时换行：k = min(每一行的宽度约束, (高 − 192 − 多出的行数·行高) / Σ 每组最高行的高度)，钳到 [0.45, 2 × pxPerMm]。
 * 没有瓦片时 k = 0。
 */
export function tileScale(box: { width: number; height: number }, groups: readonly TileGroup[], pxPerMm: number): TileScale {
  const cap = 2 * pxPerMm
  const nonEmpty = groups.filter((g) => g.tiles.length > 0)
  if (!nonEmpty.length) return { k: 0, wrapped: false }

  const heightAvailable = box.height - PICKER_RESERVED_HEIGHT_PX
  let k = Math.min(
    ...nonEmpty.map((g) => Math.min(rowWidthK(box.width, g.tiles), heightAvailable / maxHeight(g.tiles))),
  )
  if (k >= WRAP_THRESHOLD) return { k: Math.min(k, cap), wrapped: false }

  const rowsPerGroup = nonEmpty.map((g) => splitRows([g]))
  const rows = rowsPerGroup.reduce((acc: TileRow[], r) => acc.concat(r), [])
  const extraRows = rows.length - nonEmpty.length
  // 每组占的高度按「组内最高的那一行」计（不是只看第一行）：契约 Σ(每组最高行的高度)
  const tallestSum = rowsPerGroup.reduce((acc, groupRows) => acc + tallestRowHeight(groupRows), 0)
  const heightK = (heightAvailable - extraRows * TILE_ROW_EXTRA_PX) / tallestSum
  k = Math.min(heightK, ...rows.map((r) => rowWidthK(box.width, r.tiles)))
  return { k: Math.min(cap, Math.max(WRAP_MIN_K, k)), wrapped: true }
}
