import { useCallback, useMemo, useRef, useState } from 'react'
import {
  BG_PRESETS,
  COLLAGE_ASPECT_PRESETS,
  collageCanvasSize,
  exportCollageCanvas,
  getCollageAspectRatio,
  getLayoutsForCount,
  renderGridCollage,
  type CollageLayout,
} from '../lib/collage'
import { getPreviewImage } from '../lib/image'
import { DEFAULT_JPEG_QUALITY, MIN_JPEG_QUALITY } from '../lib/render'
import type { SaveTarget } from '../lib/save'
import { useCollageStore } from '../store/collage'
import { CollageStage } from './CollageStage'
import { SortableThumbStrip } from './SortableThumbStrip'

type MobileToolTab = 'layout' | 'frame' | 'order' | 'export'

function saveTargetMessage(target: SaveTarget, name: string): string {
  if (target === 'gallery') return `已保存到相册：${name}`
  if (target === 'share') return `已拉起系统分享/保存面板：${name}`
  return `已导出：${name}`
}

/** 版式缩略线框图：直观预览等大 / 大小混排几何结构 */
function LayoutMiniIcon({ layout }: { layout: CollageLayout }) {
  return (
    <span className="collage-layout-btn__icon" aria-hidden="true">
      {layout.slots.map((s, idx) => (
        <span
          key={idx}
          className="collage-layout-btn__cell"
          style={{
            left: `${s.x * 100}%`,
            top: `${s.y * 100}%`,
            width: `${s.w * 100}%`,
            height: `${s.h * 100}%`,
          }}
        />
      ))}
    </span>
  )
}

