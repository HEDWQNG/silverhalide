import { create } from 'zustand'
import type { NormRect } from '../lib/crop'
import {
  COLOR_RATIO_DEFAULT,
  COLOR_WALK_DEFAULT_COLOR_1,
  COLOR_WALK_DEFAULT_COLOR_2,
  COLOR_WALK_DEFAULT_TITLE,
  FONT_SIZE_DEFAULT,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  SPLIT_MAX,
  SPLIT_MIN,
  initialColorWalkLayout,
  pickColorPair,
  randomColorPair,
  todayIso,
  type ColorWalkSettings,
} from '../lib/colorWalk'
import type { ColorWalkMedia } from '../lib/colorWalkMedia'

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/**
 * ColorWalk 默认排版：标题/今天/隐藏设备/对半分割/40px/兜底配色。
 * 对半分割是无媒体时的初值；导入照片后由 initialColorWalkLayout 按尺寸重算。
 */
export function defaultColorWalkSettings(): ColorWalkSettings {
  return {
    title: COLOR_WALK_DEFAULT_TITLE,
    date: todayIso(),
    showDevice: false,
    device: '',
    split: 0.5,
    fontSize: FONT_SIZE_DEFAULT,
    color1: COLOR_WALK_DEFAULT_COLOR_1,
    color2: COLOR_WALK_DEFAULT_COLOR_2,
    colorRatio: COLOR_RATIO_DEFAULT,
  }
}

/** 默认裁剪框 = 整张照片：未裁剪时输出完整画面 */
const FULL_CROP: NormRect = { x: 0, y: 0, w: 1, h: 1 }

interface ColorWalkStore {
  media: ColorWalkMedia | null
  settings: ColorWalkSettings
  crop: NormRect
  /** 自动取色的完整色板（随机配色与色块选择共用） */
  palette: string[]
  loading: boolean
  /** 导入/替换媒体；调用方负责先释放旧 URL（store 内统一释放） */
  loadMedia: (media: ColorWalkMedia, palette: string[]) => void
  setLoading: (loading: boolean) => void
  setSettings: (patch: Partial<ColorWalkSettings>) => void
  setCrop: (crop: NormRect) => void
  /** 应用一组自动取色结果：取最暖/最冷两色作为渐变两端 */
  applyPalette: (colors: string[]) => void
  setColors: (color1: string, color2: string) => void
  randomColors: () => void
  /** 重置排版与配色（保留当前媒体与色板） */
  resetSettings: () => void
  /** 清空媒体与全部状态 */
  clear: () => void
}

export const useColorWalkStore = create<ColorWalkStore>((set, get) => ({
  media: null,
  settings: defaultColorWalkSettings(),
  crop: { x: 0, y: 0, w: 1, h: 1 },
  palette: [],
  loading: false,

  loadMedia: (media, palette) => {
    const old = get().media
    if (old && old.url !== media.url) URL.revokeObjectURL(old.url)
    const colors = [...new Set(palette)]
    const pair = colors.length ? pickColorPair(colors) : null
    // 分割/裁剪按新照片尺寸以默认 50:50 为基准重算（竖图自动收窄），不沿用上一张的手动分割
    const layout = initialColorWalkLayout(media.width, media.height)
    set((s) => ({
      media,
      palette: colors,
      crop: layout.crop,
      settings: {
        ...s.settings,
        split: layout.split,
        // 日期/设备默认取自照片 EXIF；没有拍摄日期时回退今天
        date: media.exifDate || todayIso(),
        device: media.exifDevice,
        showDevice: !!media.exifDevice,
        ...(pair ? { color1: pair.color1, color2: pair.color2 } : {}),
      },
      loading: false,
    }))
  },

  setLoading: (loading) => set({ loading }),

  setSettings: (patch) =>
    set((s) => {
      const next: ColorWalkSettings = {
        ...s.settings,
        ...patch,
      }
      next.split = clamp(next.split, SPLIT_MIN, SPLIT_MAX)
      next.fontSize = Math.round(clamp(next.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX))
      next.colorRatio = clamp(next.colorRatio, 0, 1)
      return { settings: next }
    }),

  setCrop: (crop) => set({ crop }),

  applyPalette: (colors) => {
    const cleaned = [...new Set(colors.filter(Boolean))]
    if (!cleaned.length) return
    const pair = pickColorPair(cleaned)
    set((s) => ({
      palette: cleaned,
      settings: { ...s.settings, color1: pair.color1, color2: pair.color2 },
    }))
  },

  setColors: (color1, color2) => set((s) => ({ settings: { ...s.settings, color1, color2 } })),

  randomColors: () => {
    const pair = randomColorPair(get().palette)
    set((s) => ({ settings: { ...s.settings, color1: pair.color1, color2: pair.color2 } }))
  },

  resetSettings: () => {
    const { media, palette } = get()
    const base = defaultColorWalkSettings()
    const pair = palette.length ? pickColorPair(palette) : null
    // 按当前照片尺寸重算初始布局；无媒体时回退默认分割 + 整图
    const layout = media
      ? initialColorWalkLayout(media.width, media.height)
      : { split: base.split, crop: { ...FULL_CROP } }
    const settings: ColorWalkSettings = {
      ...base,
      split: layout.split,
      date: media?.exifDate || todayIso(),
      device: media?.exifDevice ?? '',
      showDevice: !!media?.exifDevice,
      ...(pair ? { color1: pair.color1, color2: pair.color2 } : {}),
    }
    set({ settings, crop: layout.crop })
  },

  clear: () => {
    const old = get().media
    if (old) URL.revokeObjectURL(old.url)
    set({
      media: null,
      settings: defaultColorWalkSettings(),
      crop: { x: 0, y: 0, w: 1, h: 1 },
      palette: [],
      loading: false,
    })
  },
}))
