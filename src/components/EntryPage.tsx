import { TemplateGallery } from './TemplateGallery'
import { useStore } from '../store/useStore'

interface EntryPageProps {
  /** 入口页选定边框并选好图片（点击卡片选图，或把图片拖到卡片上） */
  onStart: (templateId: string, files: File[]) => void
  /** 回到正在编辑的图片 */
  onResume: () => void
}

/** 入口页：流式展示全部边框类型及示例图，选定边框后批量选图进入编辑页 */
export function EntryPage({ onStart, onResume }: EntryPageProps) {
  const itemCount = useStore((s) => s.items.length)

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">Silverhalide</h1>
        {itemCount > 0 && (
          <div className="header__controls">
            <span className="header__note">正在编辑 {itemCount} 张图片，选新图片将替换它们</span>
            <button type="button" className="btn btn--small" onClick={onResume}>
              继续编辑
            </button>
          </div>
        )}
      </header>

      <p className="entry__lead">选择一种胶片边框开始：点击卡片选择图片，或直接把图片拖到卡片上</p>
      <TemplateGallery onStart={onStart} />
      <p className="entry__foot">支持批量 · JPG / PNG / WebP · 图片仅在本地处理</p>
    </div>
  )
}
