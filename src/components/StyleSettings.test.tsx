import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_STYLE_SETTINGS, EDGE_SIMULATION_STYLE } from '../lib/filmStyle'
import { FILM_135, FILM_135_NORMAL, XPAN_NORMAL } from '../templates/presets'
import type { HalationType, StyleSettings as StyleSettingsValue } from '../templates/types'
import { PerfSettings } from './PerfSettings'
import { StyleSettings } from './StyleSettings'
import { TwoOptionToggle } from './TwoOptionToggle'
import type { ImageItem } from '../store/useStore'

const noop = vi.fn()

/** 用默认设置叠加覆盖项渲染风格化面板，返回静态标记 */
function render(patch: Partial<StyleSettingsValue> = {}, disabled = false): string {
  return renderToStaticMarkup(
    createElement(StyleSettings, { settings: { ...DEFAULT_STYLE_SETTINGS, ...patch }, onChange: noop, disabled }),
  )
}

/** 所有滑块的 aria-label（按文档顺序） */
function rangeLabels(html: string): string[] {
  return [...html.matchAll(/<input[^>]*type="range"[^>]*>/g)].map((m) => m[0].match(/aria-label="([^"]+)"/)?.[1] ?? '')
}

/** 按 aria-label 取 input 的完整标签（找不到返回空串） */
function inputByLabel(html: string, label: string): string {
  return html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''
}

/** 按按钮文案取两态切换里该选项按钮的完整标签（找不到返回空串） */
function toggleButton(html: string, label: string): string {
  return html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? ''
}

/** 在组件返回的元素树里找到第一个指定类型的元素（手工遍历，含 Fragment） */
function findElement(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, type)
      if (found) return found
    }
    return null
  }
  if (!isValidElement(node)) return null
  if (node.type === type) return node
  return findElement(node.props.children, type)
}

describe('风格化滑块步长与读数', () => {
  it('HDF 高光柔化 / 胶片光晕 / 胶片颗粒共四个滑块 step 都是 5', () => {
    const html = render({ hdf: true, halation: true, grain: true })
    expect((html.match(/type="range"/g) ?? []).length).toBe(4)
    expect((html.match(/step="5"/g) ?? []).length).toBe(4)
  })

  it('齿孔边缘柔化滑块 step 也是 5', () => {
    const item = { id: 'a', perfSettings: { softness: 50 } } as ImageItem
    const html = renderToStaticMarkup(createElement(PerfSettings, { item, template: FILM_135 }))
    expect(html).toContain('type="range"')
    expect(html).toContain('step="5"')
  })

  it('三项全开时默认读数为 40% / 55% / 30 / 30', () => {
    const html = render({ hdf: true, halation: true, grain: true })
    const values = [...html.matchAll(/class="style-settings__value">([^<]+)</g)].map((m) => m[1])
    expect(values).toEqual(['40%', '55%', '30', '30'])
  })
})

describe('滑块只在对应开关开启时渲染', () => {
  it('默认全关：不渲染任何滑块行、滑块与光晕类型，三个开关都未勾选', () => {
    const html = render()
    expect(html).not.toContain('type="range"')
    expect(html).not.toContain('style-settings__row')
    expect(html).not.toContain('aria-label="光晕类型"')
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(3)
    expect(html).not.toContain('checked=""')
  })

  it('只开 HDF 高光柔化：只出现它的强度滑块', () => {
    const html = render({ hdf: true })
    expect(rangeLabels(html)).toEqual(['HDF 高光柔化强度'])
    expect(html).not.toContain('aria-label="光晕类型"')
  })

  it('只开胶片光晕：出现光晕类型与强度滑块，没有 HDF / 颗粒滑块', () => {
    const html = render({ halation: true })
    expect(rangeLabels(html)).toEqual(['胶片光晕强度'])
    expect(html).toContain('aria-label="光晕类型"')
    expect(html).not.toContain('HDF 高光柔化强度')
    expect(html).not.toContain('胶片颗粒粗细')
  })

  it('只开胶片颗粒：显示粗细 + 强度两个滑块', () => {
    const html = render({ grain: true })
    expect(rangeLabels(html)).toEqual(['胶片颗粒粗细', '胶片颗粒强度'])
    expect(html).not.toContain('aria-label="光晕类型"')
  })

  it('关着的开关保留数值：重新打开后滑块按 settings 里的数值显示', () => {
    const html = render({ hdfAmount: 80, halationAmount: 20, grainSize: 10, grainStrength: 90, hdf: true, halation: true, grain: true })
    const values = [...html.matchAll(/class="style-settings__value">([^<]+)</g)].map((m) => m[1])
    expect(values).toEqual(['80%', '20%', '10', '90'])
  })
})

