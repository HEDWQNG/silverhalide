import { IosInstallBanner } from './IosInstallBanner'
import { ModeTabs, type WorkspaceTab } from './ModeTabs'
import { TemplateGallery } from './TemplateGallery'
import { isMobileUi } from '../lib/platform'
import { useColorWalkStore } from '../store/colorWalk'
import { useStore } from '../store/useStore'

interface EntryPageProps {
  /** 入口页选定胶片边框并选好图片（点击卡片选择照片；桌面另支持拖拽） */
  onStart: (templateId: string, files: File[]) => void
  /** 选定 Color Walk 并选好单张照片 */
  onStartColorWalk: (file: File) => void
  /** 回到正在编辑的图片 */
  onResume: () => void
  /** 回到正在编辑的 Color Walk */
  onResumeColorWalk: () => void
  /** 切换顶部功能 Tab */
  onSwitchTab: (tab: WorkspaceTab) => void
  /** Color Walk 导入失败信息 */
  colorWalkError: string
}

/** 入口页：流式展示全部边框类型及示例图，选定边框后批量选图进入编辑页 */
export function EntryPage({
  onStart,
  onStartColorWalk,
  onResume,
  onResumeColorWalk,
  onSwitchTab,
  colorWalkError,
}: EntryPageProps) {
  const itemCount = useStore((s) => s.items.length)
  const colorWalkMedia = useColorWalkStore((s) => s.media)
  const colorWalkLoading = useColorWalkStore((s) => s.loading)
  // 移动端没有「把图片拖进 App」的操作，文案只保留点击选图
  const mobile = isMobileUi()

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">Silverhalide</h1>
        <div className="header__controls">
          {colorWalkLoading && <span className="header__note">正在读取照片…</span>}
          {itemCount > 0 && (
            <>
              <span className="header__note">正在编辑 {itemCount} 张图片，选新图片将替换它们</span>
              <button type="button" className="btn btn--small" onClick={onResume}>
                继续编辑
              </button>
            </>
          )}
          {colorWalkMedia && (
            <>
              <span className="header__note">Color Walk：{colorWalkMedia.name}</span>
              <button type="button" className="btn btn--small" onClick={onResumeColorWalk}>
                继续 Color Walk
              </button>
            </>
          )}
        </div>
      </header>

      <IosInstallBanner />
      <ModeTabs active="entry" onChange={onSwitchTab} />

      <p className="entry__lead">
        {mobile
          ? '点击卡片并选择照片后开始：Color Walk 支持单张照片，胶片边框支持批量图片'
          : '点击卡片选择图片，或直接把图片拖到卡片上：Color Walk 支持照片，胶片边框支持批量图片'}
      </p>
      {colorWalkError && (
        <p className="entry__error" role="alert">
          {colorWalkError}
        </p>
      )}
      <TemplateGallery onStart={onStart} onStartColorWalk={onStartColorWalk} />
      <p className="entry__foot">胶片边框支持批量 · Color Walk 单张照片 · 图片仅在本地处理</p>
    </div>
  )
}
