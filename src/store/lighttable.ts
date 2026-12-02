/** 观片台 store：照片项、选中、工具与提示，以及上台 / 变换 / 取下 / 删除等薄动作（解码由调用方注入，本文件不 import images.ts） */

import { create } from 'zustand'
import { isImageFile } from '../lib/image'
import {
  baseFrameOf,
  chooseFrame,
  frameOf,
  getFormat,
  scaleLimits,
  snapScale,
  type FormatId,
  type FrameChoice,
  type KindFilter,
} from '../lib/lighttable/formats'
import { clampToTable, findPlacement, remapPosition, type PlacedFilm, type TableOrientation, type Vec2 } from '../lib/lighttable/geometry'

/** 台上照片的毫米尺寸：契约约定从 store 导出；算法在 formats.ts，与持久化恢复共用一份 */
export { frameOf }
/** 照片尺寸范围常量定义在 formats.ts，store 按契约转发导出（使用方的导入路径不变） */
export { FREE_LONG_SIDE_MM, MAX_LONG_SIDE_MM, MIN_SHORT_SIDE_MM } from '../lib/lighttable/formats'

export interface LighttableItem {
  id: string
  /** 去扩展名的文件名 */
  name: string
  /** 持久化副本（原文件或重编码后的 JPEG），刷新后据此恢复 */
  file: Blob
  /** 托盘缩略图 objectURL（删除时 revoke） */
  thumbUrl: string
  pxWidth: number
  pxHeight: number
  /** 暗片边检测结果 */
  border: boolean
  /** null = 尚未选画幅 */
  format: FormatId | null
  kinds: KindFilter | null
  /** 无画幅的「自由」照片 */
  free: boolean
  scale: number
  /** 弧度 */
  rotation: number
  onTable: boolean
  x: number
  y: number
}

export type LighttableTool = 'drag' | 'click'
/** 观片镜（放大镜）的放大倍率 */
export type LighttableLoupeZoom = 2 | 3 | 4

/** 恢复上次照片期间的提示文案（恢复门禁与托盘共用一份） */
export const RESTORE_NOTICE = '正在恢复上次的照片，请稍候…'

export type PickerMode = 'pick' | 'drag' | 'change' | 'files'

export interface PickerState {
  mode: PickerMode
  itemId: string
  /** 拖动 / 拖放时指针的舞台坐标 */
  pointer: Vec2 | null
}

/**
 * 解码准备：缩略图、暗边检测、持久化副本；source 是给渲染器上传纹理用的位图。
 * onSource 接管 source 时由调用方释放；没有 onSource 时 store 调用 release（照片进托盘，位图用不上，不释放会泄漏）。
 */
export interface PreparedPhoto {
  item: Omit<LighttableItem, 'id'>
  source: unknown
  release?: () => void
}

/** 返回 null = 无法解码 */
export type PhotoPreparer = (file: File) => Promise<PreparedPhoto | null>

interface LighttableState {
  /** 数组顺序即层序：台上照片相对顺序 = 叠放顺序，末尾最上层 */
  items: LighttableItem[]
  selectedId: string | null
  tool: LighttableTool
  loupe: boolean
  /** 观片镜倍率：2 / 3 / 4 */
  loupeZoom: LighttableLoupeZoom
  /** 台面灯光：关灯时照片不通光、台面回到未点亮的材质色 */
  lampOn: boolean
  loading: boolean
  /** aria-live 播报；每次设置新文案即播报一次 */
  notice: string
  /** 导入失败提示条；'' 表示无 */
  error: string
  /** 持久化不可用时的常驻提示；'' 表示正常 */
  storageWarning: string
  picker: PickerState | null
  /** 台面方向；控制器在 resize 时用 setTableOrientation 写入，所有需要钳制的动作自己读它，调用方不用传 */
  tableOrientation: TableOrientation
  /** 是否正在恢复上次的照片；恢复期间禁止导入（并发分配 id 会与恢复项冲突、互相覆盖） */
  restoring: boolean

  /** 恢复门禁开关（页面在 restore 的 try/finally 里设置） */
  setRestoring(restoring: boolean): void

