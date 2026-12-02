/** 观片台持久化记录映射：照片项 ↔ IndexedDB 的 pictures / places 两张表（纯函数；只依赖 store 的类型） */

import type { LighttableItem } from '../../store/lighttable'
import { FILM_FORMATS, frameOf, type FormatId, type KindFilter } from './formats'
import { clampToTable, remapPosition, type TableOrientation } from './geometry'

/** pictures 表：照片本体与解码信息 */
export interface PictureRecord {
  id: string
  blob: Blob
  /** 原文件名（恢复时据此重建 File） */
  file: string
  name: string
  px: [number, number]
  border: boolean
  added: number
}

/** places 表：摆放状态 */
export interface PlaceRecord {
  id: string
  format: FormatId | null
  kinds: KindFilter | null
  free: boolean
  scale: number
  on: boolean
  x: number
  y: number
  rot: number
  /** 台上层序；托盘项为 −1 */
  z: number
  /** 保存时台面是否竖向 */
  portrait: boolean
}

export function toPictureRecord(item: LighttableItem, added: number): PictureRecord {
  const file = item.file instanceof File ? item.file.name : `${item.name}.jpg`
  return {
    id: item.id,
    blob: item.file,
    file,
    name: item.name,
    px: [item.pxWidth, item.pxHeight],
    border: item.border,
    added,
  }
}

/** z = 该项在「台上照片」里的序号；托盘项 z = −1 */
export function toPlaceRecords(items: readonly LighttableItem[], orientation: TableOrientation): PlaceRecord[] {
  let z = 0
  return items.map((item) => ({
    id: item.id,
    format: item.format,
    kinds: item.kinds,
    free: item.free,
    scale: item.scale,
    on: item.onTable,
    x: item.x,
    y: item.y,
    rot: item.rotation,
    z: item.onTable ? z++ : -1,
    portrait: orientation === 'portrait',
  }))
}

/** 台上照片的毫米半尺寸：与在线钳制同用 frameOf（外框 × scale 的一半） */
function halfOf(item: LighttableItem): { x: number; y: number } {
  const frame = frameOf(item)
  return { x: frame.width / 2, y: frame.height / 2 }
}

interface Entry {
  pic: PictureRecord
  rec: PlaceRecord | null
}

const KNOWN_FORMAT_IDS = new Set<string>(FILM_FORMATS.map((format) => format.id))

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * 记录字段是否完好：缺 blob、尺寸非法、id 不是字符串的记录在恢复时**跳过**，
 * 而不是让整次恢复失败（IndexedDB 里的旧版本 / 损坏数据不应连累其它照片）。
 */
function isValidPicture(pic: PictureRecord | null | undefined): pic is PictureRecord {
  if (!pic || typeof pic.id !== 'string' || !pic.id) return false
  if (typeof pic.blob !== 'object' || pic.blob === null) return false
  if (!Array.isArray(pic.px) || pic.px.length < 2) return false
  const [width, height] = pic.px
  return isFiniteNumber(width) && isFiniteNumber(height) && width > 0 && height > 0
}

/** 摆位记录的字段兜底：未知画幅 / 非法片边按自动处理，非有限数值回到默认值 */
function sanitizePlace(rec: PlaceRecord | null): PlaceRecord | null {
  if (!rec) return null
  const kinds =
    Array.isArray(rec.kinds) && rec.kinds.every((kind) => kind === 'strip' || kind === 'filed' || kind === 'plain')
      ? rec.kinds
      : null
  return {
    ...rec,
    format: rec.format !== null && KNOWN_FORMAT_IDS.has(rec.format) ? rec.format : null,
    kinds,
    free: Boolean(rec.free),
    scale: isFiniteNumber(rec.scale) && rec.scale > 0 ? rec.scale : 1,
    on: Boolean(rec.on),
    x: isFiniteNumber(rec.x) ? rec.x : 0,
    y: isFiniteNumber(rec.y) ? rec.y : 0,
    rot: isFiniteNumber(rec.rot) ? rec.rot : 0,
    z: isFiniteNumber(rec.z) ? rec.z : -1,
  }
}

