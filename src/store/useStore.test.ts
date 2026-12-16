import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeSize } from '../lib/image'
import { readPhotoExif, type PhotoExif } from '../lib/exif'
import type { CameraSettings } from '../templates/types'
import { getTemplate } from '../templates/presets'
import { withPerfSettings } from '../templates/geometry'
import { currentDefaults, useStore, type ImageItem } from './useStore'
import { EDGE_SIMULATION_STYLE } from '../lib/filmStyle'

// 图片解码依赖浏览器 API：按文件名返回固定尺寸，其余（格式判定等）走真实实现
vi.mock('../lib/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/image')>()),
  decodeSize: vi.fn(async (file: File) =>
    file.name === 'tall.jpg' ? { width: 3000, height: 4000 } : { width: 4000, height: 3000 },
  ),
}))

// EXIF 读取依赖浏览器 API：exifr 读 File 走 FileReader，node 环境没有该 API 会 reject；
// 默认返回全空串 EXIF（= 没有 EXIF），各用例按需用 mockResolvedValueOnce 覆写，其余导出走真实实现
vi.mock('../lib/exif', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/exif')>()),
  readPhotoExif: vi.fn(async () => ({ date: '', device: '', focal: '', aperture: '', shutter: '', iso: '' })),
}))

/** 构造最小图片项（store 的边框/方向逻辑只依赖尺寸/状态/方向） */
function makeItem(
  id: string,
  width: number,
  height: number,
  orientation: ImageItem['orientation'] = 'auto',
  crop: ImageItem['crop'] = { x: 0, y: 0, w: 1, h: 1 },
  templateId = 'film-135',
): ImageItem {
  return {
    id,
    file: null as unknown as File,
    url: `blob:${id}`,
    name: `${id}.jpg`,
    width,
    height,
    status: 'ready',
    templateId,
    orientation,
    crop,
  }
}

/** 不支持的图片（HEIC 等）：无尺寸、无有效裁剪框 */
const makeHeic = (id: string): ImageItem => ({ ...makeItem(id, 0, 0), status: 'unsupported' })

/** 待导入的 JPG 文件（默认 4000×3000，见 decodeSize 桩） */
const jpg = (name = 'photo.jpg') => new File(['x'], name, { type: 'image/jpeg' })

/** 全空串 EXIF：没有 EXIF 时 readPhotoExif 的返回形态（见顶部桩） */
const EMPTY_EXIF: PhotoExif = { date: '', device: '', focal: '', aperture: '', shutter: '', iso: '' }

/** NIKON Z f 拍的照片的 EXIF（设备名命中机型 nikon-zf） */
const ZF_EXIF: PhotoExif = {
  date: '2026-12-01',
  device: 'NIKON Z f',
  focal: '35 mm',
  aperture: 'f/1.8',
  shutter: '1/250 s',
  iso: 'ISO 320',
}

/** 相机相框的图片（默认横图 4000×3000，可附带 EXIF / 覆盖值等字段） */
const cameraItem = (id: string, extra: Partial<ImageItem> = {}): ImageItem => ({
  ...makeItem(id, 4000, 3000, 'auto', undefined, 'camera-frame'),
  ...extra,
})

/** 没有 EXIF 设备名的图片在相机相框下的有效默认设置：默认机型 X-E5，文案随机型显示名 */
const XE5_DEFAULTS: CameraSettings = {
  cameraId: 'fujifilm-xe5',
  showOriginal: true,
  blurType: 'linear',
  blur: 50,
  showName: true,
  showFocal: true,
  showAperture: true,
  showShutter: true,
  showIso: true,
  name: 'FUJIFILM X-E5',
  focal: '',
  aperture: '',
  shutter: '',
  iso: '',
}

const state = () => useStore.getState()
/** 队列末尾的图片（追加导入的新图） */
const lastItem = () => {
  const { items } = state()
  return items[items.length - 1]
}

beforeEach(() => {
  useStore.setState({ items: [], selectedId: null, templateId: 'film-135', exporting: null })
})

