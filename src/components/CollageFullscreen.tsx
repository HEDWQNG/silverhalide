import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CollageStage, type CollageStageProps } from './CollageStage'

type InertElement = HTMLElement & { inert?: boolean }

interface CollageFullscreenProps extends Omit<CollageStageProps, 'fullscreen'> {
  onClose: () => void
}

/**
 * 拼图全屏编辑：遮罩层里只保留 CollageStage 的画布区域，铺满视口，
 * 右上角 × / Esc 关闭。拖拽换位、平移缩放等手势与内联预览完全一致。
 */
export function CollageFullscreen({ onClose, ...stageProps }: CollageFullscreenProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  // 用 ref 保存回调：编辑过程中每次手势都会触发重渲染，避免 onClose 变化导致 effect 反复重建
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    // 遮罩是 body 下的独立 portal：把应用根节点设为 inert，阻止 Tab/读屏进入被遮挡的背景
    const root = document.getElementById('root') as InertElement | null
    const prevAriaHidden = root?.getAttribute('aria-hidden') ?? null
    if (root) {
      root.inert = true
      root.setAttribute('aria-hidden', 'true')
    }
    // 打开期间锁定页面滚动
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
      if (root) {
        root.inert = false
        if (prevAriaHidden === null) root.removeAttribute('aria-hidden')
        else root.setAttribute('aria-hidden', prevAriaHidden)
      }
      previouslyFocused?.focus()
    }
  }, [])

  return createPortal(
    <div className="collage-fullscreen" role="dialog" aria-modal="true" aria-label="全屏编辑拼图">
      <button
        ref={closeRef}
        type="button"
        className="collage-fullscreen__close"
        onClick={() => onCloseRef.current()}
        aria-label="退出全屏编辑"
      >
        ×
      </button>
      <CollageStage {...stageProps} fullscreen />
    </div>,
    document.body,
  )
}