import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.silverhalide.app',
  appName: 'Silverhalide',
  webDir: 'dist',
  android: {
    // 与入口页 theme-color 一致，减少启动时的背景跳变
    backgroundColor: '#141414',
    // Android 15 强制边到边：由 Capacitor 给 WebView 加安全边距，避免内容顶到状态栏下
    adjustMarginsForEdgeToEdge: 'auto',
  },
}

export default config