describe('setItemOrientation 单图方向', () => {
  it('只修改目标图片，其他图片保持原样', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)] })
    state().setItemOrientation('a', 'portrait')
    const [a, b] = state().items
    expect(a.orientation).toBe('portrait')
    expect(b.orientation).toBe('auto')
  })

  it('单图调整后各图方向不一致，新导入图片回退自动', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)] })
    state().setItemOrientation('a', 'portrait')
    expect(currentDefaults(state().items, state().templateId).orientation).toBe('auto')
  })

  it('有效朝向改变时按新模板比例居中重置裁剪框', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemOrientation('a', 'portrait')
    const { crop } = state().items[0]
    // 横图 → 纵向 20:21：高度撑满、宽度按比例收窄并水平居中
    expect(crop.h).toBeCloseTo(1, 6)
    expect(crop.w).toBeCloseTo(((35 / 36.75) * 3000) / 4000, 6)
    expect(crop.x).toBeCloseTo((1 - crop.w) / 2, 6)
    expect(crop.y).toBe(0)
  })

  it('有效朝向不变时保留用户已调整的裁剪框', () => {
    const custom = { x: 0.12, y: 0.08, w: 0.5, h: 0.42 }
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', custom)] })
    // 横图 auto 与 landscape 的有效朝向相同
    state().setItemOrientation('a', 'landscape')
    expect(state().items[0].orientation).toBe('landscape')
    expect(state().items[0].crop).toEqual(custom)
  })

  it('重复点击当前方向不重置裁剪框', () => {
    const custom = { x: 0, y: 0, w: 0.5, h: 0.5 }
    const item = makeItem('a', 4000, 3000, 'portrait', custom)
    useStore.setState({ items: [item] })
    state().setItemOrientation('a', 'portrait')
    expect(state().items[0].orientation).toBe('portrait')
    expect(state().items[0].crop).toEqual(custom)
  })

  it('不支持的图片只更新方向，不生成无效裁剪框', () => {
    useStore.setState({ items: [makeHeic('h')] })
    state().setItemOrientation('h', 'portrait')
    expect(state().items[0].orientation).toBe('portrait')
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('setItemTemplate 单图边框', () => {
  it('只修改目标图片，其他图片保持原样', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)] })
    state().setItemTemplate('a', 'xpan')
    const [a, b] = state().items
    expect(a.templateId).toBe('xpan')
    expect(b.templateId).toBe('film-135')
  })

  it('单图调整不得偷改入口边框（决定新导入图片的默认边框）', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'xpan')
    expect(state().templateId).toBe('film-135')
  })

  it('切换边框按该图当前方向取新比例并居中重置裁剪框', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'xpan')
    const { crop } = state().items[0]
    // 横图 + XPan 横向 65:35：宽度撑满，高度按比例收窄
    expect(crop.w).toBe(1)
    expect(crop.h).toBeCloseTo(4000 / (65 / 35) / 3000, 6)
    expect(crop.y).toBeCloseTo((1 - crop.h) / 2, 6)
    expect(crop.x).toBe(0)
  })

  it('重复点击当前边框不重置裁剪框', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', custom, 'xpan')] })
    state().setItemTemplate('a', 'xpan')
    expect(state().items[0].crop).toEqual(custom)
  })

  it('不支持的图片只更新边框，不生成无效裁剪框', () => {
    useStore.setState({ items: [makeHeic('h')] })
    state().setItemTemplate('h', 'xpan')
    expect(state().items[0].templateId).toBe('xpan')
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('每图边框与方向组合', () => {
  it('切换方向按该图自己的边框取比例', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan')] })
    state().setItemOrientation('a', 'portrait')
    const { crop } = state().items[0]
    // XPan 纵向 35:65：高度撑满，宽度按比例收窄
    expect(crop.h).toBe(1)
    expect(crop.w).toBeCloseTo(((35 / 65) * 3000) / 4000, 6)
  })
})

describe('startBatch 入口页发起一批新图片', () => {
  it('清空原有图片，新一批全部默认使用入口所选边框', async () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)], selectedId: 'b' })
    await expect(state().startBatch('xpan-normal', [jpg('p.jpg'), jpg('q.jpg')])).resolves.toBe(true)
    expect(state().items.map((i) => [i.name, i.templateId])).toEqual([
      ['p.jpg', 'xpan-normal'],
      ['q.jpg', 'xpan-normal'],
    ])
  })

  it('新一批的裁剪框按所选边框的成像比例居中生成', async () => {
    await state().startBatch('film-135-normal', [jpg()])
    const { crop } = state().items[0]
    expect(crop.w).toBe(1)
    expect(crop.h).toBeCloseTo(4000 / (36 / 24) / 3000, 6)
    expect(crop.y).toBeCloseTo((1 - crop.h) / 2, 6)
  })

  it('所选边框成为本批默认边框', async () => {
    await state().startBatch('xpan', [jpg()])
    expect(state().templateId).toBe('xpan')
  })

  it('导入成功后选中第一张可用图片', async () => {
    await state().startBatch('xpan', [jpg('p.jpg'), jpg('q.jpg')])
    expect(state().selectedId).toBe(state().items[0].id)
  })

  it('替换前撤销原有图片的 objectURL', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    try {
      useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)] })
      await state().startBatch('xpan', [])
      expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:a', 'blob:b'])
    } finally {
      revoke.mockRestore()
    }
  })

  it('没有成功导入图片时返回 false，且不残留旧图片', async () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)], selectedId: 'a' })
    const text = new File(['x'], 'note.txt', { type: 'text/plain' })
    await expect(state().startBatch('xpan', [text])).resolves.toBe(false)
    expect(state().items).toEqual([])
    expect(state().selectedId).toBeNull()
  })

  it('未知模板快速失败', async () => {
    await expect(state().startBatch('nope', [])).rejects.toThrow('未知模板')
  })
})

describe('addFiles 编辑页追加图片', () => {
  it('各图边框一致时沿用该边框（即使不同于入口边框）', async () => {
    useStore.setState({
      items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000, 'auto', undefined, 'xpan')],
    })
    await state().addFiles([jpg('c.jpg')])
    expect(lastItem()?.templateId).toBe('xpan')
  })

  it('各图边框不一致时回退入口边框', async () => {
    useStore.setState({
      items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000)],
      templateId: 'xpan-normal',
    })
    await state().addFiles([jpg('c.jpg')])
    expect(lastItem()?.templateId).toBe('xpan-normal')
  })

  it('各图方向一致时沿用该方向', async () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'portrait'), makeItem('b', 4000, 3000, 'portrait')] })
    await state().addFiles([jpg('c.jpg')])
    expect(lastItem()?.orientation).toBe('portrait')
  })

  it('各图方向不一致时回退自动', async () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'portrait'), makeItem('b', 4000, 3000)] })
    await state().addFiles([jpg('c.jpg')])
    expect(lastItem()?.orientation).toBe('auto')
  })

  it('沿用值以提交时为准：解码期间各图统一改了边框，新图按提交时的边框生成裁剪框', async () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan')] })
    let finishDecode!: (size: { width: number; height: number }) => void
    vi.mocked(decodeSize).mockImplementationOnce(
      () => new Promise((resolve) => { finishDecode = resolve }),
    )
    const pending = state().addFiles([jpg('c.jpg')])
    // 解码尚未完成：此刻把仅有的一张图换成 135（各图仍一致，但统一值已变）
    state().setItemTemplate('a', 'film-135')
    finishDecode({ width: 4000, height: 3000 })
    await pending
    const added = lastItem()
    expect(added?.templateId).toBe('film-135')
    // 不得残留导入发起时 xpan 的 13:7 比例：应按提交时的 21:20 重算
    expect(added?.crop.w).toBeCloseTo(((36.75 / 35) * 3000) / 4000, 6)
    expect(added?.crop.h).toBeCloseTo(1, 6)
  })
})

