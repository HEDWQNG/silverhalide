import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LighttableItem } from '../../store/lighttable'
import type { ImagePipelineDeps } from './images'
import { LighttablePersistence, PLACES_DEBOUNCE_MS, STORAGE_FULL_WARNING, STORAGE_UNAVAILABLE_WARNING } from './persistence'
import type { PlaceRecord, PictureRecord } from './records'
import { createMemoryPhotoStore, type PhotoStore } from './storage'

/** 写入失败用 console.warn 留痕：这里统一桩掉并记录，需要时断言 */
const warningLog: unknown[][] = []
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warningLog.push(args)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  warningLog.length = 0
})

/** 手动触发的假计时器：set 登记回调，fire 按登记顺序执行并清空 */
function fakeTimers() {
  let seq = 0
  const pending = new Map<number, () => void>()
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        seq += 1
        pending.set(seq, fn)
        lastMs = ms
        return seq
      },
      clear: (handle: number) => {
        pending.delete(handle)
      },
    },
    fire: () => {
      const fns = [...pending.values()]
      pending.clear()
      for (const fn of fns) fn()
    },
    count: () => pending.size,
    lastMs: () => lastMs,
  }
}
let lastMs = 0

/** 内存存储 + 记录每个方法的调用 */
function recordingStore(open?: () => Promise<void>) {
  const inner = createMemoryPhotoStore()
  const putPictures = vi.fn(inner.putPictures)
  const putPlaces = vi.fn(inner.putPlaces)
  const deletePictures = vi.fn(inner.deletePictures)
  const loadAll = vi.fn(inner.loadAll)
  const store: PhotoStore = {
    open: open ?? vi.fn(inner.open),
    putPictures,
    putPlaces,
    deletePictures,
    loadAll,
    clear: vi.fn(inner.clear),
  }
  return { store, inner, putPictures, putPlaces, deletePictures, loadAll }
}

const makeItem = (id: string, patch: Partial<LighttableItem> = {}): LighttableItem => ({
  id,
  name: id,
  file: new Blob(['x']),
  thumbUrl: '',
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
  ...patch,
})

