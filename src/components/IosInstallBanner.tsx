import { useState } from 'react'
import { isIosWeb } from '../lib/platform'

const DISMISS_KEY = 'silverhalide_ios_pwa_tip_dismissed'

interface StandaloneNavigator extends Navigator {
  standalone?: boolean
}

function shouldShowIosBanner(): boolean {
  if (!isIosWeb() || typeof window === 'undefined') return false
  // 已经从桌面主屏幕全屏打开时不再提示
  if ((window.navigator as StandaloneNavigator).standalone) return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) {
    return false
  }
  try {
    return window.localStorage.getItem(DISMISS_KEY) !== '1'
  } catch {
    return true
  }
}

/** iPhone / iPad Safari 首次打开时的轻量引导条：提示「分享 → 添加到主屏幕」获得离线全屏体验 */
export function IosInstallBanner() {
  const [visible, setVisible] = useState(shouldShowIosBanner)
  if (!visible) return null

  const dismiss = () => {
    setVisible(false)
    try {
      window.localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="ios-pwa-banner" role="region" aria-label="iPhone 安装提示">
      <span className="ios-pwa-banner__text">
        📱 <strong>添加到桌面更方便：</strong>点击 Safari 底部分享图标 <strong>[↑]</strong> → 选择<strong>「添加到主屏幕」</strong>，即可像原生 App 一样全屏离线使用
      </span>
      <button type="button" className="ios-pwa-banner__close" onClick={dismiss} aria-label="关闭提示">
        ×
      </button>
    </div>
  )
}
