import { useRef, useState } from 'react'
import {
  CAMERA_FRAME,
  COLOR_WALK,
  FILM_135,
  FILM_135_NORMAL,
  FILM_135_STRIP,
  GALLERY_TEMPLATES,
  SQUARE_LINE,
  SQUARE_PLAIN,
  XPAN,
  XPAN_65_24,
  XPAN_NORMAL,
} from '../templates/presets'
import { ratioLabel } from '../templates/geometry'
import type { FilmTemplate } from '../templates/types'
import { LoadingOverlay } from './LoadingOverlay'
import sampleFilm135 from '../assets/samples/sample2_film-135.jpg'
import sampleXpan from '../assets/samples/sample1_xpan.jpg'
import sampleXpan6524 from '../assets/samples/sample7_xpan-65-24.jpg'
import sampleFilm135Normal from '../assets/samples/sample3_film-135-normal.jpg'
import sampleXpanNormal from '../assets/samples/sample4_xpan-normal.jpg'
import sampleFilm135Strip from '../assets/samples/sample-film-135-strip.jpg'
import sampleSquareLine from '../assets/samples/sample5_square-line.jpg'
import sampleSquarePlain from '../assets/samples/sample6_square-plain.jpg'
import sampleCameraFrame from '../assets/samples/sample8_camera-frame.jpg'
import sampleColorsMoments from '../assets/samples/sample-Colors,Moments.jpg'

/**
 * 各边框的示例成品图（成品直接展示、不再过渲染管线），按模板 id 登记。
 * 胶片/方形/相机相框示例都是长边 ≤1440 的网页用版本；ColorWalk 使用用户提供的 3000×4200 成品样图，
 * 135胶片条按用户要求原样使用 8413×5880 原图（不缩放、不覆盖）。
 * 同时登记像素尺寸：瀑布流卡片的高度由示例图比例撑开，width/height 属性让浏览器在图片解码前
 * 就按比例预留空间，避免懒加载完成时整列重排。
 * 新增模板时在这里补登记一张，未登记的模板卡片舞台留空占位（不合成）。
 */
interface SampleImage {
  src: string
  width: number
  height: number
}

const SAMPLES: Record<string, SampleImage> = {
  [FILM_135.id]: { src: sampleFilm135, width: 1440, height: 1371 },
  [XPAN.id]: { src: sampleXpan, width: 1440, height: 775 },
  [XPAN_65_24.id]: { src: sampleXpan6524, width: 1440, height: 532 },
  [FILM_135_NORMAL.id]: { src: sampleFilm135Normal, width: 1440, height: 985 },
  [XPAN_NORMAL.id]: { src: sampleXpanNormal, width: 1440, height: 559 },
  [FILM_135_STRIP.id]: { src: sampleFilm135Strip, width: 8413, height: 5880 },
  [SQUARE_LINE.id]: { src: sampleSquareLine, width: 1080, height: 1119 },
  [SQUARE_PLAIN.id]: { src: sampleSquarePlain, width: 1176, height: 1080 },
  [CAMERA_FRAME.id]: { src: sampleCameraFrame, width: 1080, height: 1440 },
  [COLOR_WALK.id]: { src: sampleColorsMoments, width: 3000, height: 4200 },
}

/**
 * 卡片简介：海报 = 自动取色 + 标题排版；相机相框 = 原图 + 相机 + 动态模糊背景 + EXIF 拍摄信息；
 * 胶片条 = 多张图排成一条胶片条；全孔 = 成像铺满含齿孔区；黑边 = 黑色片基 + 外裁齿孔；方形 = 白框 ± 黑线
 */
function describe(template: FilmTemplate): string {
  if (template.poster) return '照片 · 自动取色 · 标题排版'
  if (template.camera) return '原图 + 相机 · 动态模糊背景  已支持Nikon Zf | Fujifilm XE5 | Ricoh GR3'
  if (template.strip) return '黑色片基 · 完整齿孔 · 两侧保留相邻图'
  if (template.square) return template.square.line ? '方形白框 · 成像边缘黑线' : '方形白框 · 纯白无黑线'
  return template.imageArea ? '黑色片基 · 外裁齿孔' : '白色片基 · 全齿孔'
}

interface TemplateCardProps {
  template: FilmTemplate
  /** 点击卡片：拉起文件选择 */
  onPick: () => void
  /** 把图片拖到卡片上 */
  onDrop: (files: File[]) => void
  /** 该卡片正在导入照片：舞台上盖加载遮罩，行动文案换成「正在导入照片…」（是否拦截重复选图由各导入回调自己判断） */
  busy?: boolean
}

