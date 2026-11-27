import { Capacitor } from '@capacitor/core'

/** 是否运行在 Capacitor 原生壳（Android WebView）内；浏览器访问为 false */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}
