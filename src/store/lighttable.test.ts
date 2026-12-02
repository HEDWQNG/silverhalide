import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLACE_GAP_MM, placeRange } from '../lib/lighttable/geometry'
import {
  FREE_LONG_SIDE_MM,
  MAX_LONG_SIDE_MM,
  MIN_SHORT_SIDE_MM,
  RESTORE_NOTICE,
  frameOf,
  useLighttableStore,
  type LighttableItem,
  type PreparedPhoto,
  type PhotoPreparer,
} from './lighttable'

const jpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })

/** 假的解码准备：名字以 bad 开头的返回 null，以 boom 开头的抛错；其余给固定尺寸与一个标记用 source */
const fakePrepare: PhotoPreparer = async (file) => {
  if (file.name.startsWith('bad')) return null
  if (file.name.startsWith('boom')) throw new Error('decode exploded')
  return {
    item: {
      name: file.name.replace(/\.[^.]+$/, ''),
      file,
      thumbUrl: `blob:${file.name}`,
      pxWidth: 3000,
      pxHeight: 2000,
      border: false,
      format: null,
      kinds: null,
      free: false,
      scale: 1,
      rotation: 0,
      onTable: false,
      x: 0,
      y: 0,
    },
    source: { bitmapFor: file.name },
  }
}

/** 最小台上照片：135 仅画幅横放 36 × 24 */
const makeItem = (id: string, patch: Partial<LighttableItem> = {}): LighttableItem => ({
  id,
  name: id,
  file: new Blob(['x'], { type: 'image/jpeg' }),
  thumbUrl: `blob:${id}`,
  pxWidth: 3000,
  pxHeight: 2000,
  border: false,
  format: '135',
  kinds: null,
  free: false,
  scale: 1,
  rotation: 0,
  onTable: true,
  x: 0,
  y: 0,
  ...patch,
})

const state = () => useLighttableStore.getState()
/** 取指定照片；不存在即测试失败 */
const item = (id: string): LighttableItem => {
  const found = state().items.find((i) => i.id === id)
  if (!found) throw new Error(`测试失败：找不到照片 ${id}`)
  return found
}

beforeEach(() => {
  useLighttableStore.setState({
    items: [],
    selectedId: null,
    tool: 'drag',
    loupe: false,
    loupeZoom: 3,
    lampOn: true,
    loading: false,
    notice: '',
    error: '',
    storageWarning: '',
    picker: null,
    tableOrientation: 'landscape',
    restoring: false,
  })
})

