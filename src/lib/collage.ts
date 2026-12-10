import type { Rect } from '../templates/types'
import { canvasToBlob, DEFAULT_JPEG_QUALITY } from './render'
import { saveOutput, type SaveTarget } from './save'

/** 归一化拼图槽位（0..1 逻辑画布坐标） */
export interface CollageSlot {
  x: number
  y: number
  w: number
  h: number
}

/** 宫格拼图版式定义 */
export interface CollageLayout {
  id: string
  name: string
  /** equal = 等大均分网格；mixed = 大小混排创意版式 */
  kind: 'equal' | 'mixed'
  slots: CollageSlot[]
}

/** 单格内图片构图参数（cover 居中基准上的缩放与平移） */
export interface CellTransform {
  /** 缩放倍率 1..4（1 = 刚好铺满槽位） */
  zoom: number
  /** 水平偏移 -1..1（0 = 居中，-1 = 最左，1 = 最右） */
  panX: number
  /** 垂直偏移 -1..1（0 = 居中，-1 = 最上，1 = 最下） */
  panY: number
}

export const DEFAULT_TRANSFORM: CellTransform = { zoom: 1, panX: 0, panY: 0 }

/**
 * 一批图片 id 在列表里的序号（1 起，按传入顺序；不在列表里的 id 跳过）：
 * 拼图 / 长拼图舞台解码失败时，提示「第几张」用
 */
export function itemPositions(items: ReadonlyArray<{ id: string }>, ids: ReadonlyArray<string>): number[] {
  return ids.map((id) => items.findIndex((it) => it.id === id) + 1).filter((n) => n > 0)
}

/** 主流拼图画布宽高比预设（参考醒图 / 美图秀秀 / Ins / 小红书） */
export interface AspectPreset {
  id: string
  label: string
  desc: string
  /** 宽 / 高 */
  ratio: number
}

export const COLLAGE_ASPECT_PRESETS: ReadonlyArray<AspectPreset> = [
  { id: '1:1', label: '1:1', desc: '正方 · 朋友圈', ratio: 1 },
  { id: '3:4', label: '3:4', desc: '竖版 · 小红书', ratio: 3 / 4 },
  { id: '4:3', label: '4:3', desc: '横版 · 经典', ratio: 4 / 3 },
  { id: '9:16', label: '9:16', desc: '全屏竖版', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', desc: '宽屏横版', ratio: 16 / 9 },
  { id: '2:3', label: '2:3', desc: '相机竖画幅', ratio: 2 / 3 },
  { id: '3:2', label: '3:2', desc: '相机横画幅', ratio: 3 / 2 },
]

/** 背景色快捷预设 */
export const BG_PRESETS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: '纯白', hex: '#ffffff' },
  { label: '纯黑', hex: '#000000' },
  { label: '暗房灰', hex: '#1a1a1a' },
  { label: '奶油白', hex: '#f5f2eb' },
  { label: '复古米', hex: '#ebe4d5' },
]

/** 宫格拼图全局样式设置 */
export interface CollageSettings {
  aspectId: string
  /** 外边距百分比（相对画布短边，0..12） */
  paddingPct: number
  /** 格子间距百分比（相对画布短边，0..6） */
  gapPct: number
  /** 格子圆角百分比（相对槽位短边，0..25） */
  radiusPct: number
  /** 画布背景色 */
  bgColor: string
  /** 导出短边基准像素（1440 / 2160 / 3240） */
  exportShortEdge: number
}

export const DEFAULT_COLLAGE_SETTINGS: CollageSettings = {
  aspectId: '3:4',
  paddingPct: 3,
  gapPct: 1.5,
  radiusPct: 0,
  bgColor: '#ffffff',
  exportShortEdge: 2160,
}

/** 长拼图单图比例预设（特别是 3 张横图竖拼成手机竖屏场景） */
export interface StitchItemAspectPreset {
  id: string
  label: string
  /** null 表示保持每张照片各自原始宽高比 */
  ratio: number | null
}

export const STITCH_ITEM_ASPECTS: ReadonlyArray<StitchItemAspectPreset> = [
  { id: '16:9', label: '16:9 宽屏', ratio: 16 / 9 },
  { id: '3:2', label: '3:2 相机横幅', ratio: 3 / 2 },
  { id: '2.35:1', label: '2.35:1 电影宽幅', ratio: 2.35 },
  { id: '4:3', label: '4:3 经典横幅', ratio: 4 / 3 },
  { id: '21:9', label: '21:9 超宽银幕', ratio: 21 / 9 },
  { id: 'original', label: '原图比例', ratio: null },
  { id: '1:1', label: '1:1 正方', ratio: 1 },
]

