import { useEffect, useRef, useState } from 'react'
import { CollageHubPage } from './components/CollageHubPage'
import { CollagePage } from './components/CollagePage'
import { ColorWalkPage } from './components/ColorWalkPage'
import { ConfirmDialog } from './components/ConfirmDialog'
import { EditorPage } from './components/EditorPage'
import { EntryPage } from './components/EntryPage'
import { FilmStripPage } from './components/FilmStripPage'
import { IosInstallBanner } from './components/IosInstallBanner'
import { LighttablePage } from './components/LighttablePage'
import { LongStitchPage } from './components/LongStitchPage'
import { ModeTabs, type WorkspaceTab } from './components/ModeTabs'
import { preloadCameraImages } from './lib/cameraFrame'
import { prepareColorWalkMedia } from './lib/colorWalkMedia'
import { markConfirmSkipped, shouldSkipConfirm } from './lib/confirmPreference'
import { MIN_STRIP_PHOTOS } from './lib/filmStrip'
import { isNativeApp } from './lib/platform'
import { isLargeScreen, useLargeScreen } from './lib/useLargeScreen'
import { useColorWalkStore } from './store/colorWalk'
import { useFilmStripStore } from './store/filmStrip'
import { useStore } from './store/useStore'

/** 入口页「导入替换正在编辑的图片」确认框的跳过偏好 key */
const REPLACE_CONFIRM_KEY = 'replace-batch'
/** 入口页「导入替换当前胶片条」确认框的跳过偏好 key（与逐张编辑的偏好互不影响） */
const STRIP_REPLACE_CONFIRM_KEY = 'replace-strip'

interface PendingConfirm {
  message: string
  skipKey: string
  resolve: (ok: boolean) => void
}

export default function App() {
  const [view, setView] = useState<
    'entry' | 'editor' | 'colorwalk' | 'filmstrip' | 'collage-hub' | 'collage' | 'stitch' | 'lighttable'
  >('entry')
  // ColorWalk 导入失败时在入口页展示（不弹窗打断）
  const [entryError, setEntryError] = useState('')
  // 自定义确认框：等待用户选择后 resolve 对应的 Promise
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null)
  const [dontAskAgain, setDontAskAgain] = useState(false)
  // 返回键监听只注册一次，用 ref 读取当前页面避免闭包快照
  const viewRef = useRef(view)
  viewRef.current = view
  // 逐张边框的导入没有任何 store 忙状态：只记一个界面用的「导入中」（正在导入的模板 id，null 为空闲）。
  // 入口只给被点击的那张卡片盖加载遮罩；ref 同步占位，导入期间不接受新的逐张边框导入
  const [batchImporting, setBatchImporting] = useState<string | null>(null)
  const batchImportingRef = useRef<string | null>(null)
  // 观片台自己消化的最上层浮层（关闭菜单 / 对话框），返回 true 时返回键不再切换页面
  const lighttableBackRef = useRef<(() => boolean) | null>(null)
  // 胶片条导出中消化返回键（规则：导出期间「返回入口」禁用）
  const stripBackRef = useRef<(() => boolean) | null>(null)
  // 观片台入口门控：宽高都 ≥ 600 才显示第三个 Tab
  const large = useLargeScreen()

  // 切换页面时回到顶部：入口页可能停在下方卡片，另一页应从顶部开始
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view])

