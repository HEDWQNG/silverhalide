import { create } from 'zustand'
import {
  DEFAULT_COLLAGE_SETTINGS,
  DEFAULT_LONG_STITCH_SETTINGS,
  DEFAULT_TRANSFORM,
  getLayoutsForCount,
  type CellTransform,
  type CollageSettings,
  type LongStitchSettings,
} from '../lib/collage'
import { decodeSize, isHeic, isImageFile, releasePreviewImage } from '../lib/image'

export interface CollagePhotoItem {
  id: string
  file: File
  url: string
  name: string
  width: number
  height: number
  transform: CellTransform
}

let collageSeq = 0

/** 释放一批图片项的资源：撤销 objectURL 并清掉预览解码缓存（胶片条 store 同样复用） */
export function releaseCollageItems(items: CollagePhotoItem[]): void {
  for (const item of items) {
    URL.revokeObjectURL(item.url)
    releasePreviewImage(item.url)
  }
}

/** 文件解码入库：建 objectURL、读尺寸、带默认取景；无法解码的跳过并统计 HEIC（胶片条 store 同样复用） */
export async function decodeFilesToItems(
  files: File[],
): Promise<{ items: CollagePhotoItem[]; skippedHeic: number }> {
  const accepted = files.filter(isImageFile)
  const items: CollagePhotoItem[] = []
  let skippedHeic = 0
  for (const file of accepted) {
    const url = URL.createObjectURL(file)
    try {
      const size = await decodeSize(file)
      items.push({
        id: `cimg-${++collageSeq}`,
        file,
        url,
        name: file.name,
        width: size.width,
        height: size.height,
        transform: { ...DEFAULT_TRANSFORM },
      })
    } catch {
      URL.revokeObjectURL(url)
      if (isHeic(file)) skippedHeic += 1
    }
  }
  return { items, skippedHeic }
}

/** 取景钳制：缩放 1–4、平移 ±1，非法值回落默认（胶片条 store 同样复用） */
export function clampTransform(t: CellTransform): CellTransform {
  return {
    zoom: Number.isFinite(t.zoom) ? Math.min(4, Math.max(1, t.zoom)) : 1,
    panX: Number.isFinite(t.panX) ? Math.min(1, Math.max(-1, t.panX)) : 0,
    panY: Number.isFinite(t.panY) ? Math.min(1, Math.max(-1, t.panY)) : 0,
  }
}

/** 确保当前 layoutId 在目标张数下合法，不合法则自动选该张数首个推荐模板 */
function resolveLayoutId(count: number, currentId: string): string {
  const layouts = getLayoutsForCount(count)
  if (!layouts.length) return ''
  return layouts.some((l) => l.id === currentId) ? currentId : layouts[0].id
}

interface GridCollageState {
  items: CollagePhotoItem[]
  selectedId: string | null
  swapSourceId: string | null
  layoutId: string
  settings: CollageSettings
  loading: boolean
  notice: string
  addFiles: (files: File[]) => Promise<number>
  replaceCellFile: (id: string, file: File) => Promise<void>
  removeItem: (id: string) => void
  clearAll: () => void
  selectItem: (id: string | null) => void
  toggleSwapMode: (id: string) => void
  swapItems: (idA: string, idB: string) => void
  reorderItems: (fromIndex: number, toIndex: number) => void
  moveItem: (id: string, delta: -1 | 1) => void
  setLayoutId: (layoutId: string) => void
  setSettings: (patch: Partial<CollageSettings>) => void
  setItemTransform: (id: string, patch: Partial<CellTransform>) => void
  resetItemTransform: (id: string) => void
  resetSettings: () => void
}

