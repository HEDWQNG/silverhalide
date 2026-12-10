import { useRef, useState } from 'react'
import { useCollageStore, useLongStitchStore } from '../store/collage'
import { LoadingOverlay } from './LoadingOverlay'

type CollageMode = 'grid' | 'stitch'

/**
 * 拼图入口示例图：用户提供成品图后在这里按模式登记（静态直出，不过渲染管线）。
 * 未登记时卡片舞台展示内置示意图，方便先联调布局。
 */
const HUB_SAMPLES: Partial<Record<CollageMode, string>> = {}

/** 示意图配色：暖调胶片色，避免与真实示例混淆 */
const GRID_TINTS = [
  'linear-gradient(145deg, #e8b04b, #b9782f)',
  'linear-gradient(145deg, #7fa7b8, #3c6273)',
  'linear-gradient(145deg, #d7d1c4, #8d8577)',
  'linear-gradient(145deg, #5f7d5a, #354a34)',
  'linear-gradient(145deg, #c98f73, #7c4f3c)',
  'linear-gradient(145deg, #9aa6b5, #59636f)',
]

const STITCH_TINTS = [
  'linear-gradient(120deg, #c98f73, #5e6d80)',
  'linear-gradient(120deg, #d9c7a5, #6f7c62)',
  'linear-gradient(120deg, #8fa4b8, #3f4b5c)',
]

/** 未提供示例图时的宫格示意图：3×2 小幅拼图 */
function GridMock() {
  return (
    <span className="collage-hub-mock collage-hub-mock--grid" aria-hidden="true">
      {GRID_TINTS.map((tint, i) => (
        <i key={i} style={{ background: tint }} />
      ))}
    </span>
  )
}

/** 未提供示例图时的长拼图示意图：3 张横图竖拼 */
function StitchMock() {
  return (
    <span className="collage-hub-mock collage-hub-mock--stitch" aria-hidden="true">
      {STITCH_TINTS.map((tint, i) => (
        <i key={i} style={{ background: tint }} />
      ))}
    </span>
  )
}

interface CollageHubPageProps {
  onOpenGrid: () => void
  onOpenStitch: () => void
}

interface HubCardProps {
  mode: CollageMode
  name: string
  desc: string
  count: number
  /** 本模式正在导入照片 */
  busy: boolean
  /** 点击：无照片时拉起文件选择，有照片时进入编辑页 */
  onOpen: () => void
  /** 把图片直接拖到卡片上导入 */
  onDrop: (files: File[]) => void
}

function HubCard({ mode, name, desc, count, busy, onOpen, onDrop }: HubCardProps) {
  const sample = HUB_SAMPLES[mode]
  const [dragOver, setDragOver] = useState(false)
  const cta = busy ? '正在导入照片…' : count > 0 ? `继续编辑（${count} 张）→` : '选择照片开始 →'

  return (
    <button
      type="button"
      className={`collage-hub-card${dragOver ? ' is-over' : ''}`}
      aria-label={count > 0 ? `继续编辑${name}（${count} 张）` : `选择照片开始${name}`}
      onClick={onOpen}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        onDrop(Array.from(e.dataTransfer.files))
      }}
    >
      <span className="collage-hub-card__stage">
        {sample ? (
          <img className="collage-hub-card__sample" src={sample} alt={`${name}示例图`} />
        ) : mode === 'grid' ? (
          <GridMock />
        ) : (
          <StitchMock />
        )}
        {/* 导入中：舞台上盖「半透明遮罩 + 转圈 + 文案」；卡片是 button，遮罩用 span 渲染 */}
        {busy && <LoadingOverlay inline label="正在导入照片…" />}
      </span>
      <span className="collage-hub-card__info">
        <span className="collage-hub-card__name">{name}</span>
        <span className="collage-hub-card__desc">{desc}</span>
        <span className="collage-hub-card__cta">{cta}</span>
      </span>
    </button>
  )
}

/**
 * 拼图入口：选定宫格拼图 / 长拼图后直接在入口选照片。
 * 没有照片时点击卡片拉起文件选择，导入成功即进入编辑页；已有照片则直接继续编辑。
 */
export function CollageHubPage({ onOpenGrid, onOpenStitch }: CollageHubPageProps) {
  const gridCount = useCollageStore((s) => s.items.length)
  const stitchCount = useLongStitchStore((s) => s.items.length)
  const gridLoading = useCollageStore((s) => s.loading)
  const stitchLoading = useLongStitchStore((s) => s.loading)
  const addGridFiles = useCollageStore((s) => s.addFiles)
  const addStitchFiles = useLongStitchStore((s) => s.addFiles)

  const inputRef = useRef<HTMLInputElement>(null)
  // 记录是哪张卡片拉起的文件选择框：change 事件里拿不到来源
  const pendingRef = useRef<CollageMode | null>(null)
  const [error, setError] = useState('')

  const busy = gridLoading || stitchLoading

  const importFiles = async (mode: CollageMode, files: File[]) => {
    if (!files.length || busy) return
    setError('')
    const added = await (mode === 'grid' ? addGridFiles : addStitchFiles)(files)
    if (added > 0) {
      if (mode === 'grid') onOpenGrid()
      else onOpenStitch()
      return
    }
    // 全部无法解码（例如 HEIC）：留在入口并说明原因
    const notice =
      mode === 'grid' ? useCollageStore.getState().notice : useLongStitchStore.getState().notice
    setError(notice || '未能导入照片，请换用 JPG / PNG 等常见格式重试')
  }

  const open = (mode: CollageMode) => {
    if (busy) return
    const count = mode === 'grid' ? gridCount : stitchCount
    if (count > 0) {
      if (mode === 'grid') onOpenGrid()
      else onOpenStitch()
      return
    }
    setError('')
    pendingRef.current = mode
    const input = inputRef.current
    if (!input) return
    input.accept = 'image/*,.heic,.heif'
    input.multiple = true
    input.click()
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          const mode = pendingRef.current
          pendingRef.current = null
          e.target.value = ''
          if (mode) void importFiles(mode, files)
        }}
      />
      <p className="entry__lead">
        选择拼图方式：点击卡片直接选择照片开始，已有照片则继续编辑；也可以把图片拖到卡片上。
      </p>
      <div className="collage-hub">
        <HubCard
          mode="grid"
          name="宫格拼图"
          desc="任意张数 · 4 / 6 / 9 宫格与大小混排 · 可调边距底色"
          count={gridCount}
          busy={gridLoading}
          onOpen={() => open('grid')}
          onDrop={(files) => void importFiles('grid', files)}
        />
        <HubCard
          mode="stitch"
          name="长拼图"
          desc="横屏照片竖向拼接 · 手机满屏长图 · 亦支持横向长卷"
          count={stitchCount}
          busy={stitchLoading}
          onOpen={() => open('stitch')}
          onDrop={(files) => void importFiles('stitch', files)}
        />
      </div>
      {error && (
        <p className="entry__error" role="alert">
          {error}
        </p>
      )}
      <p className="entry__foot">拼图照片仅在本地处理 · 进入后可直接在预览区拖动调整顺序</p>
    </>
  )
}