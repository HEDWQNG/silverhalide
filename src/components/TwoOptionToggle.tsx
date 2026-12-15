import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

export interface ToggleOption<T extends string> {
  value: T
  label: string
}

interface TwoOptionToggleProps<T extends string> {
  value: T
  options: ReadonlyArray<ToggleOption<T>>
  onChange: (value: T) => void
  ariaLabel: string
  title?: string
  disabled?: boolean
}

/**
 * 通用两态切换（照 OrientationToggle 的写法）：齿孔样式与横竖视图共用。
 * WAI-ARIA radiogroup 键盘模式：方向键 / Home / End 切换选中项，Tab 停靠点落在当前选中项。
 */
export function TwoOptionToggle<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  disabled = false,
}: TwoOptionToggleProps<T>) {
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const focusIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  )

  const select = (index: number) => {
    if (disabled) return
    const option = options[index]
    if (!option) return
    onChange(option.value)
    btnRefs.current[index]?.focus()
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return
    let next = index
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % options.length
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index - 1 + options.length) % options.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = options.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    select(next)
  }

  return (
    <div className="two-toggle" role="radiogroup" aria-label={ariaLabel} title={title}>
      {options.map((o, index) => (
        <button
          type="button"
          key={o.value}
          ref={(el) => {
            btnRefs.current[index] = el
          }}
          role="radio"
          aria-checked={value === o.value}
          tabIndex={disabled ? -1 : index === focusIndex ? 0 : -1}
          disabled={disabled}
          className={`two-toggle__btn ${value === o.value ? 'is-active' : ''}`}
          onClick={() => select(index)}
          onKeyDown={(e) => onKeyDown(e, index)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