  /** 三段式：loading → 逐张准备 → 入列（全部进托盘）；onSource 逐张收到解码位图。返回本批新增的张数与 id（按导入顺序） */
  addFiles(files: File[], prepare: PhotoPreparer, onSource?: (id: string, source: unknown) => void): Promise<{ added: number; ids: string[] }>
  /** 把已准备好的照片直接并入（恢复持久化时用）；并入前把 seq 推到不与并入项的 id 冲突 */
  addPrepared(items: LighttableItem[]): void
  /**
   * 选定画幅上台（参考站 Ln：一次全新的放置）：kinds 重置为 null（片边回到自动判断）、旋转归零、scale 回到 1。
   * 一律以 preferred 为首选点做 findPlacement（首选项不冲突时就落在 preferred）。参考站点选、拖到瓦片、拖文件三种放置传的都是首选点。
   * 无画幅 → free
   */
  placeItem(id: string, format: FormatId | null, preferred: Vec2): void
  /**
   * 更改画幅（参考站 Ln 的 change 模式）：位置、旋转保持；scale 回到 1（interact §7 的「scale 保持」是实测前后都为 1 时的误推断）；
   * kinds 重置为 null（片边回到自动判断）；重算尺寸并 clampToTable；台上照片同时置顶（参考站 on() 在项已在台上时调 rn）。
   */
  setFormat(id: string, format: FormatId): void
  /** kinds 在 ['strip','filed'] 与 ['plain'] 间切换，有画幅才生效（参考站 edge 直接走 on()，scale 保持）；重算尺寸、重钳 scale 并 clampToTable；台上照片置顶 */
  toggleEdge(id: string): void
  /** 变换位置 / 旋转 / 缩放并置顶；非有限的字段保持原值 */
  transformItem(id: string, patch: { x?: number; y?: number; rotation?: number; scale?: number }): void
  bringToFront(id: string): void
  /** 「实际尺寸」= 1；键盘 [ ]。只钳范围与吸附；台上照片置顶（参考站 _n() 调 rn） */
  setScale(id: string, scale: number): void
  /** ±90°，之后 clampToTable；置顶 */
  rotateItem(id: string, delta: number): void
  /** 回托盘（不删数据） */
  takeOff(id: string): void
  /** 永久删除：revoke 缩略图 URL */
  deleteItems(ids: readonly string[]): void
  /** 台上全部回托盘 */
  clearTable(): void
  /** 永久删除全部托盘项 */
  clearTray(): void
  select(id: string | null): void
  setTool(tool: LighttableTool): void
  setLoupe(on: boolean): void
  setLoupeZoom(zoom: LighttableLoupeZoom): void
  setLampOn(on: boolean): void
  setNotice(text: string): void
  setError(text: string): void
  setStorageWarning(text: string): void
  openPicker(state: PickerState): void
  closePicker(): void
  /** 写入台面方向；变化时把台上照片坐标按比例映射（remapPosition）并重新防重叠；相同则不动 */
  setTableOrientation(orientation: TableOrientation): void
  /** 「铺开」的落子：直接用给定落点与缩放（不做防重叠），置顶；无画幅项置 free = true；旋转归零（参考站铺开走 tn 的非恢复路径，rot = 0） */
  placeFree(id: string, scale: number, spot: Vec2): void
}

let seq = 0

/** 把 seq 推到不与给定 id 冲突：只认 lt-<数字> 形式，取数字部分的最大值（刷新恢复后再导入才不会生成与恢复项相同的 id） */
function advanceSeq(items: readonly LighttableItem[]): void {
  for (const item of items) {
    const match = /^lt-(\d+)$/.exec(item.id)
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > seq) seq = n
  }
}

/** 进行中的导入批次数与累计失败数：并发导入时 loading 要等最后一批结束才收起，失败提示跨批累计 */
let pendingBatches = 0
let pendingFailed = 0

/** 片边开 / 关两种状态共用的只读过滤器 */
const EDGES_ON: KindFilter = Object.freeze(['strip', 'filed'])
const EDGES_OFF: KindFilter = Object.freeze(['plain'])

/** 有画幅时按图片比例自动选出的外框（调用方保证 format 非空） */
function choiceOf(item: LighttableItem, format: FormatId): FrameChoice {
  return chooseFrame({
    format: getFormat(format),
    width: item.pxWidth,
    height: item.pxHeight,
    border: item.border,
    kinds: item.kinds,
  })
}

