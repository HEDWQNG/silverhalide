import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
import {
  cancelUpdate as cancelAndroidUpdate,
  downloadUpdate as downloadAndroidUpdate,
  installUpdate as installAndroidUpdate,
  openExternal as openAndroidExternal,
  subscribeProgress as subscribeAndroidProgress,
} from '../lib/update/androidBridge'
import { evaluateRelease } from '../lib/update/check'
import { fetchLatestRelease } from '../lib/update/fetchRelease'
import {
  canCloseUpdate,
  createUpdateFlow,
  DEFAULT_DOWNLOAD_STALL_MS,
  DEFAULT_INSTALLING_TIMEOUT_MS,
  isDownloadStalled,
  isRetryableError,
  updateFlowReducer,
  type UpdateAsset,
  type UpdatePlatform,
} from '../lib/update/flow'
import { formatSizeMb } from '../lib/update/release'
import { openReleasePage, RELEASE_PAGE_URL } from '../lib/update/releasePage'
import {
  sendCancelToHost,
  sendUpdateToHost,
  subscribeHostEvents,
} from '../lib/update/windowsBridge'

/** 各端的文案差异：其余文案两端共用 */
const TEXTS = {
  windows: {
    availableHint: '更新会重启应用，未导出的编辑内容会丢失。',
    updateButton: '立即更新',
    downloadingHint: '请勿关闭应用，下载完成并校验通过后会自动安装并重启。',
    installing: '正在安装更新，应用即将重启…',
  },
  android: {
    availableHint: '首次更新需要在系统设置中允许「安装未知应用」。',
    updateButton: '下载并安装',
    downloadingHint: '请勿关闭应用，下载完成后会打开系统安装器。',
    installing: '下载完成，正在准备安装…',
  },
} as const

/** 安卓：系统安装器已拉起后的提示（只有安卓会进入这个状态） */
const ANDROID_AWAITING_INSTALL =
  '已打开系统安装器，请点击「安装」完成更新，安装完成后点击「打开」进入新版本；如果取消了安装，可点「重新安装」再试一次。'

interface UpdateDialogProps {
  /** 当前应用版本（构建期注入） */
  currentVersion: string
  /** 所在的原生壳：决定资产扩展名、宿主通道与安装阶段的文案 */
  platform: UpdatePlatform
  onClose: () => void
}

/**
 * 应用内更新对话框（Windows / 安卓）。
 * 只复用 ConfirmDialog 的样式类，不套用组件（它强制带「以后不再提示」勾选）。
 * 状态：检查中 / 已是最新 / 有新版 / 下载中 / 安装中 / 等待系统安装（安卓）/ 失败。
 */
