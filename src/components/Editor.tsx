import { useCallback, useEffect, useMemo, useState } from 'react'
import { getTemplate } from '../templates/presets'
import {
  cropRatio,
  cropRatioLabel,
  orientTemplate,
  resolveOrientation,
  withCameraSettings,
  withPerfSettings,
  withSquareSettings,
  withStyleSettings,
} from '../templates/geometry'
import { cameraStyle, effectiveCameraSettings, type CameraStyle } from '../lib/cameraSettings'
import { defaultStyleSettingsForTemplate, styleSeedFromId, styleSettingsEqual } from '../lib/filmStyle'
import { framedPreviewMaxEdge, usePreviewViewport } from '../lib/previewQuality'
import type { StyleSettings } from '../templates/types'
import {
  useSelectedItem,
  useStore,
  type PerfSettings as PerfSettingsOverride,
  type SquareSettings as SquareSettingsOverride,
} from '../store/useStore'
import { CameraFrameSettings } from './CameraFrameSettings'
import { CropBox } from './CropBox'
import { FramedCanvas } from './FramedCanvas'
import { OrientationToggle } from './OrientationPicker'
import { PerfSettings } from './PerfSettings'
import { TemplatePicker } from './TemplatePicker'
import { PreviewOverlay } from './PreviewOverlay'
import { SquareSettings } from './SquareSettings'
import { StyleSettings as StyleSettingsPanel } from './StyleSettings'

/**
 * 按选中图自身边框与方向取有效模板，并物化方形/齿孔滑块与相机相框的覆盖值。
 * 依赖只列用到的字段（都是 store 里引用稳定的值）：裁剪等无关字段变化不会产生新模板，避免预览 effect 空转。
 */
function useOrientedTemplate() {
  const item = useSelectedItem()
  // 未选中任何图片时的兜底模板（此时裁剪面板不渲染，仅保证 hook 入参合法）
  const defaultTemplateId = useStore((s) => s.templateId)
  const templateId = item?.templateId ?? defaultTemplateId
  const mode = item?.orientation ?? 'auto'
  const w = item?.width ?? 0
  const h = item?.height ?? 0
  const squareSettings = item?.squareSettings
  const perfSettings = item?.perfSettings
  const cameraSettings = item?.cameraSettings
  const exif = item?.exif
  const styleSettings = item?.styleSettings ?? defaultStyleSettingsForTemplate(templateId)
  const itemId = item?.id ?? templateId
  return useMemo(
    () =>
      withCameraSettings(
        withStyleSettings(
          withPerfSettings(
            withSquareSettings(orientTemplate(getTemplate(templateId), resolveOrientation(mode, w, h)), squareSettings),
            perfSettings,
          ),
          styleSettings,
          styleSeedFromId(itemId),
        ),
        // 非相机模板恒等返回；相机相框无覆盖值时由自身 EXIF 推导默认，只在依赖变化时重算
        effectiveCameraSettings({ cameraSettings, exif }),
      ),
    [templateId, mode, w, h, squareSettings, perfSettings, styleSettings, itemId, cameraSettings, exif],
  )
}

/**
 * 相机相框样式是否一致（机型 / 保留原图区块 / 模糊类型与强度 / 相机名与四项参数的显隐）：
 * 逐字段比较 CameraStyle，新增样式字段时无需再改这里；任一方缺省（源图不是相机相框）视为未变。
 */
function sameCameraStyle(a?: CameraStyle, b?: CameraStyle): boolean {
  if (!a || !b) return true
  return (Object.keys(a) as Array<keyof CameraStyle>).every((key) => a[key] === b[key])
}

interface ApplyToOthersProps {
  itemId: string
  templateId: string
}

/**
 * 「应用至其他图片」：把当前图的边框与参数设置套用到其余图片（不改各图朝向），原地给出回执。
 * 调用方按图片 id 挂载：切换图片即重新挂载，回执自动清空。
 */
function ApplyToOthers({ itemId, templateId }: ApplyToOthersProps) {
  const applyTemplateToOthers = useStore((s) => s.applyTemplateToOthers)
  const otherCount = useStore((s) => Math.max(0, s.items.length - 1))
  const squareSettings = useStore((s) => s.items.find((i) => i.id === itemId)?.squareSettings)
  const perfSettings = useStore((s) => s.items.find((i) => i.id === itemId)?.perfSettings)
  const cameraSettings = useStore((s) => s.items.find((i) => i.id === itemId)?.cameraSettings)
  const exif = useStore((s) => s.items.find((i) => i.id === itemId)?.exif)
  const styleSettings = useStore((s) => s.items.find((i) => i.id === itemId)?.styleSettings)
  const [applied, setApplied] = useState<{
    templateId: string
    count: number
    squareSettings?: SquareSettingsOverride
    perfSettings?: PerfSettingsOverride
    /** 应用时的相机相框样式快照；源图不是相机相框时缺省 */
    cameraStyle?: CameraStyle
    styleSettings?: StyleSettings
  } | null>(null)

  // 相机相框有效样式（覆盖值 ?? 由自身 EXIF 推导的默认），与「应用至其他图片」实际同步的字段一致
  const style = cameraStyle(effectiveCameraSettings({ cameraSettings, exif }))
  // 回执只在当前图边框与滑块均未再变动时展示，避免误导
  const settingsUnchanged =
    applied?.squareSettings?.marginPct === squareSettings?.marginPct &&
    applied?.squareSettings?.linePct === squareSettings?.linePct &&
    applied?.perfSettings?.softness === perfSettings?.softness &&
    applied?.perfSettings?.style === perfSettings?.style &&
    styleSettingsEqual(applied?.styleSettings, styleSettings) &&
    sameCameraStyle(applied?.cameraStyle, style)
  const receipt =
    applied?.templateId === templateId && settingsUnchanged ? `已套用到其他 ${applied.count} 张图片` : ''

  // 没有其他图片时整行隐藏（无可套用对象，不再以禁用按钮占位）
  if (otherCount === 0) return null

  return (
    <div className="panel__actions">
      <button
        type="button"
        className="btn btn--small"
        title="把当前图片的边框与滑块参数应用到其他全部图片，不改各图朝向；相机相框只同步机型与版式设置，相机名与拍摄参数保留各图自身"
        onClick={() =>
          setApplied({
            templateId,
            squareSettings,
            perfSettings,
            styleSettings,
            cameraStyle: getTemplate(templateId).camera ? style : undefined,
            count: applyTemplateToOthers(itemId),
          })
        }
      >
        应用至其他图片
      </button>
      <span className="panel__actions-note" role="status">
        {receipt || '同步边框与参数设置，不改各图朝向'}
      </span>
    </div>
  )
}

