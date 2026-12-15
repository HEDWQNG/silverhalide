import { useRef, useState } from 'react'
import { isMobileUi } from '../lib/platform'
import { useStore } from '../store/useStore'
import { LoadingOverlay } from './LoadingOverlay'

/** 导入区：点击多选 + 拖拽（PC） */
export function DropZone({ compact }: { compact?: boolean }) {
  const addFiles = useStore((s) => s.addFiles)
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  // 导入耗时（逐张读尺寸 + EXIF）：期间盖加载遮罩，并挡住重复选图（状态更新前用 ref 同步挡住）
  const [importing, setImporting] = useState(false)
  const importingRef = useRef(false)
  // 移动端没有「把图片拖进 App」的操作，文案只保留点击选图
  const mobile = isMobileUi()

  const handleFiles = async (list: FileList | null) => {
    const files = list ? Array.from(list) : []
    if (!files.length || importingRef.current) return
    importingRef.current = true
    setImporting(true)
    try {
      await addFiles(files)
    } finally {
      importingRef.current = false
      setImporting(false)
    }
  }

  return (
    <div
      className={`dropzone ${compact ? 'dropzone--compact' : ''} ${dragOver ? 'dropzone--over' : ''}`}
      onClick={() => {
        if (!importingRef.current) inputRef.current?.click()
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        void handleFiles(e.dataTransfer.files)
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !importingRef.current) inputRef.current?.click()
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void handleFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <span className="dropzone__icon">🎞️</span>
      <span>{compact ? '添加图片' : mobile ? '点击选择图片' : '点击选择或拖拽图片到此处'}</span>
      {!compact && (
        <span className="dropzone__hint">支持批量（单次最多 10 张）· JPG / PNG / WebP · 图片仅在本地处理</span>
      )}
      {/* 导入中：整块盖「半透明遮罩 + 转圈 + 文案」 */}
      {importing && <LoadingOverlay label="正在导入照片…" />}
    </div>
  )
}