describe('addFiles 导入', () => {
  it('过滤非图片文件，全部进托盘，loading 三段式，返回成功数', async () => {
    const seen: string[] = []
    const prepare: PhotoPreparer = async (file) => {
      seen.push(file.name)
      return fakePrepare(file)
    }
    const p = state().addFiles([jpg('a.jpg'), new File(['x'], 'notes.txt', { type: 'text/plain' }), new File(['x'], 'b.png', { type: 'image/png' })], prepare)
    expect(state().loading).toBe(true)
    const result = await p
    expect(result.added).toBe(2)
    // ids 为本批新增项的 id，按导入顺序
    expect(result.ids).toHaveLength(2)
    expect(result.ids.every((id) => /^lt-\d+$/.test(id))).toBe(true)
    expect(seen).toEqual(['a.jpg', 'b.png'])
    expect(state().loading).toBe(false)
    expect(state().error).toBe('')
    expect(state().items.map((i) => i.name)).toEqual(['a', 'b'])
    expect(state().items.map((i) => i.id)).toEqual(result.ids)
    const a = state().items[0]
    expect(a.id).toMatch(/^lt-\d+$/)
    expect(a.thumbUrl).toBe('blob:a.jpg')
    // 托盘项默认值
    expect(a).toMatchObject({ format: null, kinds: null, free: false, scale: 1, rotation: 0, onTable: false, x: 0, y: 0 })
  })

  it('无法解码的文件计入失败数并提示；返回值不含失败项', async () => {
    const failed = await state().addFiles([jpg('bad.jpg'), jpg('a.jpg'), jpg('bad.png')], fakePrepare)
    expect(failed.added).toBe(1)
    expect(failed.ids).toEqual(state().items.map((i) => i.id))
    expect(state().error).toBe('有 2 张无法读取，请换成 JPG 或 PNG')
    expect(state().items.map((i) => i.name)).toEqual(['a'])
    // 下次导入成功后提示清空
    const again = await state().addFiles([jpg('b.jpg')], fakePrepare)
    expect(again.added).toBe(1)
    expect(state().error).toBe('')
  })

  it('prepare 抛错也按无法读取处理，不会卡在 loading', async () => {
    const result = await state().addFiles([jpg('boom.jpg'), jpg('a.jpg')], fakePrepare)
    expect(result.added).toBe(1)
    expect(state().loading).toBe(false)
    expect(state().error).toBe('有 1 张无法读取，请换成 JPG 或 PNG')
  })

  it('没有图片文件时不动状态，返回零张', async () => {
    const prepare = vi.fn(fakePrepare)
    await expect(state().addFiles([new File(['x'], 'notes.txt', { type: 'text/plain' })], prepare)).resolves.toEqual({ added: 0, ids: [] })
    expect(prepare).not.toHaveBeenCalled()
    expect(state().loading).toBe(false)
    expect(state().items).toEqual([])
  })

  it('onSource 在 set 之后逐张回调，source 原样透传（含 null）', async () => {
    const order: Array<[string, boolean, boolean]> = []
    const onSource = (id: string, source: unknown) => {
      order.push([id, state().items.some((i) => i.id === id), source === null])
    }
    // 名字以 null 开头的照片带 null source，用来验证 source 原样透传
    const prepare: PhotoPreparer = async (file) => {
      const base = await fakePrepare(file)
      if (!base) return null
      return file.name.startsWith('null') ? { item: base.item, source: null } : base
    }
    await state().addFiles([jpg('a.jpg'), jpg('bad.jpg'), jpg('null.jpg')], prepare, onSource)
    const [a, n] = state().items
    expect(order).toEqual([
      [a.id, true, false],
      [n.id, true, true],
    ])
    expect(state().loading).toBe(false)
  })

  it('并发导入：loading 要到最后一批结束才收起，失败数跨批累计', async () => {
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const slow: PhotoPreparer = async (file) => {
      await wait(60)
      return fakePrepare(file)
    }
    const fast: PhotoPreparer = async (file) => {
      await wait(5)
      return fakePrepare(file)
    }
    const pSlow = state().addFiles([jpg('slow.jpg'), jpg('bad-slow.jpg')], slow)
    const pFast = state().addFiles([jpg('fast.jpg')], fast)
    expect(state().loading).toBe(true)
    expect((await pFast).added).toBe(1)
    // 快的一批先完成：慢的那批仍在解码，loading 不能收起、也不提前清掉将来的失败提示
    expect(state().loading).toBe(true)
    expect(state().items.map((i) => i.name)).toEqual(['fast'])
    const slowResult = await pSlow
    expect(slowResult.added).toBe(1)
    expect(slowResult.ids).toEqual([state().items.find((i) => i.name === 'slow')?.id])
    expect(state().loading).toBe(false)
    expect(state().items.map((i) => i.name)).toEqual(['fast', 'slow'])
    expect(state().error).toBe('有 1 张无法读取，请换成 JPG 或 PNG')
  })

  it('addPrepared 直接并入已准备好的照片', () => {
    state().addPrepared([makeItem('r1', { onTable: false }), makeItem('r2', { onTable: true, x: 3 })])
    expect(state().items.map((i) => i.id)).toEqual(['r1', 'r2'])
    expect(item('r2').x).toBe(3)
  })

  it('addPrepared 并入前把 seq 推到不与并入项的 id 冲突，之后导入的 id 不会撞车', async () => {
    // 先探出当前 seq，再并入一个数字部分更大的 id（模拟刷新恢复）
    const probe = await state().addFiles([jpg('probe.jpg')], fakePrepare)
    const current = Number(probe.ids[0].slice(3))
    useLighttableStore.setState({ items: [] })
    state().addPrepared([makeItem(`lt-${current + 5}`, { onTable: false }), makeItem('custom-id', { onTable: false })])
    const next = await state().addFiles([jpg('a.jpg')], fakePrepare)
    expect(next.ids).toEqual([`lt-${current + 6}`])
    // 多个里取最大；非 lt-<数字> 形式的 id 不参与推进
    state().addPrepared([makeItem('lt-3', { onTable: false }), makeItem(`lt-${current + 20}`, { onTable: false })])
    const last = await state().addFiles([jpg('b.jpg')], fakePrepare)
    expect(last.ids).toEqual([`lt-${current + 21}`])
    // 所有 id 唯一
    const ids = state().items.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('placeItem 上台', () => {
  it('一律以 preferred 为首选点做防重叠：首选项不冲突就落在首选点（越界先钳进可放范围），旋转归零，置顶', async () => {
    await state().addFiles([jpg('a.jpg'), jpg('b.jpg')], fakePrepare)
    const a = state().items[0]
    const b = state().items[1]
    if (!a || !b) throw new Error('测试失败：导入后应有两张照片')
    state().addPrepared([makeItem('c', { x: -20, y: 10 })])
    // 首选点 (500, 500) 越界 → 钳进可放范围 (148.5 − 3 − 18, 105 − 10 − 12)；与 c 不冲突 → 就落在那里
    state().placeItem(b.id, '135', { x: 500, y: 500 })
    expect(item(b.id)).toMatchObject({ format: '135', free: false, onTable: true, rotation: 0 })
    expect(item(b.id).x).toBeCloseTo(127.5, 6)
    expect(item(b.id).y).toBeCloseTo(83, 6)
    expect(state().items.map((i) => i.id)).toEqual([a.id, 'c', b.id])
    // 选画幅上台是一次全新的放置（参考站 tn 的非恢复路径一律 rot = 0）：托盘里带 45° 的照片上台后归零
    state().takeOff(b.id)
    state().takeOff('c')
    useLighttableStore.setState((s) => ({ items: s.items.map((i) => (i.id === b.id ? { ...i, rotation: Math.PI / 4 } : i)) }))
    // 台上没有其它照片：首选点不冲突，原样落在 (10, 10)
    state().placeItem(b.id, '120_6x6', { x: 10, y: 10 })
    expect(item(b.id).rotation).toBe(0)
    expect(item(b.id).format).toBe('120_6x6')
    expect(item(b.id)).toMatchObject({ x: 10, y: 10 })
  })

  it('首选点与台上照片冲突时按 2.5 mm 网格找最近的空格点（与直接落点不同，不允许叠放）', () => {
    state().addPrepared([makeItem('a')])
    state().addPrepared([makeItem('b', { onTable: false })])
    // 首选点正好压在 a 上 → 与几何测试一致，最近的空格点是 (−0.5, −27.5)
    state().placeItem('b', '135', { x: 0, y: 0 })
    expect(item('b').x).toBeCloseTo(-0.5, 6)
    expect(item('b').y).toBeCloseTo(-27.5, 6)
    // 不冲突的首选点原样使用
    state().placeItem('a', '135', { x: 40, y: -20 })
    expect(item('a')).toMatchObject({ x: 40, y: -20 })
  })

  it('上台时 kinds 重置为 null，片边回到自动判断（参考站 Ln 对 pick / change 一致）；scale 回到 1', () => {
    state().addPrepared([
      makeItem('e', { onTable: false, kinds: ['strip', 'filed'], scale: 5 }),
      makeItem('p', { onTable: false, kinds: ['plain'] }),
    ])
    // 托盘里预设的片边与缩放：3:2 图在 135 上开片边是 filed 39.75 × 26.5，× 5 = 198.75
    expect(frameOf(item('e')).width).toBeCloseTo(198.75, 6)
    state().placeItem('e', '135', { x: 0, y: 0 })
    expect(item('e')).toMatchObject({ onTable: true, kinds: null, scale: 1, rotation: 0 })
    expect(frameOf(item('e'))).toEqual({ width: 36, height: 24 })
    state().placeItem('p', '135', { x: 0, y: 0 })
    expect(item('p').kinds).toBeNull()
    expect(frameOf(item('p'))).toEqual({ width: 36, height: 24 })
  })

  it('无画幅 → 自由照片', () => {
    state().addPrepared([makeItem('f', { onTable: false, format: null })])
    state().placeItem('f', null, { x: 0, y: 0 })
    expect(item('f')).toMatchObject({ format: null, free: true, onTable: true })
    expect(frameOf(item('f')).width).toBeCloseTo(36, 6)
    expect(frameOf(item('f')).height).toBeCloseTo(24, 6)
  })

  it('上台矩形是图片自身矩形：4:3 的照片配 135 → 32 × 24，按 32 mm 宽钳进可放范围', () => {
    state().addPrepared([makeItem('p', { onTable: false, pxWidth: 4000, pxHeight: 3000 })])
    state().placeItem('p', '135', { x: 500, y: 0 })
    expect(frameOf(item('p'))).toEqual({ width: 32, height: 24 })
    expect(item('p').x).toBeCloseTo(148.5 - 3 - 16, 6)
  })
})

describe('setFormat / toggleEdge 改画幅与片边', () => {
  it('更改画幅保持位置与旋转，重算尺寸（图片矩形）并钳回发光面', () => {
    state().addPrepared([makeItem('a', { x: 130.5, y: 0, rotation: 0.5 })])
    state().setFormat('a', '120_6x17')
    // 3:2 的图配 6×17（画幅 168 × 56）：图片贴住短边 → 84 × 56；旋转 0.5 rad 后按旋转外接框钳制，外接半宽 = 42·|cos| + 28·|sin|
    expect(item('a')).toMatchObject({ format: '120_6x17', free: false, rotation: 0.5 })
    expect(item('a').x).toBeCloseTo(148.5 - (42 * Math.cos(0.5) + 28 * Math.sin(0.5)), 6)
    expect(frameOf(item('a'))).toEqual({ width: 84, height: 56 })
    // 托盘项改画幅只记下画幅，不碰位置
    state().addPrepared([makeItem('t', { onTable: false, x: 7, y: -3 })])
    state().setFormat('t', '120_6x6')
    expect(item('t')).toMatchObject({ format: '120_6x6', onTable: false, x: 7, y: -3 })
  })

  it('更改画幅把 kinds 重置为 null（片边回到自动判断）；位置、旋转保持，scale 回到 1（参考站 Ln：e.scale = 1）', () => {
    state().addPrepared([makeItem('a', { x: 10, y: -5, rotation: 0.3, scale: 1.5, kinds: ['plain'] })])
    const before = frameOf(item('a'))
    state().setFormat('a', '120_6x6')
    expect(item('a')).toMatchObject({ format: '120_6x6', kinds: null, rotation: 0.3, scale: 1, x: 10, y: -5 })
    // 3:2 的图配 6×6 自动选 plain → 56 × 37.33（scale 回到 1）
    expect(frameOf(item('a')).width).toBeCloseTo(56, 6)
    expect(frameOf(item('a')).height).toBeCloseTo(112 / 3, 6)
    expect(before).toEqual({ width: 54, height: 36 })
    // 从「片边开」改画幅同样回到自动判断：3:2 图在 135 上开片边是 filed 39.75 × 26.5，改到 6×6 后自动选 plain
    state().addPrepared([makeItem('e', { x: 0, y: 0, kinds: ['strip', 'filed'], scale: 2 })])
    expect(frameOf(item('e')).width).toBeCloseTo(79.5, 6)
    state().setFormat('e', '120_6x6')
    expect(item('e').kinds).toBeNull()
    expect(item('e').scale).toBe(1)
    expect(frameOf(item('e')).width).toBeCloseTo(56, 6)
  })

  it('片边在开 / 关之间切换并重算尺寸；无画幅时不生效', () => {
    state().addPrepared([makeItem('a', { x: 130.5 }), makeItem('f', { format: null, free: true })])
    // 自动选的是 plain → 切到开 ['strip','filed']，3:2 图回退为 filed 横放 39.75 × 26.5
    state().toggleEdge('a')
    expect(item('a').kinds).toEqual(['strip', 'filed'])
    expect(frameOf(item('a')).width).toBeCloseTo(39.75, 6)
    expect(frameOf(item('a')).height).toBeCloseTo(26.5, 6)
    expect(item('a').x).toBeCloseTo(148.5 - 39.75 / 2, 6)
    // 再切回关 ['plain']：尺寸回到 36 × 24，位置不回弹
    state().toggleEdge('a')
    expect(item('a').kinds).toEqual(['plain'])
    expect(frameOf(item('a'))).toEqual({ width: 36, height: 24 })
    expect(item('a').x).toBeCloseTo(148.5 - 39.75 / 2, 6)
    state().toggleEdge('f')
    expect(item('f').kinds).toBeNull()
  })

  it('竖向台面按 store 里的台面方向钳制（不传方向参数）', () => {
    state().setTableOrientation('portrait')
    state().addPrepared([makeItem('a', { x: 100, y: 0 })])
    state().setFormat('a', '120_6x17')
    // 3:2 图配 6×17 → 84 × 56：竖向半宽 105 − 42 = 63
    expect(item('a').x).toBeCloseTo(63, 6)
    expect(item('a').y).toBe(0)
    state().addPrepared([makeItem('e', { x: 0, y: 148.5 })])
    state().toggleEdge('e')
    // 3:2 图打开片边回退为 filed 39.75 × 26.5：竖向半高 148.5 − 13.25 = 135.25
    expect(item('e').kinds).toEqual(['strip', 'filed'])
    expect(item('e').y).toBeCloseTo(135.25, 6)
  })

  it('片边开关后把 scale 重钳进新外框的范围（最长边 ≤ 190 mm，只钳不放大）；更改画幅 / 上台则 scale 回到 1', () => {
    state().addPrepared([makeItem('a')])
    // 135 仅画幅放大到 5×（180 mm，合法）
    state().setScale('a', 5)
    expect(frameOf(item('a')).width).toBeCloseTo(180, 6)
    // 打开片边后 3:2 的图回退为 filed 39.75 × 26.5（参考站 edge 直接走 on()，scale 保持）：上限变成 190 / 39.75
    state().toggleEdge('a')
    expect(item('a').scale).toBeCloseTo(190 / 39.75, 6)
    expect(frameOf(item('a')).width).toBeCloseTo(190, 6)
    expect(frameOf(item('a')).height).toBeCloseTo(26.5 * (190 / 39.75), 6)
    // 关回片边（36 × 24）：上限 190 / 36 比当前 scale 宽，只钳不放大
    state().toggleEdge('a')
    expect(item('a').kinds).toEqual(['plain'])
    expect(item('a').scale).toBeCloseTo(190 / 39.75, 6)
    expect(frameOf(item('a')).width).toBeCloseTo(36 * (190 / 39.75), 6)
    // 更改画幅：scale 回到 1（参考站 Ln）
    state().setFormat('a', '120_6x17')
    expect(item('a').scale).toBe(1)
    expect(frameOf(item('a'))).toEqual({ width: 84, height: 56 })
    // 上台同理：托盘里 5× 的 135 改放 6×17
    state().addPrepared([makeItem('t', { onTable: false, scale: 5 })])
    state().placeItem('t', '120_6x17', { x: 0, y: 0 })
    expect(item('t').scale).toBe(1)
    expect(frameOf(item('t'))).toEqual({ width: 84, height: 56 })
  })

  it('更改画幅 / 片边 / 实际尺寸对台上照片同样置顶（参考站 on() / _n() 内部都调置顶）；托盘项不涉及层序', () => {
    state().addPrepared([makeItem('a'), makeItem('b', { x: 20 }), makeItem('t', { onTable: false }), makeItem('c', { x: 40 })])
    state().setFormat('a', '120_6x6')
    expect(state().items.map((i) => i.id)).toEqual(['b', 't', 'c', 'a'])
    state().setScale('b', 2)
    expect(state().items.map((i) => i.id)).toEqual(['t', 'c', 'a', 'b'])
    state().toggleEdge('c')
    expect(state().items.map((i) => i.id)).toEqual(['t', 'a', 'b', 'c'])
    // 已在最上层时层序不变；托盘项改画幅 / 缩放不移动
    state().setScale('c', 1.2)
    expect(state().items.map((i) => i.id)).toEqual(['t', 'a', 'b', 'c'])
    state().setFormat('t', '135')
    state().setScale('t', 1.5)
    expect(state().items.map((i) => i.id)).toEqual(['t', 'a', 'b', 'c'])
    expect(item('t')).toMatchObject({ onTable: false, format: '135', scale: 1.5 })
  })
})

describe('transformItem / bringToFront / setScale / rotateItem', () => {
  it('变换同时置顶并钳回台面；托盘项不受影响', () => {
    state().addPrepared([makeItem('a'), makeItem('b', { x: 20 }), makeItem('t', { onTable: false })])
    state().transformItem('a', { x: 999, y: -30, rotation: 0.2 })
    // 36 × 24 旋转 0.2 rad 后外接半宽 = 18·|cos| + 12·|sin|，按旋转外接框钳制（参考站 en() 用 kt()）
    expect(item('a').x).toBeCloseTo(148.5 - (18 * Math.cos(0.2) + 12 * Math.sin(0.2)), 6)
    expect(item('a').y).toBeCloseTo(-30, 6)
    expect(item('a').rotation).toBeCloseTo(0.2, 6)
    expect(state().items.map((i) => i.id)).toEqual(['b', 't', 'a'])
    state().transformItem('t', { x: 5 })
    expect(item('t')).toMatchObject({ x: 0, onTable: false })
    expect(state().items.map((i) => i.id)).toEqual(['b', 't', 'a'])
    // 只改给出的字段（x 保持上次按旋转外接框钳制后的值）
    state().transformItem('a', { y: 1 })
    expect(item('a').x).toBeCloseTo(148.5 - (18 * Math.cos(0.2) + 12 * Math.sin(0.2)), 6)
  })

  it('非有限的坐标 / 角度 / 缩放值不写入：对应的字段保持原值', () => {
    state().addPrepared([makeItem('a', { x: 12, y: -3, rotation: 0.4, scale: 1.5 })])
    const before = item('a')
    state().transformItem('a', { x: Number.NaN, y: Number.NaN, rotation: Number.NaN, scale: Number.NaN })
    expect(item('a')).toEqual(before)
    // 只有一个字段非有限时其余字段照常生效
    state().transformItem('a', { x: Number.NaN, y: 5 })
    expect(item('a')).toMatchObject({ x: 12, y: 5, rotation: 0.4, scale: 1.5 })
    state().transformItem('a', { x: Number.POSITIVE_INFINITY, scale: Number.POSITIVE_INFINITY })
    expect(item('a').x).toBe(12)
    expect(item('a').scale).toBe(1.5)
    state().setScale('a', Number.NaN)
    expect(item('a').scale).toBe(1.5)
    state().rotateItem('a', Number.NaN)
    expect(item('a').rotation).toBe(0.4)
    expect(frameOf(item('a'))).toEqual({ width: 54, height: 36 })
    // 之后仍能正常钳制
    state().transformItem('a', { x: 999 })
    // 54 × 36 旋转 0.4 rad 后外接半宽 = 27·|cos| + 18·|sin|
    expect(item('a').x).toBeCloseTo(148.5 - (27 * Math.cos(0.4) + 18 * Math.sin(0.4)), 6)
  })

  it('给定首选点非有限时按 0 处理，不写入 NaN', () => {
    state().addPrepared([makeItem('t', { onTable: false })])
    state().placeItem('t', '135', { x: Number.NaN, y: 5 })
    expect(item('t')).toMatchObject({ onTable: true, x: 0, y: 5 })
    state().takeOff('t')
    state().placeItem('t', '135', { x: Number.NaN, y: Number.NaN })
    expect(item('t').x).toBe(0)
    expect(item('t').y).toBe(0)
  })

  it('像素尺寸为 0 的照片缩放后仍是有限值，位置不变', () => {
    state().addPrepared([makeItem('z', { pxWidth: 0, pxHeight: 0, format: null, free: true, x: 10, y: 20 })])
    state().setScale('z', 1.1)
    expect(item('z')).toMatchObject({ scale: 1, x: 10, y: 20 })
    expect(frameOf(item('z'))).toEqual({ width: 0, height: 0 })
    state().transformItem('z', { scale: 99, x: 5 })
    expect(item('z')).toMatchObject({ scale: 1, x: 5, y: 20 })
    // 有画幅但像素尺寸为 0：上台矩形 0 × 0，scale 锁在 1，同样不产生 NaN
    state().addPrepared([makeItem('z2', { pxWidth: 0, pxHeight: 0, x: -3, y: 8 })])
    state().setScale('z2', 2)
    expect(item('z2')).toMatchObject({ scale: 1, x: -3, y: 8 })
    expect(frameOf(item('z2'))).toEqual({ width: 0, height: 0 })
  })

  it('缩放钳进范围并吸附到 1；从一侧跨过 1 时也吸附', () => {
    state().addPrepared([makeItem('a', { x: 130.5 })])
    state().transformItem('a', { scale: 99 })
    expect(item('a').scale).toBeCloseTo(190 / 36, 6)
    // 放大后按新尺寸钳回：半宽 95 → x 最多 53.5
    expect(item('a').x).toBeCloseTo(53.5, 6)
    state().setScale('a', 1.02)
    expect(item('a').scale).toBe(1)
    state().setScale('a', 1.1)
    expect(item('a').scale).toBeCloseTo(1.1, 6)
    // 1.1 → 0.5 跨过 1：吸附回 1；先到 0.9 再压到底才到下限
    state().setScale('a', 0.5)
    expect(item('a').scale).toBe(1)
    state().setScale('a', 0.9)
    state().setScale('a', 0.01)
    expect(item('a').scale).toBeCloseTo(10 / 24, 6)
  })

  it('自由照片只钳范围、不吸附到 1（参考站只对有画幅的照片吸附）', () => {
    state().addPrepared([makeItem('f', { format: null, free: true })])
    state().setScale('f', 1.1)
    state().setScale('f', 1.02)
    expect(item('f').scale).toBeCloseTo(1.02, 6)
    state().setScale('f', 0.5)
    expect(item('f').scale).toBeCloseTo(0.5, 6)
    state().setScale('f', 99)
    expect(item('f').scale).toBeCloseTo(190 / 36, 6)
  })

  it('竖向台面按 store 里的台面方向钳制', () => {
    state().setTableOrientation('portrait')
    state().addPrepared([makeItem('a')])
    state().transformItem('a', { x: 120 })
    expect(item('a').x).toBeCloseTo(87, 6)
    state().addPrepared([makeItem('r', { format: '120_6x17' })])
    state().transformItem('r', { x: 500 })
    // 3:2 图配 6×17 → 84 × 56：竖向半宽 105 − 42 = 63
    expect(item('r').x).toBeCloseTo(63, 6)
    // 放大到 1.1（92.4 × 61.6）：半宽 46.2 → 105 − 46.2 = 58.8
    state().setScale('r', 1.1)
    expect(item('r').scale).toBeCloseTo(1.1, 6)
    expect(item('r').x).toBeCloseTo(105 - 46.2, 6)
    state().rotateItem('r', Math.PI / 2)
    expect(item('r').rotation).toBeCloseTo(Math.PI / 2, 6)
    expect(item('r').x).toBeCloseTo(105 - 46.2, 6)
    // 切回横向后，同一动作按横向范围与旋转外接框钳制：92.4 × 61.6 旋转 90° 后外接半宽 30.8
    state().setTableOrientation('landscape')
    state().transformItem('r', { x: 500 })
    expect(item('r').x).toBeCloseTo(148.5 - 30.8, 6)
  })

  it('bringToFront 把台上照片移到末尾；托盘项不动', () => {
    state().addPrepared([makeItem('a'), makeItem('b'), makeItem('t', { onTable: false })])
    state().bringToFront('a')
    expect(state().items.map((i) => i.id)).toEqual(['b', 't', 'a'])
    state().bringToFront('t')
    expect(state().items.map((i) => i.id)).toEqual(['b', 't', 'a'])
  })

  it('rotateItem 加一个角度后钳制并置顶', () => {
    state().addPrepared([makeItem('a', { x: 130.5, y: 0 }), makeItem('b')])
    state().rotateItem('a', Math.PI / 2)
    expect(item('a').rotation).toBeCloseTo(Math.PI / 2, 6)
    expect(state().items.map((i) => i.id)).toEqual(['b', 'a'])
    state().addPrepared([makeItem('w', { format: '120_6x17', x: 106.5 })])
    state().rotateItem('w', Math.PI / 2)
    // 84 × 56 转了 90° → 旋转外接框 56 × 84，半宽 28 → x 最多 120.5，当前位置 106.5 不变（参考站 en() 用 kt()）
    expect(item('w').x).toBeCloseTo(106.5, 6)
  })

  it('不存在的 id 不改状态（返回原引用）', () => {
    state().addPrepared([makeItem('a')])
    const before = state().items
    state().transformItem('zzz', { x: 1 })
    state().bringToFront('zzz')
    state().setScale('zzz', 2)
    state().rotateItem('zzz', 1)
    state().setFormat('zzz', '135')
    state().toggleEdge('zzz')
    state().takeOff('zzz')
    state().placeItem('zzz', '135', { x: 0, y: 0 })
    state().placeFree('zzz', 1, { x: 0, y: 0 })
    expect(state().items).toBe(before)
  })
})

describe('setTableOrientation 台面方向', () => {
  it('初值 landscape；写入相同的方向返回原引用（幂等）', () => {
    expect(state().tableOrientation).toBe('landscape')
    const before = state()
    state().setTableOrientation('landscape')
    expect(state()).toBe(before)
    state().setTableOrientation('portrait')
    expect(state().tableOrientation).toBe('portrait')
    const turned = state()
    state().setTableOrientation('portrait')
    expect(state()).toBe(turned)
  })

  it('横 → 竖：台上照片坐标按比例映射，托盘项与层序不动', () => {
    state().addPrepared([makeItem('a', { x: 74.25, y: 52.5 }), makeItem('t', { onTable: false, x: 7, y: -3 }), makeItem('b', { x: -30, y: 10 })])
    const trayBefore = item('t')
    state().setTableOrientation('portrait')
    expect(item('a').x).toBeCloseTo(52.5, 6)
    expect(item('a').y).toBeCloseTo(74.25, 6)
    expect(item('b').x).toBeCloseTo(-30 * (105 / 148.5), 6)
    expect(item('b').y).toBeCloseTo(10 * (148.5 / 105), 6)
    expect(item('t')).toBe(trayBefore)
    expect(state().items.map((i) => i.id)).toEqual(['a', 't', 'b'])
  })

  it('映射后重叠的照片以新坐标为首选点重新防重叠，并留在可放范围内', () => {
    // 横向并排、间隙 4 mm 的两张（不冲突）；映射到竖向后 x 距离缩成 0.707 倍 → 重叠
    state().addPrepared([makeItem('a', { x: -20, y: 0 }), makeItem('b', { x: 20, y: 0 })])
    state().setTableOrientation('portrait')
    const a = item('a')
    const b = item('b')
    // a 先落在映射点；b 的首选点 (14.14, 0) 与 a 冲突 → 取离首选点最近的空格点
    expect(a.x).toBeCloseTo(-20 * (105 / 148.5), 6)
    expect(a.y).toBe(0)
    expect(b.x).toBeCloseTo(25.5, 6)
    expect(b.y).toBeCloseTo(-1, 6)
    const half = { x: 18, y: 12 }
    const separated = Math.abs(b.x - a.x) >= 2 * half.x + PLACE_GAP_MM - 1e-9 || Math.abs(b.y - a.y) >= 2 * half.y + PLACE_GAP_MM - 1e-9
    expect(separated).toBe(true)
    expect(PLACE_GAP_MM).toBe(3)
    const range = placeRange(half, 'portrait')
    expect(range).not.toBeNull()
    if (range) {
      expect(b.x).toBeGreaterThanOrEqual(range.min.x - 1e-9)
      expect(b.x).toBeLessThanOrEqual(range.max.x + 1e-9)
      expect(b.y).toBeGreaterThanOrEqual(range.min.y - 1e-9)
      expect(b.y).toBeLessThanOrEqual(range.max.y + 1e-9)
    }
  })

  it('竖 → 横 再切回去：无重叠时坐标可逆还原', () => {
    state().addPrepared([makeItem('a', { x: -40, y: 30 })])
    state().setTableOrientation('portrait')
    state().setTableOrientation('landscape')
    expect(item('a').x).toBeCloseTo(-40, 6)
    expect(item('a').y).toBeCloseTo(30, 6)
  })

  it('映射后越界的照片被拉回可放范围（findPlacement 先把首选点钳进 placeRange）', () => {
    // 横向贴边的 (130.5, 93) → 竖向 (92.33, 131.79)，超出竖向可放范围 x ≤ 84、y ≤ 126.5 → 落在范围角上
    state().addPrepared([makeItem('a', { x: 130.5, y: 93 })])
    state().setTableOrientation('portrait')
    expect(item('a').x).toBeCloseTo(105 - 3 - 18, 6)
    expect(item('a').y).toBeCloseTo(148.5 - 10 - 12, 6)
  })
})

describe('placeFree 铺开的落子', () => {
  it('直接用给定落点与缩放（不做防重叠），上台并置顶，旋转归零；有画幅的保留画幅与片边', () => {
    state().addPrepared([makeItem('a'), makeItem('b', { onTable: false, format: '120_6x6', kinds: ['plain'], rotation: 0.7 }), makeItem('c')])
    // 落点与 a 重叠也照放
    state().placeFree('b', 2, { x: 10, y: 5 })
    const b = item('b')
    expect(b).toMatchObject({ onTable: true, format: '120_6x6', kinds: ['plain'], free: false, x: 10, y: 5, rotation: 0 })
    expect(b.scale).toBeCloseTo(2, 6)
    // 3:2 的图配 6×6 → 56 × 37.33，× 2 = 112 × 74.67
    expect(frameOf(b).width).toBeCloseTo(112, 6)
    expect(frameOf(b).height).toBeCloseTo(112 * (2 / 3), 6)
    expect(state().items.map((i) => i.id)).toEqual(['a', 'c', 'b'])
  })

  it('无画幅项置 free = true，按自由照片尺寸计；带旋转的自由照片铺开后旋转归零', () => {
    state().addPrepared([makeItem('f', { onTable: false, format: null, rotation: -0.4 })])
    state().placeFree('f', 1.5, { x: 0, y: 0 })
    expect(item('f')).toMatchObject({ onTable: true, format: null, free: true, scale: 1.5, rotation: 0 })
    expect(frameOf(item('f'))).toEqual({ width: 54, height: 36 })
  })

  it('越界时钳回发光面；缩放重钳进范围；非有限的缩放回到 1、非有限落点按 0', () => {
    state().addPrepared([makeItem('a', { onTable: false })])
    state().placeFree('a', 3, { x: 500, y: 500 })
    // 36 × 24 × 3 = 108 × 72 → 中心最多到 (148.5 − 54, 105 − 36)
    expect(item('a').x).toBeCloseTo(94.5, 6)
    expect(item('a').y).toBeCloseTo(69, 6)
    state().placeFree('a', 99, { x: 0, y: 0 })
    expect(item('a').scale).toBeCloseTo(190 / 36, 6)
    state().placeFree('a', Number.NaN, { x: Number.NaN, y: Number.NaN })
    expect(item('a')).toMatchObject({ scale: 1, x: 0, y: 0 })
  })

  it('按 store 里的台面方向钳制', () => {
    state().setTableOrientation('portrait')
    state().addPrepared([makeItem('a', { onTable: false })])
    state().placeFree('a', 1, { x: 500, y: 0 })
    expect(item('a').x).toBeCloseTo(87, 6)
  })
})

describe('takeOff / deleteItems / clearTable / clearTray', () => {
  it('takeOff 回托盘不删数据、不 revoke，并清掉对它的选中', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    try {
      state().addPrepared([makeItem('a', { x: 12, y: -3, rotation: 0.4, scale: 1.5 })])
      state().select('a')
      state().takeOff('a')
      expect(item('a')).toMatchObject({ onTable: false, x: 12, y: -3, rotation: 0.4, scale: 1.5, thumbUrl: 'blob:a' })
      expect(state().selectedId).toBeNull()
      expect(revoke).not.toHaveBeenCalled()
    } finally {
      revoke.mockRestore()
    }
  })

  it('deleteItems 只删托盘项并 revoke 其缩略图；台上的不受影响', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    try {
      state().addPrepared([makeItem('a'), makeItem('t1', { onTable: false }), makeItem('t2', { onTable: false })])
      state().select('a')
      state().deleteItems(['t1', 'a', 't2', 'nope'])
      expect(state().items.map((i) => i.id)).toEqual(['a'])
      expect(item('a').onTable).toBe(true)
      expect(state().selectedId).toBe('a')
      expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:t1', 'blob:t2'])
    } finally {
      revoke.mockRestore()
    }
  })

  it('clearTable 台上全部回托盘，不删数据；选中清空', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    try {
      state().addPrepared([makeItem('a', { x: 5 }), makeItem('b'), makeItem('t', { onTable: false })])
      state().select('b')
      state().clearTable()
      expect(state().items.map((i) => [i.id, i.onTable])).toEqual([
        ['a', false],
        ['b', false],
        ['t', false],
      ])
      expect(item('a').x).toBe(5)
      expect(state().selectedId).toBeNull()
      expect(revoke).not.toHaveBeenCalled()
    } finally {
      revoke.mockRestore()
    }
  })

  it('clearTray 永久删除全部托盘项并逐个 revoke；台上的保留', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    try {
      state().addPrepared([makeItem('a'), makeItem('t1', { onTable: false }), makeItem('t2', { onTable: false, thumbUrl: '' })])
      state().clearTray()
      expect(state().items.map((i) => i.id)).toEqual(['a'])
      expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:t1'])
    } finally {
      revoke.mockRestore()
    }
  })
})