describe('applyTemplateToOthers 应用至其他图片', () => {
  it('把当前图边框套用到其他全部图片（含不支持的图片），返回其他图片数', () => {
    useStore.setState({
      items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000), makeHeic('h')],
    })
    expect(state().applyTemplateToOthers('a')).toBe(2)
    expect(state().items.map((i) => i.templateId)).toEqual(['xpan', 'xpan', 'xpan'])
  })

  it('不改各图朝向', () => {
    useStore.setState({
      items: [
        makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'),
        makeItem('b', 4000, 3000, 'portrait'),
        makeItem('c', 4000, 3000, 'landscape'),
        makeHeic('h'),
      ],
    })
    state().applyTemplateToOthers('a')
    expect(state().items.map((i) => i.orientation)).toEqual(['auto', 'portrait', 'landscape', 'auto'])
  })

  it('各图按自身朝向重置裁剪框，混合方向互不干扰', () => {
    useStore.setState({
      items: [
        makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'),
        makeItem('b', 3000, 4000), // 竖图 auto → 纵向
        makeItem('c', 4000, 3000, 'portrait'), // 横图手动纵向
        makeItem('d', 4000, 3000), // 横图 auto → 横向
      ],
    })
    state().applyTemplateToOthers('a')
    const [, b, c, d] = state().items
    // b、c：XPan 纵向 35:65，高度撑满、宽度按比例收窄
    expect(b.crop.h).toBeCloseTo(1, 6)
    expect(b.crop.w).toBeCloseTo(((35 / 65) * 4000) / 3000, 6)
    expect(c.crop.h).toBeCloseTo(1, 6)
    expect(c.crop.w).toBeCloseTo(((35 / 65) * 3000) / 4000, 6)
    // d：XPan 横向 13:7，宽度撑满、高度按比例收窄
    expect(d.crop.w).toBeCloseTo(1, 6)
    expect(d.crop.h).toBeCloseTo(4000 / (65 / 35) / 3000, 6)
  })

  it('已是该边框的图片保留用户裁剪，只重置实际换框的图片', () => {
    const custom = { x: 0.12, y: 0.08, w: 0.5, h: 0.42 }
    useStore.setState({
      items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000, 'auto', custom, 'xpan'), makeItem('c', 4000, 3000)],
    })
    state().applyTemplateToOthers('a')
    const [, b, c] = state().items
    expect(b.crop).toEqual(custom) // 已是 XPan，保留裁剪
    expect(c.templateId).toBe('xpan')
    expect(c.crop).not.toEqual({ x: 0, y: 0, w: 1, h: 1 }) // 换框后按比例重置
  })

  it('换边框后的裁剪比例正确（不会留下旧比例裁剪框）', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000, 'auto', custom)] })
    state().applyTemplateToOthers('a')
    expect(state().items[1].crop.w).toBe(1)
    expect(state().items[1].crop.h).toBeCloseTo(4000 / (65 / 35) / 3000, 6)
  })

  it('以其他图片为源时，把差异图片统一成该图的边框，源图自身不变', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({
      items: [makeItem('a', 4000, 3000, 'auto', custom, 'xpan'), makeItem('b', 4000, 3000)],
    })
    // b 是 135，a 被单独改成了 xpan：以 b 为源应用应把 a 改回来
    state().applyTemplateToOthers('b')
    const [a, b] = state().items
    expect(a.templateId).toBe('film-135')
    expect(a.crop).not.toEqual(custom)
    expect(b.templateId).toBe('film-135')
    expect(b.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('当前图自身的边框与裁剪保持不变', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', custom, 'xpan'), makeItem('b', 4000, 3000)] })
    state().applyTemplateToOthers('a')
    expect(state().items[0].crop).toEqual(custom)
  })

  it('不支持的图片只换边框，不生成无效裁剪框', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeHeic('h')] })
    state().applyTemplateToOthers('a')
    expect(state().items[1].templateId).toBe('xpan')
    expect(state().items[1].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('只有一张图片时返回 0 且不改动', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    const item = makeItem('a', 4000, 3000, 'auto', custom)
    useStore.setState({ items: [item] })
    expect(state().applyTemplateToOthers('a')).toBe(0)
    expect(state().items[0]).toBe(item)
  })

  it('图片不存在时返回 0 且不改动任何图片', () => {
    const items = [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000)]
    useStore.setState({ items })
    expect(state().applyTemplateToOthers('missing')).toBe(0)
    expect(state().items[0]).toBe(items[0])
    expect(state().items[1]).toBe(items[1])
  })
})

