import { useState } from 'react'
import { ClearPhotosButton } from './ClearPhotosButton'
import { CropPanel, PreviewPanel } from './Editor'
import { DropZone } from './DropZone'
import { ExportBar } from './ExportBar'
import { ThumbnailStrip } from './ThumbnailStrip'
import { useSelectedItem, useStore } from '../store/useStore'

/** 编辑页：逐张调整边框/朝向/裁剪并实时预览，批量导出 */
export function EditorPage({ onBack }: { onBack: () => void }) {
  const items = useStore((s) => s.items)
  const selected = useSelectedItem()
  const exporting = useStore((s) => s.exporting)
  const clearAll = useStore((s) => s.clearAll)
  const [singleExporting, setSingleExporting] = useState(false)

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">Silverhalide</h1>
        {/* 导出期间禁用：返回入口后发起新一批会清空在途批次正在导出的图片 */}
        <button type="button" className="btn btn--small" onClick={onBack} disabled={exporting !== null}>
          返回入口
        </button>
      </header>

      {items.length === 0 ? (
        <DropZone />
      ) : (
        <>
          {selected?.status === 'unsupported' ? (
            <p className="notice">「{selected.name}」为 HEIC/HEIF 格式，当前环境不支持原生解码，建议在 Mac / iPhone 打开或转换为 JPG 后导入。</p>
          ) : (
            <main className="editor">
              <CropPanel />
              <PreviewPanel />
            </main>
          )}
          <div className="photo-list-head">
            <span>已选择的照片（{items.length} 张）</span>
            <ClearPhotosButton
              count={items.length}
              disabled={exporting !== null || singleExporting}
              onClear={clearAll}
            />
          </div>
          <ThumbnailStrip />
          <DropZone compact />
          <ExportBar onBusyChange={setSingleExporting} />
        </>
      )}
    </div>
  )
}