/** 长拼图样式设置 */
export interface LongStitchSettings {
  /** vertical = 横图上下竖拼（手机竖屏观看）；horizontal = 左右横拼长卷 */
  direction: 'vertical' | 'horizontal'
  /** 单张画幅锁定比例 id（见 STITCH_ITEM_ASPECTS） */
  itemAspectId: string
  /** 外边距百分比（相对短边基准，0..12） */
  paddingPct: number
  /** 图片间距百分比（相对短边基准，0..8） */
  gapPct: number
  /** 圆角百分比（相对单图短边，0..20） */
  radiusPct: number
  /** 背景色 */
  bgColor: string
  /** 交叉轴（竖拼为宽度，横拼为高度）导出像素 */
  crossAxisPx: number
}

export const DEFAULT_LONG_STITCH_SETTINGS: LongStitchSettings = {
  direction: 'vertical',
  itemAspectId: '16:9',
  paddingPct: 2,
  gapPct: 1.2,
  radiusPct: 0,
  bgColor: '#000000',
  crossAxisPx: 2160,
}

/** Canvas 硬件安全长边上限（兼容 iOS Safari 与移动端显存） */
export const MAX_COLLAGE_CANVAS_EDGE = 8192

/** 生成均匀网格槽位（count 不能整除 cols 时，按行均匀分配并铺满每行全宽，绝不留空洞） */
export function buildBalancedGridSlots(count: number, cols: number): CollageSlot[] {
  if (count <= 0) return []
  const safeCols = Math.max(1, Math.min(count, Math.round(cols)))
  const rows = Math.ceil(count / safeCols)
  const basePerRow = Math.floor(count / rows)
  const extra = count % rows
  const slots: CollageSlot[] = []
  const rowH = 1 / rows
  for (let r = 0; r < rows; r++) {
    // 余数分配给靠后的行（例如 5 张 2 行 → 上 2 下 3，视觉重心更稳）
    const nInRow = r >= rows - extra ? basePerRow + 1 : basePerRow
    const colW = 1 / nInRow
    for (let c = 0; c < nInRow; c++) {
      slots.push({
        x: c * colW,
        y: r * rowH,
        w: colW,
        h: rowH,
      })
    }
  }
  return slots
}

/** 把子网格嵌入父区域 rect 内 */
function mapSubSlots(sub: CollageSlot[], area: CollageSlot): CollageSlot[] {
  return sub.map((s) => ({
    x: area.x + s.x * area.w,
    y: area.y + s.y * area.h,
    w: s.w * area.w,
    h: s.h * area.h,
  }))
}

/** 生成杂志风错落行槽位（每行不等宽权重，覆盖任意张数 N >= 3） */
function buildMagazineSlots(count: number, cols: number): CollageSlot[] {
  const safeCols = Math.max(2, Math.min(count, cols))
  const rows = Math.ceil(count / safeCols)
  const basePerRow = Math.floor(count / rows)
  const extra = count % rows
  const slots: CollageSlot[] = []
  const rowH = 1 / rows
  const weightPatterns: Record<number, number[][]> = {
    2: [
      [0.62, 0.38],
      [0.38, 0.62],
    ],
    3: [
      [0.46, 0.27, 0.27],
      [0.27, 0.46, 0.27],
      [0.27, 0.27, 0.46],
    ],
    4: [
      [0.37, 0.21, 0.21, 0.21],
      [0.21, 0.21, 0.37, 0.21],
    ],
  }
  for (let r = 0; r < rows; r++) {
    const nInRow = r >= rows - extra ? basePerRow + 1 : basePerRow
    const patterns = weightPatterns[nInRow]
    const weights = patterns ? patterns[r % patterns.length] : Array.from({ length: nInRow }, () => 1 / nInRow)
    let accX = 0
    for (let c = 0; c < nInRow; c++) {
      const w = c === nInRow - 1 ? 1 - accX : weights[c]
      slots.push({ x: accX, y: r * rowH, w, h: rowH })
      accX += w
    }
  }
  return slots
}