describe('黑边模板切换（裁剪锁成像比例）', () => {
  it('切到 135 黑边按 3:2 居中重置裁剪框', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'film-135-normal')
    const { crop } = state().items[0]
    // 横图 + 3:2：宽度撑满，高度按比例收窄
    expect(crop.w).toBe(1)
    expect(crop.h).toBeCloseTo(4000 / (36 / 24) / 3000, 6)
    expect(crop.y).toBeCloseTo((1 - crop.h) / 2, 6)
    expect(crop.x).toBe(0)
  })

  it('135 黑边纵向按 2:3 重置裁剪框', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'film-135-normal')] })
    state().setItemOrientation('a', 'portrait')
    const { crop } = state().items[0]
    expect(crop.h).toBe(1)
    expect(crop.w).toBeCloseTo(((24 / 36) * 3000) / 4000, 6)
    expect(crop.x).toBeCloseTo((1 - crop.w) / 2, 6)
  })

  it('两种黑边模板互切按各自成像比例重置', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, 'film-135-normal')] })
    state().setItemTemplate('a', 'xpan-normal')
    const { crop } = state().items[0]
    expect(crop.w).toBe(1)
    expect(crop.h).toBeCloseTo(4000 / (65 / 24) / 3000, 6)
  })

  it('全齿孔与黑边互切同样按成像比例重置', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'xpan-normal')
    expect(state().items[0].crop.h).toBeCloseTo(4000 / (65 / 24) / 3000, 6)
    state().setItemTemplate('a', 'film-135')
    // 4:3 横图 → 21:20：高度撑满、宽度收窄
    expect(state().items[0].crop.h).toBeCloseTo(1, 6)
    expect(state().items[0].crop.w).toBeCloseTo(((36.75 / 35) * 3000) / 4000, 6)
  })

  it('黑边模板同值重复点击保留用户裁剪', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', custom, 'xpan-normal')] })
    state().setItemTemplate('a', 'xpan-normal')
    expect(state().items[0].crop).toEqual(custom)
  })
})

describe('方形模板裁剪（比例随源图长短边）', () => {
  it('横图切方形边框：裁剪比例=源图比例，整幅不裁剪', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'square-line')
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('16:9 横图同样整幅不裁剪', () => {
    useStore.setState({ items: [makeItem('a', 1920, 1080)] })
    state().setItemTemplate('a', 'square-plain')
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('portrait 朝向取源图比例倒数：高度撑满、宽度收窄居中', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000)] })
    state().setItemTemplate('a', 'square-line')
    state().setItemOrientation('a', 'portrait')
    const { crop } = state().items[0]
    expect(crop.h).toBe(1)
    expect(crop.w).toBeCloseTo(0.5625, 6)
    expect(crop.x).toBeCloseTo(0.21875, 6)
  })

  it('竖图 auto 朝向保持竖向裁剪（比例=源图比例，整幅）', () => {
    useStore.setState({ items: [makeItem('a', 3000, 4000)] })
    state().setItemTemplate('a', 'square-line')
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('setItemSquareSettings 单图方形滑块', () => {
  const squareItem = (id: string, settings?: { marginPct: number; linePct: number }): ImageItem => ({
    ...makeItem(id, 4000, 3000, 'auto', undefined, 'square-line'),
    ...(settings ? { squareSettings: settings } : {}),
  })

  it('只修改目标图片，其他图片保持模板默认', () => {
    useStore.setState({ items: [squareItem('a'), squareItem('b')] })
    state().setItemSquareSettings('a', { marginPct: 5 })
    const [a, b] = state().items
    expect(a.squareSettings).toEqual({ marginPct: 5, linePct: 0.45 })
    expect(b.squareSettings).toBeUndefined()
  })

  it('patch 合并：先调白框再调黑线，两者都保留', () => {
    useStore.setState({ items: [squareItem('a')] })
    state().setItemSquareSettings('a', { marginPct: 6 })
    state().setItemSquareSettings('a', { linePct: 1 })
    expect(state().items[0].squareSettings).toEqual({ marginPct: 6, linePct: 1 })
  })

  it('按上限钳制（margin 0..20 / line 0..2）', () => {
    useStore.setState({ items: [squareItem('a')] })
    state().setItemSquareSettings('a', { marginPct: 99, linePct: 9 })
    expect(state().items[0].squareSettings).toEqual({ marginPct: 20, linePct: 2 })
    state().setItemSquareSettings('a', { marginPct: -3, linePct: -1 })
    expect(state().items[0].squareSettings).toEqual({ marginPct: 0, linePct: 0 })
  })

  it('不改模板/朝向/裁剪', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.375 }
    useStore.setState({ items: [{ ...squareItem('a'), crop: custom }] })
    state().setItemSquareSettings('a', { marginPct: 8 })
    const a = state().items[0]
    expect(a.templateId).toBe('square-line')
    expect(a.orientation).toBe('auto')
    expect(a.crop).toEqual(custom)
  })
})

describe('applyTemplateToOthers 复制方形覆盖值', () => {
  it('复制模板 + 两个滑块值到其他图片', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
        makeItem('b', 4000, 3000),
      ],
    })
    expect(state().applyTemplateToOthers('a')).toBe(1)
    const b = state().items[1]
    expect(b.templateId).toBe('square-line')
    expect(b.squareSettings).toEqual({ marginPct: 6, linePct: 1 })
  })

  it('目标图同模板也复制覆盖值（裁剪保留）', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.375 }
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
        { ...makeItem('b', 4000, 3000, 'auto', custom, 'square-line'), squareSettings: { marginPct: 1, linePct: 0.1 } },
      ],
    })
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.squareSettings).toEqual({ marginPct: 6, linePct: 1 })
    expect(b.crop).toEqual(custom)
  })

  it('源为胶片模板：清空目标图覆盖值', () => {
    useStore.setState({
      items: [
        makeItem('a', 4000, 3000),
        { ...makeItem('b', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
      ],
    })
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.templateId).toBe('film-135')
    expect(b.squareSettings).toBeUndefined()
  })

  it('源从方形切到胶片后残留覆盖值：仍清空目标覆盖值，不得复制残留', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 0.45 } },
        makeItem('b', 4000, 3000),
      ],
    })
    // 方形→胶片切换会在源图上残留覆盖值（withAspect 展开保留）：应用时不得把残留带给目标
    state().setItemTemplate('a', 'film-135')
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.templateId).toBe('film-135')
    expect(b.squareSettings).toBeUndefined()
    // 目标再切回方形应回落模板默认，而不是残留的 6%
    state().setItemTemplate('b', 'square-plain')
    expect(state().items[1].squareSettings).toBeUndefined()
  })

  it('源为方形模板但无覆盖值：同样清空目标覆盖值（回落模板默认）', () => {
    useStore.setState({
      items: [
        makeItem('a', 4000, 3000, 'auto', undefined, 'square-plain'),
        { ...makeItem('b', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
      ],
    })
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.templateId).toBe('square-plain')
    expect(b.squareSettings).toBeUndefined()
  })

  it('各图朝向不变，裁剪按自身朝向重置（portrait 取倒数比例）', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
        makeItem('b', 4000, 3000, 'portrait'),
        makeItem('c', 3000, 4000), // 竖图 auto
      ],
    })
    state().applyTemplateToOthers('a')
    const [a, b, c] = state().items
    expect(b.orientation).toBe('portrait')
    expect(c.orientation).toBe('auto')
    // b：横图手动纵向 → 3:4，高度撑满、宽度收窄
    expect(b.crop.h).toBe(1)
    expect(b.crop.w).toBeCloseTo(0.5625, 6)
    // c：竖图 auto → 3:4 = 源图比例，整幅
    expect(c.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(a.squareSettings).toEqual({ marginPct: 6, linePct: 1 })
  })

  it('覆盖值为值拷贝：之后调整源图不影响已应用图片', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000, 'auto', undefined, 'square-line'), squareSettings: { marginPct: 6, linePct: 1 } },
        makeItem('b', 4000, 3000),
      ],
    })
    state().applyTemplateToOthers('a')
    state().setItemSquareSettings('a', { marginPct: 12 })
    expect(state().items[1].squareSettings).toEqual({ marginPct: 6, linePct: 1 })
  })
})

