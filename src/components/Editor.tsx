import { useCallback, useEffect, useMemo, useState } from 'react'
import { getTemplate } from '../templates/presets'
import {
  cropRatio,
  cropRatioLabel,
  orientTemplate,
  resolveOrientation,
  withPerfSettings,
  withSquareSettings,
} from '../templates/geometry'
import { PREVIEW_MAX_EDGE } from '../lib/export'
import {
  useSelectedItem,
  useStore,
  type PerfSettings as PerfSettingsOverride,
  type SquareSettings as SquareSettingsOverride,
} from '../store/useStore'
import { CropBox } from './CropBox'
import { FramedCanvas } from './FramedCanvas'
import { OrientationToggle } from './OrientationPicker'
import { PerfSettings } from './PerfSettings'
import { TemplatePicker } from './TemplatePicker'
import { PreviewOverlay } from './PreviewOverlay'
import { SquareSettings } from './SquareSettings'

/** 按选中图自身边框与方向取有效模板，并物化方形/齿孔滑块覆盖值（useMemo 稳定引用，避免预览 effect 空转） */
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
  return useMemo(
    () =>
      withPerfSettings(
        withSquareSettings(orientTemplate(getTemplate(templateId), resolveOrientation(mode, w, h)), squareSettings),
        perfSettings,
      ),
    [templateId, mode, w, h, squareSettings, perfSettings],
  )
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
  const [applied, setApplied] = useState<{
    templateId: string
    count: number
    squareSettings?: SquareSettingsOverride
    perfSettings?: PerfSettingsOverride
  } | null>(null)

  // 回执只在当前图边框与滑块均未再变动时展示，避免误导
  const settingsUnchanged =
    applied?.squareSettings?.marginPct === squareSettings?.marginPct &&
    applied?.squareSettings?.linePct === squareSettings?.linePct &&
    applied?.perfSettings?.softness === perfSettings?.softness
  const receipt =
    applied?.templateId === templateId && settingsUnchanged ? `已套用到其他 ${applied.count} 张图片` : ''

  return (
    <div className="panel__actions">
      <button
        type="button"
        className="btn btn--small"
        disabled={otherCount === 0}
        title="把当前图片的边框与滑块参数应用到其他全部图片，不改各图朝向"
        onClick={() =>
          setApplied({ templateId, squareSettings, perfSettings, count: applyTemplateToOthers(itemId) })
        }
      >
        应用至其他图片
      </button>
      <span className="panel__actions-note" role="status">
        {receipt || (otherCount === 0 ? '没有其他图片' : '同步边框与参数设置，不改各图朝向')}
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
  const template = useOrientedTemplate()

  if (!item || item.status !== 'ready') return null
  return (
    <section className="panel">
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
              title="只调整当前图片的朝向"
            />
          </div>
        </div>
      </div>
      <ApplyToOthers key={item.id} itemId={item.id} templateId={item.templateId} />
      {template.perf && <PerfSettings item={item} template={template} />}
      {template.square && <SquareSettings item={item} template={template} />}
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
  const [fullscreen, setFullscreen] = useState(false)
  const closeFullscreen = useCallback(() => setFullscreen(false), [])

  const ready = !!item && item.status === 'ready'

  // 切换图片时退出全屏，避免全屏展示与选中项错位
  useEffect(() => {
    setFullscreen(false)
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
    <section className="panel">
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
        {item && ready && <FramedCanvas item={item} template={template} maxEdge={PREVIEW_MAX_EDGE} className="preview-canvas" />}
      </div>
      {fullscreen && item && ready && (
        <PreviewOverlay item={item} template={template} onClose={closeFullscreen} />
      )}
    </section>
  )
}
