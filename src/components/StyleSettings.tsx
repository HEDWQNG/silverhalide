import type { StyleSettings as StyleSettingsValue } from '../templates/types'

interface StyleSettingsProps {
  settings: StyleSettingsValue
  onChange: (patch: Partial<StyleSettingsValue>) => void
  /** 整体禁用（导出中 / 加图导入中） */
  disabled?: boolean
}

/**
 * 风格化设置面板（纯展示组件）：HDF 高光、红晕、胶片颗粒三个开关与对应滑块。
 * 开关关着时对应滑块禁用但保留数值；编辑页与 135片条页共用同一套控件。
 * 「胶片边缘仿真」与齿孔样式同级，不在本面板内。
 */
export function StyleSettings({ settings, onChange, disabled = false }: StyleSettingsProps) {
  const hdfOff = disabled || !settings.hdf
  const halationOff = disabled || !settings.halation
  const grainOff = disabled || !settings.grain
  return (
    <div className="style-settings">
      <div className="style-settings__title">风格化</div>
      <div className="style-settings__group">
        <label className="style-settings__toggle">
          <input
            type="checkbox"
            checked={settings.hdf}
            disabled={disabled}
            aria-label="HDF 高光"
            onChange={(e) => onChange({ hdf: e.target.checked })}
          />
          <span>HDF 高光</span>
        </label>
        <label className="style-settings__row">
          <span className="style-settings__sub">强度</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={settings.hdfAmount}
            disabled={hdfOff}
            aria-label="HDF 高光强度"
            onChange={(e) => onChange({ hdfAmount: Number(e.target.value) })}
          />
          <span className="style-settings__value">{Math.round(settings.hdfAmount)}%</span>
        </label>
      </div>
      <div className="style-settings__group">
        <label className="style-settings__toggle">
          <input
            type="checkbox"
            checked={settings.halation}
            disabled={disabled}
            aria-label="红晕"
            onChange={(e) => onChange({ halation: e.target.checked })}
          />
          <span>红晕</span>
        </label>
        <label className="style-settings__row">
          <span className="style-settings__sub">强度</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={settings.halationAmount}
            disabled={halationOff}
            aria-label="红晕强度"
            onChange={(e) => onChange({ halationAmount: Number(e.target.value) })}
          />
          <span className="style-settings__value">{Math.round(settings.halationAmount)}%</span>
        </label>
      </div>
      <div className="style-settings__group">
        <label className="style-settings__toggle">
          <input
            type="checkbox"
            checked={settings.grain}
            disabled={disabled}
            aria-label="胶片颗粒"
            onChange={(e) => onChange({ grain: e.target.checked })}
          />
          <span>胶片颗粒</span>
        </label>
        <label className="style-settings__row">
          <span className="style-settings__sub">粗细</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={settings.grainSize}
            disabled={grainOff}
            aria-label="胶片颗粒粗细"
            onChange={(e) => onChange({ grainSize: Number(e.target.value) })}
          />
          <span className="style-settings__value">{Math.round(settings.grainSize)}</span>
        </label>
        <label className="style-settings__row">
          <span className="style-settings__sub">强度</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={settings.grainStrength}
            disabled={grainOff}
            aria-label="胶片颗粒强度"
            onChange={(e) => onChange({ grainStrength: Number(e.target.value) })}
          />
          <span className="style-settings__value">{Math.round(settings.grainStrength)}</span>
        </label>
      </div>
    </div>
  )
}
