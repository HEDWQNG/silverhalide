import { describe, expect, it } from 'vitest'
import type { LighttableItem } from '../../store/lighttable'
import { fromRecords, toPictureRecord, toPlaceRecords, type PlaceRecord, type PictureRecord } from './records'

const makeItem = (patch: Partial<LighttableItem> = {}): LighttableItem => ({
  id: 'lt-1',
  name: 'scan',
  file: new Blob(['x'], { type: 'image/jpeg' }),
  thumbUrl: 'blob:thumb',
  pxWidth: 3000,
  pxHeight: 2000,
  border: false,
  format: '135',
  kinds: null,
  free: false,
  scale: 1,
  rotation: 0,
  onTable: false,
  x: 0,
  y: 0,
  ...patch,
})

const picture = (id: string, added: number): PictureRecord => ({
  id,
  blob: new Blob(['x']),
  file: `${id}.jpg`,
  name: id,
  px: [3000, 2000],
  border: false,
  added,
})

const place = (id: string, patch: Partial<PlaceRecord> = {}): PlaceRecord => ({
  id,
  format: null,
  kinds: null,
  free: false,
  scale: 1,
  on: false,
  x: 0,
  y: 0,
  rot: 0,
  z: -1,
  portrait: false,
  ...patch,
})

describe('toPictureRecord / toPlaceRecords 导出记录', () => {
  it('图片记录：blob 原样、文件名取自 File，普通 Blob 用名字补 .jpg', () => {
    const withFile = makeItem({ file: new File(['x'], 'scan-01.png', { type: 'image/png' }) })
    expect(toPictureRecord(withFile, 1000)).toEqual({
      id: 'lt-1',
      blob: withFile.file,
      file: 'scan-01.png',
      name: 'scan',
      px: [3000, 2000],
      border: false,
      added: 1000,
    })
    expect(toPictureRecord(makeItem(), 1).file).toBe('scan.jpg')
  })

  it('位置记录：z 为台上照片的序号，托盘项 z = −1；portrait 记下当时台面方向', () => {
    const items = [
      makeItem({ id: 'a', onTable: true, x: 5, format: '120_6x6', kinds: ['plain'], scale: 1.5, rotation: 0.1 }),
      makeItem({ id: 'b', onTable: false }),
      makeItem({ id: 'c', onTable: true, x: -5, free: true, scale: 2 }),
    ]
    expect(toPlaceRecords(items, 'landscape')).toEqual([
      { id: 'a', format: '120_6x6', kinds: ['plain'], free: false, scale: 1.5, on: true, x: 5, y: 0, rot: 0.1, z: 0, portrait: false },
      { id: 'b', format: '135', kinds: null, free: false, scale: 1, on: false, x: 0, y: 0, rot: 0, z: -1, portrait: false },
      { id: 'c', format: '135', free: true, kinds: null, scale: 2, on: true, x: -5, y: 0, rot: 0, z: 1, portrait: false },
    ])
    expect(toPlaceRecords(items, 'portrait')[0].portrait).toBe(true)
  })
})

