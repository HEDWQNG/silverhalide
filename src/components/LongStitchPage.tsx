import { useCallback, useMemo, useRef, useState } from 'react'
import {
  BG_PRESETS,
  computeLongStitchLayout,
  exportCollageCanvas,
  renderLongStitch,
  STITCH_ITEM_ASPECTS,
  type LongStitchSettings,
} from '../lib/collage'
import { getPreviewImage } from '../lib/image'
import { DEFAULT_JPEG_QUALITY, MIN_JPEG_QUALITY } from '../lib/render'
import type { SaveTarget } from '../lib/save'
import { useLongStitchStore } from '../store/collage'
import { CollageStage } from './CollageStage'
import { SortableThumbStrip } from './SortableThumbStrip'

type MobileStitchTab = 'preset' | 'border' | 'order' | 'export'

function saveTargetMessage(target: SaveTarget, name: string): string {
  if (target === 'gallery') return `已保存到相册：${name}`
  if (target === 'share') return `已拉起系统分享/保存面板：${name}`
  return `已导出：${name}`
}

const STITCH_STYLE_PRESETS: ReadonlyArray<{
  id: string
  label: string
  desc: string
  patch: Partial<LongStitchSettings>
}> = [
  {
    id: 'cinema-black',
    label: '🎬 电影宽幅黑底',
    desc: '2.35:1 宽银幕 + 电影黑边，3 张横图拼出电影叙事感',
    patch: {
      direction: 'vertical',
      itemAspectId: '2.35:1',
      paddingPct: 3.5,
      gapPct: 1.8,
      radiusPct: 0,
      bgColor: '#000000',
    },
  },
  {
    id: 'phone-16x9',
    label: '📱 手机满屏三连 (16:9)',
    desc: '3 张 16:9 横图竖拼 ≈ 9:15.2，完美铺满手机竖屏',
    patch: {
      direction: 'vertical',
      itemAspectId: '16:9',
      paddingPct: 0,
      gapPct: 0.6,
      radiusPct: 0,
      bgColor: '#000000',
    },
  },
  {
    id: 'album-3x2',
    label: '📷 相机白框三连 (3:2)',
    desc: '3 张 3:2 原片竖拼 = 9:18 竖屏 + 纯白画册留白',
    patch: {
      direction: 'vertical',
      itemAspectId: '3:2',
      paddingPct: 3,
      gapPct: 1.5,
      radiusPct: 0,
      bgColor: '#ffffff',
    },
  },
  {
    id: 'raw-stack',
    label: '📐 原图无裁切长拼',
    desc: '完全保留每张照片原始比例，等宽顺次拼接',
    patch: {
      direction: 'vertical',
      itemAspectId: 'original',
      paddingPct: 2,
      gapPct: 1.2,
      radiusPct: 0,
      bgColor: '#ffffff',
    },
  },
]

function describeRatio(w: number, h: number): string {
  if (!w || !h) return ''
  if (h >= w) {
    const r = ((h / w) * 9).toFixed(1).replace(/\.0$/, '')
    return `竖屏约 9:${r}`
  }
  const r = ((w / h) * 9).toFixed(1).replace(/\.0$/, '')
  return `横屏约 ${r}:9`
}

