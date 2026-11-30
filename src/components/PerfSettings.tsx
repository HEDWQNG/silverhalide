import { PERF_SOFTNESS_DEFAULT, PERF_SOFTNESS_MAX } from '../templates/presets'
import type { FilmTemplate } from '../templates/types'
import { useStore, type ImageItem } from '../store/useStore'

interface PerfSettingsProps {
  item: ImageItem
  /** 已物化覆盖值的胶片模板（perf 规格存在） */
  template: FilmTemplate
}

/**
 * 胶片齿孔柔化滑块：控制齿孔边缘羽化过渡与背光漫射微光晕强度（0..100，默认 50）。
 */
export function PerfSettings({ item, template }: PerfSettingsProps) {
  const setItemPerfSettings = useStore((s) => s.setItemPerfSettings)
  if (!template.perf) return null
  const softness = item.perfSettings?.softness ?? template.perf.softness ?? PERF_SOFTNESS_DEFAULT
  return (
    <div className="square-settings">
      <label
        className="square-settings__row"
        title="调节齿孔切口边缘羽化过渡与扫描背光微漫射光晕（0% 锐利边缘，50% 自然透扫，100% 柔和光晕）"
      >
        <span className="square-settings__label">齿孔边缘柔化</span>
        <input
          type="range"
          min={0}
          max={PERF_SOFTNESS_MAX}
          step={1}
          value={softness}
          onChange={(e) => setItemPerfSettings(item.id, { softness: Number(e.target.value) })}
          aria-label="齿孔边缘柔化度百分比"
        />
        <span className="square-settings__value">{Math.round(softness)}%</span>
      </label>
    </div>
  )
}
