import { useState } from 'react'
import { getShell } from '../lib/platform'
import { APP_VERSION } from '../lib/update/appVersion'
import { openReleasePage } from '../lib/update/releasePage'
import { UpdateDialog } from './UpdateDialog'

/**
 * 入口页 header 右侧的版本号按钮。
 * 只在 Windows / macOS 原生壳渲染；浏览器、iPhone PWA、安卓（插件尚未接入）不渲染。
 * macOS 点击直接开系统浏览器打开发布页，不弹检查对话框。
 */
export function UpdateEntry() {
  const shell = getShell()
  const [open, setOpen] = useState(false)

  if (shell !== 'windows' && shell !== 'macos') return null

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
      {open && shell === 'windows' && (
        <UpdateDialog currentVersion={APP_VERSION} onClose={() => setOpen(false)} />
      )}
    </>
  )
}
