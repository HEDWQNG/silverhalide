import type { ChangeEvent } from 'react'

interface ToggleSwitchProps {
  /** 无障碍名称（写入 input 的 aria-label） */
  label: string
  checked: boolean
  /** 切换回调：与原生 checkbox 的 onChange 同签名，新状态取 e.target.checked */
  onChange: (e: ChangeEvent<HTMLInputElement>) => void
  /** 禁用（导出中 / 导入中）：半透明且不可切换 */
  disabled?: boolean
  /** 悬停提示（可选） */
  title?: string
}

/**
 * 滑块开关（受控）：外观为「轨道 + 圆形滑块」，语义仍是原生 checkbox（type=checkbox + role=switch）。
 * 可由外层 <label> 包裹（点击整行切换）；input 透明覆盖整条轨道，鼠标 / 触摸 / 键盘 / 读屏行为与原生一致。
 * 外观见 index.css 的 .toggle-switch 系列样式。
 */
export function ToggleSwitch({ label, checked, onChange, disabled = false, title }: ToggleSwitchProps) {
  return (
    <span className="toggle-switch">
      <input
        type="checkbox"
        role="switch"
        className="toggle-switch__input"
        aria-label={label}
        title={title}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span className="toggle-switch__track" aria-hidden="true" />
    </span>
  )
}
