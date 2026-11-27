import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

/** 原生壳内的导出暂存目录（应用私有缓存，分享面板里由用户选择落到相册/文件） */
const EXPORT_DIR = 'exports'
/** 暂存文件保留时长：导出后分享面板可能还没读完，过一天再清 */
const RETAIN_MS = 24 * 60 * 60 * 1000

/** Blob → base64（Filesystem.writeFile 的 data 只接受 base64 字符串） */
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

/** 清理一天前的暂存件，避免批量 ZIP 长期占缓存；失败不影响导出 */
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

/**
 * 原生壳导出：WebView 没有下载管理器，blob 的 saveAs 不会落盘。
 * 先写入应用缓存，再拉起系统分享面板（保存到相册 / 文件 / 其他应用）。
 */
export async function shareBlob(blob: Blob, name: string): Promise<void> {
  const data = await blobToBase64(blob)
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