export function CollagePage() {
  const items = useCollageStore((s) => s.items)
  const selectedId = useCollageStore((s) => s.selectedId)
  const swapSourceId = useCollageStore((s) => s.swapSourceId)
  const layoutId = useCollageStore((s) => s.layoutId)
  const settings = useCollageStore((s) => s.settings)
  const loading = useCollageStore((s) => s.loading)
  const storeNotice = useCollageStore((s) => s.notice)

  const addFiles = useCollageStore((s) => s.addFiles)
  const replaceCellFile = useCollageStore((s) => s.replaceCellFile)
  const removeItem = useCollageStore((s) => s.removeItem)
  const clearAll = useCollageStore((s) => s.clearAll)
  const selectItem = useCollageStore((s) => s.selectItem)
  const toggleSwapMode = useCollageStore((s) => s.toggleSwapMode)
  const swapItems = useCollageStore((s) => s.swapItems)
  const reorderItems = useCollageStore((s) => s.reorderItems)
  const moveItem = useCollageStore((s) => s.moveItem)
  const setLayoutId = useCollageStore((s) => s.setLayoutId)
  const setSettings = useCollageStore((s) => s.setSettings)
  const setItemTransform = useCollageStore((s) => s.setItemTransform)
  const resetItemTransform = useCollageStore((s) => s.resetItemTransform)
  const resetSettings = useCollageStore((s) => s.resetSettings)

  const [mobileTab, setMobileTab] = useState<MobileToolTab>('layout')
  const [dragOver, setDragOver] = useState(false)
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg')
  const [quality, setQuality] = useState(DEFAULT_JPEG_QUALITY)
  const [exporting, setExporting] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const [exportError, setExportError] = useState('')

  const addInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  const layouts = useMemo(() => getLayoutsForCount(items.length), [items.length])
  const activeLayout = useMemo(
    () => layouts.find((l) => l.id === layoutId) ?? layouts[0] ?? null,
    [layouts, layoutId],
  )
  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  )
  const selectedIdx = useMemo(
    () => items.findIndex((i) => i.id === selectedId),
    [items, selectedId],
  )

  const aspect = getCollageAspectRatio(settings.aspectId)
  const outDims = collageCanvasSize(aspect, settings.exportShortEdge)

  const renderPreviewCanvas = useCallback(
    (sources: HTMLImageElement[]) => {
      const slots = activeLayout?.slots ?? []
      return renderGridCollage(
        items.map((it, idx) => ({
          source: sources[idx],
          srcW: it.width,
          srcH: it.height,
          transform: it.transform,
        })),
        slots,
        settings,
        960,
      )
    },
    [items, activeLayout, settings],
  )

  const handleExport = async () => {
    if (!items.length || !activeLayout || exporting) return
    setExporting(true)
    setExportNotice('')
    setExportError('')
    try {
      const sources = await Promise.all(items.map((it) => getPreviewImage(it.url)))
      const { canvas } = renderGridCollage(
        items.map((it, idx) => ({
          source: sources[idx],
          srcW: it.width,
          srcH: it.height,
          transform: it.transform,
        })),
        activeLayout.slots,
        settings,
      )
      const { target, name } = await exportCollageCanvas(canvas, 'collage', format, quality)
      setExportNotice(saveTargetMessage(target, name))
    } catch (e) {
      setExportError(e instanceof Error ? e.message : '拼图导出失败')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="collage-workspace">
      <input
        ref={addInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f && selectedId) void replaceCellFile(selectedId, f)
          e.target.value = ''
        }}
      />

      {items.length === 0 ? (
        <div
          className={`dropzone${dragOver ? ' dropzone--over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => addInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              addInputRef.current?.click()
            }
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            void addFiles(Array.from(e.dataTransfer.files))
          }}
        >
          <span className="dropzone__icon">🧩</span>
          <strong>{loading ? '正在导入照片…' : '点击选择多张照片开始宫格拼图'}</strong>
          <span className="dropzone__hint">
            支持任意张数（4 / 6 / 9 宫格等大与大小混排齐全）· 支持拖拽调序 · 纯本地处理
          </span>
          {storeNotice && <span className="export-bar__notice">{storeNotice}</span>}
        </div>
      ) : (
        <div className="editor cw-editor collage-editor">
          {/* 左侧（移动端顶部吸顶）：实时拼图预览舞台 */}
          <section
            className={`panel collage-preview-panel${dragOver ? ' is-drop-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              void addFiles(Array.from(e.dataTransfer.files))
            }}
          >
            <div className="panel__head">
              <h2 className="panel__title">
                拼图预览（{items.length} 张 · {activeLayout?.name ?? '自适应'}）
              </h2>
              <div className="panel__controls">
                <button
                  type="button"
                  className="btn btn--tiny"
                  onClick={() => addInputRef.current?.click()}
                  disabled={loading || exporting}
                >
                  + 加图
                </button>
                <button
                  type="button"
                  className="btn btn--tiny"
                  onClick={() => {
                    if (window.confirm(`确定清空全部 ${items.length} 张拼图照片吗？`)) clearAll()
                  }}
                  disabled={exporting}
                >
                  清空
                </button>
              </div>
            </div>

            <CollageStage
              items={items}
              selectedId={selectedId}
              swapSourceId={swapSourceId}
              renderPreviewCanvas={renderPreviewCanvas}
              onSelect={selectItem}
              onSwap={swapItems}
              onTransformChange={setItemTransform}
              onResetTransform={resetItemTransform}
            />

            <p className="panel__hint">
              拖左上角「⠿ 序号」（或格内长按）可跨格互换 · 选中后单指拖移构图 · 双指/滚轮缩放
            </p>

            {/* 桌面端在左栏直接展示拖拽排序条与单格工具；移动端收纳进「顺序与微调」子标签避免顶掉预览 */}
            <div className={`collage-order-block${mobileTab === 'order' ? ' is-mobile-open' : ''}`}>
              {selectedItem && (
                <div className="collage-cell-toolbar">
                  <div className="collage-cell-toolbar__head">
                    <span className="collage-cell-toolbar__title">
                      第 {selectedIdx + 1} 格：{selectedItem.name}
                    </span>
                    <div className="collage-cell-toolbar__btns">
                      <button
                        type="button"
                        className={`btn btn--tiny${swapSourceId === selectedItem.id ? ' is-active' : ''}`}
                        onClick={() => toggleSwapMode(selectedItem.id)}
                        disabled={items.length < 2}
                      >
                        {swapSourceId === selectedItem.id ? '请点目标格…' : '⇄ 点选互换'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => moveItem(selectedItem.id, -1)}
                        disabled={selectedIdx <= 0}
                      >
                        ← 前移
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => moveItem(selectedItem.id, 1)}
                        disabled={selectedIdx < 0 || selectedIdx >= items.length - 1}
                      >
                        后移 →
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => replaceInputRef.current?.click()}
                      >
                        换图
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => resetItemTransform(selectedItem.id)}
                      >
                        复位
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => removeItem(selectedItem.id)}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                  <label className="square-settings__row">
                    <span className="square-settings__label">本格画面缩放</span>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      step={0.05}
                      value={selectedItem.transform.zoom}
                      onChange={(e) =>
                        setItemTransform(selectedItem.id, { zoom: Number(e.target.value) })
                      }
                    />
                    <span className="square-settings__value">
                      {selectedItem.transform.zoom.toFixed(2)}×
                    </span>
                  </label>
                </div>
              )}

              <div className="collage-strip-label">按住缩略图左右拖动即可调整顺序：</div>
              <SortableThumbStrip
                items={items}
                selectedId={selectedId}
                onSelect={selectItem}
                onReorder={reorderItems}
                onRemove={removeItem}
                onAddClick={() => addInputRef.current?.click()}
              />
            </div>

            {storeNotice && <p className="cw-export-notice">{storeNotice}</p>}
          </section>

          {/* 移动端专用紧凑底部功能切换栏（桌面端自动隐藏，展示完整右栏） */}
          <div className="mobile-tool-tabs" role="tablist" aria-label="拼图编辑项切换">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'layout'}
              className={`mobile-tool-tabs__btn${mobileTab === 'layout' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('layout')}
            >
              版式 ({layouts.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'frame'}
              className={`mobile-tool-tabs__btn${mobileTab === 'frame' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('frame')}
            >
              比例与边框
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'order'}
              className={`mobile-tool-tabs__btn${mobileTab === 'order' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('order')}
            >
              拖拽调序
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'export'}
              className={`mobile-tool-tabs__btn${mobileTab === 'export' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('export')}
            >
              导出保存
            </button>
          </div>

          {/* 右侧控制区 */}
          <div className="collage-side">
            <section
              className={
                'panel collage-ctrl-panel' +
                (mobileTab === 'layout' || mobileTab === 'frame' ? ' is-mobile-open' : '')
              }
            >
              <div className={`collage-sub-group${mobileTab === 'layout' ? ' is-mobile-open' : ''}`}>
                <div className="panel__head">
                  <h2 className="panel__title">
                    版式模板（{items.length} 宫格 · 共 {layouts.length} 款）
                  </h2>
                  <button type="button" className="btn btn--tiny" onClick={resetSettings}>
                    恢复默认
                  </button>
                </div>
                <div className="collage-layout-grid" role="group" aria-label="拼图版式选择">
                  {layouts.map((layout) => {
                    const active = activeLayout?.id === layout.id
                    return (
                      <button
                        key={layout.id}
                        type="button"
                        className={`collage-layout-btn${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => setLayoutId(layout.id)}
                      >
                        <LayoutMiniIcon layout={layout} />
                        <span className="collage-layout-btn__name">{layout.name}</span>
                        <span className="collage-layout-btn__tag">
                          {layout.kind === 'equal' ? '等大' : '大小混排'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className={`collage-sub-group${mobileTab === 'frame' ? ' is-mobile-open' : ''}`}>
                <div className="collage-section-label">画布比例</div>
                <div className="cw-ratios" role="group" aria-label="拼图画布比例">
                  {COLLAGE_ASPECT_PRESETS.map((preset) => {
                    const active = settings.aspectId === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`btn btn--tiny${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        title={preset.desc}
                        onClick={() => setSettings({ aspectId: preset.id })}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>

                <div className="collage-section-label">
                  <span>边距与圆角</span>
                  <button
                    type="button"
                    className="btn btn--tiny"
                    onClick={() => setSettings({ paddingPct: 0, gapPct: 0, radiusPct: 0 })}
                  >
                    无缝零边距
                  </button>
                </div>
                <div className="square-settings">
                  <label className="square-settings__row">
                    <span className="square-settings__label">外框边距</span>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      value={settings.paddingPct}
                      onChange={(e) => setSettings({ paddingPct: Number(e.target.value) })}
                    />
                    <span className="square-settings__value">{settings.paddingPct.toFixed(1)}%</span>
                  </label>
                  <label className="square-settings__row">
                    <span className="square-settings__label">格子间距</span>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.2}
                      value={settings.gapPct}
                      onChange={(e) => setSettings({ gapPct: Number(e.target.value) })}
                    />
                    <span className="square-settings__value">{settings.gapPct.toFixed(1)}%</span>
                  </label>
                  <label className="square-settings__row">
                    <span className="square-settings__label">画面圆角</span>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={1}
                      value={settings.radiusPct}
                      onChange={(e) => setSettings({ radiusPct: Number(e.target.value) })}
                    />
                    <span className="square-settings__value">{settings.radiusPct}%</span>
                  </label>
                </div>

                <div className="collage-section-label">背景颜色</div>
                <div className="collage-bg-row">
                  {BG_PRESETS.map((bg) => (
                    <button
                      key={bg.hex}
                      type="button"
                      className={`cw-swatch${settings.bgColor.toLowerCase() === bg.hex ? ' is-selected' : ''}`}
                      style={{ background: bg.hex }}
                      title={`${bg.label} (${bg.hex})`}
                      aria-label={bg.label}
                      onClick={() => setSettings({ bgColor: bg.hex })}
                    />
                  ))}
                  <label className="cw-color">
                    <input
                      type="color"
                      value={settings.bgColor}
                      onChange={(e) => setSettings({ bgColor: e.target.value })}
                      aria-label="自定义背景颜色"
                    />
                    <span>{settings.bgColor.toUpperCase()}</span>
                  </label>
                </div>
              </div>
            </section>

            <section
              className={`panel collage-ctrl-panel${mobileTab === 'export' ? ' is-mobile-open' : ''}`}
            >
              <div className="panel__head">
                <h2 className="panel__title">导出拼图</h2>
                <span className="panel__hint-inline">
                  输出 {outDims.w}×{outDims.h}px
                </span>
              </div>
              <div className="export-bar cw-export-bar">
                <label className="export-bar__format">
                  清晰度
                  <select
                    value={settings.exportShortEdge}
                    onChange={(e) => setSettings({ exportShortEdge: Number(e.target.value) })}
                    disabled={exporting}
                  >
                    <option value={1440}>标准 1440p</option>
                    <option value={2160}>超清 2160p</option>
                    <option value={3240}>原画 3240p</option>
                  </select>
                </label>
                <label className="export-bar__format">
                  格式
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'jpeg' | 'png')}
                    disabled={exporting}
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
                      disabled={exporting}
                      onChange={(e) => setQuality(Number(e.target.value) / 100)}
                    />
                    <span className="export-bar__quality-value">{Math.round(quality * 100)}%</span>
                  </label>
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void handleExport()}
                  disabled={exporting || items.length === 0}
                >
                  {exporting ? '导出中…' : '导出拼图'}
                </button>
              </div>
              {exportNotice && <p className="cw-export-notice">{exportNotice}</p>}
              {exportError && <p className="entry__error">{exportError}</p>}
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
