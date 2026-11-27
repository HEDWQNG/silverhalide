import { getTemplate } from '../templates/presets'
import { currentDefaults, useStore } from '../store/useStore'

export function ThumbnailStrip() {
  const items = useStore((s) => s.items)
  const selectedId = useStore((s) => s.selectedId)
  const select = useStore((s) => s.select)
  const removeItem = useStore((s) => s.removeItem)
  // 导出期间禁删：removeItem 会撤销 objectURL，击穿在途批次的回退解码
  const exporting = useStore((s) => s.exporting)
  const entryTemplateId = useStore((s) => s.templateId)
  // 「当前默认」= 新导入图片会得到的边框/方向（各图一致则沿用，否则回退入口边框/自动）
  const defaults = currentDefaults(items, entryTemplateId)

  return (
    <div className="thumb-strip">
      {items.map((item) => {
        const active = item.id === selectedId
        // 与当前默认不同的边框/方向以角标显示，差异一眼可见
        const orientationBadge =
          item.orientation === defaults.orientation
            ? null
            : item.orientation === 'portrait'
              ? '纵向'
              : item.orientation === 'landscape'
                ? '横向'
                : '自动'
        const badges = [
          item.templateId !== defaults.templateId ? getTemplate(item.templateId).shortName : null,
          orientationBadge,
        ].filter(Boolean)
        const badge = badges.join(' · ')
        return (
          <div
            key={item.id}
            role="button"
            tabIndex={0}
            aria-pressed={active}
            aria-label={`${item.name}${badge ? `（${badge}）` : ''}`}
            className={`thumb ${active ? 'is-active' : ''}`}
            onClick={() => select(item.id)}
            onKeyDown={(e) => {
              // 只处理缩略图自身；内部「移除」按钮的按键不触发选中
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                select(item.id)
              }
            }}
          >
            <img src={item.url} alt={item.name} loading="lazy" />
            {item.status === 'unsupported' && <span className="thumb__badge">不支持</span>}
            {badge && <span className="thumb__meta">{badge}</span>}
            <button
              type="button"
              className="thumb__remove"
              disabled={exporting !== null}
              aria-label={`移除 ${item.name}`}
              onClick={(e) => {
                e.stopPropagation()
                removeItem(item.id)
              }}
            >
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}
