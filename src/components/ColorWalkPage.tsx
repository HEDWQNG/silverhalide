import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cropPixelAspect,
  defaultCrop,
  isFullCrop,
  normToPixels,
  type NormRect,
} from '../lib/crop'
import { colorWalkOutputSize, todayIso } from '../lib/colorWalk'
import { exportColorWalkImage } from '../lib/colorWalkExport'
import { extractMediaPalette, prepareColorWalkMedia } from '../lib/colorWalkMedia'
import { getPreviewImage, releasePreviewImage } from '../lib/image'
import { DEFAULT_JPEG_QUALITY, MIN_JPEG_QUALITY } from '../lib/render'
import type { SaveTarget } from '../lib/save'
import { useColorWalkStore } from '../store/colorWalk'
import { ColorWalkPreview } from './ColorWalkPreview'
import { CropBox } from './CropBox'
import { LoadingOverlay } from './LoadingOverlay'

type Busy = '' | 'import' | 'palette' | 'image'
type PaintTarget = 'color1' | 'color2'

function targetLabel(target: SaveTarget): string {
  if (target === 'gallery') return '已保存到相册（Pictures/Silverhalide）'
  if (target === 'share') return '已打开分享面板'
  return '已导出'
}

/** 裁剪快捷比例；aspect=null 表示原始比例（整张照片） */
const CROP_RATIOS: ReadonlyArray<{ label: string; aspect: number | null }> = [
  { label: '原始比例', aspect: null },
  { label: '3:2', aspect: 3 / 2 },
  { label: '4:3', aspect: 4 / 3 },
  { label: '16:9', aspect: 16 / 9 },
  { label: '1:1', aspect: 1 },
  { label: '2:1', aspect: 2 },
]

/** 自由拖动后与快捷比例相差小于该值时也高亮 */
const CROP_RATIO_EPSILON = 0.01

