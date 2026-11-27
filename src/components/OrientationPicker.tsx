import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { OrientationMode } from '../templates/types'

const OPTIONS: { value: OrientationMode; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'landscape', label: '横向' },
  { value: 'portrait', label: '纵向' },
]

interface OrientationToggleProps {
  value: OrientationMode
  onChange: (mode: OrientationMode) => void
  ariaLabel: string
  title?: string
}

/** 三态方向切换（裁剪面板「本图方向」）：只作用于当前图片 */
export function OrientationToggle({ value, onChange, ariaLabel, title }: OrientationToggleProps) {
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  // Tab 停靠点落在当前选中项
  const focusIndex = Math.max(0, OPTIONS.findIndex((o) => o.value === value))

  const select = (index: number) => {
    const option = OPTIONS[index]
    if (!option) return
    onChange(option.value)
    btnRefs.current[index]?.focus()
  }

  // WAI-ARIA radiogroup 键盘模式：方向键/Home/End 切换选中项
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % OPTIONS.length
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index - 1 + OPTIONS.length) % OPTIONS.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = OPTIONS.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    select(next)
  }

  return (
    <div className="orientation-picker" role="radiogroup" aria-label={ariaLabel} title={title}>
      {OPTIONS.map((o, index) => (
        <button
          type="button"
          key={o.value}
          ref={(el) => {
            btnRefs.current[index] = el
          }}
          role="radio"
          aria-checked={value === o.value}
          tabIndex={index === focusIndex ? 0 : -1}
          className={`orientation-picker__btn ${value === o.value ? 'is-active' : ''}`}
          onClick={() => select(index)}
          onKeyDown={(e) => onKeyDown(e, index)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
