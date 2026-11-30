import { saveAs } from 'file-saver'
import { isNativeApp } from './platform'

/** 导出产物的最终去向：浏览器下载 / 系统相册 / 系统分享面板 */
export type SaveTarget = 'download' | 'gallery' | 'share'

/**
 * 导出产物的落盘入口，按运行环境分流：
 * - 浏览器：file-saver 触发下载
 * - Android 原生壳：图片经自定义原生插件直接写入系统相册（MediaStore），不再弹分享面板；
 *   插件不可用（旧安装包）或写入失败时退回系统分享面板；ZIP 等非图片产物只能走分享面板
 */
export async function saveOutput(blob: Blob, name: string): Promise<SaveTarget> {
  if (!isNativeApp()) {
    saveAs(blob, name)
    return 'download'
  }
  // 原生插件只在该分支加载，浏览器与单测环境不引入
  const { saveNative } = await import('./nativeSave')
  return saveNative(blob, name)
}