export const useCollageStore = create<GridCollageState>((set, get) => ({
  items: [],
  selectedId: null,
  swapSourceId: null,
  layoutId: '',
  settings: { ...DEFAULT_COLLAGE_SETTINGS },
  loading: false,
  notice: '',

  addFiles: async (files) => {
    if (!files.length) return 0
    set({ loading: true, notice: '' })
    const { items: added, skippedHeic } = await decodeFilesToItems(files)
    set((s) => {
      const nextItems = [...s.items, ...added]
      const notice =
        skippedHeic > 0
          ? `已跳过 ${skippedHeic} 张当前环境无法直接解码的 HEIC 照片（Mac / iPhone 可直接支持）`
          : ''
      return {
        items: nextItems,
        selectedId: s.selectedId ?? added[0]?.id ?? null,
        layoutId: resolveLayoutId(nextItems.length, s.layoutId),
        loading: false,
        notice,
      }
    })
    return added.length
  },

  replaceCellFile: async (id, file) => {
    const { items: decoded, skippedHeic } = await decodeFilesToItems([file])
    if (!decoded.length) {
      if (skippedHeic > 0) {
        set({ notice: '该 HEIC 照片在当前环境无法直接解码，建议在 Mac / iPhone 打开或转为 JPG' })
      }
      return
    }
    const replacement = decoded[0]
    const prev = get().items.find((i) => i.id === id)
    if (prev) releaseCollageItems([prev])
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? replacement : i)),
      selectedId: s.selectedId === id ? replacement.id : s.selectedId,
      swapSourceId: null,
      notice: '',
    }))
  },

  removeItem: (id) => {
    const target = get().items.find((i) => i.id === id)
    if (target) releaseCollageItems([target])
    set((s) => {
      const nextItems = s.items.filter((i) => i.id !== id)
      return {
        items: nextItems,
        selectedId: s.selectedId === id ? (nextItems[0]?.id ?? null) : s.selectedId,
        swapSourceId: s.swapSourceId === id ? null : s.swapSourceId,
        layoutId: resolveLayoutId(nextItems.length, s.layoutId),
      }
    })
  },

  clearAll: () => {
    releaseCollageItems(get().items)
    set({ items: [], selectedId: null, swapSourceId: null, layoutId: '', notice: '' })
  },

  selectItem: (id) => {
    const { swapSourceId, swapItems } = get()
    if (swapSourceId && id && swapSourceId !== id) {
      swapItems(swapSourceId, id)
      return
    }
    set({ selectedId: id, swapSourceId: null })
  },

  toggleSwapMode: (id) =>
    set((s) => ({
      selectedId: id,
      swapSourceId: s.swapSourceId === id ? null : id,
    })),

  swapItems: (idA, idB) =>
    set((s) => {
      const idxA = s.items.findIndex((i) => i.id === idA)
      const idxB = s.items.findIndex((i) => i.id === idB)
      if (idxA < 0 || idxB < 0 || idxA === idxB) return { swapSourceId: null }
      const next = [...s.items]
      const tmp = next[idxA]
      next[idxA] = next[idxB]
      next[idxB] = tmp
      return { items: next, selectedId: idA, swapSourceId: null }
    }),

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
      return { items: next, selectedId: moved.id, swapSourceId: null }
    }),

  moveItem: (id, delta) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= s.items.length) return s
      const next = [...s.items]
      const [moved] = next.splice(idx, 1)
      next.splice(targetIdx, 0, moved)
      return { items: next, swapSourceId: null }
    }),

  setLayoutId: (layoutId) => set({ layoutId }),

  setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),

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

  resetSettings: () => set({ settings: { ...DEFAULT_COLLAGE_SETTINGS } }),
}))

interface LongStitchState {
  items: CollagePhotoItem[]
  selectedId: string | null
  swapSourceId: string | null
  settings: LongStitchSettings
  loading: boolean
  notice: string
  addFiles: (files: File[]) => Promise<number>
  replaceCellFile: (id: string, file: File) => Promise<void>
  removeItem: (id: string) => void
  clearAll: () => void
  selectItem: (id: string | null) => void
  toggleSwapMode: (id: string) => void
  swapItems: (idA: string, idB: string) => void
  reorderItems: (fromIndex: number, toIndex: number) => void
  moveItem: (id: string, delta: -1 | 1) => void
  setSettings: (patch: Partial<LongStitchSettings>) => void
  setItemTransform: (id: string, patch: Partial<CellTransform>) => void
  resetItemTransform: (id: string) => void
  resetSettings: () => void
}

