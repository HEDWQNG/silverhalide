/**
 * PhotoStore 的两个实现：IndexedDB（真实路径）与内存（单测用）。
 * IndexedDB 的请求 / 事务 / 打开都用小函数做 Promise 封装，便于用最小的假对象测成功 / 失败 / 阻塞分支。
 */

import type { PlaceRecord, PictureRecord } from './records'

export const LIGHTTABLE_DB_NAME = 'silverhalide-lighttable'
export const LIGHTTABLE_DB_VERSION = 1

const PICTURES = 'pictures'
const PLACES = 'places'
const BOTH = [PICTURES, PLACES]

export interface PhotoStore {
  /** 不可用 / 被阻塞 / 升级失败 → reject */
  open(): Promise<void>
  putPictures(records: readonly PictureRecord[]): Promise<void>
  putPlaces(records: readonly PlaceRecord[]): Promise<void>
  loadAll(): Promise<{ pictures: PictureRecord[]; places: PlaceRecord[] }>
  /** 两张表一起删 */
  deletePictures(ids: readonly string[]): Promise<void>
  clear(): Promise<void>
}

const describeError = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const fail = (what: string, reason: unknown): Error => new Error(`${what}失败：${describeError(reason)}`)

/** 请求完成：onsuccess → resolve(result)，onerror → reject（带请求的 error） */
export function requestDone<T>(request: IDBRequest<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(fail(what, request.error ?? new Error('请求出错')))
  })
}

/** 事务完成：oncomplete → resolve；onerror / onabort → reject */
export function transactionDone(tx: IDBTransaction, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(fail(what, tx.error ?? new Error('事务出错')))
    tx.onabort = () => reject(fail(what, tx.error ?? new Error('事务中止')))
  })
}

/**
 * 打开（必要时升级）数据库：onupgradeneeded 里建仓；onerror / onblocked / 同步异常 / 建仓抛错都 reject（带中文原因）。
 * 被阻塞时拒绝后若请求稍后仍成功，关掉这条多余的连接。
 */
export function openDatabase(
  factory: IDBFactory,
  name: string,
  version: number,
  onUpgrade: (db: IDBDatabase, tx: IDBTransaction | null) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false
    let request: IDBOpenDBRequest
    try {
      request = factory.open(name, version)
    } catch (e) {
      reject(fail('打开本地存储', e))
      return
    }
    request.onupgradeneeded = () => {
      try {
        onUpgrade(request.result, request.transaction)
      } catch (e) {
        settled = true
        request.transaction?.abort()
        reject(fail('建仓', e))
      }
    }
    request.onerror = () => {
      settled = true
      reject(fail('打开本地存储', request.error ?? new Error('未知错误')))
    }
    request.onblocked = () => {
      settled = true
      reject(new Error('打开本地存储失败：本地存储被其它页面占用，请关闭其它观片台页面后刷新'))
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      resolve(db)
    }
  })
}

/**
 * 在调用栈内同步开启事务并执行 body，等事务完成才 resolve；任何请求失败或事务中止都 reject。
 * body 用 track 包装每个请求（返回 Promise），里面不得有 await：pagehide 的 flush 等不起微任务。
 */
function runRequests(
  db: IDBDatabase | null,
  stores: string[],
  mode: IDBTransactionMode,
  what: string,
  body: (tx: IDBTransaction, track: <T>(r: IDBRequest<T>) => Promise<T>) => Promise<unknown>[],
): Promise<unknown[]> {
  const track = <T>(r: IDBRequest<T>): Promise<T> => requestDone(r, what)
  let tx: IDBTransaction
  let requests: Promise<unknown>[]
  try {
    if (!db) throw new Error('本地存储尚未打开')
    tx = db.transaction(stores, mode)
    requests = body(tx, track)
  } catch (e) {
    return Promise.reject(fail(what, e))
  }
  return Promise.all([...requests, transactionDone(tx, what)]).then((values) => values.slice(0, requests.length))
}

/** 写入类操作：事务完成即 resolve，不返回结果 */
function runVoid(
  db: IDBDatabase | null,
  stores: string[],
  what: string,
  body: (tx: IDBTransaction, track: <T>(r: IDBRequest<T>) => Promise<T>) => Promise<unknown>[],
): Promise<void> {
  return runRequests(db, stores, 'readwrite', what, body).then(() => undefined)
}

export function createIdbPhotoStore(factory: IDBFactory | undefined, name: string = LIGHTTABLE_DB_NAME): PhotoStore {
  let db: IDBDatabase | null = null
  let opening: Promise<void> | null = null

  return {
    open() {
      if (!opening) {
        const request = factory
          ? openDatabase(factory, name, LIGHTTABLE_DB_VERSION, (d) => {
              for (const store of BOTH) if (!d.objectStoreNames.contains(store)) d.createObjectStore(store, { keyPath: 'id' })
            })
          : Promise.reject(new Error('此浏览器不支持本地存储'))
        opening = request.then(
          (opened) => {
            // 其它页面要升级版本时让出连接；之后的写入会失败并提示，下次 open 重新连接
            opened.onversionchange = () => {
              opened.close()
              if (db === opened) {
                db = null
                opening = null
              }
            }
            db = opened
          },
          (e: unknown) => {
            opening = null
            throw e
          },
        )
      }
      return opening
    },

    putPictures: (records) =>
      runVoid(db, [PICTURES], '写入照片', (tx, track) => records.map((r) => track(tx.objectStore(PICTURES).put(r)))),

    putPlaces: (records) => runVoid(db, [PLACES], '写入摆位', (tx, track) => records.map((r) => track(tx.objectStore(PLACES).put(r)))),

    loadAll: () =>
      runRequests(db, BOTH, 'readonly', '读取本地存储', (tx, track) => [
        track(tx.objectStore(PICTURES).getAll()),
        track(tx.objectStore(PLACES).getAll()),
      ]).then(([pictures, places]) => ({ pictures: pictures as PictureRecord[], places: places as PlaceRecord[] })),

    deletePictures: (ids) =>
      runVoid(db, BOTH, '删除照片', (tx, track) =>
        ids.flatMap((id) => [track(tx.objectStore(PICTURES).delete(id)), track(tx.objectStore(PLACES).delete(id))]),
      ),

    clear: () => runVoid(db, BOTH, '清空本地存储', (tx, track) => [track(tx.objectStore(PICTURES).clear()), track(tx.objectStore(PLACES).clear())]),
  }
}

/** 内存实现：单测用；IndexedDB 不可用时不用它（那属于「仅本次会话」模式） */
export function createMemoryPhotoStore(): PhotoStore {
  const pictures = new Map<string, PictureRecord>()
  const places = new Map<string, PlaceRecord>()
  return {
    open: () => Promise.resolve(),
    putPictures: (records) => {
      for (const r of records) pictures.set(r.id, r)
      return Promise.resolve()
    },
    putPlaces: (records) => {
      for (const r of records) places.set(r.id, r)
      return Promise.resolve()
    },
    loadAll: () => Promise.resolve({ pictures: [...pictures.values()], places: [...places.values()] }),
    deletePictures: (ids) => {
      for (const id of ids) {
        pictures.delete(id)
        places.delete(id)
      }
      return Promise.resolve()
    },
    clear: () => {
      pictures.clear()
      places.clear()
      return Promise.resolve()
    },
  }
}