/** 精心调校的 1~9 宫格主流等大 + 大小混排预设 */
function curatedLayouts(count: number): CollageLayout[] {
  switch (count) {
    case 1:
      return [{ id: '1-single', name: '单图画框', kind: 'equal', slots: [{ x: 0, y: 0, w: 1, h: 1 }] }]
    case 2:
      return [
        { id: '2-lr', name: '左右双拼', kind: 'equal', slots: buildBalancedGridSlots(2, 2) },
        { id: '2-tb', name: '上下双拼', kind: 'equal', slots: buildBalancedGridSlots(2, 1) },
        {
          id: '2-hero-top',
          name: '上大下小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.65 },
            { x: 0, y: 0.65, w: 1, h: 0.35 },
          ],
        },
        {
          id: '2-hero-left',
          name: '左大右小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.65, h: 1 },
            { x: 0.65, y: 0, w: 0.35, h: 1 },
          ],
        },
      ]
    case 3:
      return [
        { id: '3-rows', name: '竖排三连', kind: 'equal', slots: buildBalancedGridSlots(3, 1) },
        { id: '3-cols', name: '横排三列', kind: 'equal', slots: buildBalancedGridSlots(3, 3) },
        {
          id: '3-left-hero',
          name: '左1大+右2小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.62, h: 1 },
            { x: 0.62, y: 0, w: 0.38, h: 0.5 },
            { x: 0.62, y: 0.5, w: 0.38, h: 0.5 },
          ],
        },
        {
          id: '3-top-hero',
          name: '上1大+下2小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.62 },
            { x: 0, y: 0.62, w: 0.5, h: 0.38 },
            { x: 0.5, y: 0.62, w: 0.5, h: 0.38 },
          ],
        },
        {
          id: '3-bottom-hero',
          name: '上2小+下1大',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.5, h: 0.38 },
            { x: 0.5, y: 0, w: 0.5, h: 0.38 },
            { x: 0, y: 0.38, w: 1, h: 0.62 },
          ],
        },
      ]
    case 4:
      return [
        { id: '4-grid-2x2', name: '经典四宫格 (2×2)', kind: 'equal', slots: buildBalancedGridSlots(4, 2) },
        { id: '4-rows-1x4', name: '竖向四连 (1×4)', kind: 'equal', slots: buildBalancedGridSlots(4, 1) },
        { id: '4-cols-4x1', name: '横向四列 (4×1)', kind: 'equal', slots: buildBalancedGridSlots(4, 4) },
        {
          id: '4-left-hero',
          name: '左1大+右3小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.64, h: 1 },
            { x: 0.64, y: 0, w: 0.36, h: 1 / 3 },
            { x: 0.64, y: 1 / 3, w: 0.36, h: 1 / 3 },
            { x: 0.64, y: 2 / 3, w: 0.36, h: 1 / 3 },
          ],
        },
        {
          id: '4-right-hero',
          name: '右1大+左3小',
          kind: 'mixed',
          slots: [
            { x: 0.36, y: 0, w: 0.64, h: 1 },
            { x: 0, y: 0, w: 0.36, h: 1 / 3 },
            { x: 0, y: 1 / 3, w: 0.36, h: 1 / 3 },
            { x: 0, y: 2 / 3, w: 0.36, h: 1 / 3 },
          ],
        },
        {
          id: '4-top-hero',
          name: '上1大+下3小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.64 },
            { x: 0, y: 0.64, w: 1 / 3, h: 0.36 },
            { x: 1 / 3, y: 0.64, w: 1 / 3, h: 0.36 },
            { x: 2 / 3, y: 0.64, w: 1 / 3, h: 0.36 },
          ],
        },
        {
          id: '4-bottom-hero',
          name: '下1大+上3小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1 / 3, h: 0.36 },
            { x: 1 / 3, y: 0, w: 1 / 3, h: 0.36 },
            { x: 2 / 3, y: 0, w: 1 / 3, h: 0.36 },
            { x: 0, y: 0.36, w: 1, h: 0.64 },
          ],
        },
        {
          id: '4-magazine',
          name: '杂志错位四格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.62, h: 0.54 },
            { x: 0.62, y: 0, w: 0.38, h: 0.54 },
            { x: 0, y: 0.54, w: 0.38, h: 0.46 },
            { x: 0.38, y: 0.54, w: 0.62, h: 0.46 },
          ],
        },
      ]
    case 5:
      return [
        { id: '5-2plus3', name: '上2下3排布', kind: 'mixed', slots: buildBalancedGridSlots(5, 3) },
        {
          id: '5-left-hero',
          name: '左1大+右4宫格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.55, h: 1 },
            ...mapSubSlots(buildBalancedGridSlots(4, 2), { x: 0.55, y: 0, w: 0.45, h: 1 }),
          ],
        },
        {
          id: '5-top-hero',
          name: '上1大+下4宫格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.56 },
            ...mapSubSlots(buildBalancedGridSlots(4, 4), { x: 0, y: 0.56, w: 1, h: 0.44 }),
          ],
        },
      ]
    case 6:
      return [
        { id: '6-grid-2x3', name: '经典六宫格 (2×3)', kind: 'equal', slots: buildBalancedGridSlots(6, 2) },
        { id: '6-grid-3x2', name: '横版六宫格 (3×2)', kind: 'equal', slots: buildBalancedGridSlots(6, 3) },
        {
          id: '6-tl-hero',
          name: '左上1大+5小环绕',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 2 / 3, h: 2 / 3 },
            { x: 2 / 3, y: 0, w: 1 / 3, h: 1 / 3 },
            { x: 2 / 3, y: 1 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 0, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 1 / 3, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 2 / 3, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
          ],
        },
        {
          id: '6-tr-hero',
          name: '右上1大+5小环绕',
          kind: 'mixed',
          slots: [
            { x: 1 / 3, y: 0, w: 2 / 3, h: 2 / 3 },
            { x: 0, y: 0, w: 1 / 3, h: 1 / 3 },
            { x: 0, y: 1 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 0, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 1 / 3, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
            { x: 2 / 3, y: 2 / 3, w: 1 / 3, h: 1 / 3 },
          ],
        },
        {
          id: '6-center-band',
          name: '中1大+上下分列',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.5, h: 0.25 },
            { x: 0.5, y: 0, w: 0.5, h: 0.25 },
            { x: 0, y: 0.25, w: 1, h: 0.5 },
            { x: 0, y: 0.75, w: 1 / 3, h: 0.25 },
            { x: 1 / 3, y: 0.75, w: 1 / 3, h: 0.25 },
            { x: 2 / 3, y: 0.75, w: 1 / 3, h: 0.25 },
          ],
        },
        {
          id: '6-dual-hero',
          name: '双主图2大+4小',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 2 / 3, h: 0.5 },
            { x: 2 / 3, y: 0, w: 1 / 3, h: 0.25 },
            { x: 2 / 3, y: 0.25, w: 1 / 3, h: 0.25 },
            { x: 0, y: 0.5, w: 1 / 3, h: 0.25 },
            { x: 0, y: 0.75, w: 1 / 3, h: 0.25 },
            { x: 1 / 3, y: 0.5, w: 2 / 3, h: 0.5 },
          ],
        },
      ]
    case 7:
      return [
        { id: '7-3plus4', name: '上3下4网格', kind: 'mixed', slots: buildBalancedGridSlots(7, 4) },
        {
          id: '7-top-hero',
          name: '上1大+下6宫格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.45 },
            ...mapSubSlots(buildBalancedGridSlots(6, 3), { x: 0, y: 0.45, w: 1, h: 0.55 }),
          ],
        },
      ]
    case 8:
      return [
        { id: '8-grid-2x4', name: '竖版八宫格 (2×4)', kind: 'equal', slots: buildBalancedGridSlots(8, 2) },
        { id: '8-grid-4x2', name: '横版八宫格 (4×2)', kind: 'equal', slots: buildBalancedGridSlots(8, 4) },
        {
          id: '8-top2-bot6',
          name: '上2大+下6宫格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 0.5, h: 0.44 },
            { x: 0.5, y: 0, w: 0.5, h: 0.44 },
            ...mapSubSlots(buildBalancedGridSlots(6, 3), { x: 0, y: 0.44, w: 1, h: 0.56 }),
          ],
        },
      ]
    case 9:
      return [
        { id: '9-grid-3x3', name: '经典九宫格 (3×3)', kind: 'equal', slots: buildBalancedGridSlots(9, 3) },
        {
          id: '9-center-hero',
          name: '中心C位1大+8小',
          kind: 'mixed',
          slots: [
            // 顶排 3 格
            { x: 0, y: 0, w: 1 / 3, h: 0.24 },
            { x: 1 / 3, y: 0, w: 1 / 3, h: 0.24 },
            { x: 2 / 3, y: 0, w: 1 / 3, h: 0.24 },
            // 中排：左小 + 中心主图 + 右小
            { x: 0, y: 0.24, w: 0.22, h: 0.52 },
            { x: 0.22, y: 0.24, w: 0.56, h: 0.52 },
            { x: 0.78, y: 0.24, w: 0.22, h: 0.52 },
            // 底排 3 格
            { x: 0, y: 0.76, w: 1 / 3, h: 0.24 },
            { x: 1 / 3, y: 0.76, w: 1 / 3, h: 0.24 },
            { x: 2 / 3, y: 0.76, w: 1 / 3, h: 0.24 },
          ],
        },
        {
          id: '9-tl-hero',
          name: '左上1大+8小环绕',
          kind: 'mixed',
          slots: [
            // 左上主图 + 右侧 3 格
            { x: 0, y: 0, w: 0.64, h: 0.56 },
            { x: 0.64, y: 0, w: 0.36, h: 0.56 / 3 },
            { x: 0.64, y: 0.56 / 3, w: 0.36, h: 0.56 / 3 },
            { x: 0.64, y: (0.56 * 2) / 3, w: 0.36, h: 0.56 / 3 },
            // 下半 2+3 排布（5 格）
            ...mapSubSlots(buildBalancedGridSlots(5, 3), { x: 0, y: 0.56, w: 1, h: 0.44 }),
          ],
        },
        {
          id: '9-top-banner',
          name: '上1横幅+下8宫格',
          kind: 'mixed',
          slots: [
            { x: 0, y: 0, w: 1, h: 0.44 },
            ...mapSubSlots(buildBalancedGridSlots(8, 4), { x: 0, y: 0.44, w: 1, h: 0.56 }),
          ],
        },
        {
          id: '9-magazine',
          name: '杂志错落九宫格',
          kind: 'mixed',
          slots: buildMagazineSlots(9, 3),
        },
      ]
    default:
      return []
  }
}