/** 裁剪器：锁定模板比例，拖动内部平移、拖动四边/四角缩放 */
export function CropPanel() {
  const item = useSelectedItem()
  const setCrop = useStore((s) => s.setCrop)
  const setItemTemplate = useStore((s) => s.setItemTemplate)
  const setItemOrientation = useStore((s) => s.setItemOrientation)
  const setItemStyleSettings = useStore((s) => s.setItemStyleSettings)
  const template = useOrientedTemplate()

  if (!item || item.status !== 'ready') return null
  return (
    <section className="panel panel--crop">
      <div className="panel__head">
        {/* 标题标注裁剪框实际锁定的比例：方形模板锁源图比例（输出恒 1:1 由预览/导出尺寸体现） */}
        <h2 className="panel__title">裁剪（{cropRatioLabel(template, item.width, item.height)}）</h2>
        <div className="panel__controls">
          <label className="panel__control panel__control--template">
            <span className="panel__control-label">本图边框</span>
            <TemplatePicker
              value={item.templateId}
              onChange={(id) => setItemTemplate(item.id, id)}
            />
          </label>
          <div className="panel__control panel__control--orientation">
            <span className="panel__control-label">本图方向</span>
            <OrientationToggle
              value={item.orientation}
              onChange={(mode) => setItemOrientation(item.id, mode)}
              ariaLabel="本图方向"
              title={
                template.camera
                  ? '纵向 = 左右分栏，横向 = 上下分栏；只调整当前图片'
                  : '只调整当前图片的朝向'
              }
            />
          </div>
        </div>
      </div>
      <ApplyToOthers key={item.id} itemId={item.id} templateId={item.templateId} />
      {template.perf && <PerfSettings item={item} template={template} />}
      {template.perf && (
        <StyleSettingsPanel
          settings={item.styleSettings ?? defaultStyleSettingsForTemplate(item.templateId)}
          onChange={(patch) => setItemStyleSettings(item.id, patch)}
        />
      )}
      {template.square && <SquareSettings item={item} template={template} />}
      {template.camera && <CameraFrameSettings item={item} template={template} />}
      <div className="cropper-wrap">
        <CropBox
          image={item.url}
          imgW={item.width}
          imgH={item.height}
          aspect={cropRatio(template, item.width, item.height)}
          crop={item.crop}
          onChange={(c) => setCrop(item.id, c)}
        />
      </div>
      <p className="panel__hint">拖动裁剪框移动 · 拖动四边/四角缩放 · 双击复位</p>
    </section>
  )
}

/** 实时效果预览：与导出共用同一渲染管线，支持全屏查看 */
export function PreviewPanel() {
  const item = useSelectedItem()
  const template = useOrientedTemplate()
  const previewViewport = usePreviewViewport()
  // 按展示尺寸 × DPR 估算预览长边：大屏移动端 / 高 DPR 桌面端比基准 1200 更清晰
  const previewMaxEdge = framedPreviewMaxEdge(previewViewport)
  const [fullscreen, setFullscreen] = useState(false)
  // 预览渲染错误（如相机素材加载失败）：由 FramedCanvas 回传，重渲染成功或切换图片时清空
  const [renderError, setRenderError] = useState('')
  const closeFullscreen = useCallback(() => setFullscreen(false), [])

  const ready = !!item && item.status === 'ready'

  // 切换图片时退出全屏并清掉上一张的错误提示，避免全屏展示 / 报错与选中项错位
  useEffect(() => {
    setFullscreen(false)
    setRenderError('')
  }, [item?.id])

  // 空格快捷键打开全屏：跳过重复按键/已被处理的事件；焦点在交互元素（输入框/按钮/链接等）上时
  // 让空格走原生语义不劫持；命中时阻止默认行为防页面滚动
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.code !== 'Space') return
      if (e.repeat || e.defaultPrevented || !ready || fullscreen) return
      const t = e.target
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName))
      ) {
        return
      }
      e.preventDefault()
      setFullscreen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [ready, fullscreen])

  return (
    <section className="panel panel--preview">
      <div className="panel__head">
        <h2 className="panel__title">效果预览</h2>
        <button
          type="button"
          className="btn btn--small"
          onClick={() => setFullscreen(true)}
          disabled={!ready}
          aria-label="全屏预览"
          title="快捷键：空格"
        >
          全屏预览
        </button>
      </div>
      <div className="preview-wrap">
        {item && ready && (
          <FramedCanvas
            item={item}
            template={template}
            maxEdge={previewMaxEdge}
            className="preview-canvas"
            onError={setRenderError}
          />
        )}
      </div>
      {renderError && (
        <p className="preview-error" role="alert">
          {renderError}
        </p>
      )}
      {fullscreen && item && ready && (
        <PreviewOverlay item={item} template={template} onClose={closeFullscreen} />
      )}
    </section>
  )
}
