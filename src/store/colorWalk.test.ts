import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normToPixels } from '../lib/crop'
import { colorWalkAspect } from '../lib/colorWalk'
import { defaultColorWalkSettings, useColorWalkStore } from './colorWalk'
import type { ColorWalkMedia } from '../lib/colorWalkMedia'

const media = (patch: Partial<ColorWalkMedia> = {}): ColorWalkMedia => ({
  file: {} as File,
  url: 'blob:color-walk',
  name: 'walk.jpg',
  width: 4000,
  height: 3000,
  exifDate: '',
  exifDevice: '',
  ...patch,
})

beforeEach(() => {
  vi.restoreAllMocks()
  useColorWalkStore.setState({
    media: null,
    settings: defaultColorWalkSettings(),
    crop: { x: 0, y: 0, w: 1, h: 1 },
    palette: [],
    loading: false,
  })
})

describe('ColorWalk 默认状态', () => {
  it('默认标题/对半分割/40px/兜底配色，设备默认隐藏', () => {
    const s = useColorWalkStore.getState()
    expect(s.settings.title).toBe('Colors, Moments')
    expect(s.settings.split).toBe(0.5)
    expect(s.settings.fontSize).toBe(40)
    expect(s.settings.color1).toBe('#c9bba8')
    expect(s.settings.color2).toBe('#8b9dc3')
    expect(s.settings.device).toBe('')
    expect(s.settings.showDevice).toBe(false)
    expect(s.settings.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('loadMedia 导入媒体', () => {
  it('导入横图保持 50:50 分割与整张照片，并应用自动取色', () => {
    useColorWalkStore.getState().loadMedia(media(), ['#3355ff', '#ff5522'])
    const s = useColorWalkStore.getState()
    expect(s.media?.name).toBe('walk.jpg')
    expect(s.settings.split).toBe(0.5)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(s.settings.color1).toBe('#ff5522')
    expect(s.settings.color2).toBe('#3355ff')
    expect(s.palette).toEqual(['#3355ff', '#ff5522'])
  })

  it('导入 3:4 竖图：分割降到 25:75，仍为整张照片', () => {
    useColorWalkStore.getState().loadMedia(media({ width: 3024, height: 4032 }), [])
    const s = useColorWalkStore.getState()
    expect(s.settings.split).toBe(0.25)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('导入 9:16 竖图：分割触底 20:80，居中裁高度 80%，输出恰为 9:16', () => {
    useColorWalkStore.getState().loadMedia(media({ width: 2250, height: 4000 }), [])
    const s = useColorWalkStore.getState()
    expect(s.settings.split).toBe(0.2)
    expect(s.crop.x).toBe(0)
    expect(s.crop.w).toBe(1)
    expect(s.crop.h).toBeCloseTo(0.8, 9)
    expect(s.crop.y).toBeCloseTo(0.1, 9)
    expect(colorWalkAspect(normToPixels(s.crop, 2250, 4000), s.settings.split)).toBeCloseTo(9 / 16, 6)
  })

  it('导入超长竖图：分割触底 20% 并居中裁高到 9:16', () => {
    useColorWalkStore.getState().loadMedia(media({ width: 1000, height: 4000 }), [])
    const s = useColorWalkStore.getState()
    expect(s.settings.split).toBe(0.2)
    expect(s.crop.x).toBe(0)
    expect(s.crop.w).toBe(1)
    expect(s.crop.h).toBeLessThan(0.5)
    expect(s.crop.y).toBeCloseTo((1 - s.crop.h) / 2, 12)
    expect(colorWalkAspect(normToPixels(s.crop, 1000, 4000), s.settings.split)).toBeCloseTo(9 / 16, 3)
  })

  it('换照片按默认 50:50 基准重算分割与裁剪，不沿用上一张的手动分割；标题保留', () => {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    useColorWalkStore.getState().loadMedia(media(), [])
    useColorWalkStore.getState().setSettings({ split: 0.3, title: '我的标题' })

    useColorWalkStore.getState().loadMedia(media({ url: 'blob:portrait', width: 3000, height: 4000 }), [])
    let s = useColorWalkStore.getState()
    expect(s.settings.split).toBe(0.25)
    expect(s.settings.title).toBe('我的标题')

    useColorWalkStore.getState().setSettings({ split: 0.7 })
    useColorWalkStore.getState().loadMedia(media({ url: 'blob:wide', width: 4000, height: 3000 }), [])
    s = useColorWalkStore.getState()
    expect(s.settings.split).toBe(0.5)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('日期/设备默认取照片 EXIF，无 EXIF 时日期回退今天', () => {
    useColorWalkStore.getState().loadMedia(
      media({ exifDate: '2024-05-20', exifDevice: 'Canon EOS R5' }),
      [],
    )
    const withExif = useColorWalkStore.getState().settings
    expect(withExif.date).toBe('2024-05-20')
    expect(withExif.device).toBe('Canon EOS R5')
    expect(withExif.showDevice).toBe(true)

    useColorWalkStore.getState().loadMedia(media(), [])
    const noExif = useColorWalkStore.getState().settings
    expect(noExif.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(noExif.device).toBe('')
    expect(noExif.showDevice).toBe(false)
  })

  it('设备显隐与名称可手动修改', () => {
    useColorWalkStore.getState().setSettings({ showDevice: true, device: '自定义相机' })
    const s = useColorWalkStore.getState().settings
    expect(s.showDevice).toBe(true)
    expect(s.device).toBe('自定义相机')
  })

  it('取色为空时保留现有配色', () => {
    useColorWalkStore.getState().setColors('#111111', '#222222')
    useColorWalkStore.getState().loadMedia(media(), [])
    expect(useColorWalkStore.getState().settings.color1).toBe('#111111')
  })

  it('替换媒体时释放旧 objectURL', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    useColorWalkStore.getState().loadMedia(media({ url: 'blob:old' }), [])
    useColorWalkStore.getState().loadMedia(media({ url: 'blob:new' }), [])
    expect(revoke).toHaveBeenCalledWith('blob:old')
  })
})

describe('setSettings 排版设置', () => {
  beforeEach(() => {
    useColorWalkStore.getState().loadMedia(media(), [])
  })

  it('钳制分割比例/字号/渐变比例', () => {
    useColorWalkStore.getState().setSettings({ split: 9, fontSize: 999, colorRatio: -3 })
    const s = useColorWalkStore.getState().settings
    expect(s.split).toBe(0.75)
    expect(s.fontSize).toBe(72)
    expect(s.colorRatio).toBe(0)
  })

  it('自由裁剪：分割比例变化不再重置用户裁剪框', () => {
    useColorWalkStore.getState().setCrop({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })
    const custom = useColorWalkStore.getState().crop
    useColorWalkStore.getState().setSettings({ title: '新的标题' })
    expect(useColorWalkStore.getState().crop).toBe(custom)

    useColorWalkStore.getState().setSettings({ split: 0.3 })
    expect(useColorWalkStore.getState().crop).toBe(custom)
  })

  it('标题与日期可留空', () => {
    useColorWalkStore.getState().setSettings({ title: '', date: '' })
    expect(useColorWalkStore.getState().settings.title).toBe('')
    expect(useColorWalkStore.getState().settings.date).toBe('')
  })
})

describe('配色操作', () => {
  beforeEach(() => {
    useColorWalkStore.getState().loadMedia(media(), ['#111111', '#eeeeee', '#883322'])
  })

  it('applyPalette 重新取最暖/最冷两色', () => {
    useColorWalkStore.getState().applyPalette(['#0000ff', '#ffcc00'])
    const s = useColorWalkStore.getState()
    expect(s.settings.color1).toBe('#ffcc00')
    expect(s.settings.color2).toBe('#0000ff')
    expect(s.palette).toEqual(['#0000ff', '#ffcc00'])
  })

  it('randomColors 从色板取两个不同颜色', () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0)
    useColorWalkStore.getState().randomColors()
    const s = useColorWalkStore.getState()
    expect(s.settings.color1).not.toBe(s.settings.color2)
    expect(s.palette).toContain(s.settings.color1)
    expect(s.palette).toContain(s.settings.color2)
  })

  it('setColors 手动改背景色', () => {
    useColorWalkStore.getState().setColors('#123456', '#abcdef')
    expect(useColorWalkStore.getState().settings.color1).toBe('#123456')
    expect(useColorWalkStore.getState().settings.color2).toBe('#abcdef')
  })
})

describe('重置与清空', () => {
  it('resetSettings 保留媒体与色板，恢复 EXIF 日期/设备与排版默认值', () => {
    useColorWalkStore
      .getState()
      .loadMedia(media({ exifDate: '2024-05-20', exifDevice: 'Canon EOS R5' }), ['#ff5522', '#3355ff'])
    useColorWalkStore.getState().setSettings({
      title: '',
      date: '',
      showDevice: false,
      device: '自定义',
      split: 0.7,
      fontSize: 20,
      colorRatio: 0.9,
    })
    useColorWalkStore.getState().resetSettings()
    const s = useColorWalkStore.getState()
    expect(s.media).not.toBeNull()
    expect(s.palette).toEqual(['#ff5522', '#3355ff'])
    expect(s.settings.title).toBe('Colors, Moments')
    expect(s.settings.split).toBe(0.5)
    expect(s.settings.fontSize).toBe(40)
    expect(s.settings.colorRatio).toBe(0.5)
    expect(s.settings.date).toBe('2024-05-20')
    expect(s.settings.device).toBe('Canon EOS R5')
    expect(s.settings.showDevice).toBe(true)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('resetSettings 按当前竖图尺寸重算分割与裁剪', () => {
    useColorWalkStore.getState().loadMedia(media({ width: 2250, height: 4000 }), ['#ff5522', '#3355ff'])
    useColorWalkStore.getState().setSettings({ split: 0.6 })
    useColorWalkStore.getState().setCrop({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 })
    useColorWalkStore.getState().resetSettings()
    const s = useColorWalkStore.getState()
    expect(s.media).not.toBeNull()
    expect(s.settings.split).toBe(0.2)
    expect(s.crop.x).toBe(0)
    expect(s.crop.w).toBe(1)
    expect(s.crop.h).toBeCloseTo(0.8, 9)
    expect(s.crop.y).toBeCloseTo(0.1, 9)
  })

  it('resetSettings 无媒体时回退 50:50 + 整图', () => {
    useColorWalkStore.getState().setSettings({ split: 0.7 })
    useColorWalkStore.getState().setCrop({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })
    useColorWalkStore.getState().resetSettings()
    const s = useColorWalkStore.getState()
    expect(s.media).toBeNull()
    expect(s.settings.split).toBe(0.5)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('clear 释放媒体并恢复初始状态（50:50 + 整图）', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    useColorWalkStore.getState().loadMedia(media({ width: 2250, height: 4000 }), ['#ff5522'])
    useColorWalkStore.getState().clear()
    const s = useColorWalkStore.getState()
    expect(revoke).toHaveBeenCalledWith('blob:color-walk')
    expect(s.media).toBeNull()
    expect(s.palette).toEqual([])
    expect(s.settings.split).toBe(0.5)
    expect(s.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})