/**
 * 获取任意图片数量（1..N）可用的全部拼图版式：
 * 1~9 张优先返回精心设计的等大/大小混排模板，同时对任意张数自动补充多列智能网格与首图C位/杂志错落版式。
 */
export function getLayoutsForCount(count: number): CollageLayout[] {
  if (count <= 0) return []
  const list = [...curatedLayouts(count)]
  const seenIds = new Set(list.map((l) => l.id))

  // 对任意数量（尤其 >=5 或 >=10 张）补充多列智能网格与创意大小混排
  if (count >= 5) {
    const autoCols = Math.ceil(Math.sqrt(count))
    const colCandidates = [...new Set([autoCols, 2, 3, 4, 5].filter((c) => c >= 2 && c <= count))]
    for (const cols of colCandidates) {
      const id = `auto-grid-${count}-c${cols}`
      // 若已有同列数标准网格则跳过重复
      const duplicate = list.some(
        (l) => l.id.includes(`${cols}x`) || (count === 9 && cols === 3) || (count === 6 && (cols === 2 || cols === 3)),
      )
      if (!duplicate && !seenIds.has(id)) {
        const isExact = count % cols === 0
        list.push({
          id,
          name: isExact ? `均分网格 (${cols}×${count / cols})` : `${cols}列智能网格`,
          kind: isExact ? 'equal' : 'mixed',
          slots: buildBalancedGridSlots(count, cols),
        })
        seenIds.add(id)
      }
    }

    if (count >= 10) {
      const restCols = Math.ceil(Math.sqrt(count - 1))
      list.push({
        id: `auto-hero-top-${count}`,
        name: '首图C位大图+网格',
        kind: 'mixed',
        slots: [
          { x: 0, y: 0, w: 1, h: 0.38 },
          ...mapSubSlots(buildBalancedGridSlots(count - 1, restCols), { x: 0, y: 0.38, w: 1, h: 0.62 }),
        ],
      })
      list.push({
        id: `auto-magazine-${count}`,
        name: '杂志错落排布',
        kind: 'mixed',
        slots: buildMagazineSlots(count, Math.min(4, autoCols)),
      })
    }
  }

  return list
}

