import { create } from 'zustand'
import {
  FILM_135,
  PERF_SOFTNESS_DEFAULT,
  PERF_SOFTNESS_MAX,
  SQUARE_LINE_MAX,
  SQUARE_MARGIN_MAX,
  getTemplate,
} from '../templates/presets'
import type { OrientationMode, PerfStyleId, StyleSettings } from '../templates/types'
import { cropRatio, orientTemplate, resolveOrientation } from '../templates/geometry'
import { cameraStyle, effectiveCameraSettings, patchCameraSettings } from '../lib/cameraSettings'
import { defaultCrop, type NormRect } from '../lib/crop'
import { readPhotoExif, type PhotoExif } from '../lib/exif'
import { decodeSize, isHeic, isImageFile, releasePreviewImage } from '../lib/image'
import { uniformValue } from './uniform'
import type { CameraSettings } from '../templates/types'
import {
  EDGE_SIMULATION_STYLE,
  clampStyleSettings,
  defaultStyleSettingsForTemplate,
  isEdgeSimulationDefaultTemplate,
  styleSettingsEqual,
} from '../lib/filmStyle'
import { limitPhotoSelection } from '../lib/photoLimit'

/** 方形边框滑块每图覆盖值（占画布边长百分比） */
export interface SquareSettings {
  marginPct: number
  linePct: number
}

/** 胶片齿孔柔化滑块每图覆盖值（0..100） */
export interface PerfSettings {
  softness: number
  /** 齿孔样式；缺省 = 1（现有孔形） */
  style?: PerfStyleId
}

export interface ImageItem {
  id: string
  file: File
  /** objectURL，用于缩略图/裁剪器/预览 */
  url: string
  name: string
  width: number
  height: number
  /** unsupported = HEIC 等不支持格式 */
  status: 'ready' | 'unsupported'
  /** 该图自己的边框模板 */
  templateId: string
  /** 该图自己的片框方向：auto 按自身长短边识别，手动模式只覆盖本图 */
  orientation: OrientationMode
  /** 归一化裁剪框（相对原图 0..1），比例始终等于该图当前模板/方向下的比例 */
  crop: NormRect
  /** 方形边框滑块覆盖值；缺省 = 模板 square 默认值（仅方形模板有意义） */
  squareSettings?: SquareSettings
  /** 齿孔边缘柔化度覆盖值；缺省 = PERF_SOFTNESS_DEFAULT（仅胶片齿孔模板有意义） */
  perfSettings?: PerfSettings
  /** 风格化覆盖值；缺省 = 全关（仅带齿孔的胶片模板有意义） */
  styleSettings?: StyleSettings
  /** 导入时读出的 EXIF 拍摄信息；没有 EXIF 时各项为空串，读取被拒绝或不支持解码的图片缺省 */
  exif?: PhotoExif
  /** 相机相框设置覆盖值；缺省 = 由自身 EXIF 推导的默认值（仅相机相框模板有意义） */
  cameraSettings?: CameraSettings
}

interface ExportProgress {
  done: number
  total: number
}

interface Store {
  items: ImageItem[]
  selectedId: string | null
  /** 入口页选定的边框：本批图片的默认边框（新导入图片在各图边框不一致时回退到它） */
  templateId: string
  exporting: ExportProgress | null
  /** 入口页发起一批新图片：替换现有图片，全部默认使用所选边框；返回是否成功导入 */
  startBatch: (templateId: string, files: File[]) => Promise<boolean>
  /** 追加导入图片（编辑页「添加图片」）；返回是否成功导入 */
  addFiles: (files: File[]) => Promise<void>
  removeItem: (id: string) => void
  select: (id: string) => void
  /** 只修改单张图片的边框（不动入口边框与其他图片） */
  setItemTemplate: (id: string, templateId: string) => void
  /** 只修改单张图片的方形滑块（合并覆盖值并按上限钳制，不动其他图片） */
  setItemSquareSettings: (id: string, patch: Partial<SquareSettings>) => void
  /** 只修改单张图片的齿孔柔化度滑块（按上限钳制，不动其他图片） */
  setItemPerfSettings: (id: string, patch: Partial<PerfSettings>) => void
  /** 只修改单张图片的风格化设置（在有效设置上合并、按 0..100 钳制，不动其他图片） */
  setItemStyleSettings: (id: string, patch: Partial<StyleSettings>) => void
  /** 只修改单张图片的相机相框设置（在有效设置上合并、按上限钳制模糊度，不动其他图片与裁剪） */
  setItemCameraSettings: (id: string, patch: Partial<CameraSettings>) => void
  /** 应用至其他图片：把该图的边框与滑块值套用到其余图片（不改各图朝向/裁剪）；相机相框同步样式，文字保留各图自身；返回其他图片数 */
  applyTemplateToOthers: (id: string) => number
  /** 只修改单张图片的方向（不动其他图片） */
  setItemOrientation: (id: string, mode: OrientationMode) => void
  setCrop: (id: string, crop: NormRect) => void
  setExporting: (p: ExportProgress | null) => void
  /** 清空全部照片（释放 objectURL 与预览缓存、清空选中；不重置入口边框等页面设置） */
  clearAll: () => void
}

