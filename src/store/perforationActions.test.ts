import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STRIP_SETTINGS, defaultStripView } from '../lib/filmStrip'
import { DEFAULT_STYLE_SETTINGS, clampStyleSettings } from '../lib/filmStyle'
import { DEFAULT_TRANSFORM } from '../lib/collage'
import { useFilmStripStore, type FilmStripItem } from './filmStrip'
import { useStore, type ImageItem } from './useStore'

function image(id: string, extra: Partial<ImageItem> = {}): ImageItem {
  return {
    id,
    file: new File(['x'], `${id}.jpg`, { type: 'image/jpeg' }),
    url: `blob:${id}`,
    name: `${id}.jpg`,
    width: 4000,
    height: 3000,
    status: 'ready',
    templateId: 'film-135',
    orientation: 'auto',
    crop: { x: 0, y: 0, w: 1, h: 1 },
    ...extra,
  }
}

function stripItem(id: string, extra: Partial<FilmStripItem> = {}): FilmStripItem {
  return {
    ...image(id),
    transform: { ...DEFAULT_TRANSFORM },
    view: defaultStripView(4000, 3000),
    styleSettings: { ...DEFAULT_STYLE_SETTINGS },
    ...extra,
  }
}

beforeEach(() => {
  useStore.setState({ items: [], selectedId: null, templateId: 'film-135', exporting: null })
  useFilmStripStore.setState({
    items: [],
    selectedId: null,
    settings: { ...DEFAULT_STRIP_SETTINGS },
    loading: false,
    notice: '',
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useStore 齿孔样式 / 风格化 / 清空', () => {
  it('setItemPerfSettings 同时保留样式与柔化度，非法样式不覆盖', () => {
    useStore.setState({ items: [image('a'), image('b')], selectedId: 'a' })
    useStore.getState().setItemPerfSettings('a', { style: 2 })
    expect(useStore.getState().items[0].perfSettings?.style).toBe(2)
    useStore.getState().setItemPerfSettings('a', { softness: 80 })
    expect(useStore.getState().items[0].perfSettings).toEqual({ softness: 80, style: 2 })
    useStore.getState().setItemPerfSettings('a', { style: 99 as never, softness: 130 })
    expect(useStore.getState().items[0].perfSettings).toEqual({ softness: 100, style: 2 })
    expect(useStore.getState().items[1].perfSettings).toBeUndefined()
  })

  it('setItemStyleSettings 在有效设置上合并、钳制 0..100、不动其他图片', () => {
    useStore.setState({ items: [image('a'), image('b')], selectedId: 'a' })
    useStore.getState().setItemStyleSettings('a', { hdf: true, hdfAmount: 150 })
    expect(useStore.getState().items[0].styleSettings).toEqual(
      clampStyleSettings({ ...DEFAULT_STYLE_SETTINGS, hdf: true, hdfAmount: 100 }),
    )
    useStore.getState().setItemStyleSettings('a', { grain: true, grainSize: -9 })
    expect(useStore.getState().items[0].styleSettings).toMatchObject({
      hdf: true,
      hdfAmount: 100,
      grain: true,
      grainSize: 0,
      grainStrength: 30,
      halation: false,
      halationAmount: 55,
    })
    expect(useStore.getState().items[1].styleSettings).toBeUndefined()
  })

  it('applyTemplateToOthers 同步边框、齿孔样式与风格化设置（独立快照），不改朝向与裁剪', () => {
    const source = image('a', {
      perfSettings: { softness: 80, style: 2 },
      styleSettings: { ...DEFAULT_STYLE_SETTINGS, hdf: true, halation: true, grain: true },
    })
    const target = image('b', {
      orientation: 'portrait',
      crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 },
    })
    useStore.setState({ items: [source, target], selectedId: 'a' })
    expect(useStore.getState().applyTemplateToOthers('a')).toBe(1)
    const [a, b] = useStore.getState().items
    expect(a).toBe(source)
    expect(b.templateId).toBe('film-135')
    expect(b.orientation).toBe('portrait')
    expect(b.crop).toEqual(target.crop)
    expect(b.perfSettings).toEqual({ softness: 80, style: 2 })
    expect(b.perfSettings).not.toBe(a.perfSettings)
    expect(b.styleSettings).toEqual(a.styleSettings)
    expect(b.styleSettings).not.toBe(a.styleSettings)
  })

  it('applyTemplateToOthers 换成非齿孔模板时清空目标的齿孔样式与风格化设置', () => {
    const source = image('a', { templateId: 'square-line' })
    const target = image('b', {
      templateId: 'film-135',
      perfSettings: { softness: 70, style: 2 },
      styleSettings: { ...DEFAULT_STYLE_SETTINGS, grain: true },
    })
    useStore.setState({ items: [source, target], selectedId: 'a' })
    useStore.getState().applyTemplateToOthers('a')
    const b = useStore.getState().items[1]
    expect(b.templateId).toBe('square-line')
    expect(b.perfSettings).toBeUndefined()
    expect(b.styleSettings).toBeUndefined()
  })

  it('clearAll 释放全部 objectURL、清空列表与选中，不重置入口边框', () => {
    useStore.setState({
      items: [image('a'), image('b')],
      selectedId: 'a',
      templateId: 'xpan',
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    useStore.getState().clearAll()
    const s = useStore.getState()
    expect(s.items).toEqual([])
    expect(s.selectedId).toBeNull()
    expect(s.templateId).toBe('xpan')
    expect(revoke).toHaveBeenCalledWith('blob:a')
    expect(revoke).toHaveBeenCalledWith('blob:b')
  })
})

describe('useFilmStripStore 视图 / 风格化 / 齿孔样式', () => {
  it('setItemView 切换视图时复位该图取景，其他图不受影响；同值不改', () => {
    const a = stripItem('a', { view: 'vertical', transform: { zoom: 2, panX: 0.2, panY: -0.3 } })
    const b = stripItem('b', { view: 'horizontal', transform: { zoom: 2, panX: 0.2, panY: -0.3 } })
    useFilmStripStore.setState({ items: [a, b], selectedId: 'a' })
    useFilmStripStore.getState().setItemView('a', 'horizontal')
    const s = useFilmStripStore.getState()
    expect(s.items[0]).toMatchObject({ view: 'horizontal', transform: { zoom: 1, panX: 0, panY: 0 } })
    expect(s.items[1].view).toBe('horizontal')
    expect(s.items[1].transform).toEqual({ zoom: 2, panX: 0.2, panY: -0.3 })
    const before = useFilmStripStore.getState()
    useFilmStripStore.getState().setItemView('a', 'horizontal')
    expect(useFilmStripStore.getState()).toBe(before)
  })

  it('setItemStyleSettings 合并并钳制 0..100，其他图独立', () => {
    useFilmStripStore.setState({ items: [stripItem('a'), stripItem('b')], selectedId: 'a' })
    useFilmStripStore.getState().setItemStyleSettings('a', { halation: true, halationAmount: 101 })
    const s = useFilmStripStore.getState()
    expect(s.items[0].styleSettings).toMatchObject({ halation: true, halationAmount: 100 })
    expect(s.items[0].styleSettings.hdf).toBe(false)
    expect(s.items[1].styleSettings).toEqual(DEFAULT_STYLE_SETTINGS)
  })

  it('applyStyleToOthers 只同步风格化快照：不动视图、取景、顺序，源图自身不变，返回张数', () => {
    const a = stripItem('a', {
      view: 'vertical',
      transform: { zoom: 2, panX: 0.3, panY: -0.2 },
      styleSettings: { ...DEFAULT_STYLE_SETTINGS, grain: true, grainStrength: 77 },
    })
    const b = stripItem('b', {
      view: 'horizontal',
      transform: { zoom: 1.5, panX: -0.1, panY: 0.2 },
      styleSettings: { ...DEFAULT_STYLE_SETTINGS, hdf: true },
    })
    const c = stripItem('c', { view: 'vertical' })
    useFilmStripStore.setState({ items: [a, b, c], selectedId: 'a' })
    expect(useFilmStripStore.getState().applyStyleToOthers('a')).toBe(2)
    const s = useFilmStripStore.getState()
    expect(s.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(s.items[0]).toBe(a)
    expect(s.items[1]).toMatchObject({ view: 'horizontal', transform: b.transform })
    expect(s.items[2]).toMatchObject({ view: 'vertical', transform: c.transform })
    expect(s.items[1].styleSettings).toEqual(a.styleSettings)
    expect(s.items[2].styleSettings).toEqual(a.styleSettings)
    expect(s.items[1].styleSettings).not.toBe(a.styleSettings)
    expect(s.items[2].styleSettings).not.toBe(s.items[1].styleSettings)
    expect(useFilmStripStore.getState().applyStyleToOthers('a')).toBe(2)
    expect(useFilmStripStore.getState().applyStyleToOthers('missing')).toBe(0)
  })

  it('setSettings：整条齿孔样式可改；非法样式不写入；改其他字段保留样式', () => {
    useFilmStripStore.getState().setSettings({ perfStyle: 2 })
    expect(useFilmStripStore.getState().settings.perfStyle).toBe(2)
    useFilmStripStore.getState().setSettings({ perfStyle: 3 as never })
    expect(useFilmStripStore.getState().settings.perfStyle).toBe(2)
    useFilmStripStore.getState().setSettings({ retainPct: 30, loop: true })
    expect(useFilmStripStore.getState().settings).toEqual({ retainPct: 30, loop: true, perfStyle: 2 })
    const before = useFilmStripStore.getState()
    useFilmStripStore.getState().setSettings({ perfStyle: 2 })
    expect(useFilmStripStore.getState()).toBe(before)
  })

  it('清空片条保留整条设置（齿孔样式 / 两侧保留宽度 / 首尾相连）', () => {
    useFilmStripStore.setState({
      items: [stripItem('a')],
      selectedId: 'a',
      settings: { retainPct: 30, loop: true, perfStyle: 2 },
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    useFilmStripStore.getState().clearAll()
    const s = useFilmStripStore.getState()
    expect(s.items).toEqual([])
    expect(s.selectedId).toBeNull()
    expect(s.settings).toEqual({ retainPct: 30, loop: true, perfStyle: 2 })
  })
})
