import { useRef, useState } from 'react'
import {
  COLOR_WALK,
  FILM_135,
  FILM_135_NORMAL,
  GALLERY_TEMPLATES,
  SQUARE_LINE,
  SQUARE_PLAIN,
  XPAN,
  XPAN_NORMAL,
} from '../templates/presets'
import { ratioLabel } from '../templates/geometry'
import type { FilmTemplate } from '../templates/types'
import sampleFilm135 from '../assets/samples/sample2_film-135.jpg'
import sampleXpan from '../assets/samples/sample1_xpan.jpg'
import sampleFilm135Normal from '../assets/samples/sample3_film-135-normal.jpg'
import sampleXpanNormal from '../assets/samples/sample4_xpan-normal.jpg'
import sampleSquareLine from '../assets/samples/sample5_square-line.jpg'
import sampleSquarePlain from '../assets/samples/sample6_square-plain.jpg'
import sampleColorsMoments from '../assets/samples/sample-Colors,Moments.jpg'

/**
 * 各边框的示例成品图（成品直接展示、不再过渲染管线），按模板 id 登记。
 * 六张胶片/方形示例是长边 ≤1440 的网页用版本；ColorWalk 使用用户提供的 3000×4200 成品样图。
 * 相机相框暂未提供示例成品图，卡片舞台留空（不合成）。新增模板时在这里补登记一张。
 */
const SAMPLES: Record<string, string> = {
  [FILM_135.id]: sampleFilm135,
  [XPAN.id]: sampleXpan,
  [FILM_135_NORMAL.id]: sampleFilm135Normal,
  [XPAN_NORMAL.id]: sampleXpanNormal,
  [SQUARE_LINE.id]: sampleSquareLine,
  [SQUARE_PLAIN.id]: sampleSquarePlain,
  [COLOR_WALK.id]: sampleColorsMoments,
}

/**
 * 卡片简介：海报 = 自动取色 + 标题排版；相机相框 = 原图 + 相机 + 动态模糊背景 + EXIF 拍摄信息；
 * 全孔 = 成像铺满含齿孔区；黑边 = 黑色片基 + 外裁齿孔；方形 = 白框 ± 黑线
 */
function describe(template: FilmTemplate): string {
  if (template.poster) return '照片 · 自动取色 · 标题排版'
  if (template.camera) return '原图 + 相机 · 动态模糊背景'
  if (template.square) return template.square.line ? '方形白框 · 成像边缘黑线' : '方形白框 · 纯白无黑线'
  return template.imageArea ? '黑色片基 · 外裁齿孔' : '白色片基 · 全齿孔'
}

interface TemplateCardProps {
  template: FilmTemplate
  /** 点击卡片：拉起文件选择 */
  onPick: () => void
  /** 把图片拖到卡片上 */
  onDrop: (files: File[]) => void
}

function TemplateCard({ template, onPick, onDrop }: TemplateCardProps) {
  const [dragOver, setDragOver] = useState(false)

  return (
    <div
      className={`tpl-card${dragOver ? ' tpl-card--over' : ''}`}
      role="button"
      tabIndex={0}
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
      <div className="tpl-card__stage">
        {/* 舞台高度固定：图片懒加载完成前不发生布局跳动；全部模板直接展示登记的成品图 */}
        {SAMPLES[template.id] && (
          <img
            className="tpl-card__sample"
            src={SAMPLES[template.id]}
            alt={`${template.name}示例图`}
            loading="lazy"
            decoding="async"
          />
        )}
      </div>
      <div className="tpl-card__info">
        <span className="tpl-card__name">{template.name}</span>
        {/* ColorWalk 输出高度随裁剪比例与分割比例变化、相机相框随裁剪比例与「保留原图区块」变化，都不展示固定比例 */}
        <span className="tpl-card__ratio">
          {template.poster || template.camera ? '动态比例' : ratioLabel(template)}
        </span>
      </div>
      <span className="tpl-card__desc">{describe(template)}</span>
      <span className="tpl-card__cta">{template.poster ? '选择照片 →' : '选择图片 →'}</span>
    </div>
  )
}

interface TemplateGalleryProps {
  /** 胶片边框：用户选定了边框与一批图片（点击卡片选图，或把图片拖到卡片上） */
  onStart: (templateId: string, files: File[]) => void
  /** ColorWalk：单张照片，进入独立海报编辑页 */
  onStartColorWalk: (file: File) => void
}

/** 入口页边框画廊：流式展示全部边框类型，每种边框配一张示例成品图 */
export function TemplateGallery({ onStart, onStartColorWalk }: TemplateGalleryProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // 记录是哪张卡片拉起的文件选择框：change 事件里拿不到来源。
  // 用 ref 而非 state：click 后立刻同步读取，不能等 React 下一轮渲染。
  const pendingRef = useRef<FilmTemplate | null>(null)

  const pick = (template: FilmTemplate) => {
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
    // ColorWalk 只取第一张照片；胶片模板仍支持批量
    if (template.poster) onStartColorWalk(files[0])
    else onStart(template.id, files)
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
      {GALLERY_TEMPLATES.map((t) => (
        <TemplateCard
          key={t.id}
          template={t}
          onPick={() => pick(t)}
          onDrop={(files) => start(t, files)}
        />
      ))}
    </div>
  )
}