export function UpdateDialog({ currentVersion, platform, onClose }: UpdateDialogProps) {
  const [state, dispatch] = useReducer(updateFlowReducer, { currentVersion, platform }, (init) =>
    createUpdateFlow(init.currentVersion, init.platform),
  )
  const mountedRef = useRef(true)
  // StrictMode 下 effect 会执行两次，用 ref 保证一次打开只检查一次
  const startedRef = useRef(false)
  // 安卓的下载 / 安装是异步调用：每次发起递增，超时或关闭后迟到的结果一律忽略
  const attemptRef = useRef(0)
  const texts = TEXTS[platform]

  const check = useCallback(async () => {
    dispatch({ type: 'check' })
    try {
      const release = await fetchLatestRelease()
      if (!mountedRef.current) return
      const extension = platform === 'android' ? '.apk' : '.exe'
      const result = evaluateRelease(release, currentVersion, extension)
      if (result.kind === 'latest') {
        dispatch({ type: 'latest', latestVersion: result.latestVersion })
      } else if (result.kind === 'available') {
        dispatch({
          type: 'available',
          latestVersion: result.latestVersion,
          asset: result.asset,
          sizeBytes: result.sizeBytes,
        })
      } else {
        dispatch({ type: 'fail', kind: 'manual', message: result.message })
      }
    } catch (error) {
      if (!mountedRef.current) return
      dispatch({
        type: 'fail',
        kind: 'network',
        message: error instanceof Error ? error.message : '检查更新失败，请稍后重试。',
      })
    }
  }, [currentVersion, platform])

  // 打开即检查一次（只在点击时检查，不做启动静默检查）
  useEffect(() => {
    mountedRef.current = true
    if (!startedRef.current) {
      startedRef.current = true
      void check()
    }
    return () => {
      mountedRef.current = false
    }
  }, [check])

  // 监听宿主回推的进度 / 安装中 / 失败（Windows 走 WebView2 消息，安卓走插件事件）
  useEffect(() => {
    const unsubscribe =
      platform === 'windows'
        ? subscribeHostEvents((event) => {
            if (event.type === 'progress') {
              dispatch({ type: 'progress', percent: event.percent, now: Date.now() })
            } else if (event.type === 'installing') {
              dispatch({ type: 'installing' })
            } else {
              dispatch({ type: 'fail', kind: event.kind, message: event.message })
            }
          })
        : subscribeAndroidProgress((percent) => {
            dispatch({ type: 'progress', percent, now: Date.now() })
          })
    return () => {
      unsubscribe?.()
    }
  }, [platform])

  // 下载连续 30 秒没有新进度判失败：每次收到进度都会重置计时
  useEffect(() => {
    if (state.phase !== 'downloading' || state.lastActivityAt === null) return
    const elapsed = Date.now() - state.lastActivityAt
    const remaining = Math.max(0, DEFAULT_DOWNLOAD_STALL_MS - elapsed)
    const timer = window.setTimeout(() => {
      if (isDownloadStalled(state.lastActivityAt, Date.now())) {
        // 界面已判失败，必须同时叫停原生下载；否则网络恢复后原生仍会装完并拉起安装器。
        attemptRef.current += 1
        if (platform === 'windows') sendCancelToHost()
        else void cancelAndroidUpdate()
        dispatch({
          type: 'fail',
          kind: 'network',
          message: '下载超过 30 秒没有进度，请检查网络后重试。',
        })
      }
    }, remaining)
    return () => window.clearTimeout(timer)
  }, [platform, state.phase, state.lastActivityAt])

  // Windows 安装中兜底超时：宿主正常会在 1 秒内退出；若没退出，别把用户困在不可关闭的对话框里。
  // 安卓的安装准备可以关闭（可能正在跳系统设置授权），不需要超时。
  useEffect(() => {
    if (platform !== 'windows' || state.phase !== 'installing') return
    const timer = window.setTimeout(() => {
      dispatch({
        type: 'fail',
        kind: 'installer',
        message: '安装程序没有按时重启应用，请稍后手动重启；若仍未更新，请打开发布页。',
      })
    }, DEFAULT_INSTALLING_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [platform, state.phase])

  const closeable = canCloseUpdate(state)
  const requestClose = useCallback(() => {
    if (!closeable) return
    // 安卓安装准备中关闭：叫停原生，避免对话框关了之后才跳系统安装器
    if (platform === 'android' && state.phase === 'installing') {
      attemptRef.current += 1
      void cancelAndroidUpdate()
    }
    onClose()
  }, [closeable, onClose, platform, state.phase])

  // 下载中 / Windows 安装中不接受 Esc 关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeable) {
        event.preventDefault()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeable, requestClose])

  /** 安卓：下载（可选）→ 交给系统安装器；每一步的结果都可能因超时或关闭而作废 */
  const runAndroidUpdate = async (asset: UpdateAsset, withDownload: boolean) => {
    attemptRef.current += 1
    const attempt = attemptRef.current
    const isCurrent = () => mountedRef.current && attemptRef.current === attempt
    if (withDownload) {
      dispatch({ type: 'download', now: Date.now() })
      const downloaded = await downloadAndroidUpdate(asset)
      if (!isCurrent()) return
      if (!downloaded.ok) {
        dispatch({ type: 'fail', kind: downloaded.kind, message: downloaded.message })
        return
      }
    }
    dispatch({ type: 'install' })
    const installed = await installAndroidUpdate()
    if (!isCurrent()) return
    if (!installed.ok) {
      dispatch({ type: 'fail', kind: installed.kind, message: installed.message })
      return
    }
    dispatch({ type: 'awaitingInstall' })
  }

  const startDownload = () => {
    const asset = state.asset
    if (!asset) return
    if (platform === 'android') {
      void runAndroidUpdate(asset, true)
      return
    }
    dispatch({ type: 'download', now: Date.now() })
    const sent = sendUpdateToHost({
      type: 'update',
      url: asset.url,
      sha256: asset.sha256,
      fileName: asset.fileName,
    })
    if (!sent) {
      dispatch({
        type: 'fail',
        kind: 'network',
        message: '无法连接更新服务，请检查网络后重试。',
      })
    }
  }

  // 下载失败重发下载；安卓权限类失败时包已就绪，直接再交给系统；检查失败重新检查
  const retry = () => {
    const asset = state.asset
    if (asset && state.downloaded && platform === 'android') {
      void runAndroidUpdate(asset, false)
      return
    }
    if (asset) {
      startDownload()
      return
    }
    void check()
  }

  // 安卓 WebView 里的外链会留在应用内，必须让插件用系统浏览器打开
  const handleOpenReleasePage = () => {
    if (platform === 'android') {
      void openAndroidExternal(RELEASE_PAGE_URL).then((opened) => {
        if (!opened) openReleasePage()
      })
      return
    }
    openReleasePage()
  }

  const sizeLabel = state.sizeBytes !== null ? formatSizeMb(state.sizeBytes) : ''
  const latestVersion = state.latestVersion ?? ''

  let content: ReactNode
  if (state.phase === 'idle' || state.phase === 'checking') {
    content = (
      <>
        <p className="confirm-dialog__message">正在检查更新…</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </>
    )
  } else if (state.phase === 'latest') {
    content = (
      <>
        <p className="confirm-dialog__message">已是最新版本 v{currentVersion}</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </>
    )
  } else if (state.phase === 'available') {
    content = (
      <>
        <p className="confirm-dialog__message">
          发现新版本 v{latestVersion}
          {sizeLabel ? `（约 ${sizeLabel}）` : ''}
        </p>
        <p className="confirm-dialog__message">{texts.availableHint}</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn" onClick={handleOpenReleasePage}>
            打开发布页
          </button>
          <button type="button" className="btn btn--primary" onClick={startDownload}>
            {texts.updateButton}
          </button>
        </div>
      </>
    )
  } else if (state.phase === 'downloading') {
    content = (
      <>
        <p className="confirm-dialog__message">正在下载更新… {Math.round(state.percent)}%</p>
        <p className="confirm-dialog__message">{texts.downloadingHint}</p>
      </>
    )
  } else if (state.phase === 'installing') {
    content = <p className="confirm-dialog__message">{texts.installing}</p>
  } else if (state.phase === 'awaitingInstall') {
    content = (
      <>
        <p className="confirm-dialog__message">{ANDROID_AWAITING_INSTALL}</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
          {/* 用户在系统安装器里点了取消：包还在原生侧，不用重新下载 */}
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              if (state.asset) void runAndroidUpdate(state.asset, false)
            }}
          >
            重新安装
          </button>
        </div>
      </>
    )
  } else {
    const retryable = state.error !== null && isRetryableError(state.error.kind)
    content = (
      <>
        <p className="confirm-dialog__message">
          {state.error?.message ?? '更新失败，请稍后重试。'}
        </p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className={retryable ? 'btn' : 'btn btn--primary'}
            onClick={handleOpenReleasePage}
          >
            打开发布页
          </button>
          {retryable && (
            <button type="button" className="btn btn--primary" onClick={retry}>
              重试
            </button>
          )}
        </div>
      </>
    )
  }

  return (
    <div className="confirm-overlay" onClick={requestClose}>
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="检查更新"
        onClick={(event) => event.stopPropagation()}
      >
        {content}
      </div>
    </div>
  )
}
