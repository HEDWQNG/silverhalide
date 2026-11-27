import { useEffect, useRef, useState } from 'react'
import { EditorPage } from './components/EditorPage'
import { EntryPage } from './components/EntryPage'
import { isNativeApp } from './lib/platform'
import { useStore } from './store/useStore'

export default function App() {
  const [view, setView] = useState<'entry' | 'editor'>('entry')
  // 返回键监听只注册一次，用 ref 读取当前页面避免闭包快照
  const viewRef = useRef(view)
  viewRef.current = view

  // 切换页面时回到顶部：入口页可能停在下方卡片，另一页应从顶部开始
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [view])

  // 安卓返回键：编辑页回到入口页，入口页最小化（不直接退出）
  useEffect(() => {
    if (!isNativeApp()) return
    let disposed = false
    let remove: (() => void) | undefined
    void import('@capacitor/app')
      .then(({ App: CapApp }) =>
        CapApp.addListener('backButton', () => {
          if (viewRef.current === 'editor') setView('entry')
          else void CapApp.minimizeApp()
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
    // 新一批会替换正在编辑的图片，裁剪调整无法恢复：先确认
    const count = useStore.getState().items.length
    if (count > 0 && !window.confirm(`导入新图片将替换正在编辑的 ${count} 张图片（含裁剪调整），是否继续？`)) return
    if (await useStore.getState().startBatch(templateId, files)) setView('editor')
  }

  return view === 'entry' ? (
    <EntryPage onStart={startBatch} onResume={() => setView('editor')} />
  ) : (
    <EditorPage onBack={() => setView('entry')} />
  )
}
