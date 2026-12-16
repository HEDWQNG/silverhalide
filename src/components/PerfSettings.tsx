import { PERF_SOFTNESS_DEFAULT, PERF_SOFTNESS_MAX } from '../templates/presets'
import type { FilmTemplate, PerfStyleId } from '../templates/types'
import { defaultStyleSettingsForTemplate } from '../lib/filmStyle'
import { useStore, type ImageItem } from '../store/useStore'
import { ToggleSwitch } from './ToggleSwitch'
import { TwoOptionToggle } from './TwoOptionToggle'

interface PerfSettingsProps {
  item: ImageItem
  /** 已物化覆盖值的胶片模板（perf 规格存在） */
  template: FilmTemplate
}

/**
 * 胶片齿孔设置：齿孔样式、胶片边缘仿真（与齿孔样式同级）与边缘柔化滑块（0..100，默认 50）。
 */
export function PerfSettings({ item, template }: PerfSettingsProps) {
  const setItemPerfSettings = useStore((s) => s.setItemPerfSettings)
  const setItemStyleSettings = useStore((s) => s.setItemStyleSettings)
  if (!template.perf) return null
  const softness = item.perfSettings?.softness ?? template.perf.softness ?? PERF_SOFTNESS_DEFAULT
  // 当前有效齿孔样式：逐图设置优先，其次模板默认（135 黑边 / XPan 黑边默认样式2），都没有则为样式1
  const style = item.perfSettings?.style ?? template.perf?.style ?? 1
  const styleSettings = item.styleSettings ?? defaultStyleSettingsForTemplate(item.templateId)
  return (
    <div className="square-settings">
      <div className="square-settings__row">
        <span className="square-settings__label">齿孔样式</span>
        <TwoOptionToggle
          value={String(style)}
          options={[
            { value: '1', label: '样式1' },
            { value: '2', label: '样式2' },
          ]}
          onChange={(value) => setItemPerfSettings(item.id, { style: Number(value) as PerfStyleId })}
          ariaLabel="齿孔样式"
          title="样式1 为现有孔形；样式2 为圆角竖长孔；两种样式孔色一致"
        />
      </div>
      {template.imageArea && (
        <label className="square-settings__row">
          <span className="square-settings__label">胶片边缘仿真</span>
          <ToggleSwitch
            label="胶片边缘仿真"
            checked={styleSettings.edgeSimulation}
            onChange={(e) => setItemStyleSettings(item.id, { edgeSimulation: e.target.checked })}
          />
        </label>
      )}
      <label
        className="square-settings__row"
        title="调节齿孔切口边缘羽化过渡与扫描背光微漫射光晕（0% 锐利边缘，50% 自然透扫，100% 柔和光晕）"
      >
        <span className="square-settings__label">齿孔边缘柔化</span>
        <input
          type="range"
          min={0}
          max={PERF_SOFTNESS_MAX}
          step={5}
          value={softness}
          onChange={(e) => setItemPerfSettings(item.id, { softness: Number(e.target.value) })}
          aria-label="齿孔边缘柔化度百分比"
        />
        <span className="square-settings__value">{Math.round(softness)}%</span>
      </label>
    </div>
  )
}
