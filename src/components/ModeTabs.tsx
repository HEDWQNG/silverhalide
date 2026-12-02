import { useLargeScreen } from '../lib/useLargeScreen'
import { useCollageStore, useLongStitchStore } from '../store/collage'
import { useLighttableStore } from '../store/lighttable'
import { useStore } from '../store/useStore'

export type WorkspaceTab = 'entry' | 'collage' | 'lighttable'

interface ModeTabsProps {
  active: WorkspaceTab
  onChange: (tab: WorkspaceTab) => void
}

/** 顶栏工作区 Tab：胶片边框与海报 / 拼图 / 观片台（观片台仅在视口宽高都 ≥ 600 时出现） */
export function ModeTabs({ active, onChange }: ModeTabsProps) {
  const filmCount = useStore((s) => s.items.length)
  const collageCount = useCollageStore((s) => s.items.length)
  const stitchCount = useLongStitchStore((s) => s.items.length)
  const lighttableCount = useLighttableStore((s) => s.items.length)
  const large = useLargeScreen()
  const collageTotal = collageCount + stitchCount

  return (
    <nav className="mode-tabs" aria-label="核心功能切换">
      <button
        type="button"
        className={`mode-tabs__btn${active === 'entry' ? ' is-active' : ''}`}
        aria-current={active === 'entry' ? 'page' : undefined}
        onClick={() => onChange('entry')}
      >
        <span>胶片边框与海报</span>
        {filmCount > 0 && <span className="mode-tabs__badge">{filmCount}</span>}
      </button>
      <button
        type="button"
        className={`mode-tabs__btn${active === 'collage' ? ' is-active' : ''}`}
        aria-current={active === 'collage' ? 'page' : undefined}
        onClick={() => onChange('collage')}
      >
        <span>拼图</span>
        {collageTotal > 0 && <span className="mode-tabs__badge">{collageTotal}</span>}
      </button>
      {large && (
        <button
          type="button"
          className={`mode-tabs__btn${active === 'lighttable' ? ' is-active' : ''}`}
          aria-current={active === 'lighttable' ? 'page' : undefined}
          onClick={() => onChange('lighttable')}
        >
          <span>观片台</span>
          {lighttableCount > 0 && <span className="mode-tabs__badge">{lighttableCount}</span>}
        </button>
      )}
    </nav>
  )
}