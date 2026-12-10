import { create } from 'zustand'
import { DEFAULT_TRANSFORM, type CellTransform } from '../lib/collage'
import { DEFAULT_STRIP_SETTINGS, MIN_STRIP_PHOTOS, clampRetainPct, type StripSettings } from '../lib/filmStrip'
import { clampTransform, decodeFilesToItems, releaseCollageItems, type CollagePhotoItem } from './collage'

/** 胶片条的图片项：沿用拼图的图片项形状，缩略图条（SortableThumbStrip）原样复用 */
export type FilmStripItem = CollagePhotoItem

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
    if (files.length < MIN_STRIP_PHOTOS) {
      set({ notice: `至少需要选择 ${MIN_STRIP_PHOTOS} 张图片` })
      return { ok: false, added: 0, skippedHeic: 0 }
    }
    set({ loading: true, notice: '' })
    try {
      const { items: decoded, skippedHeic } = await decodeFilesToItems(files)
      if (decoded.length < MIN_STRIP_PHOTOS) {
        // 可用图片不足：这一批不入库，已有的胶片条原样保留
        releaseCollageItems(decoded)
        set({ loading: false, notice: tooFewNotice(decoded.length, skippedHeic) })
        return { ok: false, added: decoded.length, skippedHeic }
      }
      releaseCollageItems(get().items)
      set({
        items: decoded,
        selectedId: decoded[0]?.id ?? null,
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
    const { items: added, skippedHeic } = await decodeFilesToItems(files)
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
      if (retainPct === s.settings.retainPct && loop === s.settings.loop) return s
      return { settings: { retainPct, loop } }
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

  // 同值不产生新状态（引用不变，订阅方不重渲染）
  setNotice: (notice) => set((s) => (s.notice === notice ? s : { notice })),
}))
