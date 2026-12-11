import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { ReactNode } from 'react'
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
} from '../lib/update/flow'
import { formatSizeMb } from '../lib/update/release'
import { openReleasePage } from '../lib/update/releasePage'
import {
  sendCancelToHost,
  sendUpdateToHost,
  subscribeHostEvents,
} from '../lib/update/windowsBridge'

interface UpdateDialogProps {
  /** 当前应用版本（构建期注入） */
  currentVersion: string
  onClose: () => void
}

/**
 * Windows 应用内更新对话框。
 * 只复用 ConfirmDialog 的样式类，不套用组件（它强制带「以后不再提示」勾选）。
 * 状态：检查中 / 已是最新 / 有新版 / 下载中 / 安装中 / 失败。
 */
export function UpdateDialog({ currentVersion, onClose }: UpdateDialogProps) {
  const [state, dispatch] = useReducer(updateFlowReducer, currentVersion, createUpdateFlow)
  const mountedRef = useRef(true)
  // StrictMode 下 effect 会执行两次，用 ref 保证一次打开只检查一次
  const startedRef = useRef(false)

  const check = useCallback(async () => {
    dispatch({ type: 'check' })
    try {
      const release = await fetchLatestRelease()
      if (!mountedRef.current) return
      const result = evaluateRelease(release, currentVersion, '.exe')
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
  }, [currentVersion])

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

  // 监听宿主回推的进度 / 安装中 / 失败
  useEffect(() => {
    const unsubscribe = subscribeHostEvents((event) => {
      if (event.type === 'progress') {
        dispatch({ type: 'progress', percent: event.percent, now: Date.now() })
      } else if (event.type === 'installing') {
        dispatch({ type: 'installing' })
      } else {
        dispatch({ type: 'fail', kind: event.kind, message: event.message })
      }
    })
    return () => {
      unsubscribe?.()
    }
  }, [])

  // 下载连续 30 秒没有新进度判失败：每次收到进度都会重置计时
  useEffect(() => {
    if (state.phase !== 'downloading' || state.lastActivityAt === null) return
    const elapsed = Date.now() - state.lastActivityAt
    const remaining = Math.max(0, DEFAULT_DOWNLOAD_STALL_MS - elapsed)
    const timer = window.setTimeout(() => {
      if (isDownloadStalled(state.lastActivityAt, Date.now())) {
        // 界面已判失败，必须同时叫停宿主下载；否则网络恢复后宿主仍会装完并重启应用。
        sendCancelToHost()
        dispatch({
          type: 'fail',
          kind: 'network',
          message: '下载超过 30 秒没有进度，请检查网络后重试。',
        })
      }
    }, remaining)
    return () => window.clearTimeout(timer)
  }, [state.phase, state.lastActivityAt])

  // 安装中兜底超时：宿主正常会在 1 秒内退出；若没退出，别把用户困在不可关闭的对话框里
  useEffect(() => {
    if (state.phase !== 'installing') return
    const timer = window.setTimeout(() => {
      dispatch({
        type: 'fail',
        kind: 'installer',
        message: '安装程序没有按时重启应用，请稍后手动重启；若仍未更新，请打开发布页。',
      })
    }, DEFAULT_INSTALLING_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [state.phase])

  const closeable = canCloseUpdate(state)
  const requestClose = () => {
    if (closeable) onClose()
  }

  // 下载中 / 安装中不接受 Esc 关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && closeable) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeable, onClose])

  const startDownload = () => {
    const asset = state.asset
    if (!asset) return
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

  // 下载失败重发下载；检查失败重新检查
  const retry = () => {
    if (state.asset) startDownload()
    else void check()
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
        <p className="confirm-dialog__message">更新会重启应用，未导出的编辑内容会丢失。</p>
        <div className="confirm-dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn" onClick={openReleasePage}>
            打开发布页
          </button>
          <button type="button" className="btn btn--primary" onClick={startDownload}>
            立即更新
          </button>
        </div>
      </>
    )
  } else if (state.phase === 'downloading') {
    content = (
      <>
        <p className="confirm-dialog__message">正在下载更新… {Math.round(state.percent)}%</p>
        <p className="confirm-dialog__message">
          请勿关闭应用，下载完成并校验通过后会自动安装并重启。
        </p>
      </>
    )
  } else if (state.phase === 'installing') {
    content = <p className="confirm-dialog__message">正在安装更新，应用即将重启…</p>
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
            onClick={openReleasePage}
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