/** 取画布宽高比数值 */
export function getCollageAspectRatio(aspectId: string): number {
  return COLLAGE_ASPECT_PRESETS.find((p) => p.id === aspectId)?.ratio ?? 3 / 4
}

/** 根据画布比例与目标短边计算宫格画布像素宽高（自动钳制在硬件安全长边内） */
export function collageCanvasSize(aspectRatio: number, shortEdgePx: number): { w: number; h: number } {
  const safeShort = Math.max(64, Math.round(shortEdgePx))
  let w = aspectRatio >= 1 ? Math.round(safeShort * aspectRatio) : safeShort
  let h = aspectRatio >= 1 ? safeShort : Math.round(safeShort / aspectRatio)
  const maxDim = Math.max(w, h)
  if (maxDim > MAX_COLLAGE_CANVAS_EDGE) {
    const s = MAX_COLLAGE_CANVAS_EDGE / maxDim
    w = Math.max(1, Math.round(w * s))
    h = Math.max(1, Math.round(h * s))
  }
  return { w, h }
}

/**
 * 将归一化槽位映射为精确像素矩形：
 * X(u) = padPx + u * (innerW + gapPx)，宽 = span * (innerW + gapPx) - gapPx。
 * 保证外缘恒等于 padPx，且任意跨行/跨列大格与相邻小格接缝间距恒等于 gapPx、边缘像素级严格对齐。
 */
