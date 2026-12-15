import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_STYLE_SETTINGS, EDGE_SIMULATION_STYLE } from '../lib/filmStyle'
import { FILM_135, FILM_135_NORMAL } from '../templates/presets'
import { PerfSettings } from './PerfSettings'
import { StyleSettings } from './StyleSettings'
import type { ImageItem } from '../store/useStore'

const noop = vi.fn()

describe('风格化滑块步长', () => {
  it('HDF 高光 / 红晕 / 胶片颗粒共四个滑块 step 都是 5', () => {
    const html = renderToStaticMarkup(createElement(StyleSettings, { settings: DEFAULT_STYLE_SETTINGS, onChange: noop }))
    expect((html.match(/type="range"/g) ?? []).length).toBe(4)
    expect((html.match(/step="5"/g) ?? []).length).toBe(4)
  })

  it('齿孔边缘柔化滑块 step 也是 5', () => {
    const item = { id: 'a', perfSettings: { softness: 50 } } as ImageItem
    const html = renderToStaticMarkup(createElement(PerfSettings, { item, template: FILM_135 }))
    expect(html).toContain('type="range"')
    expect(html).toContain('step="5"')
  })

  it('胶片颗粒粗细 / 强度默认读数为 30', () => {
    const html = renderToStaticMarkup(createElement(StyleSettings, { settings: DEFAULT_STYLE_SETTINGS, onChange: noop }))
    const values = [...html.matchAll(/class="style-settings__value">([^<]+)</g)].map((m) => m[1])
    expect(values).toEqual(['40%', '55%', '30', '30'])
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
})