const picture = (id: string, added: number, blob = new Blob(['x'])): PictureRecord => ({
  id,
  blob,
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

/** 图片管线依赖：大于 1 字节的 blob 视为坏图（createImageBitmap 拒绝且 <img> 回退在 node 下不可用 → null） */
function fakeImageDeps(): ImagePipelineDeps {
  const ctx = { imageSmoothingQuality: '', drawImage: () => {} }
  const makeCanvas = () =>
    ({
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(['thumb'], { type: 'image/jpeg' })),
      toDataURL: () => 'data:image/jpeg;base64,AAA',
    }) as unknown as HTMLCanvasElement
  return {
    maxTextureSize: 4096,
    createImageBitmap: async (file) => {
      if (file.size > 1) throw new Error('decode failed')
      return { width: 3000, height: 2000, close: () => {} } as unknown as ImageBitmap
    },
    makeCanvas,
  }
}

async function setup(open?: () => Promise<void>) {
  const rec = recordingStore(open)
  const timers = fakeTimers()
  const warn = vi.fn()
  const persistence = new LighttablePersistence({ store: rec.store, timers: timers.timers, warn })
  await persistence.init()
  return { persistence, warn, ...rec, timers }
}

describe('LighttablePersistence init', () => {
  it('重复调用返回同一个 Promise；成功后 available', async () => {
    const { persistence } = await setup()
    const a = persistence.init()
    expect(a).toBe(persistence.init())
    await a
    expect(persistence.available).toBe(true)
  })

  it('打开失败：warn 一次、available = false、init 仍 resolve；之后所有写入静默跳过且不抛', async () => {
    const warn = vi.fn()
    const rec = recordingStore(() => Promise.reject(new Error('QuotaExceededError')))
    const timers = fakeTimers()
    const persistence = new LighttablePersistence({ store: rec.store, timers: timers.timers, warn })
    await expect(persistence.init()).resolves.toBeUndefined()
    await persistence.init()
    expect(persistence.available).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(STORAGE_UNAVAILABLE_WARNING)

    await expect(persistence.savePictures([picture('a', 1)])).resolves.toBeUndefined()
    persistence.schedulePlaces([makeItem('a')], 'landscape')
    await expect(persistence.flush()).resolves.toBeUndefined()
    await expect(persistence.deletePictures(['a'])).resolves.toBeUndefined()
    timers.fire()
    expect(rec.putPictures).not.toHaveBeenCalled()
    expect(rec.putPlaces).not.toHaveBeenCalled()
    expect(rec.deletePictures).not.toHaveBeenCalled()
  })
})

describe('savePictures 添加照片后立即写入', () => {
  it('只把本次新增项的记录交给 putPictures', async () => {
    const { persistence, putPictures } = await setup()
    const records = [picture('a', 100), picture('b', 100)]
    await persistence.savePictures(records)
    expect(putPictures).toHaveBeenCalledTimes(1)
    expect(putPictures).toHaveBeenCalledWith(records)
    expect(putPictures.mock.calls[0][0]).toHaveLength(2)
  })

  it('写入失败不抛：warn 空间不足（同文案只一次）并 console.warn 留痕', async () => {
    const warn = vi.fn()
    const rec = recordingStore()
    rec.putPictures.mockRejectedValueOnce(new Error('QuotaExceededError'))
    const persistence = new LighttablePersistence({ store: rec.store, timers: fakeTimers().timers, warn })
    await persistence.init()
    await expect(persistence.savePictures([picture('a', 1)])).resolves.toBeUndefined()
    rec.putPictures.mockRejectedValueOnce(new Error('QuotaExceededError'))
    await expect(persistence.savePictures([picture('b', 2)])).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(STORAGE_FULL_WARNING)
    // 两次失败各留一条带上下文的 warn
    expect(warningLog).toHaveLength(2)
    expect(String(warningLog[0][0])).toContain('1 张照片')
  })
})

describe('schedulePlaces / flush 摆位防抖写入', () => {
  it('防抖 300 ms：多次排期只写最后一次快照', async () => {
    const { persistence, putPlaces, timers } = await setup()
    const items = [makeItem('a'), makeItem('b')]
    persistence.schedulePlaces(items, 'landscape')
    persistence.schedulePlaces([makeItem('a', { x: 5 }), makeItem('b')], 'landscape')
    persistence.schedulePlaces([makeItem('a', { x: 5 }), makeItem('b', { onTable: true })], 'portrait')
    expect(timers.lastMs()).toBe(PLACES_DEBOUNCE_MS)
    expect(timers.count()).toBe(1)
    expect(putPlaces).not.toHaveBeenCalled()
    await Promise.resolve()
    timers.fire()
    await Promise.resolve()
    await Promise.resolve()
    expect(putPlaces).toHaveBeenCalledTimes(1)
    const written = putPlaces.mock.calls[0][0]
    expect(written.map((r) => [r.id, r.x, r.on, r.portrait])).toEqual([
      ['a', 5, false, true],
      ['b', 0, true, true],
    ])
  })

  it('相同摆位（含顺序）不重复排期；只改顺序（置顶）也要写 z', async () => {
    const { persistence, putPlaces, timers } = await setup()
    const items = [makeItem('a', { onTable: true }), makeItem('b', { onTable: true })]
    persistence.schedulePlaces(items, 'landscape')
    // 同一份再排一次：没有新的计时器
    expect(timers.count()).toBe(1)
    persistence.schedulePlaces(items, 'landscape')
    expect(timers.count()).toBe(1)
    timers.fire()
    await Promise.resolve()
    await Promise.resolve()
    expect(putPlaces).toHaveBeenCalledTimes(1)
    // 写入后再排相同内容：不写
    persistence.schedulePlaces(items, 'landscape')
    expect(timers.count()).toBe(0)
    // 只交换顺序 = 置顶 b：z 变了，必须写
    persistence.schedulePlaces([items[1], items[0]], 'landscape')
    expect(timers.count()).toBe(1)
    timers.fire()
    await Promise.resolve()
    await Promise.resolve()
    expect(putPlaces).toHaveBeenCalledTimes(2)
    expect(putPlaces.mock.calls[1][0].map((r) => [r.id, r.z])).toEqual([
      ['b', 0],
      ['a', 1],
    ])
  })

  it('片边 kinds 按内容比较：同一组不同数组实例不算变化', async () => {
    const { persistence, timers } = await setup()
    const a = makeItem('a', { onTable: true, format: '135', kinds: ['strip', 'filed'] })
    persistence.schedulePlaces([a], 'landscape')
    persistence.schedulePlaces([{ ...a, kinds: ['strip', 'filed'] }], 'landscape')
    expect(timers.count()).toBe(1)
    persistence.schedulePlaces([{ ...a, kinds: ['plain'] }], 'landscape')
    expect(timers.count()).toBe(1)
    timers.fire()
  })

  it('flush 有未写入的快照就立刻写，计时器不再重复写；没有待写时什么也不做', async () => {
    const { persistence, putPlaces, timers } = await setup()
    await persistence.flush()
    expect(putPlaces).not.toHaveBeenCalled()
    persistence.schedulePlaces([makeItem('a')], 'landscape')
    const p = persistence.flush()
    // 调用栈内已同步发起写入（不等微任务）
    expect(putPlaces).toHaveBeenCalledTimes(1)
    expect(timers.count()).toBe(0)
    await p
    timers.fire()
    await Promise.resolve()
    expect(putPlaces).toHaveBeenCalledTimes(1)
    await persistence.flush()
    expect(putPlaces).toHaveBeenCalledTimes(1)
  })

  it('写入失败不抛，warn 空间不足', async () => {
    const warn = vi.fn()
    const rec = recordingStore()
    rec.putPlaces.mockRejectedValueOnce(new Error('QuotaExceededError'))
    const persistence = new LighttablePersistence({ store: rec.store, timers: fakeTimers().timers, warn })
    await persistence.init()
    persistence.schedulePlaces([makeItem('a')], 'landscape')
    await expect(persistence.flush()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(STORAGE_FULL_WARNING)
    expect(warningLog).toHaveLength(1)
  })
})

describe('deletePictures 删除照片', () => {
  it('带 next：清掉旧快照、从存储删除，并以 next 重新排期（沿用最近一次的台面方向）', async () => {
    const { persistence, putPlaces, deletePictures, timers } = await setup()
    persistence.schedulePlaces([makeItem('a'), makeItem('b')], 'portrait')
    const next = [makeItem('a', { x: 9 })]
    await persistence.deletePictures(['b'], next)
    expect(deletePictures).toHaveBeenCalledWith(['b'])
    expect(putPlaces).not.toHaveBeenCalled()
    expect(timers.count()).toBe(1)
    timers.fire()
    await Promise.resolve()
    await Promise.resolve()
    expect(putPlaces).toHaveBeenCalledTimes(1)
    const written = putPlaces.mock.calls[0][0]
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({ id: 'a', x: 9, portrait: true })
  })

  it('不带 next：只清快照、从存储删除，不重新排期', async () => {
    const { persistence, putPlaces, deletePictures, timers } = await setup()
    persistence.schedulePlaces([makeItem('a'), makeItem('b')], 'landscape')
    await persistence.deletePictures(['b'])
    expect(deletePictures).toHaveBeenCalledWith(['b'])
    expect(timers.count()).toBe(0)
    timers.fire()
    await Promise.resolve()
    expect(putPlaces).not.toHaveBeenCalled()
  })

  it('删除后下一次排期即使与删除前相同也照写（上次写入的快照已作废）', async () => {
    const { persistence, putPlaces, timers } = await setup()
    persistence.schedulePlaces([makeItem('a')], 'landscape')
    await persistence.flush()
    expect(putPlaces).toHaveBeenCalledTimes(1)
    await persistence.deletePictures(['zzz'])
    persistence.schedulePlaces([makeItem('a')], 'landscape')
    expect(timers.count()).toBe(1)
  })
})

describe('restore 刷新恢复', () => {
  it('按 fromRecords 的顺序逐张解码（台上按 z、托盘按 added），补上 thumbUrl 后回调', async () => {
    const { persistence, putPictures, loadAll } = await setup()
    await persistence.savePictures([picture('a', 1), picture('b', 2), picture('c', 20), picture('d', 10)])
    loadAll.mockImplementationOnce(async () => ({
      pictures: [picture('a', 1), picture('b', 2), picture('c', 20), picture('d', 10)],
      places: [place('a', { on: true, format: '135', z: 1 }), place('b', { on: true, format: '135', z: 0 }), place('c'), place('d')],
    }))
    putPictures.mockClear()
    const seen: string[] = []
    const result = await persistence.restore({
      orientation: 'landscape',
      deps: fakeImageDeps(),
      onItem: (item, source) => {
        seen.push(item.id)
        expect(item.thumbUrl).not.toBe('')
        expect(source).toHaveProperty('width', 3000)
      },
    })
    expect(result).toEqual({ restored: 4, failed: 0 })
    expect(seen).toEqual(['b', 'a', 'd', 'c'])
    // 只重算缩略图，不重写 pictures
    expect(putPictures).not.toHaveBeenCalled()
  })

  it('解码失败的记录直接从存储删掉并计入 failed（不经过 persistence.deletePictures，不清待写摆位）', async () => {
    const { persistence, deletePictures, putPlaces, timers, loadAll, inner } = await setup()
    await inner.putPictures([picture('good', 1), picture('bad', 2, new Blob(['bad']))])
    await inner.putPlaces([place('good'), place('bad')])
    persistence.schedulePlaces([makeItem('x')], 'landscape')
    const seen: string[] = []
    const result = await persistence.restore({
      orientation: 'landscape',
      deps: fakeImageDeps(),
      onItem: (item) => seen.push(item.id),
    })
    expect(result).toEqual({ restored: 1, failed: 1 })
    expect(seen).toEqual(['good'])
    // 走的是 store.deletePictures（只删 bad），待写快照仍在
    expect(deletePictures).toHaveBeenCalledTimes(1)
    expect(deletePictures).toHaveBeenCalledWith(['bad'])
    expect(timers.count()).toBe(1)
    // 走的是 store.deletePictures：存储里只剩 good
    const all = await loadAll()
    expect(all.pictures.map((p) => p.id)).toEqual(['good'])
    expect(all.places.map((p) => p.id)).toEqual(['good'])
    expect(putPlaces).not.toHaveBeenCalled()
  })

  it('存储不可用时恢复为空', async () => {
    const warn = vi.fn()
    const rec = recordingStore(() => Promise.reject(new Error('boom')))
    const persistence = new LighttablePersistence({ store: rec.store, timers: fakeTimers().timers, warn })
    await persistence.init()
    const onItem = vi.fn()
    await expect(persistence.restore({ orientation: 'landscape', deps: fakeImageDeps(), onItem })).resolves.toEqual({ restored: 0, failed: 0 })
    expect(onItem).not.toHaveBeenCalled()
  })
})