export const useLongStitchStore = create<LongStitchState>((set, get) => ({
  items: [],
  selectedId: null,
  swapSourceId: null,
  settings: { ...DEFAULT_LONG_STITCH_SETTINGS },
  loading: false,
  notice: '',

  addFiles: async (files) => {
    if (!files.length) return 0
    set({ loading: true, notice: '' })
    const { items: added, skippedHeic } = await decodeFilesToItems(files)
    set((s) => ({
      items: [...s.items, ...added],
      selectedId: s.selectedId ?? added[0]?.id ?? null,
      loading: false,
      notice:
        skippedHeic > 0
          ? `已跳过 ${skippedHeic} 张当前环境无法直接解码的 HEIC 照片（Mac / iPhone 可直接支持）`
          : '',
    }))
    return added.length
  },

  replaceCellFile: async (id, file) => {
    const { items: decoded, skippedHeic } = await decodeFilesToItems([file])
    if (!decoded.length) {
      if (skippedHeic > 0) {
        set({ notice: '该 HEIC 照片在当前环境无法直接解码，建议在 Mac / iPhone 打开或转为 JPG' })
      }
      return
    }
    const replacement = decoded[0]
    const prev = get().items.find((i) => i.id === id)
    if (prev) releaseCollageItems([prev])
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? replacement : i)),
      selectedId: s.selectedId === id ? replacement.id : s.selectedId,
      swapSourceId: null,
      notice: '',
    }))
  },

  removeItem: (id) => {
    const target = get().items.find((i) => i.id === id)
    if (target) releaseCollageItems([target])
    set((s) => {
      const nextItems = s.items.filter((i) => i.id !== id)
      return {
        items: nextItems,
        selectedId: s.selectedId === id ? (nextItems[0]?.id ?? null) : s.selectedId,
        swapSourceId: s.swapSourceId === id ? null : s.swapSourceId,
      }
    })
  },

  clearAll: () => {
    releaseCollageItems(get().items)
    set({ items: [], selectedId: null, swapSourceId: null, notice: '' })
  },

  selectItem: (id) => {
    const { swapSourceId, swapItems } = get()
    if (swapSourceId && id && swapSourceId !== id) {
      swapItems(swapSourceId, id)
      return
    }
    set({ selectedId: id, swapSourceId: null })
  },

  toggleSwapMode: (id) =>
    set((s) => ({
      selectedId: id,
      swapSourceId: s.swapSourceId === id ? null : id,
    })),

  swapItems: (idA, idB) =>
    set((s) => {
      const idxA = s.items.findIndex((i) => i.id === idA)
      const idxB = s.items.findIndex((i) => i.id === idB)
      if (idxA < 0 || idxB < 0 || idxA === idxB) return { swapSourceId: null }
      const next = [...s.items]
      const tmp = next[idxA]
      next[idxA] = next[idxB]
      next[idxB] = tmp
      return { items: next, selectedId: idA, swapSourceId: null }
    }),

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
      return { items: next, selectedId: moved.id, swapSourceId: null }
    }),

  moveItem: (id, delta) =>
    set((s) => {
      const idx = s.items.findIndex((i) => i.id === id)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= s.items.length) return s
      const next = [...s.items]
      const [moved] = next.splice(idx, 1)
      next.splice(targetIdx, 0, moved)
      return { items: next, swapSourceId: null }
    }),

  setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),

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

  resetSettings: () => set({ settings: { ...DEFAULT_LONG_STITCH_SETTINGS } }),
}))
