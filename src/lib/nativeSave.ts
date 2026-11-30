import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { SaveTarget } from './save'

/** 原生壳内的导出暂存目录（应用私有缓存，仅分享面板回退路径使用） */
const EXPORT_DIR = 'exports'
/** 暂存文件保留时长：分享面板可能还没读完，过一天再清 */
const RETAIN_MS = 24 * 60 * 60 * 1000

/**
 * 自定义原生插件（android/app/src/main/java/com/silverhalide/app/GallerySaverPlugin.java）。
 * 通过 MediaStore 把图片直接写入系统相册 Pictures/Silverhalide，不弹分享面板。
 */
interface GallerySaverPlugin {
  saveImage(options: { data: string; name: string; mime: string }): Promise<{ saved: boolean }>
}

const GallerySaver = registerPlugin<GallerySaverPlugin>('GallerySaver')

/** Blob → base64（Filesystem.writeFile 的 data 与原生插件的 data 都只接受 base64 字符串） */
async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取导出数据失败'))
    reader.readAsDataURL(blob)
  })
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('导出数据编码失败')
  return dataUrl.slice(comma + 1)
}

/** 清理一天前的暂存件，避免分享回退长期占缓存；失败不影响导出 */
async function pruneOldExports(keepName: string): Promise<void> {
  try {
    const { files } = await Filesystem.readdir({ path: EXPORT_DIR, directory: Directory.Cache })
    const cutoff = Date.now() - RETAIN_MS
    for (const f of files) {
      // 本次导出的文件绝不动（分享面板可能正持有它）
      if (f.type !== 'file' || f.name === keepName) continue
      // mtime 单位取决于原生库：秒级时间戳换算成毫秒后再比，缺失/非法值时不动
      const raw = f.mtime ?? 0
      const mtime = raw > 0 && raw < 1e12 ? raw * 1000 : raw
      if (!mtime || mtime > cutoff) continue
      await Filesystem.deleteFile({ path: `${EXPORT_DIR}/${f.name}`, directory: Directory.Cache })
    }
  } catch {
    // 目录尚未创建等情况：忽略
  }
}

/** 写入应用缓存后拉起系统分享面板（保存到相册 / 文件 / 其他应用）；用户取消不算失败 */
async function shareBlob(data: string, name: string): Promise<void> {
  const path = `${EXPORT_DIR}/${name}`
  await Filesystem.writeFile({ path, data, directory: Directory.Cache, recursive: true })
  void pruneOldExports(name)
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache })
  try {
    await Share.share({ title: name, files: [uri], dialogTitle: '保存或分享' })
  } catch (e) {
    // 用户在分享面板点取消：不算导出失败
    if (e instanceof Error && /cancel/i.test(e.message)) return
    throw e
  }
}

/**
 * 原生壳导出：WebView 没有下载管理器，blob 的 saveAs 不会落盘。
 * 图片优先交给原生插件直接写进系统相册；
 * 相册不可用（旧安装包没有插件 / 权限被拒 / 写入失败）时退回系统分享面板。
 */
export async function saveNative(blob: Blob, name: string): Promise<SaveTarget> {
  const data = await blobToBase64(blob)
  if (blob.type.startsWith('image/')) {
    try {
      if (!Capacitor.isPluginAvailable('GallerySaver')) throw new Error('当前安装包不支持保存到相册')
      await GallerySaver.saveImage({ data, name, mime: blob.type })
      return 'gallery'
    } catch (e) {
      // 保存相册失败时退回分享面板，保证用户仍能导出
      console.warn('保存到相册失败，改用系统分享面板', e)
    }
  }
  await shareBlob(data, name)
  return 'share'
}
