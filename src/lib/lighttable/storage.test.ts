import { describe, expect, it } from 'vitest'
import {
  LIGHTTABLE_DB_NAME,
  LIGHTTABLE_DB_VERSION,
  createIdbPhotoStore,
  createMemoryPhotoStore,
  openDatabase,
  requestDone,
  transactionDone,
} from './storage'
import type { PlaceRecord, PictureRecord } from './records'

const picture = (id: string, added = 1): PictureRecord => ({
  id,
  blob: new Blob(['x']),
  file: `${id}.jpg`,
  name: id,
  px: [3000, 2000],
  border: false,
  added,
})

const place = (id: string): PlaceRecord => ({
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
})

/** 最小假的 IDB 请求：下一个微任务里成功（result）或失败（error 文案） */
function fakeRequest<T>(settle: () => { result?: T; error?: string } = () => ({})) {
  const req = {
    result: undefined as unknown,
    error: null as Error | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
  }
  queueMicrotask(() => {
    const outcome = settle()
    if (outcome.error) {
      req.error = new Error(outcome.error)
      req.onerror?.()
    } else {
      req.result = outcome.result
      req.onsuccess?.()
    }
  })
  return req
}

interface FakeTx {
  failed: boolean
  oncomplete: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
}

/** 请求全部落定后（宏任务）触发 complete；有请求失败则先 error 再 abort */
function scheduleCompletion(tx: FakeTx): void {
  setTimeout(() => {
    if (tx.failed) {
      tx.onerror?.()
      tx.onabort?.()
    } else {
      tx.oncomplete?.()
    }
  }, 0)
}

