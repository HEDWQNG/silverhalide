/**
 * 分享对话框：把观片台当前画布区域（lighttable__canvas，即用户看到的视口）离屏渲染成一张图。
 * 按钮按设备区分：移动端「分享 / 保存图片 / 完成」，电脑端「复制 / 保存图片 / 完成」。
 */

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import type { LighttableController } from '../lib/lighttable/controller'
import {
  copyCanvasAsPng,
  isInAppBrowser,
  makeShareFile,
  saveShareImage,
  shareImage,
  viewShareScale,
} from '../lib/lighttable/share'
import { LoadingOverlay } from './LoadingOverlay'

interface LighttableShareDialogProps {
  controllerRef: MutableRefObject<LighttableController | null>
  onClose: () => void
}

type Phase =
  | { kind: 'working' }
  | { kind: 'ready'; src: string; file: File; scene: HTMLCanvasElement }
  | { kind: 'failed' }

type InertElement = HTMLElement & { inert?: boolean }

/** 等两帧：让关闭菜单 / 拿起回位的 store 提交落地 */
function twoFrames(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve())
    })
  })
}

/** Blob → dataURL（内置浏览器下预览要靠长按保存，object URL 常不被识别） */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取分享图片失败'))
    reader.readAsDataURL(blob)
  })
}

