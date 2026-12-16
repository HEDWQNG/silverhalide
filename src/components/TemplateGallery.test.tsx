import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { COLOR_WALK, FILM_135_STRIP, GALLERY_TEMPLATES } from '../templates/presets'
import type { FilmTemplate } from '../templates/types'
import { TemplateGallery } from './TemplateGallery'

const noop = vi.fn()

type GalleryProps = ComponentProps<typeof TemplateGallery>

/** 主页画廊里走「逐张边框批量导入」的模板（排除胶片条与 ColorWalk：它们的 loading 各由独立状态驱动） */
const BATCH_TEMPLATES = GALLERY_TEMPLATES.filter((t) => !t.strip && !t.poster)

/** 画廊里一张卡片的静态渲染结果 */
interface CardView {
  /** 卡片的模板名（取自 aria-label「使用「模板名」选择图片」） */
  name: string
  /** 卡片根节点是否带 aria-busy="true" */
  busy: boolean
  /** 卡片内是否出现「正在导入照片…」（遮罩文案 + 行动文案） */
  importing: boolean
}

/**
 * 按卡片根节点切分静态标记：`class="tpl-card"`（带闭合引号）只会出现在卡片根节点上，
 * 子元素是 tpl-card__*、拖拽悬停修饰符是 tpl-card--*，都不会被切开。
 */
function parseCards(html: string): CardView[] {
  return html
    .split('<div class="tpl-card"')
    .slice(1)
    .map((segment) => {
      const openTag = segment.slice(0, segment.indexOf('>'))
      return {
        name: /aria-label="使用「(.+?)」/.exec(openTag)?.[1] ?? '',
        busy: openTag.includes('aria-busy="true"'),
        importing: segment.includes('正在导入照片…'),
      }
    })
}

function renderGallery(overrides: Partial<GalleryProps> = {}) {
  return renderToStaticMarkup(
    createElement(TemplateGallery, {
      onStart: noop,
      onStartColorWalk: noop,
      onStartStrip: noop,
      ...overrides,
    }),
  )
}

/** 断言整组卡片里只有指定模板 busy 且显示导入文案，其余卡片都空闲 */
function expectOnlyBusy(cards: CardView[], template: FilmTemplate) {
  expect(cards.filter((c) => c.busy).map((c) => c.name)).toEqual([template.name])
  expect(cards.filter((c) => c.importing).map((c) => c.name)).toEqual([template.name])
}

/** 断言所有卡片都空闲：没有 busy、也没有「正在导入照片…」 */
function expectAllIdle(cards: CardView[]) {
  expect(cards.filter((c) => c.busy)).toEqual([])
  expect(cards.filter((c) => c.importing)).toEqual([])
}

describe('入口画廊：导入 loading 只盖在对应卡片上', () => {
  it('画廊为主页每个模板渲染一张卡片（卡片解析器能找全）', () => {
    const names = parseCards(renderGallery()).map((c) => c.name)
    expect(names).toHaveLength(GALLERY_TEMPLATES.length)
    expect(names).toEqual(expect.arrayContaining(GALLERY_TEMPLATES.map((t) => t.name)))
  })

  it('未传 batchLoading 时所有卡片都不 busy、不显示「正在导入照片…」', () => {
    expectAllIdle(parseCards(renderGallery()))
  })

  it('batchLoading 为 null 时所有卡片都不 busy', () => {
    expectAllIdle(parseCards(renderGallery({ batchLoading: null })))
  })

  it.each(BATCH_TEMPLATES.map((t) => [t.name, t] as const))(
    'batchLoading 为「%s」的 id 时只有这张卡片 busy 并显示「正在导入照片…」',
    (_, template) => {
      expectOnlyBusy(parseCards(renderGallery({ batchLoading: template.id })), template)
    },
  )

  it('胶片条导入中：只有「135片条」卡片 busy，逐张边框卡片不受影响', () => {
    expectOnlyBusy(parseCards(renderGallery({ stripLoading: true })), FILM_135_STRIP)
  })

  it('ColorWalk 读取中：只有 ColorWalk 卡片 busy', () => {
    expectOnlyBusy(parseCards(renderGallery({ colorWalkLoading: true })), COLOR_WALK)
  })

  it('胶片条导入中与逐张边框导入中同时发生：各自卡片 busy，其余卡片空闲', () => {
    const template = BATCH_TEMPLATES[0]
    const cards = parseCards(renderGallery({ stripLoading: true, batchLoading: template.id }))
    const expected = [template.name, FILM_135_STRIP.name].sort()
    expect(cards.filter((c) => c.busy).map((c) => c.name).sort()).toEqual(expected)
    expect(cards.filter((c) => c.importing).map((c) => c.name).sort()).toEqual(expected)
  })
})