/** ColorWalk 编辑页：照片 + 自动取色 + 标题/日期/设备/分割/字号，导出图片 */
export function ColorWalkPage({ onBack }: { onBack: () => void }) {
  const media = useColorWalkStore((s) => s.media)
  const settings = useColorWalkStore((s) => s.settings)
  const crop = useColorWalkStore((s) => s.crop)
  const palette = useColorWalkStore((s) => s.palette)
  const loadMedia = useColorWalkStore((s) => s.loadMedia)
  const setSettings = useColorWalkStore((s) => s.setSettings)
  const setCrop = useColorWalkStore((s) => s.setCrop)
  const applyPalette = useColorWalkStore((s) => s.applyPalette)
  const setColors = useColorWalkStore((s) => s.setColors)
  const randomColors = useColorWalkStore((s) => s.randomColors)
  const resetSettings = useColorWalkStore((s) => s.resetSettings)

  // 已解码的照片元素（预览与导出共用）
  const [source, setSource] = useState<HTMLImageElement | null>(null)
  const [busy, setBusy] = useState<Busy>('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [format, setFormat] = useState<'jpeg' | 'png'>('png')
  const [quality, setQuality] = useState(DEFAULT_JPEG_QUALITY)
  const [paintTarget, setPaintTarget] = useState<PaintTarget>('color1')
  // 最近点击的快捷比例（带照片 URL，换图后自动失效）
  const [selectedRatio, setSelectedRatio] = useState<{ url: string; label: string } | null>(null)

  const fileRef = useRef<HTMLInputElement>(null)

  // 图片源：复用预览解码缓存
  useEffect(() => {
    setSource(null)
    if (!media) return
    let cancelled = false
    getPreviewImage(media.url)
      .then((img) => {
        if (!cancelled) setSource(img)
      })
      .catch(() => {
        if (!cancelled) {
          setSource(null)
          setError('照片预览加载失败，请重新导入')
        }
      })
    return () => {
      cancelled = true
    }
  }, [media])

  // 切换/离开时释放预览缓存（store 负责释放 objectURL）
  useEffect(() => {
    const url = media?.url
    return () => {
      if (url) releasePreviewImage(url)
    }
  }, [media?.url])

  const importFile = useCallback(
    async (file?: File | null) => {
      if (!file || busy) return
      setBusy('import')
      setError('')
      setNotice('')
      try {
        const { media: next, palette: colors } = await prepareColorWalkMedia(file)
        loadMedia(next, colors)
        if (!colors.length) setNotice('未能自动取色，可用色板或颜色选择器手动设置背景色')
      } catch (e) {
        setError(e instanceof Error ? e.message : '照片加载失败')
      } finally {
        setBusy('')
      }
    },
    [busy, loadMedia],
  )

  const autoPick = async () => {
    if (!media || busy) return
    setBusy('palette')
    setError('')
    setNotice('')
    try {
      const colors = await extractMediaPalette(media)
      if (!colors.length) {
        setError('没有提取到可用颜色，请手动调整背景色')
      } else {
        applyPalette(colors)
        setNotice('已从画面重新提取配色')
      }
    } catch {
      setError('自动取色失败，请手动调整背景色')
    } finally {
      setBusy('')
    }
  }

  const cropRect = media ? normToPixels(crop, media.width, media.height) : null
  const dims = cropRect ? colorWalkOutputSize(cropRect, settings.split) : null
  const ready = !!media && !!source

  const runImage = async () => {
    if (!ready || !source || !media || busy) return
    setBusy('image')
    setError('')
    setNotice('')
    try {
      const { target, name } = await exportColorWalkImage(source, media, settings, crop, {
        format,
        quality,
      })
      setNotice(`${targetLabel(target)}：${name}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '图片导出失败')
    } finally {
      setBusy('')
    }
  }

  const openPicker = () => {
    if (busy) return
    fileRef.current?.click()
  }

  const pickColor = (hex: string) => {
    if (paintTarget === 'color1') setColors(hex, settings.color2)
    else setColors(settings.color1, hex)
  }

  const disabled = busy !== ''
  const today = todayIso()
  const dateIsToday = settings.date === today
  const dateIsExif = !!media?.exifDate && settings.date === media.exifDate
  const dateHidden = !settings.date

  // 快捷比例高亮：优先保留刚点击的按钮；自由拖动后按当前裁剪比例推导
  const cropFull = isFullCrop(crop)
  const cropAspectValue = media ? cropPixelAspect(crop, media.width, media.height) : 1
  const derivedRatio = cropFull
    ? '原始比例'
    : CROP_RATIOS.find(
        (r) => r.aspect !== null && Math.abs(cropAspectValue - r.aspect) < CROP_RATIO_EPSILON,
      )?.label ?? null
  const activeRatio =
    selectedRatio && media && selectedRatio.url === media.url ? selectedRatio.label : derivedRatio

  const handleCropChange = (next: NormRect) => {
    setCrop(next)
    // 手动拖动/缩放后不再锁定快捷按钮，改按实际比例推导
    setSelectedRatio(null)
  }

  const applyCropPreset = (label: string, aspect: number | null) => {
    if (!media || busy) return
    setCrop(
      aspect === null ? { x: 0, y: 0, w: 1, h: 1 } : defaultCrop(media.width, media.height, aspect),
    )
    setSelectedRatio({ url: media.url, label })
  }

  const handleReset = () => {
    resetSettings()
    setSelectedRatio(null)
  }

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">ColorWalk</h1>
        <div className="header__controls">
          {media && <span className="header__note">照片：{media.name}</span>}
          <button type="button" className="btn btn--small" onClick={onBack} disabled={disabled}>
            返回入口
          </button>
        </div>
      </header>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void importFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      <main className="editor cw-editor">
        <section className="panel">
          <div className="panel__head">
            <h2 className="panel__title">效果预览</h2>
            <span className="panel__hint-inline">{dims ? `输出 ${dims.w}×${dims.h}px` : '动态画幅'}</span>
          </div>
          <div
            className={`cw-stage${dragOver ? ' is-over' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={media ? '点击更换照片' : '上传照片'}
            onClick={openPicker}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                openPicker()
              }
            }}
            onDragOver={(e) => {
              e.preventDefault()
              if (!busy) setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              void importFile(e.dataTransfer.files[0])
            }}
          >
            {media && source ? (
              <ColorWalkPreview
                source={source}
                settings={settings}
                crop={crop}
                mediaWidth={media.width}
                mediaHeight={media.height}
                className="cw-stage__canvas"
              />
            ) : (
              <div className="cw-stage__empty">
                <span className="cw-stage__icon">🎨</span>
                <span>{media ? '正在读取画面…' : '点击或拖入照片'}</span>
              </div>
            )}
            <span className="cw-stage__hint">
              {media ? '点击画面换图 · 拖入文件也可替换' : '支持 JPG/PNG/WebP'}
            </span>
            {/* 导入 / 预览解码：舞台上盖「半透明遮罩 + 转圈 + 文案」 */}
            {busy === 'import' && <LoadingOverlay label="正在读取照片…" />}
            {!busy && media && !source && !error && <LoadingOverlay label="正在读取画面…" />}
          </div>
          <p className="panel__hint">照片仅在本地处理 · 自动取色来自当前画面</p>
        </section>

        <section className="panel">
          <div className="panel__head">
            <h2 className="panel__title">排版与配色</h2>
            <button
              type="button"
              className="btn btn--small"
              onClick={handleReset}
              disabled={disabled || !media}
              title="恢复默认标题、日期、设备、分割、字号与自动配色（保留当前照片）"
            >
              重置
            </button>
          </div>

          <div className="cw-field">
            <label className="cw-field__label" htmlFor="cw-title">
              标题
            </label>
            <input
              id="cw-title"
              className="cw-input"
              type="text"
              value={settings.title}
              placeholder="输入标题（可留空）"
              disabled={disabled}
              onChange={(e) => setSettings({ title: e.target.value })}
            />
          </div>

          <div className="cw-field cw-field--date">
            <label className="cw-field__label" htmlFor="cw-date">
              日期
            </label>
            <input
              id="cw-date"
              className="cw-input cw-input--date"
              type="date"
              value={settings.date}
              disabled={disabled}
              title="默认取照片 EXIF 拍摄日期，无 EXIF 时用今天"
              onChange={(e) => setSettings({ date: e.target.value })}
            />
            <button
              type="button"
              className={`btn btn--tiny${dateIsToday ? ' is-active' : ''}`}
              aria-pressed={dateIsToday}
              disabled={disabled}
              onClick={() => setSettings({ date: today })}
            >
              今天
            </button>
            {media?.exifDate && (
              <button
                type="button"
                className={`btn btn--tiny${dateIsExif ? ' is-active' : ''}`}
                aria-pressed={dateIsExif}
                disabled={disabled}
                onClick={() => setSettings({ date: media.exifDate })}
              >
                拍摄日
              </button>
            )}
            <button
              type="button"
              className={`btn btn--tiny${dateHidden ? ' is-active' : ''}`}
              aria-pressed={dateHidden}
              disabled={disabled}
              onClick={() => setSettings({ date: '' })}
            >
              不显示
            </button>
          </div>

          <div className="cw-field">
            <label className="cw-field__label" htmlFor="cw-device">
              拍摄设备
            </label>
            <label className="cw-device-toggle">
              <input
                type="checkbox"
                checked={settings.showDevice}
                disabled={disabled}
                onChange={(e) => setSettings({ showDevice: e.target.checked })}
              />
              显示
            </label>
            <input
              id="cw-device"
              className="cw-input"
              type="text"
              value={settings.device}
              placeholder="默认读取照片 EXIF，可自定义"
              disabled={disabled}
              onChange={(e) => setSettings({ device: e.target.value })}
            />
          </div>
          <p className="cw-field-hint">
            日期默认取照片 EXIF 拍摄日期（无 EXIF 时用今天），有 EXIF 时可在「今天/拍摄日」间切换；设备名称来自
            EXIF，可手动修改。
          </p>
          <div className="cw-field cw-field--range">
            <label className="cw-field__label" htmlFor="cw-split">
              分割比例
            </label>
            <input
              id="cw-split"
              type="range"
              min={20}
              max={75}
              step={1}
              value={Math.round(settings.split * 100)}
              disabled={disabled}
              title="上方渐变区与照片区的高度比；照片保持完整，画幅高度随之变化"
              onChange={(e) => setSettings({ split: Number(e.target.value) / 100 })}
            />
            <span className="cw-field__value">
              {Math.round(settings.split * 100)} / {100 - Math.round(settings.split * 100)}
            </span>
          </div>

          <div className="cw-field cw-field--range">
            <label className="cw-field__label" htmlFor="cw-font">
              字体大小
            </label>
            <input
              id="cw-font"
              type="range"
              min={12}
              max={72}
              step={1}
              value={settings.fontSize}
              disabled={disabled}
              onChange={(e) => setSettings({ fontSize: Number(e.target.value) })}
            />
            <span className="cw-field__value">{settings.fontSize}px</span>
          </div>

          <div className="cw-colors">
            <span className="cw-field__label">背景颜色</span>
            <div className="cw-colors__row">
              <label className="cw-color">
                <input
                  type="color"
                  value={settings.color1}
                  disabled={disabled}
                  onChange={(e) => setColors(e.target.value, settings.color2)}
                  aria-label="渐变起点颜色"
                />
                <span>{settings.color1.toUpperCase()}</span>
              </label>
              <input
                className="cw-colors__ratio"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={settings.colorRatio}
                disabled={disabled}
                onChange={(e) => setSettings({ colorRatio: Number(e.target.value) })}
                aria-label="渐变混合比例"
                title="渐变终点与起点的混合比例"
              />
              <label className="cw-color">
                <input
                  type="color"
                  value={settings.color2}
                  disabled={disabled}
                  onChange={(e) => setColors(settings.color1, e.target.value)}
                  aria-label="渐变终点颜色"
                />
                <span>{settings.color2.toUpperCase()}</span>
              </label>
            </div>

            <div className="cw-palette">
              {/* 自动取色：色板区盖加载遮罩（按钮原本就按 busy 禁用） */}
              {busy === 'palette' && <LoadingOverlay label="正在提取配色…" />}
              <div className="cw-palette__head">
                <div className="cw-paint-target" role="group" aria-label="色板点击目标">
                  <button
                    type="button"
                    className={paintTarget === 'color1' ? 'is-active' : ''}
                    onClick={() => setPaintTarget('color1')}
                  >
                    设为起点
                  </button>
                  <button
                    type="button"
                    className={paintTarget === 'color2' ? 'is-active' : ''}
                    onClick={() => setPaintTarget('color2')}
                  >
                    设为终点
                  </button>
                </div>
                <div className="cw-palette__actions">
                  <button type="button" className="btn btn--tiny" onClick={autoPick} disabled={disabled || !media}>
                    {busy === 'palette' ? '取色中…' : '自动提取'}
                  </button>
                  <button type="button" className="btn btn--tiny" onClick={randomColors} disabled={disabled || !media}>
                    随机配色
                  </button>
                </div>
              </div>
              <div className="cw-swatches">
                {palette.length === 0 && <span className="cw-swatches__empty">暂无取色结果</span>}
                {palette.map((hex) => {
                  const selected = hex === settings.color1 || hex === settings.color2
                  return (
                    <button
                      key={hex}
                      type="button"
                      className={`cw-swatch${selected ? ' is-selected' : ''}`}
                      style={{ background: hex }}
                      disabled={disabled}
                      title={`${hex}（点击设为${paintTarget === 'color1' ? '起点' : '终点'}）`}
                      aria-label={`使用颜色 ${hex}`}
                      onClick={() => pickColor(hex)}
                    />
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="panel cw-crop-panel">
          <div className="panel__head">
            <h2 className="panel__title">裁剪（自由比例）</h2>
            <span className="panel__hint-inline">快捷比例居中取最大区域</span>
          </div>
          <div className="cw-ratios" role="group" aria-label="裁剪比例快捷按钮">
            {CROP_RATIOS.map((ratio) => {
              const active = activeRatio === ratio.label
              return (
                <button
                  key={ratio.label}
                  type="button"
                  className={`btn btn--tiny${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  disabled={disabled || !media}
                  onClick={() => applyCropPreset(ratio.label, ratio.aspect)}
                >
                  {ratio.label}
                </button>
              )
            })}
          </div>
          <div className={`cropper-wrap cw-cropper${disabled ? ' is-disabled' : ''}`}>
            {media && (
              <CropBox
                image={media.url}
                imgW={media.width}
                imgH={media.height}
                crop={crop}
                onChange={handleCropChange}
                free
              />
            )}
          </div>
          <p className="panel__hint">
            横图默认展示整张照片 · 竖图初始按不超过 9:16 自动调整分割比例、必要时居中裁剪 · 拖动四边/四角自由裁剪 ·
            双击复位整图
          </p>
        </section>

        <section className="panel cw-export-panel">
          <div className="panel__head">
            <h2 className="panel__title">导出</h2>
            <span className="panel__hint-inline">{dims ? `图片 ${dims.w}×${dims.h}` : '图片 —'}</span>
          </div>
          <div className="export-bar cw-export-bar">
            <label className="export-bar__format">
              格式
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as 'jpeg' | 'png')}
                disabled={disabled}
              >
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
                  value={Math.round(quality * 100)}
                  disabled={disabled}
                  onChange={(e) => setQuality(Number(e.target.value) / 100)}
                  aria-label="JPG 编码质量百分比"
                />
                <span className="export-bar__quality-value">{Math.round(quality * 100)}%</span>
              </label>
            )}
            <button type="button" className="btn btn--primary" onClick={runImage} disabled={!ready || disabled}>
              {busy === 'image' ? '导出中…' : '导出图片'}
            </button>
          </div>
          <p className="panel__hint">
            按照片裁剪区原图宽度导出（1000–3000px，长边上限 4800px），画幅随裁剪与分割比例变化；
            JPG 只压缩体积，PNG 无损。
          </p>
          {notice && (
            <p className="cw-export-notice" role="status">
              {notice}
            </p>
          )}
        </section>
      </main>

      {/* 错误固定在视口底部：导入/取色/导出失败时无论滚到哪里都能看到 */}
      {error && (
        <p className="cw-error-toast" role="alert">
          {error}
        </p>
      )}

      {/* 导出是耗时操作：整页盖遮罩并拦截操作（控件原本就按 busy 禁用） */}
      {busy === 'image' && <LoadingOverlay page label="正在导出图片…" />}
    </div>
  )
}