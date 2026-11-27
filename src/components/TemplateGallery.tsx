import { useRef, useState } from 'react'
import { FILM_135, FILM_135_NORMAL, SQUARE_LINE, SQUARE_PLAIN, TEMPLATES, XPAN, XPAN_NORMAL } from '../templates/presets'
import { ratioLabel } from '../templates/geometry'
import type { FilmTemplate } from '../templates/types'
import sampleFilm135 from '../assets/samples/sample2_film-135.jpg'
import sampleXpan from '../assets/samples/sample1_xpan.jpg'
import sampleFilm135Normal from '../assets/samples/sample3_film-135-normal.jpg'
import sampleXpanNormal from '../assets/samples/sample4_xpan-normal.jpg'
import sampleSquareLine from '../assets/samples/sample5_square-line.jpg'
import sampleSquarePlain from '../assets/samples/sample6_square-plain.jpg'

/**
 * 各边框的示例成品图（已带边框的成品，直接展示、不再过渲染管线），按模板 id 登记。
 * 页面加载的是 src/assets/samples 下的网页用版本（长边 ≤1440）；六张均为用户提供的成品图。
 * 新增模板时在这里补登记一张，未登记的模板卡片舞台为空（不合成）。
 */
const SAMPLES: Record<string, string> = {
  [FILM_135.id]: sampleFilm135,
  [XPAN.id]: sampleXpan,
  [FILM_135_NORMAL.id]: sampleFilm135Normal,
  [XPAN_NORMAL.id]: sampleXpanNormal,
  [SQUARE_LINE.id]: sampleSquareLine,
  [SQUARE_PLAIN.id]: sampleSquarePlain,
}

/** 卡片简介：全孔 = 成像铺满含齿孔区；黑边 = 黑色片基 + 外裁齿孔；方形 = 白框 ± 黑线 */
function describe(template: FilmTemplate): string {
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
      aria-label={`使用「${template.name}」选择图片`}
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
        {/* 舞台高度固定：图片懒加载完成前不发生布局跳动；未登记样例的卡片舞台留空 */}
        {SAMPLES[template.id] && (
          <img
            className="tpl-card__sample"
            src={SAMPLES[template.id]}
            alt={`${template.name}边框示例图`}
            loading="lazy"
            decoding="async"
          />
        )}
      </div>
      <div className="tpl-card__info">
        <span className="tpl-card__name">{template.name}</span>
        <span className="tpl-card__ratio">{ratioLabel(template)}</span>
      </div>
      <span className="tpl-card__desc">{describe(template)}</span>
      <span className="tpl-card__cta">选择图片 →</span>
    </div>
  )
}

interface TemplateGalleryProps {
  /** 用户选定了边框与图片（点击卡片选图，或把图片拖到卡片上） */
  onStart: (templateId: string, files: File[]) => void
}

/** 入口页边框画廊：流式展示全部边框类型，每种边框配一张示例成品图 */
export function TemplateGallery({ onStart }: TemplateGalleryProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // 记录是哪张卡片拉起的文件选择框：change 事件里拿不到来源
  const pendingRef = useRef<FilmTemplate | null>(null)

  const pick = (template: FilmTemplate) => {
    pendingRef.current = template
    inputRef.current?.click()
  }

  const start = (template: FilmTemplate, files: File[]) => {
    if (files.length) onStart(template.id, files)
  }

  return (
    <div className="tpl-grid">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (pendingRef.current) start(pendingRef.current, Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      {TEMPLATES.map((t) => (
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
