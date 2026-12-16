import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  MIN_STRIP_PHOTOS,
  STRIP_RETAIN_MAX,
  STRIP_RETAIN_MIN,
  clearFrameEdgeMasks,
  cropPreviewDensity,
  cropStageRects,
  cropWindow,
  effectiveStripTemplate,
  renderStripWindow,
  stripGeometry,
  stripWindowLayout,
  type StripRenderImage,
  type StripView,
} from '../lib/filmStrip'
import {
  cropExportPlan,
  exportFilmStrip,
  exportFilmStripCrop,
  exportFilmStripCrops,
  stripExportPlan,
  type StripExportProgress,
} from '../lib/filmStripExport'
import { canPickDirectory, needsDirectoryPicker, pickDirectory } from '../lib/export'
import { EDGE_SIMULATION_STYLE, styleSettingsEqual } from '../lib/filmStyle'
import { isMobileUi } from '../lib/platform'
import { stripCropPreviewMaxEdge, usePreviewViewport } from '../lib/previewQuality'
import { DEFAULT_JPEG_QUALITY, MIN_JPEG_QUALITY } from '../lib/render'
import { saveTargetMessage } from '../lib/save'
import type { PerfStyleId, StyleSettings } from '../templates/types'
import { FILM_135_STRIP } from '../templates/presets'
import { getSelectedIndex, useFilmStripStore } from '../store/filmStrip'
import { ClearPhotosButton } from './ClearPhotosButton'
import { CollageStage } from './CollageStage'
import { FilmStripPreview } from './FilmStripPreview'
import { LoadingOverlay } from './LoadingOverlay'
import { SortableThumbStrip } from './SortableThumbStrip'
import { StyleSettings as StyleSettingsPanel } from './StyleSettings'
import { ToggleSwitch } from './ToggleSwitch'
import { TwoOptionToggle } from './TwoOptionToggle'

/** 画幅宽度（mm）：两侧保留宽度的毫米换算用 */
const IMAGE_W_MM = stripGeometry(FILM_135_STRIP).imageW

const PERF_STYLE_OPTIONS: ReadonlyArray<{ value: '1' | '2'; label: string }> = [
  { value: '1', label: '样式1' },
  { value: '2', label: '样式2' },
]

const VIEW_OPTIONS: ReadonlyArray<{ value: StripView; label: string }> = [
  { value: 'horizontal', label: '横视图' },
  { value: 'vertical', label: '竖视图' },
]

/** 页面本地的忙状态：空串 = 空闲；三种导出互斥 */
type StripBusy = '' | 'export-strip' | 'export-crop' | 'export-crops'

interface ApplyStyleToOthersProps {
  itemId: string
  count: number
  disabled: boolean
}

/**
 * 「应用至其他图片」：只把当前图的风格化设置快照套到其余图片，不动视图、取景与顺序。
 * 回执只在当前图的相关设置没再变动时显示；调用方按图片 id 挂载，切换图片即重新挂载。
 */
function ApplyStyleToOthers({ itemId, count, disabled }: ApplyStyleToOthersProps) {
  const applyStyleToOthers = useFilmStripStore((s) => s.applyStyleToOthers)
  const styleSettings = useFilmStripStore((s) => s.items.find((i) => i.id === itemId)?.styleSettings)
  const [applied, setApplied] = useState<{ count: number; styleSettings?: StyleSettings } | null>(null)
  const unchanged = !!applied && styleSettingsEqual(applied.styleSettings, styleSettings)
  const receipt = unchanged ? `已套用到其他 ${applied.count} 张图片` : ''
  const otherCount = Math.max(0, count - 1)
  // 没有其他图片时整行隐藏（无可套用对象，不再以禁用按钮占位）
  if (otherCount === 0) return null
  return (
    <div className="panel__actions">
      <button
        type="button"
        className="btn btn--small"
        disabled={disabled}
        title="把当前图片的风格化设置套用到其余全部图片，不同步横竖视图、取景与顺序"
        onClick={() => {
          setApplied({
            count: applyStyleToOthers(itemId),
            ...(styleSettings ? { styleSettings: { ...styleSettings } } : {}),
          })
        }}
      >
        应用至其他图片
      </button>
      <span className="panel__actions-note" role="status">
        {receipt || '只同步风格化设置'}
      </span>
    </div>
  )
}

