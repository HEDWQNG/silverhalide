import { useState } from 'react'
import { outputSize } from '../templates/geometry'
import {
  canPickDirectory,
  effectiveCrop,
  EXPORT_SCALE,
  exportAll,
  exportAllPerImage,
  exportAllToDirectory,
  exportSingle,
  itemTemplate,
  needsDirectoryPicker,
  pickDirectory,
  type BatchMode,
  type ExportFormat,
} from '../lib/export'
import { DEFAULT_JPEG_QUALITY, MIN_JPEG_QUALITY } from '../lib/render'
import { isMobileUi, isNativeApp } from '../lib/platform'
import { useSelectedItem, useStore } from '../store/useStore'
import { LoadingOverlay } from './LoadingOverlay'

interface ExportBarProps {
  /** 单张导出（本地忙状态）变化时通知外层，便于同步禁用「清空」等页面操作 */
  onBusyChange?: (busy: boolean) => void
}

export function ExportBar({ onBusyChange }: ExportBarProps = {}) {
  const items = useStore((s) => s.items)
  const exporting = useStore((s) => s.exporting)
  const setExporting = useStore((s) => s.setExporting)
  const selected = useSelectedItem()
  const [format, setFormat] = useState<ExportFormat>('jpeg')
  const [quality, setQuality] = useState(DEFAULT_JPEG_QUALITY)
  // 移动端固定逐张导出（原生壳直接写相册），只有桌面才提供「打包 ZIP」的选择
  const native = isNativeApp()
  const mobile = isMobileUi()
  const [batchMode, setBatchMode] = useState<BatchMode>('files')
  const [singleBusy, setSingleBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const readyCount = items.filter((i) => i.status === 'ready').length
  // 单张导出同样上锁：防止双击并发渲染/重复下载，及导出期间改动控件
  const busy = exporting !== null || singleBusy
  const qualityPct = Math.round(quality * 100)
  const dirSupported = canPickDirectory()

  // 选中图的导出像素尺寸（固定 100%，即裁剪区原始像素；按该图自身边框/方向换算整框，方形按裁剪区长边）
  const selectedTemplate = selected ? itemTemplate(selected) : null
  const selectedCrop = selected && selected.status === 'ready' ? effectiveCrop(selected) : null
  const dims =
    selectedCrop && selectedTemplate
      ? outputSize(selectedTemplate, selectedCrop.width, EXPORT_SCALE, selectedCrop.height)
      : null

  const opts = { format, scale: EXPORT_SCALE, quality }

  const runSingle = async () => {
    if (busy || !selected || selected.status !== 'ready') return
    setError('')
    setNotice('')
    setSingleBusy(true)
    onBusyChange?.(true)
    try {
      const target = await exportSingle(selected, opts)
      if (target === 'gallery') setNotice('已保存到相册（Pictures/Silverhalide）')
      else if (target === 'share') setNotice('已打开分享面板')
    } catch (e) {
      const reason = e instanceof Error ? e.message : '导出失败'
      const index = items.findIndex((i) => i.id === selected.id)
      setError(index >= 0 ? `第 ${index + 1} 张导出失败：${reason}` : `导出失败：${reason}`)
    } finally {
      setSingleBusy(false)
      onBusyChange?.(false)
    }
  }

  const runAll = async () => {
    if (busy) return
    setError('')
    setNotice('')
    // 逐张保存：仅桌面端先让用户选目标文件夹（取消则什么也不做）；
    // 移动端固定逐张落盘，不拉目录选择器（见 needsDirectoryPicker 注释）
    let dir: FileSystemDirectoryHandle | null = null
    if (needsDirectoryPicker(batchMode, dirSupported, mobile)) {
      try {
        dir = await pickDirectory()
      } catch (e) {
        setError(e instanceof Error ? e.message : '无法选择文件夹')
        return
      }
      if (!dir) return
    }
    setExporting({ done: 0, total: readyCount })
    const onProgress = (done: number, total: number) => setExporting({ done, total })
    const failures: string[] = []
    const onItemError = (index: number, reason: string) => {
      failures.push(`第 ${index + 1} 张导出失败：${reason}`)
    }
    try {
      if (batchMode === 'zip') {
        await exportAll(items, opts, onProgress, onItemError)
      } else if (dir) {
        await exportAllToDirectory(items, dir, opts, onProgress, onItemError)
      } else {
        const targets = await exportAllPerImage(items, opts, onProgress, onItemError)
        const gallery = targets.filter((t) => t === 'gallery').length
        if (gallery > 0) {
          setNotice(
            gallery === targets.length
              ? `已保存 ${gallery} 张到相册（Pictures/Silverhalide）`
              : `已保存 ${gallery} 张到相册，其余经分享面板导出`,
          )
        }
      }
      // 单张失败不中断其余张：成功的照常落盘，失败的逐条列出序号与原因
      if (failures.length) setError(failures.join('；'))
    } catch (e) {
      // 全部失败时导出函数会抛错：若已收集到逐张原因，仍按序号逐条列出
      setError(failures.length ? failures.join('；') : e instanceof Error ? e.message : '导出失败')
    } finally {
      setExporting(null)
    }
  }

  const batchLabel =
    batchMode === 'zip' ? 'ZIP 压缩包' : native ? '逐张保存到相册' : dirSupported ? '逐张保存到文件夹' : '逐张下载'

  return (
    <div className="export-bar">
      <label className="export-bar__format">
        格式
        <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} disabled={busy}>
          <option value="jpeg">JPG</option>
          <option value="png">PNG</option>
        </select>
      </label>
      {format === 'jpeg' && (
        <label className="export-bar__quality" title="只压缩文件体积，不改变输出像素尺寸">
          画质
          <input
            type="range"
            min={Math.round(MIN_JPEG_QUALITY * 100)}
            max={100}
            step={5}
            value={qualityPct}
            onChange={(e) => setQuality(Number(e.target.value) / 100)}
            disabled={busy}
            aria-label="JPG 编码质量百分比"
          />
          <span className="export-bar__quality-value">{qualityPct}%</span>
        </label>
      )}
      {dims && (
        <span className="export-bar__dims">
          当前图 {dims.w}×{dims.h}px
        </span>
      )}
      {mobile ? (
        // 移动端不提供批量方式选择：固定逐张导出，原生壳直接存相册
        <span className="export-bar__dims" title="移动端逐张导出，不打包 ZIP">
          批量：{batchLabel}
        </span>
      ) : (
        <label className="export-bar__format">
          批量方式
          <select
            value={batchMode}
            onChange={(e) => setBatchMode(e.target.value as BatchMode)}
            disabled={busy}
            aria-label="批量导出方式"
          >
            <option value="files">{dirSupported ? '逐张保存到文件夹' : '逐张下载'}</option>
            <option value="zip">打包为 ZIP</option>
          </select>
        </label>
      )}
      <button
        className="btn"
        onClick={runSingle}
        disabled={busy || !selected || selected.status !== 'ready'}
        title={native ? '保存当前图片到系统相册' : '导出当前图片'}
      >
        导出当前
      </button>
      <button
        className="btn btn--primary"
        onClick={runAll}
        disabled={busy || readyCount === 0}
        title={`批量导出：${batchLabel}`}
      >
        {exporting ? `导出中 ${exporting.done}/${exporting.total}` : `批量导出（${readyCount}）`}
      </button>
      {notice && <span className="export-bar__notice">{notice}</span>}
      {error && <span className="export-bar__error">{error}</span>}
      {/* 导出是耗时操作：整页盖遮罩并拦截操作（控件原本就按 busy 禁用；批量导出带现有进度） */}
      {singleBusy && <LoadingOverlay page label="正在导出当前图片…" />}
      {exporting && <LoadingOverlay page label={`正在导出 ${exporting.done} / ${exporting.total} 张…`} />}
    </div>
  )
}