describe('currentDefaults 当前默认（新导入图片的沿用值 / 缩略图角标基准）', () => {
  it('没有图片时取入口边框与自动方向', () => {
    expect(currentDefaults([], 'xpan-normal')).toEqual({ templateId: 'xpan-normal', orientation: 'auto' })
  })

  it('各图取值一致时沿用该值，即使不同于入口边框', () => {
    const items = [makeItem('a', 4000, 3000, 'portrait', undefined, 'xpan'), makeItem('b', 4000, 3000, 'portrait', undefined, 'xpan')]
    expect(currentDefaults(items, 'film-135')).toEqual({ templateId: 'xpan', orientation: 'portrait' })
  })

  it('边框与方向分别判定：边框一致则沿用，方向不一致则回退自动', () => {
    const items = [makeItem('a', 4000, 3000, 'auto', undefined, 'xpan'), makeItem('b', 4000, 3000, 'portrait', undefined, 'xpan')]
    expect(currentDefaults(items, 'film-135')).toEqual({ templateId: 'xpan', orientation: 'auto' })
  })
})

describe('setItemPerfSettings 齿孔边缘柔化度滑块与同步', () => {
  it('单图调节柔化度并钳制在 0..100，不影响其他图片', () => {
    useStore.setState({ items: [makeItem('a', 4000, 3000), makeItem('b', 4000, 3000)] })
    state().setItemPerfSettings('a', { softness: 85 })
    expect(state().items[0].perfSettings).toEqual({ softness: 85 })
    expect(state().items[1].perfSettings).toBeUndefined()

    state().setItemPerfSettings('a', { softness: 160 })
    expect(state().items[0].perfSettings).toEqual({ softness: 100 })
    state().setItemPerfSettings('a', { softness: -20 })
    expect(state().items[0].perfSettings).toEqual({ softness: 0 })
  })

  it('applyTemplateToOthers 同步胶片模板的齿孔柔化度，切方形模板时清空残留', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000), perfSettings: { softness: 75 } },
        makeItem('b', 4000, 3000),
      ],
    })
    state().applyTemplateToOthers('a')
    expect(state().items[1].perfSettings).toEqual({ softness: 75 })

    // 切到无齿孔的方形模板后再应用：目标不得残留 perfSettings
    state().setItemTemplate('a', 'square-line')
    state().applyTemplateToOthers('a')
    expect(state().items[1].perfSettings).toBeUndefined()
  })

  it('默认样式2 的黑边模板（135 黑边 / XPan 黑边）：只改柔化度不写 style（物化时回落模板默认的样式2）；显式选样式 1 / 2 正常写入，之后改柔化度保留样式', () => {
    for (const templateId of ['film-135-normal', 'xpan-normal']) {
      useStore.setState({ items: [makeItem('a', 4000, 3000, 'auto', undefined, templateId)] })
      state().setItemPerfSettings('a', { softness: 80 })
      expect(state().items[0].perfSettings).toEqual({ softness: 80 })
      const soft = withPerfSettings(getTemplate(templateId), state().items[0].perfSettings)
      expect(soft.perf!.softness).toBe(80)
      expect(soft.perf!.style).toBe(2)
      expect(soft.perf!.shape).toBe('rounded')

      state().setItemPerfSettings('a', { style: 1 })
      expect(state().items[0].perfSettings).toEqual({ softness: 80, style: 1 })
      const style1 = withPerfSettings(getTemplate(templateId), state().items[0].perfSettings)
      expect(style1.perf!.style).toBe(1)
      expect(style1.perf!.shape).toBeUndefined()
      expect(style1.perf!.radius).toBeUndefined()
      expect(style1.perf!.w).toBeCloseTo(1.98, 10)

      state().setItemPerfSettings('a', { softness: 30 })
      expect(state().items[0].perfSettings).toEqual({ softness: 30, style: 1 })

      state().setItemPerfSettings('a', { style: 2 })
      expect(state().items[0].perfSettings).toEqual({ softness: 30, style: 2 })
      expect(withPerfSettings(getTemplate(templateId), state().items[0].perfSettings).perf!.shape).toBe('rounded')
    }
  })

  it('切换边框时 perfSettings 原样保留：未显式选样式的图换到 135 黑边回落模板默认的样式2，显式选过样式1 的仍为样式1', () => {
    useStore.setState({
      items: [
        { ...makeItem('a', 4000, 3000), perfSettings: { softness: 75 } },
        { ...makeItem('b', 4000, 3000), perfSettings: { softness: 75, style: 1 } },
      ],
    })
    state().setItemTemplate('a', 'film-135-normal')
    state().setItemTemplate('b', 'film-135-normal')
    const [a, b] = state().items
    expect(a.templateId).toBe('film-135-normal')
    expect(a.perfSettings).toEqual({ softness: 75 })
    expect(withPerfSettings(getTemplate('film-135-normal'), a.perfSettings).perf!.style).toBe(2)
    expect(b.perfSettings).toEqual({ softness: 75, style: 1 })
    expect(withPerfSettings(getTemplate('film-135-normal'), b.perfSettings).perf!.style).toBe(1)
  })
})

