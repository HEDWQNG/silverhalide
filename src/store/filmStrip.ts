import { create } from 'zustand'
import { DEFAULT_TRANSFORM, type CellTransform } from '../lib/collage'
import {
  DEFAULT_STRIP_SETTINGS,
  MIN_STRIP_PHOTOS,
  clampRetainPct,
  defaultStripView,
  type StripSettings,
  type StripView,
} from '../lib/filmStrip'
import { EDGE_SIMULATION_STYLE, clampStyleSettings, styleSettingsEqual } from '../lib/filmStyle'
import { limitPhotoSelection } from '../lib/photoLimit'
import type { StyleSettings } from '../templates/types'
import { clampTransform, decodeFilesToItems, releaseCollageItems, type CollagePhotoItem } from './collage'

/** 胶片条的图片项：沿用拼图的图片项形状，缩略图条（SortableThumbStrip）原样复用 */
export type FilmStripItem = CollagePhotoItem & {
  /** 每张图的视图：入库按显示尺寸默认（高大于宽 = 竖视图） */
  view: StripView
  /** 每张图自己的风格化设置：入库写入默认打开「边缘仿真」的设置 */
  styleSettings: StyleSettings
}

/** 解码后的通用图片项 → 胶片条图片项：补上默认视图与边缘仿真设置（默认打开；追加时沿用整条当前开关） */
function withStripDefaults(item: CollagePhotoItem, edgeSimulation = true): FilmStripItem {
  return {
    ...item,
    view: defaultStripView(item.width, item.height),
    styleSettings: { ...EDGE_SIMULATION_STYLE, edgeSimulation },
  }
}

/** 当前选中图在列表里的下标（没有选中时为 -1） */
export function getSelectedIndex(items: ReadonlyArray<FilmStripItem>, selectedId: string | null): number {
  return items.findIndex((i) => i.id === selectedId)
}

/** 张数不足的原因提示（解码后可用图片不足 3 张） */
function tooFewNotice(decoded: number, skippedHeic: number): string {
  const heic = skippedHeic > 0 ? `，另有 ${skippedHeic} 张 HEIC 照片在当前环境无法解码` : ''
  return `成功解码 ${decoded} 张，可用图片不足 ${MIN_STRIP_PHOTOS} 张${heic}`
}

function heicNotice(skippedHeic: number): string {
  return `已跳过 ${skippedHeic} 张当前环境无法直接解码的 HEIC 照片（Mac / iPhone 可直接支持）`
}

/** 从入口发起新一批的结果：ok = 已写入 store（可用图片 ≥ 3 张），调用方据此切到编辑页 */
export interface LoadBatchResult {
  ok: boolean
  added: number
  skippedHeic: number
}

interface FilmStripState {
  items: FilmStripItem[]
  /** 当前选中的图片 id（顺序即胶片条上的帧序）；列表非空时恒有值 */
  selectedId: string | null
  settings: StripSettings
  /** 入口发起的新一批导入中：入口卡片显示「正在导入照片…」，期间不能再发起选图 */
  loading: boolean
  /** 提示：入口的张数校验与导入结果、编辑页的导入结果；空串为无 */
  notice: string
  /** 入口选图后发起一批新的胶片条：可用图片不足 3 张时不写入（已有胶片条原样保留） */
  loadBatch: (files: File[]) => Promise<LoadBatchResult>
  /** 编辑页内追加图片 */
  addFiles: (files: File[]) => Promise<number>
  removeItem: (id: string) => void
  clearAll: () => void
  selectItem: (id: string) => void
  reorderItems: (fromIndex: number, toIndex: number) => void
  setSettings: (patch: Partial<StripSettings>) => void
  setItemTransform: (id: string, patch: Partial<CellTransform>) => void
  resetItemTransform: (id: string) => void
  /** 切换当前图片的横/竖视图（切换视图复位该图取景） */
  setItemView: (id: string, view: StripView) => void
  /** 改当前图片的风格化设置（在有效设置上合并并钳制到 0..100） */
  setItemStyleSettings: (id: string, patch: Partial<StyleSettings>) => void
  /** 整条胶片边缘仿真开关：同步所有画幅（与齿孔样式同级的整条设置；默认打开） */
  setEdgeSimulationAll: (edgeSimulation: boolean) => void
  /** 把当前图的风格化设置快照套到其余图片（只同步风格化，不动视图/取景/顺序）；返回套用张数 */
  applyStyleToOthers: (id: string) => number
  setNotice: (notice: string) => void
}

/**
 * 135胶片条编辑页的全部内存状态：只存在内存、不做持久化，离开编辑页不清空，
 * 供入口页「继续胶片条」回来；再次从卡片导入新一批时释放旧一批的资源。
 */