interface FilmStripPageProps {
  onBack: () => void
  /** 安卓返回键：导出中由页面消化返回（返回 true），不切页 */
  backRef?: MutableRefObject<(() => boolean) | null>
}

/**
 * 胶片条编辑页（135胶片条）：页头 + 照片顺序缩略图条 + 拼接长图预览 + 截取图预览 + 设置 + 导出。
 * 顺序即胶片条上的帧序：点缩略图或长图预览里的格子切换当前选中图；截取图随选中更新，
 * 在中间画幅拖动 / 缩放只调整当前选中图的取景，两侧露出的相邻图只展示。
 * 导出期间整页盖遮罩，增删、排序、取景、设置与「返回入口」全部禁用。
 */
export function FilmStripPage({ onBack, backRef }: FilmStripPageProps) {
  const items = useFilmStripStore((s) => s.items)
  const selectedId = useFilmStripStore((s) => s.selectedId)
  const settings = useFilmStripStore((s) => s.settings)
  const storeNotice = useFilmStripStore((s) => s.notice)
  const previewViewport = usePreviewViewport()

  const addFiles = useFilmStripStore((s) => s.addFiles)
  const removeItem = useFilmStripStore((s) => s.removeItem)
  const selectItem = useFilmStripStore((s) => s.selectItem)
  const reorderItems = useFilmStripStore((s) => s.reorderItems)
  const setSettings = useFilmStripStore((s) => s.setSettings)
  const setItemTransform = useFilmStripStore((s) => s.setItemTransform)
  const resetItemTransform = useFilmStripStore((s) => s.resetItemTransform)
  const setItemView = useFilmStripStore((s) => s.setItemView)
  const setItemStyleSettings = useFilmStripStore((s) => s.setItemStyleSettings)
  const setEdgeSimulationAll = useFilmStripStore((s) => s.setEdgeSimulationAll)
  const clearAll = useFilmStripStore((s) => s.clearAll)

  // 有效片条模板：整条设置的齿孔样式在这里物化成模板，两个预览与三种导出统一使用
  const template = useMemo(() => effectiveStripTemplate(settings), [settings.perfStyle])

  // 离开编辑页：放掉缓存的画幅边缘遮罩（预览与导出共用的小画布，最多留 6 张）
  useEffect(() => () => clearFrameEdgeMasks(), [])

  const addInputRef = useRef<HTMLInputElement>(null)
  const selectedIndex = getSelectedIndex(items, selectedId)
  const selectedItem = selectedIndex >= 0 ? items[selectedIndex] : null
  // 整条胶片边缘仿真：与齿孔样式同级的整条开关；所有画幅同开同关（默认打开）
  const edgeSimulationOn = items.length > 0 && items.every((i) => i.styleSettings?.edgeSimulation !== false)

  // 导出：格式 / 画质同现有导出条；busy 与进度放页面本地
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg')
  const [quality, setQuality] = useState(DEFAULT_JPEG_QUALITY)
  const [busy, setBusy] = useState<StripBusy>('')
  const [progress, setProgress] = useState<StripExportProgress | null>(null)
  // 批量导出截取图的逐张进度（当前第几张 / 共几张）
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null)
  const [exportNotice, setExportNotice] = useState('')
  const [exportError, setExportError] = useState('')
  // 两个预览区各自的首帧：画出前盖「正在生成预览…」，之后的联动更新不再盖
  const [stripPainted, setStripPainted] = useState(false)
  const [cropPainted, setCropPainted] = useState(false)
  const [cropDecodeError, setCropDecodeError] = useState('')
  // 两个预览的风格化失败提示（保留未风格化画面并带原因，不中断编辑）
  const [stripStyleError, setStripStyleError] = useState('')
  const [cropStyleError, setCropStyleError] = useState('')
  const cropStyleErrorRef = useRef('')
  const reportCropStyleError = useCallback((message: string) => {
    if (cropStyleErrorRef.current === message) return
    cropStyleErrorRef.current = message
    setCropStyleError(message)
  }, [])
  // 编辑页内「+ 加图」的导入中：缩略图条盖遮罩并禁用，期间不能再发起加图
  const [adding, setAdding] = useState(false)
  // 包一层：回调不带参数，不能把 setState 直接交给调用方（会被传入 undefined）
  const onStripFirstPaint = useCallback(() => setStripPainted(true), [])
  const onCropPainted = useCallback(() => setCropPainted(true), [])

  // 连续手势（拖动 / 捏合 / 滚轮缩放）进行中先不套风格化：在传给舞台的取景回调上打标记并起计时，
  // 停稳约 150ms 后清掉标记触发一次完整渲染（CollageStage 本身不改）。
  const [cropInteracting, setCropInteracting] = useState(false)
  const cropSettleTimerRef = useRef<number | null>(null)
  const noteCropInteraction = useCallback(() => {
    setCropInteracting(true)
    if (cropSettleTimerRef.current !== null) window.clearTimeout(cropSettleTimerRef.current)
    cropSettleTimerRef.current = window.setTimeout(() => {
      cropSettleTimerRef.current = null
      setCropInteracting(false)
    }, 150)
  }, [])
  const settleCropStyleNow = useCallback(() => {
    if (cropSettleTimerRef.current !== null) {
      window.clearTimeout(cropSettleTimerRef.current)
      cropSettleTimerRef.current = null
    }
    setCropInteracting(false)
  }, [])
  useEffect(
    () => () => {
      if (cropSettleTimerRef.current !== null) window.clearTimeout(cropSettleTimerRef.current)
    },
    [],
  )
  const onCropTransformChange = useCallback(
    (id: string, patch: Parameters<typeof setItemTransform>[1]) => {
      noteCropInteraction()
      setItemTransform(id, patch)
    },
    [noteCropInteraction, setItemTransform],
  )
  const onCropResetTransform = useCallback(
    (id: string) => {
      noteCropInteraction()
      resetItemTransform(id)
    },
    [noteCropInteraction, resetItemTransform],
  )
  const selectItemSettled = useCallback(
    (id: string) => {
      settleCropStyleNow()
      selectItem(id)
    },
    [settleCropStyleNow, selectItem],
  )

  // 安卓返回键：导出中不离开页面
  const busyRef = useRef(busy)
  busyRef.current = busy
  useEffect(() => {
    if (!backRef) return
    backRef.current = () => busyRef.current !== ''
    return () => {
      backRef.current = null
    }
  }, [backRef])

  // 截取图窗口：以选中画幅为中心；舞台只解码并显示窗口里出现的画幅（最多 3 张）
  const cropWin = useMemo(
    () =>
      selectedIndex >= 0
        ? cropWindow(selectedIndex, items.length, settings.retainPct, settings.loop, template)
        : null,
    [selectedIndex, items.length, settings.retainPct, settings.loop, template],
  )
  // 窗口变了（选中 / 增删 / 首尾相连）就清掉上一次的解码失败提示：新窗口里未必还有那张图
  useEffect(() => {
    setCropDecodeError('')
  }, [cropWin])
  // 截取图预览解码失败：也必须撤掉首帧遮罩（任何耗时操作失败都要撤 loading），并说明是第几张
  const onCropDecodeError = useCallback(
    (failedIds: string[]) => {
      setCropPainted(true)
      const positions = failedIds.map((id) => items.findIndex((it) => it.id === id) + 1).filter((n) => n > 0)
      setCropDecodeError(
        positions.length
          ? `截取图预览解码失败（第 ${positions.join('、')} 张），请返回入口重新选择图片`
          : '截取图预览解码失败，请返回入口重新选择图片',
      )
    },
    [items],
  )
  // 删光后再加图：预览区整棵重新挂载、所有格子要重新解码，首帧遮罩应重新出现
  useEffect(() => {
    if (items.length === 0) {
      setStripPainted(false)
      setCropPainted(false)
    }
  }, [items.length])
  const stageItems = useMemo(
    () => (cropWin ? cropWin.frames.map((f) => items[f.index]).filter(Boolean) : []),
    [cropWin, items],
  )
  const renderCropCanvas = useCallback(
    (sources: HTMLImageElement[]) => {
      if (!cropWin) return { canvas: document.createElement('canvas'), rects: [] }
      const build = (withStyle: boolean) => {
        const images: (StripRenderImage | undefined)[] = []
        cropWin.frames.forEach((frame, position) => {
          const item = items[frame.index]
          const source = sources[position]
          if (item && source) {
            images[frame.index] = {
              source,
              srcW: item.width,
              srcH: item.height,
              transform: item.transform,
              view: item.view,
              id: item.id,
              ...(withStyle ? { styleSettings: item.styleSettings } : {}),
            }
          }
        })
        // 预览长边基准 1200px，大屏移动端 / 高 DPR 桌面端按展示尺寸 × DPR 提高；命中区只有中间画幅
        const aspect = cropWin.width / stripGeometry(template).filmWidth
        const previewLongEdge = stripCropPreviewMaxEdge(previewViewport, aspect)
        const density = cropPreviewDensity(cropWin, previewLongEdge)
        return {
          canvas: renderStripWindow(cropWin, density, images, template),
          rects: cropStageRects(cropWin, stripWindowLayout(cropWin, density, template)),
        }
      }
      if (cropInteracting) {
        // 连续手势进行中：先出未风格化画面（与今天同速），停稳后由计时器触发完整渲染
        return build(false)
      }
      try {
        const out = build(true)
        reportCropStyleError('')
        return out
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        if (!message.startsWith('风格化失败')) throw e
        // 风格化失败：保留未风格化画面并带原因提示，不中断编辑
        reportCropStyleError(message)
        return build(false)
      }
    },
    [cropWin, items, template, cropInteracting, reportCropStyleError, previewViewport],
  )

  // 两种导出的预计尺寸 = 降档序列的首档
  const stripEstimate = useMemo(
    () => (items.length > 0 ? stripExportPlan(items, template).steps[0] : null),
    [items, template],
  )
  const cropEstimate = useMemo(
    () => {
      if (selectedIndex < 0) return null
      const step = cropExportPlan(items, selectedIndex, settings, template).steps[0]
      if (!step) return null
      // 竖视图截取图导出时会整张逆时针转回竖图：导出条显示旋转后的预计宽高
      return items[selectedIndex]?.view === 'vertical'
        ? { ...step, width: step.height, height: step.width }
        : step
    },
    [items, selectedIndex, settings, template],
  )

  const canExport = busy === '' && items.length >= MIN_STRIP_PHOTOS

  const runExport = async (kind: Exclude<StripBusy, ''>) => {
    if (!canExport || selectedIndex < 0) return
    // 快照：导出全程只读这一批（列表项本身不可变，数组与设置各拷贝一层）
    const snapshot = items.slice()
    const snapshotSettings = { ...settings }
    const snapshotIndex = selectedIndex
    setBusy(kind)
    setProgress(null)
    setExportNotice('')
    setExportError('')
    try {
      const outcome =
        kind === 'export-strip'
          ? await exportFilmStrip(snapshot, template, { format, quality, onProgress: setProgress })
          : await exportFilmStripCrop(snapshot, snapshotIndex, snapshotSettings, template, {
              format,
              quality,
              onProgress: setProgress,
            })
      setExportNotice(
        saveTargetMessage(outcome.target, outcome.name) +
          (outcome.attempt > 0 ? `（原尺寸过大，已降档到 ${outcome.width}×${outcome.height}）` : ''),
      )
    } catch (e) {
      setExportError(e instanceof Error ? e.message : '导出失败')
    } finally {
      // 成功、失败都被取代一律撤掉加载态
      setBusy('')
      setProgress(null)
    }
  }

  // 批量导出截取图：按当前顺序逐张导出全部。桌面浏览器先选目标文件夹（与逐张批量导出一致），
  // 移动端 / 原生壳直接逐张落盘；整页遮罩显示「第 i / N 张」，导出期间相关控件全部禁用
  const runBatchCrops = async () => {
    if (busy !== '' || items.length < MIN_STRIP_PHOTOS) return
    let dir: FileSystemDirectoryHandle | null = null
    if (needsDirectoryPicker('files', canPickDirectory(), isMobileUi())) {
      try {
        dir = await pickDirectory()
      } catch (e) {
        setExportError(e instanceof Error ? e.message : '无法选择文件夹')
        return
      }
      // 用户取消目录选择：什么也不做（不算失败）
      if (!dir) return
    }
    const snapshot = items.slice()
    const snapshotSettings = { ...settings }
    setBusy('export-crops')
    setProgress(null)
    setBatchProgress({ done: 0, total: snapshot.length })
    setExportNotice('')
    setExportError('')
    try {
      const outcome = await exportFilmStripCrops(snapshot, snapshotSettings, template, {
        format,
        quality,
        directory: dir,
        onProgress: (done, total) => setBatchProgress({ done, total }),
      })
      const destination = dir
        ? `已保存 ${outcome.saved} 张到文件夹`
        : outcome.targets.every((target) => target === 'gallery')
          ? `已保存 ${outcome.saved} 张到相册`
          : outcome.targets.some((target) => target === 'share')
            ? `已导出 ${outcome.saved} 张（经分享面板）`
            : `已导出 ${outcome.saved} 张`
      // 单张失败不中断整批：结束时汇总提示是第几张失败
      const failed = outcome.failures.length
        ? `，第 ${outcome.failures.map((f) => f.index + 1).join('、')} 张失败`
        : ''
      setExportNotice(destination + failed)
    } catch (e) {
      setExportError(e instanceof Error ? e.message : '导出失败')
    } finally {
      // 成功、失败都被取代一律撤掉加载态
      setBusy('')
      setProgress(null)
      setBatchProgress(null)
    }
  }

  const retryNote =
    progress && progress.attempt > 0
      ? `（上一档${progress.previousReason ? `失败：${progress.previousReason}` : '未成功'}，降档重试 ${progress.width}×${progress.height}）`
      : ''
  const busyLabel =
    busy === 'export-strip'
      ? `正在导出拼接长图${progress && progress.done > 0 ? ` 第 ${progress.done} / ${progress.total} 张` : '…'}${retryNote}`
      : busy === 'export-crop'
        ? `正在导出截取图…${retryNote}`
        : busy === 'export-crops'
          ? `正在导出截取图${batchProgress ? ` 第 ${batchProgress.done} / ${batchProgress.total} 张` : '…'}`
          : ''

  return (
    <div className="app strip-page" aria-busy={busy !== '' || undefined}>
      <header className="header">
        <h1 className="header__title">Silverhalide · 片条：{items.length} 张</h1>
        <div className="header__controls">
          <button type="button" className="btn btn--small" onClick={onBack} disabled={busy !== ''}>
            返回入口
          </button>
        </div>
      </header>

      <input
        ref={addInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (!files.length || adding) return
          // 加图也是耗时操作：成功、失败都撤加载态，失败给中文原因（规则同入口导入）
          void (async () => {
            setAdding(true)
            try {
              await addFiles(files)
            } catch (e) {
              useFilmStripStore.getState().setNotice(e instanceof Error ? e.message : '照片导入失败')
            } finally {
              setAdding(false)
            }
          })()
        }}
      />

      <section className="panel collage-strip-panel strip-thumb-panel">
        <div className="collage-strip-label photo-list-head">
          <span>照片顺序（片条上的帧序{selectedIndex >= 0 ? `，当前选中第 ${selectedIndex + 1} 张` : ''}）</span>
          <ClearPhotosButton
            count={items.length}
            disabled={busy !== '' || adding}
            onClear={() => {
              settleCropStyleNow()
              clearAll()
            }}
          />
        </div>
        <SortableThumbStrip
          items={items}
          selectedId={selectedId}
          onSelect={selectItemSettled}
          onReorder={(from, to) => {
            settleCropStyleNow()
            reorderItems(from, to)
          }}
          onRemove={(id) => {
            settleCropStyleNow()
            removeItem(id)
          }}
          onAddClick={() => addInputRef.current?.click()}
          disabled={busy !== '' || adding}
        />
        {adding && <LoadingOverlay label="正在导入照片…" />}
      </section>

      {items.length > 0 && items.length < MIN_STRIP_PHOTOS && (
        <p className="entry__error" role="alert">
          至少需要 {MIN_STRIP_PHOTOS} 张图片才能导出
        </p>
      )}
      {storeNotice && <p className="cw-export-notice">{storeNotice}</p>}

      {items.length === 0 ? (
        <p className="notice">片条里没有图片了：点「+ 加图」添加，或返回入口重新选择</p>
      ) : (
        <div className="editor strip-editor">
          {/* 预览区：上为拼接长图（固定片高、横向滚动），下为当前选中图的截取图 */}
          <section className="panel strip-preview-panel">
            <div className="panel__head">
              <h2 className="panel__title">拼接长图 · {items.length} 张</h2>
            </div>
            <div className="strip-preview-frame">
              <FilmStripPreview
                items={items}
                selectedId={selectedId}
                onSelect={selectItemSettled}
                template={template}
                disabled={busy !== ''}
                onFirstPaint={onStripFirstPaint}
                onStyleError={setStripStyleError}
              />
              {!stripPainted && <LoadingOverlay label="正在生成预览…" />}
            </div>
            {stripStyleError && (
              <p className="entry__error" role="alert">
                {stripStyleError}
              </p>
            )}

            <div className="panel__head strip-preview-panel__crop-head">
              <h2 className="panel__title">
                截取图{selectedIndex >= 0 ? ` · 当前选中第 ${selectedIndex + 1} 张` : ''}
              </h2>
            </div>
            <div className="strip-preview-frame">
              {stageItems.length > 0 ? (
                <CollageStage
                  items={stageItems}
                  selectedId={selectedId}
                  lockSwap
                  renderPreviewCanvas={renderCropCanvas}
                  onSelect={selectItemSettled}
                  onTransformChange={onCropTransformChange}
                  onResetTransform={onCropResetTransform}
                  onPainted={onCropPainted}
                  onDecodeError={onCropDecodeError}
                />
              ) : (
                <p className="notice">没有可显示的画幅</p>
              )}
              {!cropPainted && <LoadingOverlay label="正在生成预览…" />}
            </div>
            {cropDecodeError && (
              <p className="entry__error" role="alert">
                {cropDecodeError}
              </p>
            )}
            {cropStyleError && (
              <p className="entry__error" role="alert">
                {cropStyleError}
              </p>
            )}
            {selectedIndex >= 0 && items[selectedIndex]?.view === 'vertical' && (
              <p className="panel__hint">当前为竖视图，导出截取图时会转回竖图</p>
            )}
            <p className="panel__hint">
              点缩略图或长图里的格子切换当前选中图 · 在截取图中间画幅拖动可平移取景，双指/滚轮缩放，双击复位 ·
              两侧露出的相邻图只展示
            </p>
          </section>

          <div className="collage-side">
            <section className="panel">
              <div className="panel__head">
                <h2 className="panel__title">齿孔</h2>
              </div>
              <div className="square-settings">
                <div className="square-settings__row">
                  <span className="square-settings__label">齿孔样式</span>
                  <TwoOptionToggle
                    value={String(settings.perfStyle)}
                    options={PERF_STYLE_OPTIONS}
                    onChange={(value) => {
                      settleCropStyleNow()
                      setSettings({ perfStyle: Number(value) as PerfStyleId })
                    }}
                    ariaLabel="齿孔样式"
                    title="整条共用一个齿孔样式：样式1 为现有孔形，样式2 为圆角竖长孔；两种样式孔色一致"
                    disabled={busy !== ''}
                  />
                </div>
                <label className="square-settings__row">
                  <span className="square-settings__label">胶片边缘仿真</span>
                  <ToggleSwitch
                    label="胶片边缘仿真"
                    checked={edgeSimulationOn}
                    onChange={(e) => {
                      settleCropStyleNow()
                      setEdgeSimulationAll(e.target.checked)
                    }}
                    disabled={busy !== ''}
                  />
                </label>
              </div>
            </section>

            {selectedItem && (
              <section className="panel">
                <div className="panel__head">
                  <h2 className="panel__title">当前图片 · 第 {selectedIndex + 1} 张</h2>
                </div>
                <div className="square-settings">
                  <div className="square-settings__row">
                    <span className="square-settings__label">视图</span>
                    <TwoOptionToggle
                      value={selectedItem.view}
                      options={VIEW_OPTIONS}
                      onChange={(value) => {
                        settleCropStyleNow()
                        setItemView(selectedItem.id, value)
                      }}
                      ariaLabel="视图"
                      title="竖视图把照片顺时针转 90° 躺着放进画幅；切换视图会复位这张图的取景"
                      disabled={busy !== ''}
                    />
                  </div>
                </div>
                <StyleSettingsPanel
                  settings={selectedItem.styleSettings ?? EDGE_SIMULATION_STYLE}
                  onChange={(patch) => {
                    settleCropStyleNow()
                    setItemStyleSettings(selectedItem.id, patch)
                  }}
                  disabled={busy !== ''}
                />
                <ApplyStyleToOthers
                  key={selectedItem.id}
                  itemId={selectedItem.id}
                  count={items.length}
                  disabled={busy !== ''}
                />
              </section>
            )}

            <section className="panel">
              <div className="panel__head">
                <h2 className="panel__title">截取图设置</h2>
              </div>
              <div className="square-settings">
                <label className="square-settings__row">
                  <span className="square-settings__label">两侧保留宽度</span>
                  <input
                    type="range"
                    min={STRIP_RETAIN_MIN}
                    max={STRIP_RETAIN_MAX}
                    step={1}
                    value={settings.retainPct}
                    disabled={busy !== ''}
                    onChange={(e) => {
                      settleCropStyleNow()
                      setSettings({ retainPct: Number(e.target.value) })
                    }}
                  />
                  <span className="square-settings__value">{settings.retainPct}%</span>
                </label>
                <p className="panel__hint">
                  两侧各露出相邻图画幅的 {settings.retainPct}%（约{' '}
                  {((IMAGE_W_MM * settings.retainPct) / 100).toFixed(1)}mm）
                </p>
                <label className="strip-check">
                  <input
                    type="checkbox"
                    checked={settings.loop}
                    disabled={busy !== ''}
                    onChange={(e) => {
                      settleCropStyleNow()
                      setSettings({ loop: e.target.checked })
                    }}
                  />
                  <span>首尾相连</span>
                  <span className="strip-check__note">首图左侧为尾图、尾图右侧为首图，只影响截取图</span>
                </label>
              </div>
            </section>

            <section className="panel">
              <div className="panel__head">
                <h2 className="panel__title">导出</h2>
                <span className="panel__hint-inline">按源图像素；长边封顶 16384</span>
              </div>
              <div className="export-bar cw-export-bar">
                <label className="export-bar__format">
                  格式
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'jpeg' | 'png')}
                    disabled={busy !== ''}
                  >
                    <option value="jpeg">JPG</option>
                    <option value="png">PNG</option>
                  </select>
                </label>
                {format === 'jpeg' && (
                  <label className="export-bar__quality">
                    画质
                    <input
                      type="range"
                      min={Math.round(MIN_JPEG_QUALITY * 100)}
                      max={100}
                      step={5}
                      value={Math.round(quality * 100)}
                      disabled={busy !== ''}
                      onChange={(e) => setQuality(Number(e.target.value) / 100)}
                    />
                    <span className="export-bar__quality-value">{Math.round(quality * 100)}%</span>
                  </label>
                )}
              </div>

              <div className="strip-export-row">
                <div className="strip-export-row__info">
                  <strong>拼接长图</strong>
                  <span className="export-bar__dims">
                    {stripEstimate ? `约 ${stripEstimate.width}×${stripEstimate.height}px · 整条一张` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!canExport}
                  onClick={() => void runExport('export-strip')}
                >
                  {busy === 'export-strip' ? '导出中…' : '导出拼接长图'}
                </button>
              </div>

              <div className="strip-export-row">
                <div className="strip-export-row__info">
                  <strong>截取图</strong>
                  <span className="export-bar__dims">
                    {cropEstimate ? `约 ${cropEstimate.width}×${cropEstimate.height}px · 只导出当前选中` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!canExport}
                  onClick={() => void runExport('export-crop')}
                >
                  {busy === 'export-crop' ? '导出中…' : '导出截取图'}
                </button>
              </div>

              <div className="strip-export-row">
                <div className="strip-export-row__info">
                  <strong>批量截取图</strong>
                  <span className="strip-export-row__count">共 {items.length} 张 · 逐张保存</span>
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!canExport}
                  onClick={() => void runBatchCrops()}
                >
                  {busy === 'export-crops' ? '导出中…' : '批量导出截取图'}
                </button>
              </div>

              {exportNotice && <p className="cw-export-notice">{exportNotice}</p>}
              {exportError && (
                <p className="entry__error" role="alert">
                  {exportError}
                </p>
              )}
            </section>
          </div>
        </div>
      )}

      {busy && <LoadingOverlay page label={busyLabel} />}
    </div>
  )
}