describe('HEIC/HEIF 原生解码优先与降级', () => {
  it('系统支持解码（如 macOS/iOS）时 HEIC 正常变为 ready', async () => {
    const heicFile = new File(['x'], 'iphone.heic', { type: 'image/heic' })
    await state().addFiles([heicFile])
    expect(state().items).toHaveLength(1)
    expect(state().items[0].status).toBe('ready')
    expect(state().items[0].width).toBe(4000)
  })

  it('系统不支持解码时 HEIC 标记为 unsupported 供界面提示', async () => {
    vi.mocked(decodeSize).mockRejectedValueOnce(new Error('decode failed'))
    const heicFile = new File(['x'], 'iphone.heic', { type: 'image/heic' })
    await state().addFiles([heicFile])
    expect(state().items).toHaveLength(1)
    expect(state().items[0].status).toBe('unsupported')
  })
})

describe('addFiles 导入时读取 EXIF', () => {
  it('导入的图片带上读出的 EXIF', async () => {
    vi.mocked(readPhotoExif).mockResolvedValueOnce(ZF_EXIF)
    await state().addFiles([jpg()])
    const item = lastItem()
    expect(item?.status).toBe('ready')
    expect(item?.width).toBe(4000)
    expect(item?.exif).toEqual(ZF_EXIF)
  })

  it('逐个文件读取，各图 EXIF 与文件一一对应', async () => {
    const grExif: PhotoExif = { ...EMPTY_EXIF, device: 'RICOH GR', iso: 'ISO 100' }
    vi.mocked(readPhotoExif).mockResolvedValueOnce(ZF_EXIF).mockResolvedValueOnce(grExif)
    await state().addFiles([jpg('a.jpg'), jpg('b.jpg')])
    expect(state().items.map((i) => i.exif)).toEqual([ZF_EXIF, grExif])
  })

  it('EXIF 尚未读完时不会提前提交（与解码并行、一起等待）', async () => {
    let finishExif!: (exif: PhotoExif) => void
    vi.mocked(readPhotoExif).mockImplementationOnce(
      () => new Promise<PhotoExif>((resolve) => { finishExif = resolve }),
    )
    const pending = state().addFiles([jpg()])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(state().items).toHaveLength(0)
    finishExif(ZF_EXIF)
    await pending
    expect(lastItem()?.exif).toEqual(ZF_EXIF)
  })

  it('EXIF 读取失败不阻断导入：图片照常可用，只是不带 EXIF', async () => {
    vi.mocked(readPhotoExif).mockRejectedValueOnce(new Error('FileReader is not defined'))
    await state().addFiles([jpg()])
    const item = lastItem()
    expect(item?.status).toBe('ready')
    expect(item?.width).toBe(4000)
    expect(item?.exif).toBeUndefined()
  })

  it('系统不支持解码的 HEIC 不带 EXIF', async () => {
    vi.mocked(decodeSize).mockRejectedValueOnce(new Error('decode failed'))
    await state().addFiles([new File(['x'], 'iphone.heic', { type: 'image/heic' })])
    const item = lastItem()
    expect(item?.status).toBe('unsupported')
    expect(item?.exif).toBeUndefined()
  })

  it('各图都是相机相框时新图沿用，裁剪框按源图比例整幅生成', async () => {
    useStore.setState({ items: [cameraItem('a', { width: 3000, height: 4000 })] })
    vi.mocked(readPhotoExif).mockResolvedValueOnce(ZF_EXIF)
    await state().addFiles([jpg('tall.jpg')])
    const item = lastItem()
    expect(item?.templateId).toBe('camera-frame')
    expect(item?.exif).toEqual(ZF_EXIF)
    // 相机相框裁剪比例 = 源图长短边比：竖图整幅不裁
    expect(item?.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('setItemCameraSettings 单图相机相框设置', () => {
  it('只修改目标图片，其他图片保持原样', () => {
    useStore.setState({ items: [cameraItem('a'), cameraItem('b')] })
    state().setItemCameraSettings('a', { blur: 70 })
    // 没有 EXIF 的图：首次写入落在默认机型 X-E5 + 机型显示名之上
    expect(state().items[0].cameraSettings).toEqual({ ...XE5_DEFAULTS, blur: 70 })
    expect(state().items[1].cameraSettings).toBeUndefined()
  })

  it('首次写入即在 EXIF 默认值之上合并：NIKON Z f 拍的竖图 → 机型 Z f、相机名取机型显示名、参数沿用 EXIF', () => {
    useStore.setState({ items: [cameraItem('a', { width: 3000, height: 4000, exif: ZF_EXIF })] })
    state().setItemCameraSettings('a', { blur: 70 })
    expect(state().items[0].cameraSettings).toEqual({
      cameraId: 'nikon-zf',
      showOriginal: true,
      blurType: 'linear',
      blur: 70,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: true,
      name: 'Nikon Z f',
      focal: '35 mm',
      aperture: 'f/1.8',
      shutter: '1/250 s',
      iso: 'ISO 320',
    })
  })

  it('patch 合并：先调模糊再关单项参数，两者都保留', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { blur: 70 })
    state().setItemCameraSettings('a', { showIso: false })
    expect(state().items[0].cameraSettings).toEqual({ ...XE5_DEFAULTS, blur: 70, showIso: false })
  })

  it('四项拍摄参数可各自独立显隐', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { showFocal: false })
    state().setItemCameraSettings('a', { showShutter: false })
    const s = state().items[0].cameraSettings!
    expect([s.showFocal, s.showAperture, s.showShutter, s.showIso]).toEqual([false, true, false, true])
  })

  it('模糊类型可切换，非法值被忽略', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { blurType: 'gaussian' })
    expect(state().items[0].cameraSettings?.blurType).toBe('gaussian')
    state().setItemCameraSettings('a', { blurType: 'bogus' as never })
    expect(state().items[0].cameraSettings?.blurType).toBe('gaussian')
  })

  it('模糊强度钳制到 0..100', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { blur: 160 })
    expect(state().items[0].cameraSettings?.blur).toBe(100)
    state().setItemCameraSettings('a', { blur: -20 })
    expect(state().items[0].cameraSettings?.blur).toBe(0)
  })

  it('没有 EXIF 设备名的图切换机型时相机名跟随新机型', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { cameraId: 'ricoh-gr3' })
    expect(state().items[0].cameraSettings).toEqual({ ...XE5_DEFAULTS, cameraId: 'ricoh-gr3', name: 'RICOH GR' })
  })

  it('手动选机型时相机名同步换成新机型显示名（照片带 EXIF 也一样）', () => {
    useStore.setState({ items: [cameraItem('a', { exif: ZF_EXIF })] })
    state().setItemCameraSettings('a', { cameraId: 'ricoh-gr3' })
    expect(state().items[0].cameraSettings).toMatchObject({ cameraId: 'ricoh-gr3', name: 'RICOH GR' })
  })

  it('手动改过相机名后，再选别的机型仍同步成新机型名', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { name: '我的相机' })
    state().setItemCameraSettings('a', { cameraId: 'ricoh-gr3' })
    expect(state().items[0].cameraSettings).toMatchObject({ cameraId: 'ricoh-gr3', name: 'RICOH GR' })
  })

  it('重复选中当前机型只改文字时不覆盖相机名', () => {
    useStore.setState({ items: [cameraItem('a')] })
    state().setItemCameraSettings('a', { name: '我的相机' })
    state().setItemCameraSettings('a', { cameraId: 'fujifilm-xe5', showName: false })
    expect(state().items[0].cameraSettings).toMatchObject({ cameraId: 'fujifilm-xe5', name: '我的相机', showName: false })
  })

  it('空 patch 不产生新的引用（避免预览空转）', () => {
    const items = [cameraItem('a')]
    useStore.setState({ items })
    state().setItemCameraSettings('a', {})
    expect(state().items).toBe(items)
    expect(state().items[0]).toBe(items[0])
  })

  it('不改模板 / 朝向 / 裁剪', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.375 }
    useStore.setState({ items: [cameraItem('a', { orientation: 'portrait', crop: custom })] })
    state().setItemCameraSettings('a', { blur: 70 })
    const a = state().items[0]
    expect(a.templateId).toBe('camera-frame')
    expect(a.orientation).toBe('portrait')
    expect(a.crop).toEqual(custom)
  })

  it('不支持的图片同样可设置，不生成无效裁剪框', () => {
    useStore.setState({ items: [{ ...makeHeic('h'), templateId: 'camera-frame' }] })
    state().setItemCameraSettings('h', { cameraId: 'ricoh-gr3' })
    expect(state().items[0].cameraSettings).toEqual({ ...XE5_DEFAULTS, cameraId: 'ricoh-gr3', name: 'RICOH GR' })
    expect(state().items[0].crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('applyTemplateToOthers 同步相机相框样式', () => {
  /** 源图已调整过机型 / 原图区块 / 模糊 / 显隐；相机名是源图自己的文案，不得带给目标 */
  const styledSource = (): ImageItem =>
    cameraItem('a', {
      cameraSettings: {
        ...XE5_DEFAULTS,
        cameraId: 'ricoh-gr3',
        name: '我的相机',
        showOriginal: false,
        blurType: 'gaussian',
        blur: 80,
        showIso: false,
      },
    })

  it('其他图同步机型 / 原图区块 / 模糊 / 显隐，相机名与参数保留各图自身', () => {
    useStore.setState({
      items: [styledSource(), cameraItem('b', { exif: ZF_EXIF }), cameraItem('c', { width: 3000, height: 4000 })],
    })
    expect(state().applyTemplateToOthers('a')).toBe(2)
    const [, b, c] = state().items
    expect(b.cameraSettings).toEqual({
      cameraId: 'ricoh-gr3',
      showOriginal: false,
      blurType: 'gaussian',
      blur: 80,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: false,
      name: 'Nikon Z f',
      focal: '35 mm',
      aperture: 'f/1.8',
      shutter: '1/250 s',
      iso: 'ISO 320',
    })
    // 没有 EXIF 的目标图：相机名随机型跟随（不是源图的「我的相机」）
    expect(c.cameraSettings).toEqual({
      cameraId: 'ricoh-gr3',
      showOriginal: false,
      blurType: 'gaussian',
      blur: 80,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: false,
      name: 'RICOH GR',
      focal: '',
      aperture: '',
      shutter: '',
      iso: '',
    })
  })

  it('目标图已手改相机名与参数：不被源图覆盖', () => {
    useStore.setState({
      items: [
        cameraItem('a', { cameraSettings: { ...XE5_DEFAULTS, cameraId: 'nikon-zf', name: 'Nikon Z f', blur: 60 } }),
        cameraItem('b', { cameraSettings: { ...XE5_DEFAULTS, name: '我的相机', focal: '28 mm', iso: 'ISO 400' } }),
      ],
    })
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.cameraSettings).toEqual({
      ...XE5_DEFAULTS,
      cameraId: 'nikon-zf',
      blur: 60,
      name: '我的相机',
      focal: '28 mm',
      iso: 'ISO 400',
    })
  })

  it('源图没有覆盖值时其他图回落样式默认值，文案仍保留目标自身', () => {
    useStore.setState({
      items: [
        cameraItem('a'),
        cameraItem('b', { cameraSettings: { ...XE5_DEFAULTS, blur: 90, showOriginal: false, name: '我的相机' } }),
      ],
    })
    state().applyTemplateToOthers('a')
    expect(state().items[1].cameraSettings).toEqual({ ...XE5_DEFAULTS, name: '我的相机' })
  })

  it('同模板也同步样式；朝向不变，裁剪按自身朝向与源图比例处理', () => {
    const custom = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    useStore.setState({
      items: [
        styledSource(),
        makeItem('b', 4000, 3000, 'auto', custom, 'xpan'), // 换框：13:7 → 源图比例 4:3
        makeItem('c', 4000, 3000, 'portrait'), // 横图手动纵向：3:4，高度撑满、宽度收窄
        makeItem('d', 3000, 4000), // 竖图 auto：整幅
        cameraItem('e', { orientation: 'landscape', cameraSettings: { ...XE5_DEFAULTS, blur: 10 } }), // 同模板
        makeHeic('h'),
      ],
    })
    state().applyTemplateToOthers('a')
    const [, b, c, d, e, h] = state().items
    expect([b, c, d, e, h].map((i) => i.templateId)).toEqual(Array(5).fill('camera-frame'))
    expect([b, c, d, e, h].map((i) => i.orientation)).toEqual(['auto', 'portrait', 'auto', 'landscape', 'auto'])
    expect(b.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(c.crop.h).toBeCloseTo(1, 6)
    expect(c.crop.w).toBeCloseTo(0.5625, 6)
    expect(c.crop.x).toBeCloseTo(0.21875, 6)
    expect(d.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(h.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(e.cameraSettings).toMatchObject({
      cameraId: 'ricoh-gr3',
      blurType: 'gaussian',
      blur: 80,
      showOriginal: false,
      showIso: false,
    })
    expect(h.cameraSettings).toMatchObject({ cameraId: 'ricoh-gr3', blur: 80, showOriginal: false })
  })

  it('从相机相框切到其他模板时 cameraSettings 被清空', () => {
    useStore.setState({
      items: [makeItem('a', 4000, 3000), cameraItem('b', { cameraSettings: { ...XE5_DEFAULTS, blur: 90 } })],
    })
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.templateId).toBe('film-135')
    expect(b.cameraSettings).toBeUndefined()
  })

  it('源从相机相框切到胶片后残留设置：仍清空目标，不得复制残留', () => {
    useStore.setState({ items: [styledSource(), cameraItem('b')] })
    // 相机相框→胶片切换会在源图上残留 cameraSettings（withAspect 展开保留）：应用时不得把残留带给目标
    state().setItemTemplate('a', 'film-135')
    state().applyTemplateToOthers('a')
    const b = state().items[1]
    expect(b.templateId).toBe('film-135')
    expect(b.cameraSettings).toBeUndefined()
  })

  it('源图自身的设置保持不变', () => {
    const source = styledSource()
    useStore.setState({ items: [source, cameraItem('b')] })
    state().applyTemplateToOthers('a')
    expect(state().items[0]).toBe(source)
  })

  it('样式为值拷贝：之后调整源图不影响已应用图片', () => {
    useStore.setState({ items: [styledSource(), cameraItem('b')] })
    state().applyTemplateToOthers('a')
    state().setItemCameraSettings('a', { blur: 10 })
    expect(state().items[1].cameraSettings?.blur).toBe(80)
  })
})

describe('单次选图上限与黑边默认边缘仿真', () => {
  it('startBatch 单次 15 张只入库前 10 张；addFiles 单次追加也截到 10 张', async () => {
    const first = Array.from({ length: 15 }, (_, i) => jpg(`limit-${i}.jpg`))
    const ok = await state().startBatch('film-135', first)
    expect(ok).toBe(true)
    expect(state().items).toHaveLength(10)
    expect(state().items.map((i) => i.name)).toEqual(first.slice(0, 10).map((f) => f.name))

    const second = Array.from({ length: 12 }, (_, i) => jpg(`more-${i}.jpg`))
    await state().addFiles(second)
    expect(state().items).toHaveLength(20)
    expect(state().items.slice(10).map((i) => i.name)).toEqual(second.slice(0, 10).map((f) => f.name))
  })

  it('135 黑边 / XPan 黑边导入默认打开边缘仿真（颜色类仍关），135 全孔仍默认全关', async () => {
    await state().startBatch('film-135-normal', [jpg()])
    expect(state().items[0].styleSettings).toEqual(EDGE_SIMULATION_STYLE)
    state().setItemStyleSettings(state().items[0].id, { edgeSimulation: false })
    expect(state().items[0].styleSettings).toMatchObject({
      edgeSimulation: false,
      hdf: false,
      halation: false,
      grain: false,
    })

    await state().startBatch('xpan-normal', [jpg()])
    expect(state().items[0].styleSettings).toEqual(EDGE_SIMULATION_STYLE)

    await state().startBatch('film-135', [jpg()])
    expect(state().items[0].styleSettings).toBeUndefined()
  })
})