function TemplateCard({ template, onPick, onDrop, busy = false }: TemplateCardProps) {
  const [dragOver, setDragOver] = useState(false)
  const sample = SAMPLES[template.id]

  return (
    <div
      className={`tpl-card${dragOver ? ' tpl-card--over' : ''}`}
      role="button"
      tabIndex={0}
      aria-busy={busy || undefined}
      aria-label={`使用「${template.name}」${template.poster ? '选择照片' : '选择图片'}`}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onPick()
        }
      }}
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
      {/* 舞台高度随示例图比例自适应（瀑布流）；未登记样图的模板留空占位 */}
      <div className={`tpl-card__stage${sample ? '' : ' tpl-card__stage--empty'}`}>
        {sample && (
          <img
            className="tpl-card__sample"
            src={sample.src}
            width={sample.width}
            height={sample.height}
            alt={`${template.name}示例图`}
            loading="lazy"
            decoding="async"
          />
        )}
        {/* 导入中：舞台上盖「半透明遮罩 + 转圈 + 文案」 */}
        {busy && <LoadingOverlay label="正在导入照片…" />}
      </div>
      <div className="tpl-card__info">
        <span className="tpl-card__name">{template.name}</span>
        {/* ColorWalk 输出高度随裁剪比例与分割比例变化、相机相框随裁剪比例与「保留原图区块」变化、
            胶片条随张数与两侧保留宽度变化，都不展示固定比例 */}
        <span className="tpl-card__ratio">
          {template.poster || template.camera || template.strip ? '动态比例' : ratioLabel(template)}
        </span>
      </div>
      <span className="tpl-card__desc">{describe(template)}</span>
      <span className="tpl-card__cta">
        {busy ? '正在导入照片…' : template.poster ? '选择照片 →' : '选择图片 →'}
      </span>
    </div>
  )
}

interface TemplateGalleryProps {
  /** 胶片边框：用户选定了边框与一批图片（点击卡片选图，或把图片拖到卡片上） */
  onStart: (templateId: string, files: File[]) => void
  /** ColorWalk：单张照片，进入独立海报编辑页 */
  onStartColorWalk: (file: File) => void
  /** 胶片条（135胶片条）：至少 3 张图片，进入独立胶片条编辑页 */
  onStartStrip: (files: File[]) => void
  /** 胶片条正在导入：入口分流到新回调期间卡片不能再发起选图 */
  stripLoading?: boolean
  /** 正在导入一批新图片的逐张边框模板 id（缺省 / null 为空闲）：只有该模板的卡片盖加载遮罩 */
  batchLoading?: string | null
  /** ColorWalk 正在读取照片：对应卡片盖加载遮罩 */
  colorWalkLoading?: boolean
}

/** 入口页边框画廊：瀑布流展示全部边框类型，每种边框配一张示例成品图 */
export function TemplateGallery({
  onStart,
  onStartColorWalk,
  onStartStrip,
  stripLoading = false,
  batchLoading = null,
  colorWalkLoading = false,
}: TemplateGalleryProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // 记录是哪张卡片拉起的文件选择框：change 事件里拿不到来源。
  // 用 ref 而非 state：click 后立刻同步读取，不能等 React 下一轮渲染。
  const pendingRef = useRef<FilmTemplate | null>(null)

  // 行优先两列：偶数下标进左列、奇数下标进右列，视觉顺序保持「左1右2、左3右4」，
  // 与 GALLERY_TEMPLATES 的登记顺序一致
  const columns = [
    GALLERY_TEMPLATES.filter((_, i) => i % 2 === 0),
    GALLERY_TEMPLATES.filter((_, i) => i % 2 === 1),
  ]

  const pick = (template: FilmTemplate) => {
    // 胶片条导入中不能再发起选图；逐张边框导入期间不再接受新的逐张边框选图（避免两批互相覆盖）
    if (template.strip && stripLoading) return
    if (batchLoading !== null && !template.strip && !template.poster) return
    pendingRef.current = template
    const input = inputRef.current
    if (!input) return
    // 文件选择框在 click 时读取属性：ColorWalk 单张，胶片可多选
    input.accept = 'image/*'
    input.multiple = !template.poster
    input.click()
  }

  const start = (template: FilmTemplate, files: File[]) => {
    if (!files.length) return
    // ColorWalk 只取第一张照片；胶片条走独立编辑页（至少 3 张）；胶片模板仍支持批量
    if (template.poster) onStartColorWalk(files[0])
    else if (template.strip) {
      if (!stripLoading) onStartStrip(files)
    } else if (batchLoading === null) onStart(template.id, files)
  }

  return (
    <div className="tpl-grid">
      <input
        ref={inputRef}
        type="file"
        hidden
        onChange={(e) => {
          if (pendingRef.current) start(pendingRef.current, Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      {columns.map((column, index) => (
        <div className="tpl-column" key={index}>
          {column.map((t) => (
            <TemplateCard
              key={t.id}
              template={t}
              // 导入 loading 只盖在对应卡片上：胶片条 / ColorWalk 各看自己的导入状态，
              // 逐张边框只看被点击的那个模板 id（不能再让所有边框卡片一起转圈）
              busy={t.strip ? stripLoading : t.poster ? colorWalkLoading : t.id === batchLoading}
              onPick={() => pick(t)}
              onDrop={(files) => start(t, files)}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
