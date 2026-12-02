/**
 * 持久化编排：打开存储、添加照片后立即写 pictures、摆位防抖写 places、pagehide 立即写、删除、刷新恢复。
 * 写入失败一律不抛（界面已有提示），用 console.warn 留下带上下文的记录。
 */

import type { LighttableItem } from '../../store/lighttable'
import { decodeForTexture, makeThumbUrl, type ImagePipelineDeps } from './images'
import { fromRecords, toPlaceRecords, type PlaceRecord, type PictureRecord } from './records'
import type { TableOrientation } from './geometry'
import type { PhotoStore } from './storage'
import type { TextureSource } from './rendererApi'

export const PLACES_DEBOUNCE_MS = 300
export const STORAGE_UNAVAILABLE_WARNING = '浏览器存储不可用，观片台刷新后不会保留。'
export const STORAGE_FULL_WARNING = '浏览器存储空间不足，最新的照片可能没有保存。'

export interface PersistenceDeps {
  store: PhotoStore
  timers: { set(fn: () => void, ms: number): number; clear(handle: number): void }
  /** 写 store.storageWarning（同一文案不重复写） */
  warn(text: string): void
}

export interface RestoreInput {
  orientation: TableOrientation
  deps: ImagePipelineDeps
  onItem(item: LighttableItem, source: TextureSource): void
}

const kindsKey = (kinds: PlaceRecord['kinds']): string => (kinds === null ? '' : [...kinds].sort().join(','))

/** 两份摆位快照是否逐项相同（含数组顺序；kinds 按内容比较） */
function samePlaces(a: readonly PlaceRecord[], b: readonly PlaceRecord[]): boolean {
  if (a.length !== b.length) return false
  return a.every((p, i) => {
    const q = b[i]
    return (
      p.id === q.id &&
      p.format === q.format &&
      kindsKey(p.kinds) === kindsKey(q.kinds) &&
      p.free === q.free &&
      p.scale === q.scale &&
      p.on === q.on &&
      p.x === q.x &&
      p.y === q.y &&
      p.rot === q.rot &&
      p.z === q.z &&
      p.portrait === q.portrait
    )
  })
}

export class LighttablePersistence {
  private readonly deps: PersistenceDeps
  private readonly warned = new Set<string>()
  private initPromise: Promise<void> | null = null
  private ready = false
  /** 待写的快照（防抖中） */
  private pending: PlaceRecord[] | null = null
  /** 最近一次写入的快照；删除后置空，下一次排期即使相同也照写 */
  private lastWritten: PlaceRecord[] | null = null
  private timer: number | null = null
  /** 最近一次排期 / 恢复时的台面方向（deletePictures 带 next 时沿用） */
  private orientation: TableOrientation = 'landscape'

  constructor(deps: PersistenceDeps) {
    this.deps = deps
  }

  /** 打开存储；StrictMode 下挂载副作用会跑两遍，重复调用返回同一个 Promise。失败时提示一次，之后所有写入静默跳过 */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.deps.store.open().then(
        () => {
          this.ready = true
        },
        (e: unknown) => {
          this.warnOnce(STORAGE_UNAVAILABLE_WARNING)
          console.warn('观片台：本地存储不可用', e)
        },
      )
    }
    return this.initPromise
  }

  get available(): boolean {
    return this.ready
  }

  private warnOnce(text: string): void {
    if (this.warned.has(text)) return
    this.warned.add(text)
    this.deps.warn(text)
  }

  /** 添加照片成功后立即写 pictures——只传本次新增项的记录。失败提示空间不足，不抛 */
  savePictures(records: readonly PictureRecord[]): Promise<void> {
    if (!this.ready) return Promise.resolve()
    return this.deps.store.putPictures(records).catch((e: unknown) => {
      this.warnOnce(STORAGE_FULL_WARNING)
      console.warn(`观片台：写入 ${records.length} 张照片的记录失败`, e)
    })
  }

  /** 任何摆位变化后调用；记下快照（items 与 orientation），防抖 300 ms 写 places */
  schedulePlaces(items: readonly LighttableItem[], orientation: TableOrientation): void {
    this.orientation = orientation
    if (!this.ready) return
    const records = toPlaceRecords(items, orientation)
    const reference = this.pending ?? this.lastWritten
    if (reference && samePlaces(records, reference)) return
    this.pending = records
    this.clearTimer()
    this.timer = this.deps.timers.set(() => {
      this.timer = null
      void this.commit()
    }, PLACES_DEBOUNCE_MS)
  }

  /** 有未写入的快照就立刻写（pagehide / visibilitychange 为 hidden 时调用）。调用栈内同步开启 IDB 事务，调用方不能 await */
  flush(): Promise<void> {
    if (this.timer === null) return Promise.resolve()
    this.clearTimer()
    return this.commit()
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.deps.timers.clear(this.timer)
      this.timer = null
    }
  }

  private commit(): Promise<void> {
    const records = this.pending
    this.pending = null
    if (!records || !this.ready) return Promise.resolve()
    this.lastWritten = records
    return this.deps.store.putPlaces(records).catch((e: unknown) => {
      this.warnOnce(STORAGE_FULL_WARNING)
      console.warn(`观片台：写入 ${records.length} 条摆位失败`, e)
    })
  }

  /** 删除照片：清掉待写快照、从存储删除；若给了 next（删除后的 items），立刻以它重新 schedulePlaces */
  deletePictures(ids: readonly string[], next?: readonly LighttableItem[]): Promise<void> {
    this.clearTimer()
    this.pending = null
    this.lastWritten = null
    if (next) this.schedulePlaces(next, this.orientation)
    if (!this.ready) return Promise.resolve()
    return this.deps.store.deletePictures(ids).catch((e: unknown) => {
      console.warn(`观片台：删除 ${ids.length} 张照片的记录失败`, e)
    })
  }

  /**
   * 刷新恢复：读记录 → 解码 → 回调。解码失败的记录直接从 PhotoStore 删掉（自清理，不经过 deletePictures，
   * 免得清掉用户此刻的待写摆位）。只重算缩略图，不重写 pictures。页面负责保证只调用一次。
   */
  async restore(input: RestoreInput): Promise<{ restored: number; failed: number }> {
    this.orientation = input.orientation
    if (!this.ready) return { restored: 0, failed: 0 }
    const { pictures, places } = await this.deps.store.loadAll()
    const items = fromRecords(pictures, places, input.orientation)
    let restored = 0
    let failed = 0
    for (const item of items) {
      let decoded: Awaited<ReturnType<typeof decodeForTexture>>
      try {
        decoded = await decodeForTexture(item.file, input.deps)
      } catch (e) {
        // 环境原因的异常（如画布不可用）：不算照片损坏，不删记录，下次刷新再试
        console.warn(`观片台：恢复照片「${item.name}」时解码出错`, e)
        failed += 1
        continue
      }
      if (!decoded) {
        failed += 1
        await this.deps.store.deletePictures([item.id]).catch((e: unknown) => {
          console.warn(`观片台：清理无法解码的记录「${item.name}」失败`, e)
        })
        continue
      }
      const thumbUrl = await makeThumbUrl(decoded.source, input.deps)
      input.onItem({ ...item, thumbUrl }, decoded.source)
      restored += 1
    }
    return { restored, failed }
  }
}