describe('光晕类型选择', () => {
  it('胶片光晕开启时出现「光晕类型」两态切换：CineStill 800T / PHOENIXⅡ 200，默认选中 CineStill 800T 且可点', () => {
    const html = render({ halation: true })
    expect(html).toContain('aria-label="光晕类型"')
    expect(html).toContain('<span class="style-settings__sub">光晕类型</span>')
    expect(toggleButton(html, 'CineStill 800T')).toContain('aria-checked="true"')
    expect(toggleButton(html, 'PHOENIXⅡ 200')).toContain('aria-checked="false"')
    expect(toggleButton(html, 'CineStill 800T')).not.toContain('disabled=""')
    expect(toggleButton(html, 'PHOENIXⅡ 200')).not.toContain('disabled=""')
    expect(html).toContain('CineStill 800T 为红色光晕；PHOENIXⅡ 200 为黄色光晕')
  })

  it('halationType 为 phoenix-200 时选中项切到 PHOENIXⅡ 200', () => {
    const html = render({ halation: true, halationType: 'phoenix-200' })
    expect(toggleButton(html, 'PHOENIXⅡ 200')).toContain('aria-checked="true"')
    expect(toggleButton(html, 'CineStill 800T')).toContain('aria-checked="false"')
  })

  it('切换光晕类型会发出只含 halationType 的补丁', () => {
    const onChange = vi.fn()
    const tree = StyleSettings({ settings: { ...DEFAULT_STYLE_SETTINGS, halation: true }, onChange })
    const toggle = findElement(tree, TwoOptionToggle)
    expect(toggle).not.toBeNull()
    const props = toggle?.props as { value: HalationType; onChange: (value: HalationType) => void }
    expect(props.value).toBe('cinestill-800t')
    props.onChange('phoenix-200')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ halationType: 'phoenix-200' })
  })

  it('胶片光晕关闭时不渲染光晕类型行（即使 halationType 不是默认值）', () => {
    expect(render({ hdf: true, grain: true })).not.toContain('aria-label="光晕类型"')
    expect(render({ halationType: 'phoenix-200' })).not.toContain('PHOENIXⅡ 200')
  })
})

describe('禁用态透传', () => {
  it('disabled 时三个开关、四个滑块与光晕类型按钮全部禁用', () => {
    const html = render({ hdf: true, halation: true, grain: true }, true)
    for (const label of [
      'HDF 高光柔化',
      '胶片光晕',
      '胶片颗粒',
      'HDF 高光柔化强度',
      '胶片光晕强度',
      '胶片颗粒粗细',
      '胶片颗粒强度',
    ]) {
      expect(inputByLabel(html, label), label).toContain('disabled=""')
    }
    expect(toggleButton(html, 'CineStill 800T')).toContain('disabled=""')
    expect(toggleButton(html, 'PHOENIXⅡ 200')).toContain('disabled=""')
  })

  it('未禁用时开关与滑块都不带 disabled', () => {
    const html = render({ hdf: true, halation: true, grain: true })
    expect(html).not.toContain('disabled=""')
  })
})

describe('文案改名', () => {
  it('HDF 高光 → HDF 高光柔化、红晕 → 胶片光晕，旧文案不再出现', () => {
    const html = render({ hdf: true, halation: true, grain: true })
    expect(html).toContain('<span>HDF 高光柔化</span>')
    expect(html).toContain('<span>胶片光晕</span>')
    expect(html).toContain('<span>胶片颗粒</span>')
    for (const label of ['HDF 高光柔化', 'HDF 高光柔化强度', '胶片光晕', '胶片光晕强度']) {
      expect(inputByLabel(html, label), label).not.toBe('')
    }
    expect(html).not.toContain('HDF 高光"')
    expect(html).not.toContain('HDF 高光<')
    expect(html).not.toContain('红晕')
  })
})

