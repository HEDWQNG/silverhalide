import { useCollageStore, useLongStitchStore } from '../store/collage'
import { useStore } from '../store/useStore'

export type WorkspaceTab = 'entry' | 'collage' | 'stitch'

interface ModeTabsProps {
  active: WorkspaceTab
  onChange: (tab: WorkspaceTab) => void
}

/** 顶栏三大核心工作区 Tab：胶片边框与海报 / 任意数量宫格拼图 / 长拼图（横图拼竖屏） */
export function ModeTabs({ active, onChange }: ModeTabsProps) {
  const filmCount = useStore((s) => s.items.length)
  const collageCount = useCollageStore((s) => s.items.length)
  const stitchCount = useLongStitchStore((s) => s.items.length)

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
        <span>宫格拼图</span>
        {collageCount > 0 && <span className="mode-tabs__badge">{collageCount}</span>}
      </button>
      <button
        type="button"
        className={`mode-tabs__btn${active === 'stitch' ? ' is-active' : ''}`}
        aria-current={active === 'stitch' ? 'page' : undefined}
        onClick={() => onChange('stitch')}
      >
        <span>长拼图（横拼竖）</span>
        {stitchCount > 0 && <span className="mode-tabs__badge">{stitchCount}</span>}
      </button>
    </nav>
  )
}