let seq = 0

/**
 * 「当前默认」边框/方向：新导入图片沿用各图一致的取值，不一致（或没有图片）时回退
 * 入口边框 / 自动方向。缩略图角标用同一判定标出「与默认不同」的图片。
 * 「是否一致」只看各图彼此，不与入口边框比较——否则把每张图单独改成同一模板也会被误判为不一致。
 */
export function currentDefaults(
  items: ImageItem[],
  entryTemplateId: string,
): { templateId: string; orientation: OrientationMode } {
  return {
    templateId: uniformValue(items.map((i) => i.templateId)) ?? entryTemplateId,
    orientation: uniformValue(items.map((i) => i.orientation)) ?? 'auto',
  }
}

/** 按指定模板与方向模式取有效裁剪比例（黑边模板为成像区比例；方形模板随源图长短边） */
function aspectFor(templateId: string, mode: OrientationMode, width: number, height: number): number {
  const t = orientTemplate(getTemplate(templateId), resolveOrientation(mode, width, height))
  return cropRatio(t, width, height)
}

/** 修改 item 的模板/方向：仅当有效比例变化时才重置裁剪框（比例不变时保留用户裁剪） */
function withAspect(item: ImageItem, templateId: string, mode: OrientationMode): ImageItem {
  const next: ImageItem = { ...item, templateId, orientation: mode }
  if (item.status !== 'ready') return next
  const before = aspectFor(item.templateId, item.orientation, item.width, item.height)
  const after = aspectFor(templateId, mode, item.width, item.height)
  if (Math.abs(before - after) < 1e-9) return next
  return { ...next, crop: defaultCrop(item.width, item.height, after) }
}

/** 修改单图方向（同值早退；有效比例不变时保留裁剪） */
function withOrientation(item: ImageItem, mode: OrientationMode): ImageItem {
  if (item.orientation === mode) return item
  return withAspect(item, item.templateId, mode)
}

/** 修改单图模板（同值早退；比例变化时按当前方向重置裁剪） */
function withTemplate(item: ImageItem, templateId: string): ImageItem {
  if (item.templateId === templateId) return item
  return withAspect(item, templateId, item.orientation)
}

/**
 * 把源图边框 + 方形/齿孔滑块覆盖值 + 相机相框样式套用到目标图：同模板也同步（withAspect 同值早退会漏）；
 * 方形/齿孔仅源模板具备对应规格且有覆盖值时复制——跨类切换残留的覆盖值不得带给目标；
 * 其余情况清空目标对应覆盖值（回落模板默认）。裁剪仍按目标图自身朝向/比例变化重置。
 * 相机相框只同步样式（机型 / 保留原图区块 / 模糊 / 两行显隐），相机名与四项参数文本保留目标图自身
 * （目标无覆盖值时由其自身 EXIF 推导）；源模板不是相机相框时同样清空目标的相机设置。
 */
