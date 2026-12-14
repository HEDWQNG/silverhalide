import { useState } from 'react'
import { getShell } from '../lib/platform'
import { hasAndroidUpdater } from '../lib/update/androidBridge'
import { APP_VERSION } from '../lib/update/appVersion'
import { openReleasePage } from '../lib/update/releasePage'
import { UpdateDialog } from './UpdateDialog'

/**
 * 入口页 header 右侧的版本号按钮。
 * 只在 Windows / macOS / 安卓原生壳渲染；浏览器与 iPhone PWA 不渲染。
 * 安卓要求更新插件已注册（老安装包没有插件，不显示半截功能）。
 * macOS 点击直接开系统浏览器打开发布页，不弹检查对话框。
 */
export function UpdateEntry() {
  const shell = getShell()
  const [open, setOpen] = useState(false)

  const android = shell === 'android' && hasAndroidUpdater()
  if (shell !== 'windows' && shell !== 'macos' && !android) return null

  const handleClick = () => {
    if (shell === 'macos') {
      openReleasePage()
      return
    }
    setOpen(true)
  }

  return (
    <>
      <button type="button" className="btn btn--small" title="检查更新" onClick={handleClick}>
        v{APP_VERSION}
      </button>
      {open && (shell === 'windows' || android) && (
        <UpdateDialog
          currentVersion={APP_VERSION}
          platform={shell === 'android' ? 'android' : 'windows'}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