export function computeSlotRects(
  slots: CollageSlot[],
  canvasW: number,
  canvasH: number,
  paddingPct: number,
  gapPct: number,
): Rect[] {
  const short = Math.min(canvasW, canvasH)
  const padPx = Math.round(((Math.max(0, Math.min(20, paddingPct))) / 100) * short)
  const gapPx = Math.round(((Math.max(0, Math.min(12, gapPct))) / 100) * short)
  const innerW = Math.max(1, canvasW - 2 * padPx)
  const innerH = Math.max(1, canvasH - 2 * padPx)
  const spanW = innerW + gapPx
  const spanH = innerH + gapPx

  return slots.map((s) => {
    const x0 = padPx + s.x * spanW
    const y0 = padPx + s.y * spanH
    const x1 = padPx + (s.x + s.w) * spanW - gapPx
    const y1 = padPx + (s.y + s.h) * spanH - gapPx
    return {
      x: x0,
      y: y0,
      width: Math.max(1, x1 - x0),
      height: Math.max(1, y1 - y0),
    }
  })
}

/**
 * 计算单格内 cover + 缩放平移对应的源图裁剪矩形：
 * 保证源图采样区始终严格落在 [0, srcW] × [0, srcH] 内，绝不露底。
 */
export function computeCoverSourceRect(
  srcW: number,
  srcH: number,
  destW: number,
  destH: number,
  transform: CellTransform = DEFAULT_TRANSFORM,
): Rect {
  const safeSrcW = Math.max(1, srcW)
  const safeSrcH = Math.max(1, srcH)
  const destAspect = Math.max(0.01, destW / Math.max(1, destH))
  const srcAspect = safeSrcW / safeSrcH

  let baseW: number
  let baseH: number
  if (srcAspect > destAspect) {
    baseH = safeSrcH
    baseW = safeSrcH * destAspect
  } else {
    baseW = safeSrcW
    baseH = safeSrcW / destAspect
  }

  const zoom = Number.isFinite(transform.zoom) ? Math.min(4, Math.max(1, transform.zoom)) : 1
  const panX = Number.isFinite(transform.panX) ? Math.min(1, Math.max(-1, transform.panX)) : 0
  const panY = Number.isFinite(transform.panY) ? Math.min(1, Math.max(-1, transform.panY)) : 0

  const cropW = Math.max(1, baseW / zoom)
  const cropH = Math.max(1, baseH / zoom)
  const slackX = Math.max(0, (safeSrcW - cropW) / 2)
  const slackY = Math.max(0, (safeSrcH - cropH) / 2)

  return {
    x: slackX + panX * slackX,
    y: slackY + panY * slackY,
    width: cropW,
    height: cropH,
  }
}

