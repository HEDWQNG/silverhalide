import { useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'

interface ClearPhotosButtonProps {
  /** 当前照片张数：用于确认文案与空列表禁用 */
  count: number
  /** 导出中或加图导入中禁用 */
  disabled?: boolean
  onClear: () => void
}

/**
 * 照片列表区的「清空」按钮：自带确认框（确认后由调用方清空）。
 * 只清照片，不重置各页设置；导出中或列表为空时不可点。
 */
export function ClearPhotosButton({ count, disabled = false, onClear }: ClearPhotosButtonProps) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button
        type="button"
        className="btn btn--small clear-photos-btn"
        disabled={disabled || count === 0}
        title="清空全部照片（会先确认）"
        onClick={() => setAsking(true)}
      >
        清空
      </button>
      {asking && (
        <ConfirmDialog
          message={`清空后将移除全部 ${count} 张图片（含裁剪 / 取景 / 设置调整），无法恢复`}
          confirmLabel="清空"
          onConfirm={() => {
            setAsking(false)
            onClear()
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  )
}
