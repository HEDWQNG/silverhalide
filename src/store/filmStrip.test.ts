import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeFilesToItems } from './collage'
import { DEFAULT_STRIP_SETTINGS, MIN_STRIP_PHOTOS } from '../lib/filmStrip'
import { EDGE_SIMULATION_STYLE } from '../lib/filmStyle'
import { releasePreviewImage } from '../lib/image'
import { getSelectedIndex, useFilmStripStore } from './filmStrip'

vi.mock('../lib/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/image')>()),
  // 名以 skip 开头的文件解码失败（按 HEIC 计数需要 type 为 image/heic）
  decodeSize: vi.fn(async (file: File) => {
    if (file.name.startsWith('skip')) throw new Error('无法解码')
    return file.name.startsWith('v') ? { width: 4000, height: 6000 } : { width: 6000, height: 4000 }
  }),
  releasePreviewImage: vi.fn(),
}))

// decodeFilesToItems 正常不会抛错；为了覆盖「导入异常不卡在 loading」，包一层可注入失败的替身
vi.mock('./collage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./collage')>()
  return { ...actual, decodeFilesToItems: vi.fn(actual.decodeFilesToItems) }
})

const makeJpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const makeHeic = (name: string) => new File(['x'], name, { type: 'image/heic' })
const three = () => [makeJpg('1.jpg'), makeJpg('2.jpg'), makeJpg('3.jpg')]