/** 圆角矩形裁剪路径 */
function clipRoundedRect(ctx: CanvasRenderingContext2D, r: Rect, radiusPx: number): void {
  const rr = Math.min(Math.max(0, radiusPx), r.width / 2, r.height / 2)
  ctx.beginPath()
  if (rr <= 0.5) {
    ctx.rect(r.x, r.y, r.width, r.height)
  } else {
    ctx.moveTo(r.x + rr, r.y)
    ctx.arcTo(r.x + r.width, r.y, r.x + r.width, r.y + r.height, rr)
    ctx.arcTo(r.x + r.width, r.y + r.height, r.x, r.y + r.height, rr)
    ctx.arcTo(r.x, r.y + r.height, r.x, r.y, rr)
    ctx.arcTo(r.x, r.y, r.x + r.width, r.y, rr)
    ctx.closePath()
  }
  ctx.clip()
}

export interface RenderCellInput {
  source: CanvasImageSource
  srcW: number
  srcH: number
  transform: CellTransform
}

/** 渲染宫格拼图到 Canvas（预览与高清导出共用同一套几何与绘制管线） */
export function renderGridCollage(
  cells: RenderCellInput[],
  slots: CollageSlot[],
  settings: CollageSettings,
  shortEdgeOverride?: number,
): { canvas: HTMLCanvasElement; rects: Rect[] } {
  const aspect = getCollageAspectRatio(settings.aspectId)
  const { w, h } = collageCanvasSize(aspect, shortEdgeOverride ?? settings.exportShortEdge)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = settings.bgColor || '#ffffff'
  ctx.fillRect(0, 0, w, h)

  const rects = computeSlotRects(slots, w, h, settings.paddingPct, settings.gapPct)
  const count = Math.min(cells.length, rects.length)
  for (let i = 0; i < count; i++) {
    const cell = cells[i]
    const rect = rects[i]
    const srcRect = computeCoverSourceRect(cell.srcW, cell.srcH, rect.width, rect.height, cell.transform)
    const radiusPx = (Math.max(0, settings.radiusPct) / 100) * Math.min(rect.width, rect.height)
    ctx.save()
    clipRoundedRect(ctx, rect, radiusPx)
    ctx.drawImage(
      cell.source,
      srcRect.x,
      srcRect.y,
      srcRect.width,
      srcRect.height,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
    )
    ctx.restore()
  }

  return { canvas, rects }
}

/** 取长拼图单张比例数值（null 表示跟随各图原始比例） */
export function getStitchItemAspect(itemAspectId: string): number | null {
  const found = STITCH_ITEM_ASPECTS.find((a) => a.id === itemAspectId)
  return found ? found.ratio : 16 / 9
}

/**
 * 计算长拼图（竖向横图拼竖屏 / 横向长卷）的画布总尺寸与每张照片的目标像素矩形。
 * - vertical：所有照片等宽对齐，上下依次排布（例如 3 张 16:9 横图竖拼 → 约 9:15.2 手机竖屏大图）
 * - horizontal：所有照片等高对齐，左右依次排布
 */
