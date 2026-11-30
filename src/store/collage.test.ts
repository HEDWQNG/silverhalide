import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCollageStore, useLongStitchStore } from './collage'

vi.mock('../lib/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/image')>()),
  decodeSize: vi.fn(async (file: File) =>
    file.name.startsWith('v') ? { width: 3000, height: 4000 } : { width: 4000, height: 2250 },
  ),
}))

const makeJpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })

describe('useCollageStore 任意数量宫格拼图状态管理', () => {
  beforeEach(() => {
    useCollageStore.getState().clearAll()
    useCollageStore.getState().resetSettings()
  })

  it('导入任意张数（如 6 张 / 11 张）自动匹配对应版式，增删照片自动重适配版式', async () => {
    const store = useCollageStore.getState()
    await store.addFiles([
      makeJpg('1.jpg'),
      makeJpg('2.jpg'),
      makeJpg('3.jpg'),
      makeJpg('4.jpg'),
      makeJpg('5.jpg'),
      makeJpg('6.jpg'),
    ])
    expect(useCollageStore.getState().items).toHaveLength(6)
    expect(useCollageStore.getState().layoutId).toBe('6-grid-2x3')

    // 继续追加 5 张变为 11 张，版式自动适配到 11 张智能网格
    await useCollageStore.getState().addFiles([
      makeJpg('7.jpg'),
      makeJpg('8.jpg'),
      makeJpg('9.jpg'),
      makeJpg('10.jpg'),
      makeJpg('11.jpg'),
    ])
    expect(useCollageStore.getState().items).toHaveLength(11)
    expect(useCollageStore.getState().layoutId).toContain('11')
  })

  it('支持两格互换位置、前后移动与单格缩放平移钳制', async () => {
    await useCollageStore.getState().addFiles([makeJpg('a.jpg'), makeJpg('b.jpg'), makeJpg('c.jpg'), makeJpg('d.jpg')])
    const [a, b, c] = useCollageStore.getState().items

    // 开启互换模式后点击另一格完成交换
    useCollageStore.getState().toggleSwapMode(a.id)
    expect(useCollageStore.getState().swapSourceId).toBe(a.id)
    useCollageStore.getState().selectItem(c.id)
    expect(useCollageStore.getState().items.map((i) => i.name)).toEqual(['c.jpg', 'b.jpg', 'a.jpg', 'd.jpg'])
    expect(useCollageStore.getState().swapSourceId).toBeNull()

    // 移动与缩放钳制
    useCollageStore.getState().moveItem(b.id, -1)
    expect(useCollageStore.getState().items.map((i) => i.name)).toEqual(['b.jpg', 'c.jpg', 'a.jpg', 'd.jpg'])

    useCollageStore.getState().setItemTransform(a.id, { zoom: 99, panX: -5, panY: 2 })
    const updatedA = useCollageStore.getState().items.find((i) => i.id === a.id)!
    expect(updatedA.transform).toEqual({ zoom: 4, panX: -1, panY: 1 })

    // 拖拽插队重排：将第 0 张直接拖到第 2 张位置
    useCollageStore.getState().reorderItems(0, 2)
    expect(useCollageStore.getState().items.map((i) => i.name)).toEqual(['c.jpg', 'a.jpg', 'b.jpg', 'd.jpg'])
  })
})

describe('useLongStitchStore 独立长拼图状态管理', () => {
  beforeEach(() => {
    useLongStitchStore.getState().clearAll()
    useLongStitchStore.getState().resetSettings()
  })

  it('默认竖向 16:9 拼接 3 张横图并支持上下调整与拖拽重排顺序', async () => {
    await useLongStitchStore.getState().addFiles([makeJpg('h1.jpg'), makeJpg('h2.jpg'), makeJpg('h3.jpg')])
    const s = useLongStitchStore.getState()
    expect(s.items).toHaveLength(3)
    expect(s.settings.direction).toBe('vertical')
    expect(s.settings.itemAspectId).toBe('16:9')

    const secondId = s.items[1].id
    s.moveItem(secondId, -1)
    expect(useLongStitchStore.getState().items.map((i) => i.name)).toEqual(['h2.jpg', 'h1.jpg', 'h3.jpg'])

    useLongStitchStore.getState().reorderItems(2, 0)
    expect(useLongStitchStore.getState().items.map((i) => i.name)).toEqual(['h3.jpg', 'h2.jpg', 'h1.jpg'])
  })
})
