import { useRef, useState } from 'react'
import { isMobileUi } from '../lib/platform'
import { useStore } from '../store/useStore'

/** 导入区：点击多选 + 拖拽（PC） */
export function DropZone({ compact }: { compact?: boolean }) {
  const addFiles = useStore((s) => s.addFiles)
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  // 移动端没有「把图片拖进 App」的操作，文案只保留点击选图
  const mobile = isMobileUi()

  const handleFiles = (list: FileList | null) => {
    if (list?.length) void addFiles(Array.from(list))
  }

  return (
    <div
      className={`dropzone ${compact ? 'dropzone--compact' : ''} ${dragOver ? 'dropzone--over' : ''}`}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        handleFiles(e.dataTransfer.files)
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          handleFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <span className="dropzone__icon">🎞️</span>
      <span>{compact ? '添加图片' : mobile ? '点击选择图片' : '点击选择或拖拽图片到此处'}</span>
      {!compact && <span className="dropzone__hint">支持批量 · JPG / PNG / WebP · 图片仅在本地处理</span>}
    </div>
  )
}