/** 台上照片旋转后的外接半尺寸：位置钳制与防重叠一律按旋转外接框（参考站 en() 用 kt()，旋转 90° 后宽高互换） */
function halfOf(item: LighttableItem): Vec2 {
  const frame = frameOf(item)
  const cos = Math.abs(Math.cos(item.rotation))
  const sin = Math.abs(Math.sin(item.rotation))
  return { x: (frame.width / 2) * cos + (frame.height / 2) * sin, y: (frame.width / 2) * sin + (frame.height / 2) * cos }
}

/** 非有限值回落到 fallback（undefined 也视为未给出） */
const finiteOr = (value: number | undefined, fallback: number): number => (value !== undefined && Number.isFinite(value) ? value : fallback)

/** 缩放值钳进该照片的范围并吸附到 1；非有限值保持原值。自由照片只钳范围不吸附（参考站只对有画幅的照片吸附） */
function fitScale(item: LighttableItem, scale: number): number {
  if (!Number.isFinite(scale)) return item.scale
  const limits = scaleLimits(baseFrameOf(item))
  if (item.format === null) return Math.min(Math.max(scale, limits.min), limits.max)
  return snapScale(scale, item.scale, limits)
}

/** 外框尺寸变化（片边开关 / 铺开落子）后把现有 scale 重钳进新范围：只钳不吸附，非有限值回到 1（选画幅上台与更改画幅不走这里，scale 直接回到 1） */
function refitScale(item: LighttableItem): number {
  const limits = scaleLimits(baseFrameOf(item))
  return Number.isFinite(item.scale) ? Math.min(Math.max(item.scale, limits.min), limits.max) : 1
}

/** 台上照片钳回发光面；托盘项、位置未变或算出的坐标非有限时原样返回 */
function clamped(item: LighttableItem, orientation: TableOrientation): LighttableItem {
  if (!item.onTable) return item
  const center = clampToTable({ x: item.x, y: item.y }, halfOf(item), orientation)
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return item
  return center.x === item.x && center.y === item.y ? item : { ...item, x: center.x, y: center.y }
}

/**
 * 按 id 应用变更：目标不存在或变更无效果时返回原 state；钳制按 state 里的台面方向。
 * 台上照片变更后是否置顶（移到末尾）由 toFront 决定——拖动 / 拿起 / 旋转 / 缩放 / 改画幅 / 切片边都置顶（参考站：任何拖动 / 旋转 / 缩放 / 拿起都置顶，
 * on() 与 _n() 内部也都调置顶）；托盘项原地替换。
 */
function patchItem(s: LighttableState, id: string, toFront: boolean, change: (item: LighttableItem) => LighttableItem): LighttableState {
  const idx = s.items.findIndex((i) => i.id === id)
  if (idx < 0) return s
  const current = s.items[idx]
  const next = clamped(change(current), s.tableOrientation)
  if (next === current) return s
  if (!current.onTable || !toFront) return { ...s, items: s.items.map((i, k) => (k === idx ? next : i)) }
  return { ...s, items: [...s.items.filter((_, k) => k !== idx), next] }
}

/** 释放托盘缩略图的 objectURL（空串为恢复时尚未补上的占位，跳过） */
function releaseThumbs(items: readonly LighttableItem[]): void {
  for (const item of items) {
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl)
  }
}

/** 选中项若在被移除的照片里则清空 */
function selectionAfter(s: LighttableState, removedIds: ReadonlySet<string>): string | null {
  return s.selectedId !== null && removedIds.has(s.selectedId) ? null : s.selectedId
}

