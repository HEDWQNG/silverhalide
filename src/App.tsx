import { useEffect, useRef, useState } from 'react'
import { CollageHubPage } from './components/CollageHubPage'
import { CollagePage } from './components/CollagePage'
import { ColorWalkPage } from './components/ColorWalkPage'
import { EditorPage } from './components/EditorPage'
import { EntryPage } from './components/EntryPage'
import { IosInstallBanner } from './components/IosInstallBanner'
import { LongStitchPage } from './components/LongStitchPage'
import { ModeTabs, type WorkspaceTab } from './components/ModeTabs'
import { prepareColorWalkMedia } from './lib/colorWalkMedia'
import { isNativeApp } from './lib/platform'
import { useColorWalkStore } from './store/colorWalk'
import { useStore } from './store/useStore'

export default function App() {
  const [view, setView] = useState<'entry' | 'editor' | 'colorwalk' | 'collage-hub' | 'collage' | 'stitch'>(
    'entry',
  )
  // ColorWalk 导入失败时在入口页展示（不弹窗打断）
  const [entryError, setEntryError] = useState('')
  // 返回键监听只注册一次，用 ref 读取当前页面避免闭包快照
  const viewRef = useRef(view)
  viewRef.current = view

  // 切换页面时回到顶部：入口页可能停在下方卡片，另一页应从顶部开始
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view])

  // 安卓返回键：编辑页/ColorWalk 回到入口页，入口页最小化（不直接退出）
  useEffect(() => {
    if (!isNativeApp()) return
    let disposed = false
    let remove: (() => void) | undefined
    void import('@capacitor/app')
      .then(({ App: CapApp }) =>
        CapApp.addListener('backButton', () => {
          if (viewRef.current === 'entry') void CapApp.minimizeApp()
          else setView('entry')
        }),
      )
      .then((handle) => {
        const off = () => void handle.remove()
        if (disposed) off()
        else remove = off
      })
    return () => {
      disposed = true
      remove?.()
    }
  }, [])

  // 入口页选定边框并发起一批新图片；成功导入后才进入编辑页
  const startBatch = async (templateId: string, files: File[]) => {
    setEntryError('')
    // 新一批会替换正在编辑的图片，裁剪调整无法恢复：先确认
    const count = useStore.getState().items.length
    if (count > 0 && !window.confirm(`导入新图片将替换正在编辑的 ${count} 张图片（含裁剪调整），是否继续？`)) return
    if (await useStore.getState().startBatch(templateId, files)) {
      // 导入期间用户可能已进入 ColorWalk：不要覆盖当前页面
      if (viewRef.current === 'entry') setView('editor')
    }
  }

  // ColorWalk：单张照片，读取尺寸/EXIF 并自动取色后才进入编辑页
  const startColorWalk = async (file: File) => {
    // 读取中重复点击（或连选两次）直接忽略
    if (useColorWalkStore.getState().loading) return
    const existing = useColorWalkStore.getState().media
    if (
      existing &&
      !window.confirm(`导入新的照片将替换当前 ColorWalk（含排版与裁剪），是否继续？`)
    ) {
      return
    }
    setEntryError('')
    useColorWalkStore.getState().setLoading(true)
    try {
      const { media, palette } = await prepareColorWalkMedia(file)
      useColorWalkStore.getState().loadMedia(media, palette)
      // 读取期间用户可能已开启胶片批次/继续编辑：只从入口页进入
      if (viewRef.current === 'entry') setView('colorwalk')
    } catch (e) {
      useColorWalkStore.getState().setLoading(false)
      setEntryError(e instanceof Error ? e.message : '照片加载失败')
    }
  }

  const switchTab = (tab: WorkspaceTab) => {
    setEntryError('')
    // 「拼图」Tab 先进入方式选择入口，再选宫格拼图 / 长拼图
    setView(tab === 'collage' ? 'collage-hub' : 'entry')
  }

  if (view === 'colorwalk') return <ColorWalkPage onBack={() => setView('entry')} />
  if (view === 'editor') return <EditorPage onBack={() => setView('entry')} />
  if (view === 'collage-hub') {
    return (
      <div className="app">
        <header className="header">
          <h1 className="header__title">Silverhalide</h1>
          <span className="header__note">宫格拼图 / 长拼图 · 纯本地处理</span>
        </header>
        <IosInstallBanner />
        <ModeTabs active="collage" onChange={switchTab} />
        <CollageHubPage
          onOpenGrid={() => setView('collage')}
          onOpenStitch={() => setView('stitch')}
        />
      </div>
    )
  }
  if (view === 'collage') {
    return (
      <div className="app">
        <header className="header">
          <h1 className="header__title">Silverhalide</h1>
          <span className="header__note">支持任意张数拼图 · 4 / 6 / 9 等大与大小混排</span>
        </header>
        <IosInstallBanner />
        <ModeTabs active="collage" onChange={switchTab} />
        <CollagePage />
      </div>
    )
  }
  if (view === 'stitch') {
    return (
      <div className="app">
        <header className="header">
          <h1 className="header__title">Silverhalide</h1>
          <span className="header__note">横屏照片竖向拼接 · 手机全屏观看利器</span>
        </header>
        <IosInstallBanner />
        <ModeTabs active="collage" onChange={switchTab} />
        <LongStitchPage />
      </div>
    )
  }
  return (
    <EntryPage
      onStart={startBatch}
      onStartColorWalk={startColorWalk}
      onResume={() => {
        setEntryError('')
        setView('editor')
      }}
      onResumeColorWalk={() => {
        setEntryError('')
        setView('colorwalk')
      }}
      onSwitchTab={switchTab}
      colorWalkError={entryError}
    />
  )
}
