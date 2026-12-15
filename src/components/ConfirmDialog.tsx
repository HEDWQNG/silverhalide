import { useEffect, useRef } from 'react'

interface ConfirmDialogProps {
  /** 正文提示 */
  message: string
  /** 「以后不再提示」的勾选状态（持久化由父组件负责）；不传回调时不显示这一项 */
  dontAskAgain?: boolean
  onDontAskAgainChange?: (value: boolean) => void
  confirmLabel?: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel: () => void
}

/** 带「以后不再提示」勾选项的自定义确认框：原生 window.confirm 无法承载勾选项 */
export function ConfirmDialog({
  message,
  dontAskAgain,
  onDontAskAgainChange,
  confirmLabel = '继续',
  cancelLabel = '取消',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  // 打开时焦点落在「取消」上：覆盖操作不可恢复，避免回车误确认
  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="确认操作"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="confirm-dialog__message">{message}</p>
        {onDontAskAgainChange && (
          <label className="confirm-dialog__dont-ask">
            <input
              type="checkbox"
              checked={!!dontAskAgain}
              onChange={(event) => onDontAskAgainChange(event.target.checked)}
            />
            以后不再提示
          </label>
        )}
        <div className="confirm-dialog__actions">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn--primary" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