/** id 的数字后缀（lt-12 → 12）；没有数字后缀返回 null */
function idSequence(id: string): number | null {
  const match = /(\d+)$/.exec(id)
  return match ? Number(match[1]) : null
}

/**
 * 托盘顺序：added 升序；同一批导入的 added 相同，按 id 的数字后缀升序
 * （否则 IndexedDB 按字符串主键返回，lt-10 会排在 lt-2 前面）。
 */
function compareTray(a: Entry, b: Entry): number {
  if (a.pic.added !== b.pic.added) return a.pic.added - b.pic.added
  const seqA = idSequence(a.pic.id)
  const seqB = idSequence(b.pic.id)
  if (seqA !== null && seqB !== null && seqA !== seqB) return seqA - seqB
  return a.pic.id < b.pic.id ? -1 : a.pic.id > b.pic.id ? 1 : 0
}

/** 记录是否算「在台上」：on 为 true 且有画幅或是自由照片（参考站 §9.3）；其余情况留在托盘 */
function isOnTable(rec: PlaceRecord | null): boolean {
  return rec !== null && rec.on && (rec.format !== null || rec.free)
}

function toItem(entry: Entry, orientation: TableOrientation): LighttableItem {
  const { pic, rec } = entry
  const onTable = isOnTable(rec)
  // 托盘项不保留坐标（参考站：托盘项恢复为 (0, 0)），上台时由 placeItem 重新选落点
  const item: LighttableItem = {
    id: pic.id,
    name: pic.name,
    file: pic.blob,
    thumbUrl: '',
    pxWidth: pic.px[0],
    pxHeight: pic.px[1],
    border: pic.border,
    format: rec ? rec.format : null,
    kinds: rec ? rec.kinds : null,
    free: rec ? rec.free : false,
    scale: rec ? rec.scale : 1,
    rotation: rec ? rec.rot : 0,
    onTable,
    x: onTable && rec ? rec.x : 0,
    y: onTable && rec ? rec.y : 0,
  }
  if (!item.onTable) return item
  // 当时与现在的台面方向不同时先按比例映射坐标，再钳进发光面
  const from: TableOrientation = rec && rec.portrait ? 'portrait' : 'landscape'
  const p = from === orientation ? { x: item.x, y: item.y } : remapPosition({ x: item.x, y: item.y }, from, orientation)
  const center = clampToTable(p, halfOf(item), orientation)
  return { ...item, x: center.x, y: center.y }
}

/**
 * 恢复：记录 → 照片项。按 id 合并两张表；仅存在于 places 的丢弃，仅存在于 pictures 的按托盘项恢复；
 * 台上的按 z 升序排在前，托盘项按 added 升序排在其后。thumbUrl 留空由调用方补。
 */
export function fromRecords(
  pictures: readonly PictureRecord[],
  places: readonly PlaceRecord[],
  orientation: TableOrientation,
): LighttableItem[] {
  const placesById = new Map<string, PlaceRecord>()
  for (const rec of places) if (rec && typeof rec.id === 'string') placesById.set(rec.id, rec)
  const entries: Entry[] = pictures
    .filter(isValidPicture)
    .map((pic) => ({ pic, rec: sanitizePlace(placesById.get(pic.id) ?? null) }))
  const onTable = entries
    .filter((e): e is Entry & { rec: PlaceRecord } => e.rec !== null && isOnTable(e.rec))
    .sort((a, b) => (a.rec.z !== b.rec.z ? a.rec.z - b.rec.z : compareTray(a, b)))
  const inTray = entries.filter((e) => !isOnTable(e.rec)).sort(compareTray)
  return [...onTable, ...inTray].map((e) => toItem(e, orientation))
}