describe('fromRecords 恢复', () => {
  it('按 id 合并：只在 places 里的丢弃，只在 pictures 里的按托盘默认值恢复', () => {
    const items = fromRecords([picture('p', 1)], [place('p', { on: true, format: '135' }), place('ghost')], 'landscape')
    expect(items.map((i) => i.id)).toEqual(['p'])
    const [restored] = items
    expect(restored.thumbUrl).toBe('')
    expect(restored.onTable).toBe(true)
    expect(restored.format).toBe('135')

    const [orphan] = fromRecords([picture('only', 1)], [], 'landscape')
    expect(orphan).toMatchObject({
      id: 'only',
      name: 'only',
      thumbUrl: '',
      pxWidth: 3000,
      pxHeight: 2000,
      format: null,
      kinds: null,
      free: false,
      scale: 1,
      rotation: 0,
      onTable: false,
      x: 0,
      y: 0,
    })
    expect(orphan.file).toBeInstanceOf(Blob)
  })

  it('排序：台上的按 z 升序在前，托盘项按 added 升序在后', () => {
    const pictures = [picture('t2', 20), picture('t1', 10), picture('o2', 30), picture('o1', 40)]
    const places = [
      place('o1', { on: true, format: '135', z: 1 }),
      place('o2', { on: true, format: '135', z: 0 }),
      place('t1'),
      place('t2'),
    ]
    expect(fromRecords(pictures, places, 'landscape').map((i) => i.id)).toEqual(['o2', 'o1', 't1', 't2'])
  })

  it('on 为 true 但既无画幅也非自由照片的记录（旧版本或损坏数据）留在托盘，不上台', () => {
    const pictures = [picture('bad', 10), picture('good', 20)]
    const places = [place('bad', { on: true, format: null, free: false, z: 0 }), place('good', { on: true, format: '135', z: 1 })]
    const items = fromRecords(pictures, places, 'landscape')
    // good 在台上排前；bad 落到托盘组（按 added 排序）
    expect(items.map((i) => [i.id, i.onTable])).toEqual([
      ['good', true],
      ['bad', false],
    ])
    expect(items[1]).toMatchObject({ format: null, free: false, x: 0, y: 0 })
    // on 为 true 的自由照片照常上台
    const [free] = fromRecords([picture('f', 1)], [place('f', { on: true, free: true })], 'landscape')
    expect(free.onTable).toBe(true)
  })

  it('还原位置记录的全部字段', () => {
    const [item] = fromRecords(
      [{ ...picture('p', 1), border: true }],
      [place('p', { on: true, format: '135', kinds: ['strip', 'filed'], scale: 1.25, rot: Math.PI / 2, x: -40, y: 20 })],
      'landscape',
    )
    expect(item).toMatchObject({
      border: true,
      format: '135',
      kinds: ['strip', 'filed'],
      free: false,
      scale: 1.25,
      rotation: Math.PI / 2,
      onTable: true,
      x: -40,
      y: 20,
    })
  })

  it('台面方向变化时先按比例映射坐标，再钳进发光面', () => {
    // 135 仅画幅横放 36 × 24，半尺寸 (18, 12)：竖向存的 x = 50 映射到横向 × 148.5 / 105 ≈ 70.7
    const [mapped] = fromRecords([picture('p', 1)], [place('p', { on: true, format: '135', x: 50, y: 0, portrait: true })], 'landscape')
    expect(mapped.x).toBeCloseTo(50 * (148.5 / 105), 6)
    // 竖向 x = 95 映射后 134.3 超出 148.5 − 18 = 130.5，被钳回
    const [clamped] = fromRecords([picture('p', 1)], [place('p', { on: true, format: '135', x: 95, y: 0, portrait: true })], 'landscape')
    expect(clamped.x).toBeCloseTo(130.5, 6)
    // 方向相同时不映射，但越界的仍钳回
    const [same] = fromRecords([picture('p', 1)], [place('p', { on: true, format: '135', x: -200, y: 0, portrait: false })], 'landscape')
    expect(same.x).toBeCloseTo(-130.5, 6)
  })

  it('自由照片按 36 mm 长边的外框钳制', () => {
    // 3:2 自由照片 36 × 24，半尺寸 (18, 12)：y 最大 105 − 12 = 93
    const [free] = fromRecords([picture('p', 1)], [place('p', { on: true, free: true, y: 120 })], 'landscape')
    expect(free.free).toBe(true)
    expect(free.onTable).toBe(true)
    expect(free.y).toBeCloseTo(93, 6)
  })

  it('缩放后的照片按缩放后的尺寸钳制', () => {
    // 135 仅画幅横放 × 2 → 72 × 48，半尺寸 (36, 24)：x 最大 148.5 − 36 = 112.5
    const [scaled] = fromRecords([picture('p', 1)], [place('p', { on: true, format: '135', scale: 2, x: 140 })], 'landscape')
    expect(scaled.x).toBeCloseTo(112.5, 6)
  })
})

describe('fromRecords 防御损坏记录', () => {
  it('缺 blob / 尺寸非法的图片记录被跳过，正常记录照常恢复，不抛错', () => {
    const good = picture('lt-1', 1)
    const noBlob = { ...picture('lt-2', 2), blob: undefined } as unknown as PictureRecord
    const badPx = { ...picture('lt-3', 3), px: [0, 2000] } as unknown as PictureRecord
    const nanPx = { ...picture('lt-4', 4), px: [Number.NaN, 2000] } as unknown as PictureRecord
    const noId = { ...picture('', 5) } as unknown as PictureRecord
    const items = fromRecords([good, noBlob, badPx, nanPx, noId], [], 'landscape')
    expect(items.map((item) => item.id)).toEqual(['lt-1'])
  })

  it('未知画幅 id 的摆位记录按自动处理，照片留在托盘，不抛错', () => {
    const bad = place('p', { on: true, format: 'nope' as never, x: 10, y: 10 })
    const [item] = fromRecords([picture('p', 1)], [bad], 'landscape')
    expect(item.format).toBeNull()
    expect(item.onTable).toBe(false)
    expect(item.x).toBe(0)
  })

  it('缩放 / 坐标 / 角度非有限时回到默认值', () => {
    const [item] = fromRecords(
      [picture('p', 1)],
      [place('p', { on: true, format: '135', scale: Number.NaN, rot: Number.POSITIVE_INFINITY, x: Number.NaN })],
      'landscape',
    )
    expect(item.scale).toBe(1)
    expect(item.rotation).toBe(0)
    expect(item.x).toBe(0)
  })

  it('同一批 added 相同时托盘按 id 数字后缀排序（lt-2 在 lt-10 之前）', () => {
    const items = fromRecords(
      [picture('lt-10', 5), picture('lt-2', 5), picture('lt-1', 5)],
      [],
      'landscape',
    )
    expect(items.map((item) => item.id)).toEqual(['lt-1', 'lt-2', 'lt-10'])
  })
})