describe('胶片边缘仿真开关与齿孔样式同级', () => {
  it('风格化面板不再渲染胶片边缘仿真开关，也没有说明文案或「胶片仿真」组合开关', () => {
    const html = renderToStaticMarkup(
      createElement(StyleSettings, { settings: EDGE_SIMULATION_STYLE, onChange: noop }),
    )
    expect(html).not.toContain('aria-label="胶片边缘仿真"')
    expect(html).not.toContain('aria-label="胶片仿真"')
    expect(html).not.toContain('画幅边缘轻微起伏')
  })

  it('编辑页齿孔设置里渲染在齿孔样式旁边，默认勾选，且没有说明文案', () => {
    const item = {
      id: 'a',
      templateId: 'film-135-normal',
      perfSettings: { softness: 50 },
      styleSettings: EDGE_SIMULATION_STYLE,
    } as ImageItem
    const html = renderToStaticMarkup(createElement(PerfSettings, { item, template: FILM_135_NORMAL }))
    expect(html).toContain('class="square-settings"')
    expect(html).toContain('齿孔样式')
    expect(html).toContain('胶片边缘仿真')
    const input = html.match(/<input[^>]*aria-label="胶片边缘仿真"[^>]*>/)?.[0] ?? ''
    expect(input).toContain('checked=""')
    expect(html).not.toContain('画幅边缘轻微起伏')
    expect(html).not.toContain('style-settings')
  })

  it('关闭时未勾选；全孔模板不渲染该开关', () => {
    const offItem = {
      id: 'a',
      templateId: 'film-135-normal',
      perfSettings: { softness: 50 },
      styleSettings: { ...EDGE_SIMULATION_STYLE, edgeSimulation: false },
    } as ImageItem
    const offHtml = renderToStaticMarkup(createElement(PerfSettings, { item: offItem, template: FILM_135_NORMAL }))
    const offInput = offHtml.match(/<input[^>]*aria-label="胶片边缘仿真"[^>]*>/)?.[0] ?? ''
    expect(offInput).not.toContain('checked=""')

    const fullItem = {
      id: 'b',
      templateId: 'film-135',
      perfSettings: { softness: 50 },
      styleSettings: DEFAULT_STYLE_SETTINGS,
    } as ImageItem
    const fullHtml = renderToStaticMarkup(
      createElement(PerfSettings, { item: fullItem, template: FILM_135 }),
    )
    expect(fullHtml).not.toContain('aria-label="胶片边缘仿真"')
  })

  it('胶片边缘仿真渲染为滑块开关（role=switch + 轨道），不再是原生小方框', () => {
    const item = {
      id: 'a',
      templateId: 'film-135-normal',
      perfSettings: { softness: 50 },
      styleSettings: EDGE_SIMULATION_STYLE,
    } as ImageItem
    const html = renderToStaticMarkup(createElement(PerfSettings, { item, template: FILM_135_NORMAL }))
    const input = html.match(/<input[^>]*aria-label="胶片边缘仿真"[^>]*>/)?.[0] ?? ''
    expect(input).toContain('role="switch"')
    expect(input).toContain('type="checkbox"')
    expect(html).toContain('class="toggle-switch__track"')
    expect(html).not.toContain('square-settings__check')
  })
})

describe('齿孔样式默认值在编辑页的呈现', () => {
  it('135 黑边 / XPan 黑边默认选中样式2；135 全孔默认选中样式1', () => {
    for (const template of [FILM_135_NORMAL, XPAN_NORMAL]) {
      const item = {
        id: 'a',
        templateId: template.id,
        perfSettings: { softness: 50 },
        styleSettings: EDGE_SIMULATION_STYLE,
      } as ImageItem
      const html = renderToStaticMarkup(createElement(PerfSettings, { item, template }))
      expect(toggleButton(html, '样式2'), template.id).toContain('aria-checked="true"')
      expect(toggleButton(html, '样式1'), template.id).toContain('aria-checked="false"')
    }
    const fullItem = {
      id: 'b',
      templateId: FILM_135.id,
      perfSettings: { softness: 50 },
      styleSettings: DEFAULT_STYLE_SETTINGS,
    } as ImageItem
    const fullHtml = renderToStaticMarkup(createElement(PerfSettings, { item: fullItem, template: FILM_135 }))
    expect(toggleButton(fullHtml, '样式1')).toContain('aria-checked="true"')
    expect(toggleButton(fullHtml, '样式2')).toContain('aria-checked="false"')
  })

  it('逐图显式选择样式1时覆盖黑边模板默认值', () => {
    const item = {
      id: 'a',
      templateId: 'film-135-normal',
      perfSettings: { softness: 50, style: 1 },
      styleSettings: EDGE_SIMULATION_STYLE,
    } as ImageItem
    const html = renderToStaticMarkup(createElement(PerfSettings, { item, template: FILM_135_NORMAL }))
    expect(toggleButton(html, '样式1')).toContain('aria-checked="true"')
    expect(toggleButton(html, '样式2')).toContain('aria-checked="false"')
  })
})