// 门控关闭时若停留在观片台则回入口页（照片与摆位都在 store / IndexedDB，不丢）。
  // 进入全屏 / 旋转屏幕的过渡里视口会短暂变小，先等过渡结束再复核，避免把用户踢出观片台。
  useEffect(() => {
    if (large || viewRef.current !== 'lighttable') return
    const timer = window.setTimeout(() => {
      if (viewRef.current !== 'lighttable') return
      if (document.fullscreenElement !== null) return
      if (!isLargeScreen(window.innerWidth, window.innerHeight)) setView('entry')
    }, 400)
    return () => window.clearTimeout(timer)
  }, [large])

  // 相机素材延迟预载：PWA 的 Service Worker（public/sw.js）是「缓存优先 + 后台更新」的运行时缓存，
  // 离线前必须先请求过这些素材；延迟 1.5 秒避开首屏渲染与入口示例图的带宽争用。
  // 直接静态导入（而非动态 import）：cameraFrame 已被渲染管线静态引用、本就在主包里，
  // 动态导入不会拆出独立 chunk，只会让构建多一条「dynamic import will not move module」警告。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      // 永不 reject：单台素材失败在内部吞掉，用到时 loadCameraImage 会按需重试
      void preloadCameraImages()
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [])

  // 胶片条的入口提示只在其产生的那一步有意义：清理点与 entryError 对齐
  // （回到入口 / 继续编辑 / 切 Tab / 发起任意一种新导入时都清）
  const clearStripNotice = () => useFilmStripStore.getState().setNotice('')

  // 回到入口页
  const backToEntry = () => {
    clearStripNotice()
    setView('entry')
  }

  // 安卓返回键：编辑页/ColorWalk 回到入口页，入口页最小化（不直接退出）
  useEffect(() => {
    if (!isNativeApp()) return
    let disposed = false
    let remove: (() => void) | undefined
    void import('@capacitor/app')
      .then(({ App: CapApp }) =>
        CapApp.addListener('backButton', () => {
          // 观片台先让页面关掉最上层浮层；胶片条导出中不离开；返回 true 表示已消化，不切换页面
          if (viewRef.current === 'lighttable' && lighttableBackRef.current?.()) return
          if (viewRef.current === 'filmstrip' && stripBackRef.current?.()) return
          if (viewRef.current === 'entry') void CapApp.minimizeApp()
          else backToEntry()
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

  // 自定义确认框：已记录跳过偏好时直接放行，否则弹窗等待用户选择
  const askConfirm = (message: string, skipKey: string) =>
    new Promise<boolean>((resolve) => {
      if (shouldSkipConfirm(skipKey)) {
        resolve(true)
        return
      }
      setDontAskAgain(false)
      setPendingConfirm({ message, skipKey, resolve })
    })

  // 确认/取消后关闭弹窗；只有「确认时已勾选」才记录跳过偏好，取消不记录
  const settleConfirm = (ok: boolean) => {
    if (!pendingConfirm) return
    if (ok && dontAskAgain) markConfirmSkipped(pendingConfirm.skipKey)
    setPendingConfirm(null)
    pendingConfirm.resolve(ok)
  }

  // 入口页选定边框并发起一批新图片；成功导入后才进入编辑页
  const startBatch = async (templateId: string, files: File[]) => {
    // 同一时刻只允许一批逐张边框导入：否则第二批会改写 store 的入口边框，
    // 让第一批图片套错边框，且先结束的一批会把后一批的 loading 提前撤掉
    if (batchImportingRef.current !== null) return
    // 同步占位（确认框期间也挡住并发导入）；加载遮罩仍等确认通过后再显示
    batchImportingRef.current = templateId
    setEntryError('')
    clearStripNotice()
    try {
      // 新一批会替换正在编辑的图片，裁剪调整无法恢复：先确认（可勾选「以后不再提示」）
      const count = useStore.getState().items.length
      if (
        count > 0 &&
        !(await askConfirm(
          `导入新图片将替换正在编辑的 ${count} 张图片（含裁剪调整），是否继续？`,
          REPLACE_CONFIRM_KEY,
        ))
      ) {
        return
      }
      // 导入是耗时操作：只给被点击的这张卡片盖加载态；成功、失败、一张都没导进来都撤
      setBatchImporting(templateId)
      if (await useStore.getState().startBatch(templateId, files)) {
        // 导入期间用户可能已进入 ColorWalk：不要覆盖当前页面
        if (viewRef.current === 'entry') setView('editor')
      }
    } finally {
      // 只撤销自己占据的导入态（防御性：正常情况下同一时刻只有一批）
      if (batchImportingRef.current === templateId) {
        batchImportingRef.current = null
        setBatchImporting(null)
      }
    }
  }

  // 入口页选定「135胶片条」：至少 3 张才发起；可用图片不足 3 张（含无法解码的 HEIC）时
  // store 写提示、留在入口页；成功导入后才进入胶片条编辑页
  const startStrip = async (files: File[]) => {
    const { items, loading } = useFilmStripStore.getState()
    if (loading) return
    // 已有胶片条：新一批会连同排序与取景一并替换，先确认（不足 3 张的提示由 store 给，不先弹确认）
    if (files.length >= MIN_STRIP_PHOTOS && items.length > 0) {
      const ok = await askConfirm(
        `导入新图片将替换当前片条的 ${items.length} 张图片（含排序与取景），是否继续？`,
        STRIP_REPLACE_CONFIRM_KEY,
      )
      if (!ok) return
    }
    const result = await useFilmStripStore.getState().loadBatch(files)
    // 导入期间用户可能已进入其他页面：只从入口页进入
    if (result.ok && viewRef.current === 'entry') setView('filmstrip')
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
    clearStripNotice()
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
    clearStripNotice()
    // 「拼图」Tab 先进入方式选择入口，再选宫格拼图 / 长拼图；观片台直接进入
    setView(tab === 'collage' ? 'collage-hub' : tab)
  }

  if (view === 'colorwalk') return <ColorWalkPage onBack={() => setView('entry')} />
  if (view === 'filmstrip') return <FilmStripPage onBack={backToEntry} backRef={stripBackRef} />
  if (view === 'editor') return <EditorPage onBack={() => setView('entry')} />
  if (view === 'lighttable') {
    return <LighttablePage onSwitchTab={switchTab} backRef={lighttableBackRef} />
  }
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
    <>
      <EntryPage
        onStart={startBatch}
        onStartColorWalk={startColorWalk}
        onStartStrip={startStrip}
        onResume={() => {
          setEntryError('')
          clearStripNotice()
          setView('editor')
        }}
        onResumeColorWalk={() => {
          setEntryError('')
          clearStripNotice()
          setView('colorwalk')
        }}
        onResumeStrip={() => {
          setEntryError('')
          // 入口的张数提示不带进编辑页
          clearStripNotice()
          setView('filmstrip')
        }}
        onSwitchTab={switchTab}
        batchLoading={batchImporting}
        colorWalkError={entryError}
      />
      {pendingConfirm && (
        <ConfirmDialog
          message={pendingConfirm.message}
          dontAskAgain={dontAskAgain}
          onDontAskAgainChange={setDontAskAgain}
          onConfirm={() => settleConfirm(true)}
          onCancel={() => settleConfirm(false)}
        />
      )}
    </>
  )
}
