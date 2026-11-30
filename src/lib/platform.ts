import { Capacitor } from '@capacitor/core'

/** 是否运行在 Capacitor 原生壳（Android WebView）内；浏览器访问为 false */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

/**
 * 是否触屏为主的移动端（手机/平板）：原生壳恒为移动端，移动端浏览器按
 * `(hover: none) and (pointer: coarse)` 识别（桌面触屏笔记本仍按桌面处理）。
 * 这类设备没有鼠标拖拽导入，批量导出也没有可靠的目录选择，入口文案与导出方式据此收敛。
 */
export function isMobileUi(): boolean {
  if (isNativeApp()) return true
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches
}

/** 是否运行在 iPhone / iPad 的 Safari 或桌面主屏幕 PWA 中（优先使用系统分享面板一键「存储图像」进相册） */
export function isIosWeb(): boolean {
  if (isNativeApp() || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  // iPadOS 桌面模式 UA 显示为 MacIntel，但具备多点触控
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}
