import { TEMPLATES } from '../templates/presets'

interface TemplatePickerProps {
  value: string
  onChange: (id: string) => void
}

/** 本图边框下拉选择：只作用于当前图片，选项仅显示边框名（比例见裁剪面板标题与画廊卡片） */
export function TemplatePicker({ value, onChange }: TemplatePickerProps) {
  return (
    <select
      className="template-select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title="只调整当前图片的边框模板"
    >
      {TEMPLATES.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  )
}