function withTemplateFrom(item: ImageItem, source: ImageItem): ImageItem {
  const next = { ...withAspect(item, source.templateId, item.orientation) }
  const tpl = getTemplate(source.templateId)
  if (tpl.square && source.squareSettings) {
    next.squareSettings = { ...source.squareSettings }
  } else {
    delete next.squareSettings
  }
  if (tpl.perf && source.perfSettings) {
    next.perfSettings = { ...source.perfSettings }
  } else {
    delete next.perfSettings
  }
  if (tpl.perf && source.styleSettings) {
    next.styleSettings = { ...source.styleSettings }
  } else {
    delete next.styleSettings
  }
  if (tpl.camera) {
    // 应用模式：各图保留自己的相机名（只有自动推导出的名字跟着机型走）
    next.cameraSettings = patchCameraSettings(effectiveCameraSettings(item), cameraStyle(effectiveCameraSettings(source)), {
      mode: 'apply',
      hasDevice: !!item.exif?.device,
    })
  } else {
    delete next.cameraSettings
  }
  return next
}

/** 相机相框 patch 没有任何会生效的字段（空对象，或值全为 undefined——patchCameraSettings 忽略 undefined 字段） */
const isNoopCameraPatch = (patch: Partial<CameraSettings>): boolean => Object.values(patch).every((v) => v === undefined)

/** 滑块百分比钳制到 [0, max] */
const clampPct = (v: number, max: number): number => Math.min(max, Math.max(0, v))

/** 释放图片占用的 objectURL 与预览解码缓存（图片离开队列时调用） */
function releaseItems(items: ImageItem[]): void {
  for (const item of items) {
    URL.revokeObjectURL(item.url)
    releasePreviewImage(item.url)
  }
}

