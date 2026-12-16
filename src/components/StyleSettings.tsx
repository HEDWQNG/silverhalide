import type { HalationType, StyleSettings as StyleSettingsValue } from '../templates/types'
import { TwoOptionToggle, type ToggleOption } from './TwoOptionToggle'

interface StyleSettingsProps {
  settings: StyleSettingsValue
  onChange: (patch: Partial<StyleSettingsValue>) => void
  /** 整体禁用（导出中 / 加图导入中） */
  disabled?: boolean
}

/** 光晕类型选项：CineStill 800T 为红色光晕（默认），PHOENIXⅡ 200 为黄色光晕 */
const HALATION_TYPE_OPTIONS: ReadonlyArray<ToggleOption<HalationType>> = [
  { value: 'cinestill-800t', label: 'CineStill 800T' },
  { value: 'phoenix-200', label: 'PHOENIXⅡ 200' },
]

/**
 * 风格化设置面板（纯展示组件）：HDF 高光柔化、胶片光晕、胶片颗粒三个开关与对应滑块。
 * 开关关闭时对应滑块行不渲染（数值仍留在 settings 里，重新打开即恢复）；
 * 胶片光晕开启时可选择光晕类型（CineStill 800T 红晕 / PHOENIXⅡ 200 黄晕）。
 * 编辑页与 135片条页共用同一套控件。「胶片边缘仿真」与齿孔样式同级，不在本面板内。
 */
export function StyleSettings({ settings, onChange, disabled = false }: StyleSettingsProps) {
  return (
    <div className="style-settings">
      <div className="style-settings__title">风格化</div>
      <div className="style-settings__group">
        <label className="style-settings__toggle">
          <input
            type="checkbox"
            checked={settings.hdf}
            disabled={disabled}
            aria-label="HDF 高光柔化"
            onChange={(e) => onChange({ hdf: e.target.checked })}
          />
          <span>HDF 高光柔化</span>
        </label>
        {settings.hdf && (
          <label className="style-settings__row">
            <span className="style-settings__sub">强度</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={settings.hdfAmount}
              disabled={disabled}
              aria-label="HDF 高光柔化强度"
              onChange={(e) => onChange({ hdfAmount: Number(e.target.value) })}
            />
            <span className="style-settings__value">{Math.round(settings.hdfAmount)}%</span>
          </label>
        )}
      </div>
      <div className="style-settings__group">
        <label className="style-settings__toggle">
          <input
            type="checkbox"
            checked={settings.halation}
            disabled={disabled}
            aria-label="胶片光晕"
            onChange={(e) => onChange({ halation: e.target.checked })}
          />
          <span>胶片光晕</span>
        </label>
        {settings.halation && (
          <>
            <div className="style-settings__row">
              <span className="style-settings__sub">光晕类型</span>
              <TwoOptionToggle
                value={settings.halationType}
                options={HALATION_TYPE_OPTIONS}
                onChange={(halationType) => onChange({ halationType })}
                ariaLabel="光晕类型"
                title="CineStill 800T 为红色光晕；PHOENIXⅡ 200 为黄色光晕"
                disabled={disabled}
              />
            </div>
            <label className="style-settings__row">
              <span className="style-settings__sub">强度</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={settings.halationAmount}
                disabled={disabled}
                aria-label="胶片光晕强度"
                onChange={(e) => onChange({ halationAmount: Number(e.target.value) })}
              />
              <span className="style-settings__value">{Math.round(settings.halationAmount)}%</span>
            </label>
          </>
        )}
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
        {settings.grain && (
          <>
            <label className="style-settings__row">
              <span className="style-settings__sub">粗细</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={settings.grainSize}
                disabled={disabled}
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
                disabled={disabled}
                aria-label="胶片颗粒强度"
                onChange={(e) => onChange({ grainStrength: Number(e.target.value) })}
              />
              <span className="style-settings__value">{Math.round(settings.grainStrength)}</span>
            </label>
          </>
        )}
      </div>
    </div>
  )
}
