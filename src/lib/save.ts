import { saveAs } from 'file-saver'
import { isIosWeb, isNativeApp } from './platform'

/** 导出产物的最终去向：浏览器下载 / 系统相册 / 系统分享面板 */
export type SaveTarget = 'download' | 'gallery' | 'share'

/** 导出完成后给用户看的去向提示（宫格拼图 / 长拼图 / 胶片条共用） */
export function saveTargetMessage(target: SaveTarget, name: string): string {
  if (target === 'gallery') return `已保存到相册：${name}`
  if (target === 'share') return `已拉起系统分享/保存面板：${name}`
  return `已导出：${name}`
}

/** macOS 原生 WKWebView 宿主注入的桥接对象（用于直接写入下载目录或拉起原生保存面板） */
interface MacHostWindow extends Window {
  webkit?: {
    messageHandlers?: {
      silverhalideSave?: {
        postMessage: (payload: { name: string; mime: string; base64: string }) => void
      }
    }
  }
}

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

function getMacBridge() {
  if (typeof window === 'undefined') return undefined
  return (window as MacHostWindow).webkit?.messageHandlers?.silverhalideSave
}

/**
 * 导出产物的落盘入口，按运行环境分流：
 * - macOS 原生 WKWebView 壳：经原生桥接直接落盘到系统「下载」目录
 * - iPhone / iPad Safari & PWA：若支持 Web Share API 文件分享则拉起系统面板（一键「存储图像」进系统相册）
 * - 常规桌面浏览器：file-saver 触发下载
 * - Android 原生壳：经 MediaStore 插件直接写入系统相册
 */
export async function saveOutput(blob: Blob, name: string): Promise<SaveTarget> {
  const macBridge = getMacBridge()
  if (macBridge) {
    const base64 = await blobToBase64(blob)
    macBridge.postMessage({ name, mime: blob.type || 'application/octet-stream', base64 })
    return 'download'
  }

  if (!isNativeApp()) {
    if (isIosWeb() && blob.type.startsWith('image/') && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
      try {
        const file = new File([blob], name, { type: blob.type })
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: name })
          return 'share'
        }
      } catch (e) {
        // 用户主动取消分享面板不算异常，直接结束避免额外触发下载
        if (e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message))) {
          return 'share'
        }
      }
    }
    saveAs(blob, name)
    return 'download'
  }
  // 原生插件只在该分支加载，浏览器与单测环境不引入
  const { saveNative } = await import('./nativeSave')
  return saveNative(blob, name)
}

/** iOS Web 批量图片一次性唤起系统分享面板（一键「存储 N 张图像」，避免循环调用丢失手势上下文） */
export async function tryShareBatchOnIosWeb(items: ReadonlyArray<{ blob: Blob; name: string }>): Promise<boolean> {
  if (!isIosWeb() || items.length === 0 || typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false
  }
  try {
    const files = items.map((it) => new File([it.blob], it.name, { type: it.blob.type }))
    if (!navigator.canShare({ files })) return false
    await navigator.share({ files, title: `Silverhalide (${files.length})` })
    return true
  } catch (e) {
    if (e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message))) {
      return true
    }
    return false
  }
}