export function LongStitchPage() {
  const items = useLongStitchStore((s) => s.items)
  const selectedId = useLongStitchStore((s) => s.selectedId)
  const swapSourceId = useLongStitchStore((s) => s.swapSourceId)
  const settings = useLongStitchStore((s) => s.settings)
  const loading = useLongStitchStore((s) => s.loading)
  const storeNotice = useLongStitchStore((s) => s.notice)

  const addFiles = useLongStitchStore((s) => s.addFiles)
  const replaceCellFile = useLongStitchStore((s) => s.replaceCellFile)
  const removeItem = useLongStitchStore((s) => s.removeItem)
  const clearAll = useLongStitchStore((s) => s.clearAll)
  const selectItem = useLongStitchStore((s) => s.selectItem)
  const toggleSwapMode = useLongStitchStore((s) => s.toggleSwapMode)
  const swapItems = useLongStitchStore((s) => s.swapItems)
  const reorderItems = useLongStitchStore((s) => s.reorderItems)
  const moveItem = useLongStitchStore((s) => s.moveItem)
  const setSettings = useLongStitchStore((s) => s.setSettings)
  const setItemTransform = useLongStitchStore((s) => s.setItemTransform)
  const resetItemTransform = useLongStitchStore((s) => s.resetItemTransform)
  const resetSettings = useLongStitchStore((s) => s.resetSettings)

  const [mobileTab, setMobileTab] = useState<MobileStitchTab>('preset')
  const [dragOver, setDragOver] = useState(false)
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg')
  const [quality, setQuality] = useState(DEFAULT_JPEG_QUALITY)
  const [exporting, setExporting] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const [exportError, setExportError] = useState('')

  const addInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  )
  const selectedIdx = useMemo(
    () => items.findIndex((i) => i.id === selectedId),
    [items, selectedId],
  )

  const outLayout = useMemo(
    () =>
      computeLongStitchLayout(
        items.map((it) => ({ width: it.width, height: it.height })),
        settings,
      ),
    [items, settings],
  )

  const renderPreviewCanvas = useCallback(
    (sources: HTMLImageElement[]) =>
      renderLongStitch(
        items.map((it, idx) => ({
          source: sources[idx],
          srcW: it.width,
          srcH: it.height,
          transform: it.transform,
        })),
        settings,
        960,
      ),
    [items, settings],
  )

  const handleExport = async () => {
    if (!items.length || exporting) return
    setExporting(true)
    setExportNotice('')
    setExportError('')
    try {
      const sources = await Promise.all(items.map((it) => getPreviewImage(it.url)))
      const { canvas } = renderLongStitch(
        items.map((it, idx) => ({
          source: sources[idx],
          srcW: it.width,
          srcH: it.height,
          transform: it.transform,
        })),
        settings,
      )
      const { target, name } = await exportCollageCanvas(canvas, 'stitch', format, quality)
      setExportNotice(saveTargetMessage(target, name))
    } catch (e) {
      setExportError(e instanceof Error ? e.message : '长拼图导出失败')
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
          <span className="dropzone__icon">🎞️</span>
          <strong>{loading ? '正在导入照片…' : '点击选择 3 张（或多张）横屏照片拼成竖屏图'}</strong>
          <span className="dropzone__hint">
            专为「横屏照片竖向三连拼图 · 手机全屏观看」设计 · 支持拖拽调序与构图微调
          </span>
          {storeNotice && <span className="export-bar__notice">{storeNotice}</span>}
        </div>
      ) : (
        <div className="editor cw-editor collage-editor">
          {/* 左侧（移动端顶部吸顶）：实时竖屏/长卷预览舞台 */}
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
                预览（{items.length} 张 · {describeRatio(outLayout.canvasW, outLayout.canvasH)}）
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
                    if (window.confirm(`确定清空全部 ${items.length} 张照片吗？`)) clearAll()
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
              拖左上角「⠿ 序号」可上下换位 · 选中后单指拖移构图 · 双指/滚轮缩放
            </p>

            <div className={`collage-order-block${mobileTab === 'order' ? ' is-mobile-open' : ''}`}>
              {selectedItem && (
                <div className="collage-cell-toolbar">
                  <div className="collage-cell-toolbar__head">
                    <span className="collage-cell-toolbar__title">
                      第 {selectedIdx + 1} 张：{selectedItem.name}
                    </span>
                    <div className="collage-cell-toolbar__btns">
                      <button
                        type="button"
                        className={`btn btn--tiny${swapSourceId === selectedItem.id ? ' is-active' : ''}`}
                        onClick={() => toggleSwapMode(selectedItem.id)}
                        disabled={items.length < 2}
                      >
                        {swapSourceId === selectedItem.id ? '请点目标图…' : '⇄ 点选互换'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => moveItem(selectedItem.id, -1)}
                        disabled={selectedIdx <= 0}
                      >
                        {settings.direction === 'vertical' ? '↑ 上移' : '← 左移'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--tiny"
                        onClick={() => moveItem(selectedItem.id, 1)}
                        disabled={selectedIdx < 0 || selectedIdx >= items.length - 1}
                      >
                        {settings.direction === 'vertical' ? '↓ 下移' : '右移 →'}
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
                    <span className="square-settings__label">本图缩放</span>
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

              <div className="collage-strip-label">按住缩略图左右拖动即可调整拼接顺序：</div>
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

          {/* 移动端紧凑切换栏 */}
          <div className="mobile-tool-tabs" role="tablist" aria-label="长拼图编辑项切换">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'preset'}
              className={`mobile-tool-tabs__btn${mobileTab === 'preset' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('preset')}
            >
              风格与比例
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'border'}
              className={`mobile-tool-tabs__btn${mobileTab === 'border' ? ' is-active' : ''}`}
              onClick={() => setMobileTab('border')}
            >
              留白与底色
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

          <div className="collage-side">
            <section
              className={
                'panel collage-ctrl-panel' +
                (mobileTab === 'preset' || mobileTab === 'border' ? ' is-mobile-open' : '')
              }
            >
              <div className={`collage-sub-group${mobileTab === 'preset' ? ' is-mobile-open' : ''}`}>
                <div className="panel__head">
                  <h2 className="panel__title">长拼图排版（横图拼竖屏利器）</h2>
                  <button type="button" className="btn btn--tiny" onClick={resetSettings}>
                    默认设置
                  </button>
                </div>

                <div className="collage-section-label">一键风格预设</div>
                <div className="stitch-preset-grid">
                  {STITCH_STYLE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="stitch-preset-btn"
                      title={p.desc}
                      onClick={() => setSettings(p.patch)}
                    >
                      <strong>{p.label}</strong>
                      <span>{p.desc}</span>
                    </button>
                  ))}
                </div>

                <div className="collage-section-label">拼接方向</div>
                <div className="cw-ratios" role="group" aria-label="长拼图方向">
                  <button
                    type="button"
                    className={`btn btn--tiny${settings.direction === 'vertical' ? ' is-active' : ''}`}
                    aria-pressed={settings.direction === 'vertical'}
                    onClick={() => setSettings({ direction: 'vertical' })}
                  >
                    竖向长图（横屏拼竖屏）
                  </button>
                  <button
                    type="button"
                    className={`btn btn--tiny${settings.direction === 'horizontal' ? ' is-active' : ''}`}
                    aria-pressed={settings.direction === 'horizontal'}
                    onClick={() => setSettings({ direction: 'horizontal' })}
                  >
                    横向长卷（左右拼接）
                  </button>
                </div>

                <div className="collage-section-label">单张画面比例</div>
                <div className="cw-ratios" role="group" aria-label="单张照片裁剪比例">
                  {STITCH_ITEM_ASPECTS.map((asp) => {
                    const active = settings.itemAspectId === asp.id
                    return (
                      <button
                        key={asp.id}
                        type="button"
                        className={`btn btn--tiny${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => setSettings({ itemAspectId: asp.id })}
                      >
                        {asp.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className={`collage-sub-group${mobileTab === 'border' ? ' is-mobile-open' : ''}`}>
                <div className="collage-section-label">
                  <span>留白与间距</span>
                  <button
                    type="button"
                    className="btn btn--tiny"
                    onClick={() => setSettings({ paddingPct: 0, gapPct: 0, radiusPct: 0 })}
                  >
                    零边距无缝
                  </button>
                </div>
                <div className="square-settings">
                  <label className="square-settings__row">
                    <span className="square-settings__label">外框留白</span>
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
                    <span className="square-settings__label">图片间距</span>
                    <input
                      type="range"
                      min={0}
                      max={8}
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
                      max={20}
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
                <h2 className="panel__title">导出长拼图</h2>
                <span className="panel__hint-inline">
                  输出 {outLayout.canvasW}×{outLayout.canvasH}px
                </span>
              </div>
              <div className="export-bar cw-export-bar">
                <label className="export-bar__format">
                  画幅宽度
                  <select
                    value={settings.crossAxisPx}
                    onChange={(e) => setSettings({ crossAxisPx: Number(e.target.value) })}
                    disabled={exporting}
                  >
                    <option value={1440}>标准 1440px</option>
                    <option value={2160}>超清 2160px</option>
                    <option value={3000}>原画 3000px</option>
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
                  {exporting ? '导出中…' : '导出长拼图'}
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