export function computeLongStitchLayout(
  items: ReadonlyArray<{ width: number; height: number }>,
  settings: LongStitchSettings,
  crossAxisOverride?: number,
): { canvasW: number; canvasH: number; rects: Rect[] } {
  const baseCross = Math.max(64, Math.round(crossAxisOverride ?? settings.crossAxisPx))
  if (items.length === 0) {
    return { canvasW: baseCross, canvasH: baseCross, rects: [] }
  }

  const fixedRatio = getStitchItemAspect(settings.itemAspectId)
  const padRef = Math.round(((Math.max(0, Math.min(15, settings.paddingPct))) / 100) * baseCross)
  const gapRef = Math.round(((Math.max(0, Math.min(10, settings.gapPct))) / 100) * baseCross)
  const innerCross = Math.max(16, baseCross - 2 * padRef)

  if (settings.direction === 'vertical') {
    const rawHeights = items.map((it) => {
      const r = fixedRatio ?? Math.max(0.1, it.width / Math.max(1, it.height))
      return innerCross / r
    })
    const rawTotalH = 2 * padRef + rawHeights.reduce((a, b) => a + b, 0) + gapRef * Math.max(0, items.length - 1)
    const maxDim = Math.max(baseCross, rawTotalH)
    const scale = maxDim > MAX_COLLAGE_CANVAS_EDGE ? MAX_COLLAGE_CANVAS_EDGE / maxDim : 1

    const canvasW = Math.max(1, Math.floor(baseCross * scale))
    const canvasH = Math.max(1, Math.min(MAX_COLLAGE_CANVAS_EDGE, Math.round(rawTotalH * scale)))
    const pad = Math.floor(padRef * scale)
    const itemW = Math.max(1, canvasW - 2 * pad)

    const rects: Rect[] = []
    let cursorFloat = padRef * scale
    const gapFloat = gapRef * scale
    for (let i = 0; i < items.length; i++) {
      const y0 = Math.round(cursorFloat)
      const nextFloat = cursorFloat + rawHeights[i] * scale
      const y1 = i === items.length - 1 ? Math.max(y0 + 1, canvasH - pad) : Math.max(y0 + 1, Math.round(nextFloat))
      rects.push({ x: pad, y: y0, width: itemW, height: y1 - y0 })
      cursorFloat = nextFloat + gapFloat
    }
    return { canvasW, canvasH, rects }
  }

  // horizontal 长卷
  const rawWidths = items.map((it) => {
    const r = fixedRatio ?? Math.max(0.1, it.width / Math.max(1, it.height))
    return innerCross * r
  })
  const rawTotalW = 2 * padRef + rawWidths.reduce((a, b) => a + b, 0) + gapRef * Math.max(0, items.length - 1)
  const maxDim = Math.max(baseCross, rawTotalW)
  const scale = maxDim > MAX_COLLAGE_CANVAS_EDGE ? MAX_COLLAGE_CANVAS_EDGE / maxDim : 1

  const canvasH = Math.max(1, Math.floor(baseCross * scale))
  const canvasW = Math.max(1, Math.min(MAX_COLLAGE_CANVAS_EDGE, Math.round(rawTotalW * scale)))
  const pad = Math.floor(padRef * scale)
  const itemH = Math.max(1, canvasH - 2 * pad)

  const rects: Rect[] = []
  let cursorFloat = padRef * scale
  const gapFloat = gapRef * scale
  for (let i = 0; i < items.length; i++) {
    const x0 = Math.round(cursorFloat)
    const nextFloat = cursorFloat + rawWidths[i] * scale
    const x1 = i === items.length - 1 ? Math.max(x0 + 1, canvasW - pad) : Math.max(x0 + 1, Math.round(nextFloat))
    rects.push({ x: x0, y: pad, width: x1 - x0, height: itemH })
    cursorFloat = nextFloat + gapFloat
  }
  return { canvasW, canvasH, rects }
}

/** 渲染长拼图到 Canvas */
export function renderLongStitch(
  cells: RenderCellInput[],
  settings: LongStitchSettings,
  crossAxisOverride?: number,
): { canvas: HTMLCanvasElement; rects: Rect[] } {
  const { canvasW, canvasH, rects } = computeLongStitchLayout(
    cells.map((c) => ({ width: c.srcW, height: c.srcH })),
    settings,
    crossAxisOverride,
  )
  const canvas = document.createElement('canvas')
  canvas.width = canvasW
  canvas.height = canvasH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = settings.bgColor || '#000000'
  ctx.fillRect(0, 0, canvasW, canvasH)

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]
    const rect = rects[i]
    const srcRect = computeCoverSourceRect(cell.srcW, cell.srcH, rect.width, rect.height, cell.transform)
    const radiusPx = (Math.max(0, settings.radiusPct) / 100) * Math.min(rect.width, rect.height)
    ctx.save()
    clipRoundedRect(ctx, rect, radiusPx)
    ctx.drawImage(
      cell.source,
      srcRect.x,
      srcRect.y,
      srcRect.width,
      srcRect.height,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
    )
    ctx.restore()
  }

  return { canvas, rects }
}

/** 导出拼图或长拼图 Canvas 到本地下载 / 相册 / 分享面板 */
export async function exportCollageCanvas(
  canvas: HTMLCanvasElement,
  prefix: 'collage' | 'stitch',
  format: 'jpeg' | 'png',
  quality: number = DEFAULT_JPEG_QUALITY,
): Promise<{ target: SaveTarget; name: string }> {
  const blob = await canvasToBlob(canvas, format, quality)
  const ext = format === 'jpeg' ? 'jpg' : 'png'
  const name = `silverhalide_${prefix}_${canvas.width}x${canvas.height}_${Date.now()}.${ext}`
  const target = await saveOutput(blob, name)
  return { target, name }
}