export function LighttableShareDialog({ controllerRef, onClose }: LighttableShareDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const backdropDownRef = useRef(false)
  /** 关闭回调放进 ref：遮罩 / Esc 的副作用只挂一次，不因父组件重渲染反复抢焦点 */
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const inAppBrowser = useMemo(
    () => isInAppBrowser(typeof navigator === 'undefined' ? '' : navigator.userAgent),
    [],
  )
  const touch = useMemo(
    () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    [],
  )
  const [phase, setPhase] = useState<Phase>({ kind: 'working' })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  /** 按钮触发的耗时操作（分享 / 复制 / 保存）期间遮罩上的文案 */
  const [busyLabel, setBusyLabel] = useState('')
  const copiedTimerRef = useRef<number | null>(null)

  /** blob: URL 在卸载时释放；dataURL 不需要 */
  useEffect(() => {
    if (phase.kind !== 'ready' || !phase.src.startsWith('blob:')) return
    const src = phase.src
    return () => URL.revokeObjectURL(src)
  }, [phase])

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = null
      }
    }
  }, [])

  // 生成分享图：等两帧 → 按当前视口取世界矩形 → 离屏渲染 → JPEG
  useEffect(() => {
    let disposed = false
    const run = async (): Promise<void> => {
      await twoFrames()
      if (disposed) return
      const controller = controllerRef.current
      const view = controller?.getView()
      const scale = view ? viewShareScale(view.width, view.height, view.pxPerMm) : 0
      let scene: HTMLCanvasElement | null = null
      try {
        scene = controller && scale > 0 ? controller.renderView(scale) : null
      } catch (e) {
        console.warn('观片台：生成分享图失败', e)
      }
      if (disposed) return
      if (!scene) {
        setPhase({ kind: 'failed' })
        return
      }
      try {
        const file = await makeShareFile(scene)
        if (disposed) return
        const src = inAppBrowser ? await blobToDataUrl(file) : URL.createObjectURL(file)
        if (disposed) {
          if (src.startsWith('blob:')) URL.revokeObjectURL(src)
          return
        }
        setPhase({ kind: 'ready', src, file, scene })
      } catch (e) {
        console.warn('观片台：生成分享图失败', e)
        if (!disposed) setPhase({ kind: 'failed' })
      }
    }
    void run()
    return () => {
      disposed = true
    }
  }, [controllerRef, inAppBrowser])

  // 模态行为：锁滚动、背景 inert、Esc 关闭、焦点陷阱、关闭后归还焦点
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const root = document.getElementById('root') as InertElement | null
    const prevAriaHidden = root?.getAttribute('aria-hidden') ?? null
    if (root) {
      root.inert = true
      root.setAttribute('aria-hidden', 'true')
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()

    const focusables = (): HTMLElement[] =>
      Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      )

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) {
        event.preventDefault()
        dialogRef.current?.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      const inside = active instanceof Node && dialogRef.current?.contains(active) === true
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault()
        first.focus()
      }
    }
    const onFocusIn = (event: FocusEvent): void => {
      if (!(event.target instanceof Node) || dialogRef.current?.contains(event.target) !== true) {
        dialogRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
      document.body.style.overflow = prevOverflow
      if (root) {
        root.inert = false
        if (prevAriaHidden === null) root.removeAttribute('aria-hidden')
        else root.setAttribute('aria-hidden', prevAriaHidden)
      }
      previouslyFocused?.focus({ preventScroll: true })
    }
  }, [])

  const handleShare = async (): Promise<void> => {
    if (phase.kind !== 'ready' || busy) return
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      setMessage('这个浏览器不支持系统分享，请用「保存图片」。')
      return
    }
    setBusy(true)
    setBusyLabel('正在分享…')
    setMessage('')
    try {
      await shareImage(phase.file)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '分享失败')
    } finally {
      setBusy(false)
      setBusyLabel('')
    }
  }

  const handleCopy = async (): Promise<void> => {
    if (phase.kind !== 'ready' || busy) return
    setBusy(true)
    setBusyLabel('正在复制图片…')
    let ok = false
    try {
      ok = await copyCanvasAsPng(phase.scene)
    } catch (e) {
      console.warn('观片台：复制分享图失败', e)
    } finally {
      // 无论成功、失败还是被浏览器拒绝，结束都必须撤掉遮罩并恢复按钮
      setBusy(false)
      setBusyLabel('')
    }
    setMessage(ok ? '已复制' : '复制失败，请改用「保存图片」。')
    if (ok) {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        setMessage('')
      }, 1800)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (phase.kind !== 'ready' || busy) return
    setBusy(true)
    setBusyLabel('正在保存图片…')
    setMessage('')
    try {
      await saveShareImage(phase.file)
    } catch (e) {
      console.warn('观片台：保存分享图失败', e)
      setMessage(touch ? '保存失败，请改用「分享」。' : '保存失败，请改用「复制」。')
    } finally {
      setBusy(false)
      setBusyLabel('')
    }
  }

  return createPortal(
    <div
      className="lt-share-scrim"
      onPointerDown={(event) => {
        backdropDownRef.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        const clickedBackdrop = backdropDownRef.current && event.target === event.currentTarget
        backdropDownRef.current = false
        if (clickedBackdrop) onCloseRef.current()
      }}
    >
      <div
        ref={dialogRef}
        className="lt-share"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-share-title"
        tabIndex={-1}
      >
        <h2 id="lt-share-title" className="lt-share__title">
          分享观片台
        </h2>
        <div className="lt-share__preview">
          {phase.kind === 'working' && <LoadingOverlay label="正在生成图片…" />}
          {phase.kind === 'failed' && <p className="lt-share__status">这个浏览器无法生成图片。</p>}
          {phase.kind === 'ready' && (
            <img className="lt-share__image" src={phase.src} alt="观片台当前画面" />
          )}
        </div>
        {message !== '' && (
          <p className="lt-share__message" role="status">
            {message}
          </p>
        )}
        {phase.kind === 'ready' && inAppBrowser && (
          <p className="lt-share__message">长按图片即可保存。</p>
        )}
        <div className="lt-share__actions">
          {phase.kind === 'ready' &&
            (touch ? (
              <button type="button" className="btn btn--small" onClick={() => void handleShare()} disabled={busy}>
                分享
              </button>
            ) : (
              <button type="button" className="btn btn--small" onClick={() => void handleCopy()} disabled={busy}>
                复制
              </button>
            ))}
          {phase.kind === 'ready' && (
            <button type="button" className="btn btn--small" onClick={() => void handleSave()} disabled={busy}>
              保存图片
            </button>
          )}
          <button type="button" className="btn btn--small btn--primary" onClick={() => onCloseRef.current()}>
            完成
          </button>
        </div>
        {/* 分享 / 复制 / 保存：对话框内盖加载遮罩（按钮原本就按 busy 禁用，结束无论成败都撤） */}
        {busy && busyLabel && <LoadingOverlay label={busyLabel} />}
      </div>
    </div>,
    document.body,
  )
}
