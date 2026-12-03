import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FilmTemplate } from '../templates/types'
import type { ImageItem } from '../store/useStore'
import { FramedCanvas } from './FramedCanvas'

interface PreviewOverlayProps {
  item: ImageItem
  template: FilmTemplate
  onClose: () => void
}

const HINT_ID = 'preview-overlay-hint'
/** 全屏渲染长边上限：4096 已覆盖 4K，再高只增加内存峰值 */
const MAX_EDGE_CAP = 4096

/** 按视口与设备像素比计算全屏渲染长边，保证 Retina/4K 屏下不发虚 */
function fullscreenMaxEdge(): number {
  const viewport = Math.max(window.innerWidth, window.innerHeight)
  const dpr = window.devicePixelRatio || 1
  return Math.min(MAX_EDGE_CAP, Math.ceil(viewport * dpr))
}

type InertElement = HTMLElement & { inert?: boolean }

/** 全屏预览：铺满视口的遮罩层，按视口分辨率重新渲染，Esc / 空格 / 点击空白 / 关闭按钮退出 */
export function PreviewOverlay({ item, template, onClose }: PreviewOverlayProps) {
  const [maxEdge, setMaxEdge] = useState(fullscreenMaxEdge)
  // 渲染失败原因（如相机素材加载失败）：全屏态画布被清空，必须把原因显示出来
  const [renderError, setRenderError] = useState('')
  const overlayRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // 记录按下时是否落在遮罩空白处：避免从画布拖到空白处松开时被误判为「点击空白」
  const downOnBackdrop = useRef(false)

  // 视口尺寸 / 像素比变化（旋转、缩放）时重算渲染长边
  useEffect(() => {
    const onResize = () => setMaxEdge(fullscreenMaxEdge())
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // 遮罩是 body 下的独立 portal：把应用根节点设为 inert，阻止 Tab/读屏进入被遮挡的背景
    const root = document.getElementById('root') as InertElement | null
    const prevAriaHidden = root?.getAttribute('aria-hidden') ?? null
    if (root) {
      root.inert = true
      root.setAttribute('aria-hidden', 'true')
    }
    // 打开期间锁定页面滚动，避免遮罩下的内容跟着滑动
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      // 空格与 Esc 并列关闭：无论焦点在关闭按钮还是点画布后落到 body 都可靠退出，
      // 不依赖原生按钮激活（焦点在按钮上时阻止默认行为，避免二次触发）
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault()
        onClose()
        return
      }
      // 焦点陷阱：遮罩内只有关闭按钮可聚焦，Tab 循环回自身
      if (e.key === 'Tab') {
        e.preventDefault()
        closeRef.current?.focus()
      }
    }
    // 兜底：任何原因导致焦点逃出遮罩时拉回关闭按钮
    const onFocusIn = (e: FocusEvent) => {
      if (!(e.target instanceof Node) || !overlayRef.current?.contains(e.target)) {
        closeRef.current?.focus()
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
      // 关闭后把焦点归还给触发按钮
      previouslyFocused?.focus()
    }
  }, [onClose])

  return createPortal(
    <div
      ref={overlayRef}
      className="preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`全屏预览：${item.name}`}
      aria-describedby={HINT_ID}
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        const clickedBackdrop = downOnBackdrop.current && e.target === e.currentTarget
        downOnBackdrop.current = false
        if (clickedBackdrop) onClose()
      }}
    >
      <button
        ref={closeRef}
        type="button"
        className="preview-overlay__close"
        onClick={onClose}
        aria-label="退出全屏预览"
      >
        ×
      </button>
      {/* 点击成品本身不关闭，只有按下与松开都发生在空白区域才退出 */}
      <div className="preview-overlay__stage" onPointerDown={(e) => e.stopPropagation()}>
        <FramedCanvas
          item={item}
          template={template}
          maxEdge={maxEdge}
          className="preview-overlay__canvas"
          onError={setRenderError}
        />
      </div>
      {renderError && (
        <p className="preview-overlay__error" role="alert">
          {renderError}
        </p>
      )}
      <p id={HINT_ID} className="preview-overlay__hint">
        按 Esc / 空格 或点击空白处退出
      </p>
    </div>,
    document.body,
  )
}
