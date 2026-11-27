import { SQUARE_LINE_MAX, SQUARE_MARGIN_MAX } from '../templates/presets'
import type { FilmTemplate } from '../templates/types'
import { useStore, type ImageItem } from '../store/useStore'

interface SquareSettingsProps {
  item: ImageItem
  /** 已物化覆盖值的方形模板（square 规格存在） */
  template: FilmTemplate
}

/**
 * 方形边框双滑块：长边白框厚度（窄白边）+ 黑线厚度，均占画布边长百分比。
 * 值 = 该图覆盖值 ?? 模板默认；边框二（line=false）隐藏黑线滑块。
 */
export function SquareSettings({ item, template }: SquareSettingsProps) {
  const setItemSquareSettings = useStore((s) => s.setItemSquareSettings)
  const spec = template.square
  if (!spec) return null
  const settings = item.squareSettings ?? spec
  return (
    <div className="square-settings">
      <label
        className="square-settings__row"
        title="长边方向两端到画布边缘的白框厚度（占画布边长百分比）；宽白边由图片比例自动导出"
      >
        <span className="square-settings__label">长边白框厚度</span>
        <input
          type="range"
          min={0}
          max={SQUARE_MARGIN_MAX}
          step={0.1}
          value={settings.marginPct}
          onChange={(e) => setItemSquareSettings(item.id, { marginPct: Number(e.target.value) })}
          aria-label="长边距离边缘白框厚度百分比"
        />
        <span className="square-settings__value">{settings.marginPct.toFixed(1)}%</span>
      </label>
      {spec.line && (
        <label className="square-settings__row" title="图片边缘黑色线条厚度（占画布边长百分比）">
          <span className="square-settings__label">黑线厚度</span>
          <input
            type="range"
            min={0}
            max={SQUARE_LINE_MAX}
            step={0.05}
            value={settings.linePct}
            onChange={(e) => setItemSquareSettings(item.id, { linePct: Number(e.target.value) })}
            aria-label="黑色线条厚度百分比"
          />
          <span className="square-settings__value">{settings.linePct.toFixed(2)}%</span>
        </label>
      )}
    </div>
  )
}