/** 最小假的 IDBFactory：open 可配置出错 / 阻塞 / 抛异常；对象仓按名字记账；可让下一次 put 失败 */
function fakeFactory(opts: { openError?: string; blocked?: boolean; throwOnOpen?: string } = {}) {
  const stores = new Map<string, { params: IDBObjectStoreParameters; rows: Map<IDBValidKey, unknown> }>()
  const created: string[] = []
  let transactions = 0
  let openCalls = 0
  let failNextPut: string | null = null

  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string, params: IDBObjectStoreParameters) => {
      stores.set(name, { params, rows: new Map() })
      created.push(name)
      return {}
    },
    close: () => {},
    transaction: (names: string[]) => {
      transactions += 1
      for (const n of names) if (!stores.has(n)) throw new Error(`NotFoundError: ${n}`)
      const tx: FakeTx = { failed: false, oncomplete: null, onerror: null, onabort: null }
      scheduleCompletion(tx)
      // 在同一个对象上挂 objectStore（不能展开成副本，否则 oncomplete 设不到计时器检查的那个对象上）
      return Object.assign(tx, {
        objectStore: (name: string) => {
          const store = stores.get(name)
          if (!store) throw new Error(`NotFoundError: ${name}`)
          return {
            put: (rec: { id: IDBValidKey }) => {
              const fail = failNextPut
              failNextPut = null
              if (fail) {
                tx.failed = true
                return fakeRequest(() => ({ error: fail }))
              }
              store.rows.set(rec.id, rec)
              return fakeRequest(() => ({ result: rec.id }))
            },
            getAll: () => fakeRequest(() => ({ result: [...store.rows.values()] })),
            delete: (id: IDBValidKey) => {
              store.rows.delete(id)
              return fakeRequest(() => ({}))
            },
            clear: () => {
              store.rows.clear()
              return fakeRequest(() => ({}))
            },
          }
        },
      })
    },
  }

  const request = {
    result: null as unknown,
    error: null as Error | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
    onupgradeneeded: null as (() => void) | null,
  }
  let openedWith: unknown = null
  const factory = {
    open: (name: string, version: number) => {
      openCalls += 1
      if (opts.throwOnOpen) throw new Error(opts.throwOnOpen)
      openedWith = [name, version]
      queueMicrotask(() => {
        if (opts.openError) {
          request.error = new Error(opts.openError)
          request.onerror?.()
          return
        }
        if (opts.blocked) {
          request.onblocked?.()
          return
        }
        // 真实 IDB 在 upgradeneeded 期间 result 已可用
        request.result = db
        if (stores.size === 0) request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
    stores,
    created,
    db,
    stats: () => ({ transactions, openCalls }),
    failNextPut: (msg: string) => {
      failNextPut = msg
    },
    openedWith: () => openedWith,
  }
  return factory
}

describe('requestDone / transactionDone Promise 封装', () => {
  it('请求成功 → resolve 结果；失败 → reject 带 error 信息', async () => {
    await expect(requestDone(fakeRequest(() => ({ result: 42 })) as unknown as IDBRequest<number>, '读取照片')).resolves.toBe(42)
    const req = fakeRequest<number>(() => ({ error: 'QuotaExceededError' }))
    const p = requestDone(req as unknown as IDBRequest<number>, '写入照片')
    await expect(p).rejects.toThrow('写入照片失败：QuotaExceededError')
  })

  it('事务 complete → resolve；error / abort → reject 带中文原因', async () => {
    const ok: FakeTx = { failed: false, oncomplete: null, onerror: null, onabort: null }
    scheduleCompletion(ok)
    await expect(transactionDone(ok as unknown as IDBTransaction, '写入摆位')).resolves.toBeUndefined()
    // 真实 IDB 先触发 error 再 abort，且 tx.error 带着请求的错误（如配额不足）
    const aborted = { failed: true, oncomplete: null, onerror: null, onabort: null, error: new Error('QuotaExceededError') } as FakeTx
    scheduleCompletion(aborted)
    await expect(transactionDone(aborted as unknown as IDBTransaction, '写入摆位')).rejects.toThrow('写入摆位失败：QuotaExceededError')
    const errored: FakeTx = { failed: false, oncomplete: null, onerror: null, onabort: null }
    const p = transactionDone(errored as unknown as IDBTransaction, '写入摆位')
    errored.onerror?.()
    await expect(p).rejects.toThrow('写入摆位失败：事务出错')
  })
})

describe('createMemoryPhotoStore 内存实现', () => {
  it('open 立即成功；put / loadAll 往返；同 id 覆盖', async () => {
    const store = createMemoryPhotoStore()
    await store.open()
    await store.putPictures([picture('a', 1)])
    await store.putPictures([picture('a', 2), picture('b', 3)])
    await store.putPlaces([place('pa')])
    const all = await store.loadAll()
    expect(all.pictures.map((p) => p.id)).toEqual(['a', 'b'])
    expect(all.pictures[0].added).toBe(2)
    expect(all.places.map((p) => p.id)).toEqual(['pa'])
  })

  it('deletePictures 两张表一起删；clear 清空', async () => {
    const store = createMemoryPhotoStore()
    await store.putPictures([picture('a'), picture('b')])
    await store.putPlaces([place('pa'), place('pb')])
    await store.deletePictures(['a', 'pa'])
    expect((await store.loadAll()).pictures.map((p) => p.id)).toEqual(['b'])
    expect((await store.loadAll()).places.map((p) => p.id)).toEqual(['pb'])
    await store.clear()
    expect(await store.loadAll()).toEqual({ pictures: [], places: [] })
  })
})

describe('openDatabase 打开与建仓', () => {
  const upgrade = (d: { objectStoreNames: { contains(name: string): boolean }; createObjectStore(name: string, p: IDBObjectStoreParameters): unknown }) => {
    for (const name of ['pictures', 'places']) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id' })
  }

  it('成功路径：onupgradeneeded 建仓后 resolve 数据库', async () => {
    const factory = fakeFactory()
    const db = await openDatabase(factory as unknown as IDBFactory, 'lt-test', 1, upgrade as unknown as (db: IDBDatabase, tx: IDBTransaction | null) => void)
    expect(db).toBe(factory.db as unknown)
    expect(factory.created).toEqual(['pictures', 'places'])
    expect(factory.openedWith()).toEqual(['lt-test', 1])
  })

  it('open 出错 / 被阻塞 / 抛异常 / 建仓失败 → reject 带中文原因', async () => {
    const noop = (): void => {}
    await expect(openDatabase(fakeFactory({ openError: 'UnknownError' }) as unknown as IDBFactory, 'lt', 1, noop)).rejects.toThrow('打开本地存储失败：UnknownError')
    await expect(openDatabase(fakeFactory({ blocked: true }) as unknown as IDBFactory, 'lt', 1, noop)).rejects.toThrow('占用')
    await expect(openDatabase(fakeFactory({ throwOnOpen: 'SecurityError' }) as unknown as IDBFactory, 'lt', 1, noop)).rejects.toThrow('打开本地存储失败：SecurityError')
    await expect(openDatabase(fakeFactory() as unknown as IDBFactory, 'lt', 1, () => { throw new Error('boom') })).rejects.toThrow('建仓失败：boom')
  })
})

describe('createIdbPhotoStore IndexedDB 实现', () => {
  const asFactory = (f: ReturnType<typeof fakeFactory>) => f as unknown as IDBFactory

  it('factory 缺失 → open reject「此浏览器不支持本地存储」', async () => {
    const store = createIdbPhotoStore(undefined)
    await expect(store.open()).rejects.toThrow('此浏览器不支持本地存储')
  })

  it('库名与版本按契约；open 建两个 keyPath = id 的对象仓；重复 open 共用同一个 Promise', async () => {
    const factory = fakeFactory()
    const store = createIdbPhotoStore(asFactory(factory))
    const p1 = store.open()
    const p2 = store.open()
    expect(p1).toBe(p2)
    await p1
    expect(factory.openedWith()).toEqual([LIGHTTABLE_DB_NAME, LIGHTTABLE_DB_VERSION])
    expect(factory.created).toEqual(['pictures', 'places'])
    expect(factory.stores.get('pictures')?.params).toEqual({ keyPath: 'id' })
    expect(factory.stores.get('places')?.params).toEqual({ keyPath: 'id' })
  })

  it('打开前写入 → reject「尚未打开」；open 失败后再次 open 会重试', async () => {
    const factory = fakeFactory({ openError: 'UnknownError' })
    const store = createIdbPhotoStore(asFactory(factory))
    await expect(store.putPlaces([place('a')])).rejects.toThrow('尚未打开')
    await expect(store.open()).rejects.toThrow('打开本地存储失败：UnknownError')
    await expect(store.putPlaces([place('a')])).rejects.toThrow('尚未打开')
    // 第二次 open 重新发起请求（不是复用失败的 Promise）
    expect(factory.stats().openCalls).toBe(1)
    await expect(store.open()).rejects.toThrow('打开本地存储失败')
    expect(factory.stats().openCalls).toBe(2)
    expect(factory.openedWith()).toEqual([LIGHTTABLE_DB_NAME, LIGHTTABLE_DB_VERSION])
  })

  it('putPictures / putPlaces / loadAll 往返；putPlaces 在调用栈内同步开启事务', async () => {
    const factory = fakeFactory()
    const store = createIdbPhotoStore(asFactory(factory))
    await store.open()
    const before = factory.stats().transactions
    // places 用与 pictures 不同的 id，读错表会被立刻发现
    const writing = store.putPlaces([place('pa'), place('pb')])
    // 中间没有任何 await：事务计数已增加（pagehide 的 flush 不能等微任务）
    expect(factory.stats().transactions).toBe(before + 1)
    await writing
    await store.putPictures([picture('a'), picture('b')])
    const all = await store.loadAll()
    expect(all.pictures.map((p) => p.id)).toEqual(['a', 'b'])
    expect(all.places.map((p) => p.id)).toEqual(['pa', 'pb'])
  })

  it('deletePictures 两张表一起删；clear 清空', async () => {
    const factory = fakeFactory()
    const store = createIdbPhotoStore(asFactory(factory))
    await store.open()
    await store.putPictures([picture('a'), picture('b')])
    await store.putPlaces([place('pa'), place('pb')])
    await store.deletePictures(['a', 'pa'])
    expect((await store.loadAll()).pictures.map((p) => p.id)).toEqual(['b'])
    expect((await store.loadAll()).places.map((p) => p.id)).toEqual(['pb'])
    await store.clear()
    expect(await store.loadAll()).toEqual({ pictures: [], places: [] })
  })

  it('put 失败（如配额不足）→ reject 带请求的 error', async () => {
    const factory = fakeFactory()
    const store = createIdbPhotoStore(asFactory(factory))
    await store.open()
    factory.failNextPut('QuotaExceededError')
    await expect(store.putPictures([picture('a')])).rejects.toThrow('QuotaExceededError')
    // 失败的 put 没有落库
    expect((await store.loadAll()).pictures).toEqual([])
  })

  it('db.transaction 同步抛错（如连接已关闭）→ reject 带原因', async () => {
    const request = { result: null as unknown, error: null, onsuccess: null as (() => void) | null, onerror: null, onblocked: null, onupgradeneeded: null }
    const store = createIdbPhotoStore({ open: () => request } as unknown as IDBFactory)
    const opening = store.open()
    request.result = { transaction: () => { throw new Error('InvalidStateError') } }
    request.onsuccess?.()
    await opening
    await expect(store.putPlaces([place('a')])).rejects.toThrow('写入摆位失败：InvalidStateError')
  })
})
