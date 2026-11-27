import { saveAs } from 'file-saver'
import { isNativeApp } from './platform'

/**
 * 导出产物的落盘入口，按运行环境分流：
 * - 浏览器：file-saver 触发下载
 * - Android 原生壳：WebView 不支持 blob 下载，写入缓存后拉起系统分享面板
 */
export async function saveOutput(blob: Blob, name: string): Promise<void> {
  if (!isNativeApp()) {
    saveAs(blob, name)
    return
  }
  // 原生插件只在该分支加载，浏览器与单测环境不引入
  const { shareBlob } = await import('./nativeSave')
  await shareBlob(blob, name)
}