export const useStore = create<Store>((set, get) => ({
  items: [],
  selectedId: null,
  templateId: FILM_135.id,
  exporting: null,

  // 入口页发起新一批：旧图片连同裁剪调整一并替换，全部图片默认使用入口所选边框
  startBatch: async (templateId, files) => {
    getTemplate(templateId) // 校验模板存在
    releaseItems(get().items)
    set({ items: [], selectedId: null, templateId })
    await get().addFiles(files)
    return get().items.length > 0
  },

  addFiles: async (files) => {
    // 每种边框类型单次最多选中 10 张图片
    const accepted = limitPhotoSelection(files.filter(isImageFile))
    const items: ImageItem[] = []
    for (const file of accepted) {
      const base = {
        id: `img-${++seq}`,
        file,
        url: URL.createObjectURL(file),
        name: file.name,
        templateId: FILM_135.id,
        orientation: 'auto' as const,
        crop: { x: 0, y: 0, w: 1, h: 1 },
      }
      try {
        // 优先尝试系统原生解码（macOS WKWebView / Safari 与 iPhone PWA 原生支持直接解码 HEIC/HEIF）
        // EXIF 与解码并行读取；「不阻断导入」是本流程的契约，不依赖 readPhotoExif 自身的兜底，失败按没有 EXIF 处理
        const [size, exif] = await Promise.all([decodeSize(file), readPhotoExif(file).catch(() => undefined)])
        items.push({ ...base, ...size, exif, status: 'ready' })
      } catch {
        if (isHeic(file)) {
          items.push({ ...base, width: 0, height: 0, status: 'unsupported' })
        } else {
          URL.revokeObjectURL(base.url)
        }
      }
    }
    if (!items.length) return
    // 提交时按当前默认边框/方向重算裁剪框：解码期间切换不会留下旧比例裁剪框
    set((s) => {
      const { templateId, orientation: mode } = currentDefaults(s.items, s.templateId)
      const committed = items.map((i) =>
        i.status === 'ready'
          ? {
              ...i,
              templateId,
              orientation: mode,
              crop: defaultCrop(i.width, i.height, aspectFor(templateId, mode, i.width, i.height)),
              // 135片条 / 黑边类模板默认打开边缘仿真：把默认值写入图片项，之后可逐图关闭
              ...(isEdgeSimulationDefaultTemplate(templateId)
                ? { styleSettings: { ...EDGE_SIMULATION_STYLE } }
                : {}),
            }
          : { ...i, templateId, orientation: mode },
      )
      return {
        items: [...s.items, ...committed],
        selectedId: s.selectedId ?? committed.find((i) => i.status === 'ready')?.id ?? committed[0].id,
      }
    })
  },

  removeItem: (id) => {
    const item = get().items.find((i) => i.id === id)
    if (item) releaseItems([item])
    set((s) => {
      const items = s.items.filter((i) => i.id !== id)
      const selectedId =
        s.selectedId === id ? (items.find((i) => i.status === 'ready')?.id ?? items[0]?.id ?? null) : s.selectedId
      return { items, selectedId }
    })
  },

  select: (id) => set({ selectedId: id }),

  // 单图边框：只改这一张，不影响其他图片与入口边框
  setItemTemplate: (id, templateId) => {
    getTemplate(templateId) // 校验模板存在
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? withTemplate(i, templateId) : i)),
    }))
  },

  // 单图方形滑块：合并覆盖值并按上限钳制，只改这一张（缺省基线取模板默认）
  setItemSquareSettings: (id, patch) => {
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== id) return i
        const spec = getTemplate(i.templateId).square
        const current = i.squareSettings ?? { marginPct: spec?.marginPct ?? 0, linePct: spec?.linePct ?? 0 }
        const next = { ...current, ...patch }
        return {
          ...i,
          squareSettings: {
            marginPct: clampPct(next.marginPct, SQUARE_MARGIN_MAX),
            linePct: clampPct(next.linePct, SQUARE_LINE_MAX),
          },
        }
      }),
    }))
  },

  // 单图齿孔柔化滑块：按 [0, PERF_SOFTNESS_MAX] 钳制，只改这一张
  setItemPerfSettings: (id, patch) => {
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== id) return i
        const spec = getTemplate(i.templateId).perf
        const current = i.perfSettings ?? { softness: spec?.softness ?? PERF_SOFTNESS_DEFAULT }
        const next = { ...current, ...patch }
        const style = next.style === 1 || next.style === 2 ? next.style : current.style
        return {
          ...i,
          perfSettings: {
            softness: clampPct(next.softness, PERF_SOFTNESS_MAX),
            ...(style !== undefined ? { style } : {}),
          },
        }
      }),
    }))
  },

  // 单图风格化：在有效设置上合并本次修改并钳制到 0..100，只改这一张
  setItemStyleSettings: (id, patch) => {
    if (Object.keys(patch).length === 0) return
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== id) return i
        const current = clampStyleSettings(i.styleSettings ?? defaultStyleSettingsForTemplate(i.templateId))
        const next = clampStyleSettings({ ...current, ...patch })
        return styleSettingsEqual(current, next) ? i : { ...i, styleSettings: next }
      }),
    }))
  },

  // 单图相机相框设置：在有效设置（覆盖值 ?? 由自身 EXIF 推导）上合并一次修改，只改这一张
  setItemCameraSettings: (id, patch) => {
    // 空 patch 早退：不产生新的 items / 图片引用，避免预览空转
    if (isNoopCameraPatch(patch)) return
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== id) return i
        // 手动选机型时相机名同步为新机型显示名（见 patchCameraSettings）
        const next = patchCameraSettings(effectiveCameraSettings(i), patch)
        return { ...i, cameraSettings: next }
      }),
    }))
  },

  // 应用至其他图片：换边框并同步方形/齿孔滑块值与相机相框样式、不动各图朝向；已是该边框的图片保留裁剪，源图自身不变
  applyTemplateToOthers: (id) => {
    const { items } = get()
    const source = items.find((i) => i.id === id)
    if (!source || items.length < 2) return 0
    set({ items: items.map((i) => (i.id === id ? i : withTemplateFrom(i, source))) })
    return items.length - 1
  },

  // 单图方向：只改这一张，不影响其他图片
  setItemOrientation: (id, mode) => {
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? withOrientation(i, mode) : i)),
    }))
  },

  setCrop: (id, crop) =>
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, crop } : i)) })),

  setExporting: (p) => set({ exporting: p }),

  clearAll: () => {
    releaseItems(get().items)
    set({ items: [], selectedId: null })
  },
}))

export function useSelectedItem(): ImageItem | null {
  return useStore((s) => s.items.find((i) => i.id === s.selectedId) ?? null)
}