describe('useFilmStripStore 胶片条状态', () => {
  beforeEach(() => {
    useFilmStripStore.getState().clearAll()
    useFilmStripStore.getState().setSettings(DEFAULT_STRIP_SETTINGS)
    vi.mocked(decodeFilesToItems).mockClear()
    vi.mocked(releasePreviewImage).mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('导入 3 张：默认选中第 1 张、设置取默认（首尾相连默认打开）、不卡 loading、无提示', async () => {
    const store = useFilmStripStore.getState()
    expect(store.settings).toEqual({ retainPct: 14, loop: true, perfStyle: 1 })
    expect(DEFAULT_STRIP_SETTINGS.loop).toBe(true)
    const result = await store.loadBatch(three())
    expect(result).toEqual({ ok: true, added: 3, skippedHeic: 0 })
    const s = useFilmStripStore.getState()
    expect(s.items.map((i) => i.name)).toEqual(['1.jpg', '2.jpg', '3.jpg'])
    expect(s.items.every((i) => i.transform.zoom === 1)).toBe(true)
    expect(s.selectedId).toBe(s.items[0].id)
    expect(getSelectedIndex(s.items, s.selectedId)).toBe(0)
    expect(s.loading).toBe(false)
    expect(s.notice).toBe('')
  })

  it('文件不足 3 张：不进入 loading、提示「至少需要选择 3 张图片」、已有胶片条不受影响', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const before = useFilmStripStore.getState().items
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const result = await useFilmStripStore.getState().loadBatch([makeJpg('a.jpg'), makeJpg('b.jpg')])
    expect(result.ok).toBe(false)
    const s = useFilmStripStore.getState()
    expect(s.notice).toBe(`至少需要选择 ${MIN_STRIP_PHOTOS} 张图片`)
    expect(s.loading).toBe(false)
    expect(s.items).toBe(before)
    expect(revoke).not.toHaveBeenCalled()
    // 不足 3 张直接拦下，没有进入解码（decodeFilesToItems 只在用例前置里被调用过一次）
    expect(decodeFilesToItems).toHaveBeenCalledTimes(1)
  })

  it('解码后可用图片不足 3 张（其余是无法解码的 HEIC）：不写入、提示原因、旧一批原样保留', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const before = useFilmStripStore.getState().items
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const result = await useFilmStripStore.getState().loadBatch([
      makeHeic('skip-1.heic'),
      makeHeic('skip-2.heic'),
      makeJpg('ok.jpg'),
    ])
    expect(result).toEqual({ ok: false, added: 1, skippedHeic: 2 })
    const s = useFilmStripStore.getState()
    expect(s.items).toBe(before)
    expect(s.loading).toBe(false)
    expect(s.notice).toContain('可用图片不足 3 张')
    expect(s.notice).toContain('2 张 HEIC')
    // 旧一批的资源没有被释放；解码出来的那 1 张因不足 3 张被撤回
    expect(releasePreviewImage).not.toHaveBeenCalledWith(before[0].url)
    expect(revoke).toHaveBeenCalledWith(expect.stringMatching(/^blob:/))
  })

  it('替换：旧一批的 objectURL 与预览缓存被释放，新一批默认选中第 1 张，设置保留', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    // 首尾相连默认打开，这里显式关掉：替换后仍保留用户的关闭状态
    useFilmStripStore.getState().setSettings({ loop: false, retainPct: 20 })
    const old = useFilmStripStore.getState().items
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const result = await useFilmStripStore.getState().loadBatch([makeJpg('x.jpg'), makeJpg('y.jpg'), makeJpg('z.jpg')])
    expect(result.ok).toBe(true)
    const s = useFilmStripStore.getState()
    expect(s.items.map((i) => i.name)).toEqual(['x.jpg', 'y.jpg', 'z.jpg'])
    expect(s.selectedId).toBe(s.items[0].id)
    expect(s.settings).toEqual({ retainPct: 20, loop: false, perfStyle: 1 })
    for (const item of old) {
      expect(revoke).toHaveBeenCalledWith(item.url)
      expect(releasePreviewImage).toHaveBeenCalledWith(item.url)
    }
  })

  it('导入抛错：loading 复位、给出中文原因，不卡死', async () => {
    vi.mocked(decodeFilesToItems).mockRejectedValueOnce(new Error('存储空间不足'))
    const result = await useFilmStripStore.getState().loadBatch(three())
    expect(result.ok).toBe(false)
    const s = useFilmStripStore.getState()
    expect(s.loading).toBe(false)
    expect(s.items).toHaveLength(0)
    expect(s.notice).toBe('存储空间不足')
  })

  it('编辑页内加图：追加到末尾，不改变当前选中', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const selected = useFilmStripStore.getState().selectedId
    const added = await useFilmStripStore.getState().addFiles([makeJpg('4.jpg')])
    expect(added).toBe(1)
    const s = useFilmStripStore.getState()
    expect(s.items.map((i) => i.name)).toEqual(['1.jpg', '2.jpg', '3.jpg', '4.jpg'])
    expect(s.selectedId).toBe(selected)
    expect(getSelectedIndex(s.items, s.selectedId)).toBe(0)
  })

  it('删到不足 3 张：允许删除；删除选中项后落到被删位置的后一张，没有则前一张', async () => {
    await useFilmStripStore.getState().loadBatch([makeJpg('1.jpg'), makeJpg('2.jpg'), makeJpg('3.jpg'), makeJpg('4.jpg')])
    const nameOf = () => useFilmStripStore.getState().items.map((i) => i.name)
    const selectedName = () => useFilmStripStore.getState().items.find((i) => i.id === useFilmStripStore.getState().selectedId)?.name

    // 选中第 2 张并删除：落到原第 3 张（现在占着被删位置）
    useFilmStripStore.getState().selectItem(useFilmStripStore.getState().items[1].id)
    useFilmStripStore.getState().removeItem(useFilmStripStore.getState().items[1].id)
    expect(nameOf()).toEqual(['1.jpg', '3.jpg', '4.jpg'])
    expect(selectedName()).toBe('3.jpg')

    // 不足 3 张仍可继续删；删非选中项不影响选中
    useFilmStripStore.getState().removeItem(useFilmStripStore.getState().items[2].id)
    expect(nameOf()).toEqual(['1.jpg', '3.jpg'])
    expect(selectedName()).toBe('3.jpg')

    // 删到最后一张被选中的：落到前一张
    useFilmStripStore.getState().removeItem(useFilmStripStore.getState().items[1].id)
    expect(nameOf()).toEqual(['1.jpg'])
    expect(selectedName()).toBe('1.jpg')

    // 删光：选中为空
    useFilmStripStore.getState().removeItem(useFilmStripStore.getState().items[0].id)
    expect(nameOf()).toEqual([])
    expect(useFilmStripStore.getState().selectedId).toBeNull()
    expect(getSelectedIndex([], null)).toBe(-1)
  })

  it('同值设置不产生新状态；改值才更新并钳制保留百分比', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const before = useFilmStripStore.getState()
    useFilmStripStore.getState().setSettings({ retainPct: DEFAULT_STRIP_SETTINGS.retainPct })
    expect(useFilmStripStore.getState()).toBe(before)
    // 首尾相连默认打开：再传 true 是同值，关掉才产生新状态
    useFilmStripStore.getState().setSettings({ loop: true })
    expect(useFilmStripStore.getState()).toBe(before)
    useFilmStripStore.getState().setSettings({ retainPct: 80, loop: false })
    expect(useFilmStripStore.getState().settings).toEqual({ retainPct: 50, loop: false, perfStyle: 1 })
    useFilmStripStore.getState().setSettings({ retainPct: Number.NaN })
    expect(useFilmStripStore.getState().settings.retainPct).toBe(14)
  })

  it('拖拽排序后选中被移动的图片；越界或同位不产生新状态', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const before = useFilmStripStore.getState()
    useFilmStripStore.getState().reorderItems(0, 0)
    expect(useFilmStripStore.getState()).toBe(before)
    useFilmStripStore.getState().reorderItems(0, 9)
    expect(useFilmStripStore.getState()).toBe(before)
    useFilmStripStore.getState().reorderItems(0, 2)
    const s = useFilmStripStore.getState()
    expect(s.items.map((i) => i.name)).toEqual(['2.jpg', '3.jpg', '1.jpg'])
    expect(s.selectedId).toBe(s.items[2].id)
  })

  it('取景：逐张各存一份并钳制到 1–4 倍 / ±1，复位回默认', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const [a, b] = useFilmStripStore.getState().items
    useFilmStripStore.getState().setItemTransform(a.id, { zoom: 99, panX: -5, panY: 0.5 })
    const s = useFilmStripStore.getState()
    expect(s.items[0].transform).toEqual({ zoom: 4, panX: -1, panY: 0.5 })
    expect(s.items[1].transform).toEqual({ zoom: 1, panX: 0, panY: 0 })
    expect(b.transform.zoom).toBe(1)
    useFilmStripStore.getState().resetItemTransform(a.id)
    expect(useFilmStripStore.getState().items[0].transform).toEqual({ zoom: 1, panX: 0, panY: 0 })
  })

  it('清空：释放全部资源，选中与提示复位', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    const items = useFilmStripStore.getState().items
    useFilmStripStore.getState().setNotice('提示')
    useFilmStripStore.getState().clearAll()
    const s = useFilmStripStore.getState()
    expect(s.items).toHaveLength(0)
    expect(s.selectedId).toBeNull()
    expect(s.notice).toBe('')
    for (const item of items) expect(releasePreviewImage).toHaveBeenCalledWith(item.url)
  })

  it('提示可由入口流程写入与清除', () => {
    useFilmStripStore.getState().setNotice('至少需要选择 3 张图片')
    expect(useFilmStripStore.getState().notice).toBe('至少需要选择 3 张图片')
    useFilmStripStore.getState().setNotice('')
    expect(useFilmStripStore.getState().notice).toBe('')
  })

  it('入库默认视图与边缘仿真：竖图默认竖视图，横图归横视图；每张各存一份默认打开的边缘仿真设置', async () => {
    await useFilmStripStore.getState().loadBatch([makeJpg('v1.jpg'), makeJpg('v2.jpg'), makeJpg('v3.jpg')])
    let items = useFilmStripStore.getState().items
    expect(items.every((i) => i.view === 'vertical')).toBe(true)
    expect(
      items.every(
        (i) => i.styleSettings && JSON.stringify(i.styleSettings) === JSON.stringify(EDGE_SIMULATION_STYLE),
      ),
    ).toBe(true)
    expect(items.every((i) => i.styleSettings.edgeSimulation)).toBe(true)
    expect(items.every((i) => !i.styleSettings.hdf && !i.styleSettings.halation && !i.styleSettings.grain)).toBe(true)
    expect(items[0].styleSettings).not.toBe(items[1].styleSettings)
    await useFilmStripStore.getState().addFiles([makeJpg('h.jpg')])
    items = useFilmStripStore.getState().items
    expect(items[items.length - 1].view).toBe('horizontal')
  })

  it('片条单次选图上限 10 张：loadBatch 12 张只取前 10；addFiles 12 张也只追加前 10', async () => {
    const first = Array.from({ length: 12 }, (_, i) => makeJpg(`limit-${i}.jpg`))
    const result = await useFilmStripStore.getState().loadBatch(first)
    expect(result).toMatchObject({ ok: true, added: 10 })
    expect(useFilmStripStore.getState().items.map((i) => i.name)).toEqual(first.slice(0, 10).map((f) => f.name))

    const second = Array.from({ length: 12 }, (_, i) => makeJpg(`more-${i}.jpg`))
    const added = await useFilmStripStore.getState().addFiles(second)
    expect(added).toBe(10)
    expect(useFilmStripStore.getState().items).toHaveLength(20)
    expect(useFilmStripStore.getState().items.slice(10).map((i) => i.name)).toEqual(
      second.slice(0, 10).map((f) => f.name),
    )
  })

  it('整条边缘仿真开关：同步所有画幅，之后追加的图片沿用关闭状态；颜色开关不受影响', async () => {
    await useFilmStripStore.getState().loadBatch(three())
    useFilmStripStore.getState().setEdgeSimulationAll(false)
    let items = useFilmStripStore.getState().items
    expect(items.every((i) => i.styleSettings.edgeSimulation === false)).toBe(true)
    expect(items.every((i) => !i.styleSettings.hdf && !i.styleSettings.halation && !i.styleSettings.grain)).toBe(true)

    await useFilmStripStore.getState().addFiles([makeJpg('after-off.jpg')])
    items = useFilmStripStore.getState().items
    expect(items[items.length - 1].styleSettings.edgeSimulation).toBe(false)

    useFilmStripStore.getState().setEdgeSimulationAll(true)
    expect(useFilmStripStore.getState().items.every((i) => i.styleSettings.edgeSimulation === true)).toBe(true)
  })
})