export const useLighttableStore = create<LighttableState>((set, get) => ({
  items: [],
  selectedId: null,
  tool: 'drag',
  loupe: false,
  loupeZoom: 3,
  lampOn: true,
  loading: false,
  notice: '',
  error: '',
  storageWarning: '',
  picker: null,
  tableOrientation: 'landscape',
  restoring: false,

  addFiles: async (files, prepare, onSource) => {
    // 恢复中禁止导入：addFiles 与 addPrepared 并发会生成重复 id，savePictures 以同一主键覆盖刚恢复的记录
    if (get().restoring) {
      set({ notice: RESTORE_NOTICE })
      return { added: 0, ids: [] }
    }
    const accepted = files.filter(isImageFile)
    if (!accepted.length) return { added: 0, ids: [] }
    pendingBatches += 1
    set({ loading: true, error: '' })
    const added: LighttableItem[] = []
    const sources: Array<{ id: string; source: unknown }> = []
    let failed = 0
    for (const file of accepted) {
      let prepared: PreparedPhoto | null
      try {
        prepared = await prepare(file)
      } catch {
        // prepare 抛错与返回 null 同样视为这一张无法读取：计入失败数并提示，不让 loading 卡住
        prepared = null
      }
      if (!prepared) {
        failed += 1
        continue
      }
      const id = `lt-${++seq}`
      added.push({ id, ...prepared.item })
      if (onSource) sources.push({ id, source: prepared.source })
      // 没人接管位图（照片进托盘，纹理上台时才按需解码）：立即释放，避免整张解码位图泄漏
      else prepared.release?.()
    }
    pendingBatches -= 1
    pendingFailed += failed
    // 最后一批结束：收起 loading 并一次性报出全部失败；否则保持 loading 与现有提示
    const last = pendingBatches === 0
    const failedTotal = pendingFailed
    if (last) pendingFailed = 0
    set((s) => ({
      items: [...s.items, ...added],
      loading: pendingBatches > 0,
      error: last ? (failedTotal > 0 ? `有 ${failedTotal} 张无法读取，请换成 JPG 或 PNG` : '') : s.error,
    }))
    if (onSource) {
      for (const entry of sources) onSource(entry.id, entry.source)
    }
    return { added: added.length, ids: added.map((i) => i.id) }
  },

  addPrepared: (items) => {
    advanceSeq(items)
    set((s) => ({ items: [...s.items, ...items] }))
  },

  placeItem: (id, format, preferred) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      if (idx < 0) return s
      const current = s.items[idx]
      const orientation = s.tableOrientation
      // 选画幅上台是一次全新的放置（参考站 Ln → on(e, t, null) + tn）：片边回到自动判断、旋转归零、scale 回到 1；
      // 持久化恢复走 fromRecords，不经这里，所以记录里的旋转 / 缩放不受影响
      const placed: LighttableItem = { ...current, format, free: format === null, onTable: true, kinds: null, rotation: 0, scale: 1 }
      const half = halfOf(placed)
      const others = s.items.filter((o) => o.onTable && o.id !== id).map((o) => ({ x: o.x, y: o.y, half: halfOf(o) }))
      // 非有限的首选点按 0 处理，不让 NaN 进入坐标；一律以首选点做防重叠搜索（首选项不冲突时就落在首选点）
      const target = findPlacement(half, { x: finiteOr(preferred.x, 0), y: finiteOr(preferred.y, 0) }, others, orientation)
      const c = clampToTable(target, half, orientation)
      return { items: [...s.items.filter((_, k) => k !== idx), { ...placed, x: c.x, y: c.y }] }
    }),

  setFormat: (id, format) =>
    set((s) =>
      patchItem(s, id, true, (i) => {
        // 参考站 Ln：scale 回到 1、片边回到自动判断（kinds = null）；位置与旋转保持
        return { ...i, format, free: false, kinds: null, scale: 1 }
      }),
    ),

  toggleEdge: (id) =>
    set((s) =>
      patchItem(s, id, true, (i) => {
        if (i.format === null) return i
        // 以当前选中的外框类型为准：仅画幅 → 打开片边；整条 / 单格 → 关闭
        const kind = choiceOf(i, i.format).kind
        const next = { ...i, kinds: kind === 'plain' ? EDGES_ON : EDGES_OFF }
        return { ...next, scale: refitScale(next) }
      }),
    ),

  transformItem: (id, patch) =>
    set((s) =>
      patchItem(s, id, true, (i) => {
        if (!i.onTable) return i
        const next = {
          ...i,
          x: finiteOr(patch.x, i.x),
          y: finiteOr(patch.y, i.y),
          rotation: finiteOr(patch.rotation, i.rotation),
          scale: patch.scale === undefined ? i.scale : fitScale(i, patch.scale),
        }
        // 每个字段都没变（例如全是非有限值）时返回原对象，让 patchItem 保持原 state 与层序
        return next.x === i.x && next.y === i.y && next.rotation === i.rotation && next.scale === i.scale ? i : next
      }),
    ),

  bringToFront: (id) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      const target = s.items[idx]
      if (!target || !target.onTable || idx === s.items.length - 1) return s
      return { items: [...s.items.filter((_, k) => k !== idx), target] }
    }),

  setScale: (id, scale) =>
    set((s) =>
      patchItem(s, id, true, (i) => {
        const next = fitScale(i, scale)
        return next === i.scale ? i : { ...i, scale: next }
      }),
    ),

  rotateItem: (id, delta) =>
    set((s) =>
      patchItem(s, id, true, (i) => {
        const next = i.rotation + finiteOr(delta, 0)
        return next === i.rotation ? i : { ...i, rotation: next }
      }),
    ),

  takeOff: (id) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      const target = s.items[idx]
      if (!target || !target.onTable) return s
      return {
        items: s.items.map((i, k) => (k === idx ? { ...i, onTable: false } : i)),
        selectedId: s.selectedId === id ? null : s.selectedId,
      }
    }),

  deleteItems: (ids) => {
    const dropping = new Set(ids)
    // 只删托盘项：在台上的不受影响
    const removed = get().items.filter((i) => !i.onTable && dropping.has(i.id))
    releaseThumbs(removed)
    const removedIds = new Set(removed.map((i) => i.id))
    set((s) => ({ items: s.items.filter((i) => !removedIds.has(i.id)), selectedId: selectionAfter(s, removedIds) }))
  },

  clearTable: () =>
    set((s) => {
      if (!s.items.some((i) => i.onTable)) return s
      const onTableIds = new Set(s.items.filter((i) => i.onTable).map((i) => i.id))
      return {
        items: s.items.map((i) => (i.onTable ? { ...i, onTable: false } : i)),
        selectedId: selectionAfter(s, onTableIds),
      }
    }),

  clearTray: () => {
    const removed = get().items.filter((i) => !i.onTable)
    releaseThumbs(removed)
    const removedIds = new Set(removed.map((i) => i.id))
    set((s) => ({ items: s.items.filter((i) => i.onTable), selectedId: selectionAfter(s, removedIds) }))
  },

  select: (id) => set({ selectedId: id }),
  setTool: (tool) => set({ tool }),
  setLoupe: (on) => set({ loupe: on }),
  setLoupeZoom: (loupeZoom) => set({ loupeZoom }),
  setLampOn: (lampOn) => set({ lampOn }),
  setNotice: (text) => set({ notice: text }),
  setError: (text) => set({ error: text }),
  setStorageWarning: (text) => set({ storageWarning: text }),
  setRestoring: (restoring) => set({ restoring }),
  openPicker: (state) => set({ picker: state }),
  closePicker: () => set({ picker: null }),

  setTableOrientation: (orientation) =>
    set((s) => {
      const from = s.tableOrientation
      if (from === orientation) return s
      // 按层序逐张：映射后的坐标作首选点，以已落位的照片为「其它照片」做防重叠，再钳回发光面；托盘项不动
      const placed: PlacedFilm[] = []
      const items = s.items.map((i) => {
        if (!i.onTable) return i
        const half = halfOf(i)
        const mapped = remapPosition({ x: i.x, y: i.y }, from, orientation)
        const preferred = { x: finiteOr(mapped.x, 0), y: finiteOr(mapped.y, 0) }
        const spot = clampToTable(findPlacement(half, preferred, placed, orientation), half, orientation)
        placed.push({ x: spot.x, y: spot.y, half })
        return spot.x === i.x && spot.y === i.y ? i : { ...i, x: spot.x, y: spot.y }
      })
      return { items, tableOrientation: orientation }
    }),

  placeFree: (id, scale, spot) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      if (idx < 0) return s
      const current = s.items[idx]
      // 无画幅的是自由照片；有画幅的保持画幅与片边（参考站铺开 gn 不走 on()，片边保留）；旋转归零（tn 的非恢复路径 rot = 0）
      const base: LighttableItem = { ...current, free: current.format === null, rotation: 0 }
      const next = clamped(
        { ...base, onTable: true, scale: refitScale({ ...base, scale }), x: finiteOr(spot.x, 0), y: finiteOr(spot.y, 0) },
        s.tableOrientation,
      )
      // 落子顺序即层序：移到末尾
      return { items: [...s.items.filter((_, k) => k !== idx), next] }
    }),
}))