describe('选择、工具与提示', () => {
  it('select / setTool / setLoupe / 文案 / 画幅对话框开关', () => {
    state().addPrepared([makeItem('a')])
    state().select('a')
    expect(state().selectedId).toBe('a')
    state().select(null)
    expect(state().selectedId).toBeNull()
    state().setTool('click')
    state().setLoupe(true)
    state().setLoupeZoom(4)
    state().setLampOn(false)
    state().setNotice('已旋转。')
    state().setError('出错了')
    state().setStorageWarning('存储不可用')
    state().openPicker({ mode: 'pick', itemId: 'a', pointer: null })
    expect(state()).toMatchObject({
      tool: 'click',
      loupe: true,
      loupeZoom: 4,
      lampOn: false,
      notice: '已旋转。',
      error: '出错了',
      storageWarning: '存储不可用',
      picker: { mode: 'pick', itemId: 'a', pointer: null },
    })
    state().closePicker()
    expect(state().picker).toBeNull()
  })
})

describe('frameOf 各分支', () => {
  it('store 按契约转发导出 frameOf 与三个尺寸范围常量（定义在 formats.ts）', () => {
    expect([MIN_SHORT_SIDE_MM, MAX_LONG_SIDE_MM, FREE_LONG_SIDE_MM]).toEqual([10, 190, 36])
    expect(typeof frameOf).toBe('function')
  })

  it('有画幅 → chooseFrame 的结果 × scale；无画幅 → freeFrameSize × scale（无论是否 free）', () => {
    expect(frameOf(makeItem('a'))).toEqual({ width: 36, height: 24 })
    expect(frameOf(makeItem('a', { scale: 1.5, pxWidth: 2000, pxHeight: 3000 }))).toEqual({ width: 36, height: 54 })
    expect(frameOf(makeItem('a', { kinds: ['plain', 'strip'], pxWidth: 3500, pxHeight: 3795 })).width).toBeCloseTo(35, 6)
    expect(frameOf(makeItem('a', { scale: 2 }))).toEqual({ width: 72, height: 48 })
    const free = frameOf(makeItem('f', { format: null, free: true }))
    expect(free.width).toBeCloseTo(36, 6)
    expect(free.height).toBeCloseTo(24, 6)
    const square = frameOf(makeItem('f', { format: null, free: false, onTable: false, pxWidth: 1000, pxHeight: 1000 }))
    expect(square.width).toBeCloseTo(36, 6)
    expect(square.height).toBeCloseTo(36, 6)
    const half = frameOf(makeItem('f', { format: null, scale: 0.5 }))
    expect(half.width).toBeCloseTo(18, 6)
    expect(half.height).toBeCloseTo(12, 6)
  })
})