export const useFilmStripStore = create<FilmStripState>((set, get) => ({
  items: [],
  selectedId: null,
  settings: { ...DEFAULT_STRIP_SETTINGS },
  loading: false,
  notice: '',

  loadBatch: async (files) => {
    const picked = limitPhotoSelection(files)
    if (picked.length < MIN_STRIP_PHOTOS) {
      set({ notice: `至少需要选择 ${MIN_STRIP_PHOTOS} 张图片` })
      return { ok: false, added: 0, skippedHeic: 0 }
    }
    set({ loading: true, notice: '' })
    try {
      const { items: decoded, skippedHeic } = await decodeFilesToItems(picked)
      if (decoded.length < MIN_STRIP_PHOTOS) {
        // 可用图片不足：这一批不入库，已有的胶片条原样保留
        releaseCollageItems(decoded)
        set({ loading: false, notice: tooFewNotice(decoded.length, skippedHeic) })
        return { ok: false, added: decoded.length, skippedHeic }
      }
      releaseCollageItems(get().items)
      const stripItems = decoded.map((item) => withStripDefaults(item))
      set({
        items: stripItems,
        selectedId: stripItems[0]?.id ?? null,
        loading: false,
        notice: skippedHeic > 0 ? heicNotice(skippedHeic) : '',
      })
      return { ok: true, added: decoded.length, skippedHeic }
    } catch (e) {
      // 无论成功失败都不卡在 loading
      set({ loading: false, notice: e instanceof Error ? e.message : '照片导入失败' })
      return { ok: false, added: 0, skippedHeic: 0 }
    }
  },

  addFiles: async (files) => {
    if (!files.length) return 0
    // 片条也按每种边框的单次选图上限截断
    const { items: decoded, skippedHeic } = await decodeFilesToItems(limitPhotoSelection(files))
    // 追加图片沿用整条当前边缘仿真开关（关掉后新加的也不突然带边缘仿真）
    const edgeSimulation = get().items[0]?.styleSettings?.edgeSimulation ?? true
    const added = decoded.map((item) => withStripDefaults(item, edgeSimulation))
    set((s) => ({
      items: [...s.items, ...added],
      selectedId: s.selectedId ?? added[0]?.id ?? null,
      notice: skippedHeic > 0 ? heicNotice(skippedHeic) : s.notice,
    }))
    return added.length
  },

  removeItem: (id) => {
    const prev = get().items
    const at = prev.findIndex((i) => i.id === id)
    if (at < 0) return
    releaseCollageItems([prev[at]])
    const next = prev.filter((i) => i.id !== id)
    // 删的是选中项：落到被删位置的后一张，没有则前一张；删光则为空
    const selectedId = get().selectedId === id ? (next[at] ?? next[at - 1])?.id ?? null : get().selectedId
    set({ items: next, selectedId })
  },

  clearAll: () => {
    releaseCollageItems(get().items)
    set({ items: [], selectedId: null, notice: '' })
  },

  selectItem: (id) => set((s) => (s.selectedId === id ? s : { selectedId: id })),

  reorderItems: (fromIndex, toIndex) =>
    set((s) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= s.items.length ||
        toIndex >= s.items.length ||
        fromIndex === toIndex
      ) {
        return s
      }
      const next = [...s.items]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return { items: next, selectedId: moved.id }
    }),

  // 同值不产生新状态（引用不变，订阅方不重渲染）
  setSettings: (patch) =>
    set((s) => {
      const retainPct = patch.retainPct === undefined ? s.settings.retainPct : clampRetainPct(patch.retainPct)
      const loop = patch.loop === undefined ? s.settings.loop : patch.loop
      // 非法齿孔样式不写入（只接受 1 / 2）
      const perfStyle =
        patch.perfStyle === 1 || patch.perfStyle === 2 ? patch.perfStyle : s.settings.perfStyle
      if (
        retainPct === s.settings.retainPct &&
        loop === s.settings.loop &&
        perfStyle === s.settings.perfStyle
      ) {
        return s
      }
      return { settings: { retainPct, loop, perfStyle } }
    }),

  setItemTransform: (id, patch) =>
    set((s) => ({
      items: s.items.map((i) =>
        i.id === id ? { ...i, transform: clampTransform({ ...i.transform, ...patch }) } : i,
      ),
    })),

  resetItemTransform: (id) =>
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, transform: { ...DEFAULT_TRANSFORM } } : i)),
    })),

  setItemView: (id, view) =>
    set((s) => {
      if (view !== 'horizontal' && view !== 'vertical') return s
      const target = s.items.find((i) => i.id === id)
      if (!target || target.view === view) return s
      return {
        items: s.items.map((i) =>
          i.id === id ? { ...i, view, transform: { ...DEFAULT_TRANSFORM } } : i,
        ),
      }
    }),

  setItemStyleSettings: (id, patch) =>
    set((s) => {
      if (Object.keys(patch).length === 0) return s
      let changed = false
      const items = s.items.map((i) => {
        if (i.id !== id) return i
        const current = clampStyleSettings(i.styleSettings ?? EDGE_SIMULATION_STYLE)
        const next = clampStyleSettings({ ...current, ...patch })
        if (styleSettingsEqual(current, next)) return i
        changed = true
        return { ...i, styleSettings: next }
      })
      return changed ? { items } : s
    }),

  setEdgeSimulationAll: (edgeSimulation) =>
    set((s) => {
      let changed = false
      const items = s.items.map((i) => {
        const current = clampStyleSettings(i.styleSettings ?? EDGE_SIMULATION_STYLE)
        if (current.edgeSimulation === edgeSimulation) return i
        changed = true
        return { ...i, styleSettings: { ...current, edgeSimulation } }
      })
      return changed ? { items } : s
    }),

  applyStyleToOthers: (id) => {
    const { items } = get()
    const source = items.find((i) => i.id === id)
    if (!source || items.length < 2) return 0
    const snapshot = clampStyleSettings(source.styleSettings ?? EDGE_SIMULATION_STYLE)
    set({
      items: items.map((i) => (i.id === id ? i : { ...i, styleSettings: { ...snapshot } })),
    })
    return items.length - 1
  },

  // 同值不产生新状态（引用不变，订阅方不重渲染）
  setNotice: (notice) => set((s) => (s.notice === notice ? s : { notice })),
}))