describe('PreparedPhoto.source 为 unknown', () => {
  it('source 原样透传给 onSource，不要求位图类型', async () => {
    const received: unknown[] = []
    const prepare: PhotoPreparer = async (file) => {
      const base = await fakePrepare(file)
      if (!base) return null
      const prepared: PreparedPhoto = { item: base.item, source: null }
      return prepared
    }
    const result = await state().addFiles([jpg('a.jpg')], prepare, (_id, source) => received.push(source))
    expect(result.added).toBe(1)
    expect(received).toEqual([null])
    expect(state().items).toHaveLength(1)
  })
})

describe('恢复门禁', () => {
  it('恢复期间 addFiles 不产生新项、不跑 prepare，并提示等待', async () => {
    const prepare = vi.fn(fakePrepare)
    state().setRestoring(true)
    const result = await state().addFiles([jpg('a.jpg')], prepare)
    expect(result).toEqual({ added: 0, ids: [] })
    expect(prepare).not.toHaveBeenCalled()
    expect(state().items).toEqual([])
    expect(state().loading).toBe(false)
    expect(state().notice).toBe(RESTORE_NOTICE)
  })

  it('恢复期间 addPrepared 仍可用（恢复本身就靠它并入），结束后导入恢复', async () => {
    state().setRestoring(true)
    state().addPrepared([makeItem('lt-7', { onTable: false })])
    expect(state().items.map((i) => i.id)).toEqual(['lt-7'])
    state().setRestoring(false)
    const result = await state().addFiles([jpg('b.jpg')], fakePrepare)
    expect(result.added).toBe(1)
    // 新 id 必须避开恢复项的 lt-7，不与已有记录冲突
    expect(result.ids[0]).not.toBe('lt-7')
    expect(state().items).toHaveLength(2)
  })
})

describe('导入时解码位图的释放', () => {
  it('不传 onSource 时逐张调用 prepare 返回的 release（位图不接管就不泄漏）', async () => {
    const release = vi.fn()
    const prepare: PhotoPreparer = async (file) => {
      const base = await fakePrepare(file)
      return base ? { ...base, release } : null
    }
    const result = await state().addFiles([jpg('a.jpg'), jpg('b.jpg'), jpg('bad.jpg')], prepare)
    expect(result.added).toBe(2)
    expect(release).toHaveBeenCalledTimes(2)
  })

  it('传了 onSource 时由调用方接管 source，store 不调用 release', async () => {
    const release = vi.fn()
    const prepare: PhotoPreparer = async (file) => {
      const base = await fakePrepare(file)
      return base ? { ...base, release } : null
    }
    const received: unknown[] = []
    await state().addFiles([jpg('a.jpg')], prepare, (_id, source) => received.push(source))
    expect(received).toHaveLength(1)
    expect(release).not.toHaveBeenCalled()
  })
})
