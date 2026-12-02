import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LIGHTTABLE_MIN_HEIGHT, LIGHTTABLE_MIN_WIDTH, isLargeScreen, useLargeScreen } from './useLargeScreen'

/** 把 hook 的返回值渲染成文本，便于在 node 下断言 */
function Probe() {
  return createElement('span', null, useLargeScreen() ? 'large' : 'small')
}

const stubWindow = (width: number, height: number) => vi.stubGlobal('window', { innerWidth: width, innerHeight: height })

describe('isLargeScreen 入口门控', () => {
  it('阈值为 600 × 600', () => {
    expect(LIGHTTABLE_MIN_WIDTH).toBe(600)
    expect(LIGHTTABLE_MIN_HEIGHT).toBe(600)
  })

  it('设备尺寸表：宽与高都不小于阈值才算「大于普通手机尺寸」', () => {
    const devices: Array<[string, number, number, boolean]> = [
      ['iPhone 竖', 390, 844, false],
      ['iPhone 横', 844, 390, false],
      ['iPad mini 竖', 744, 1133, true],
      ['iPad mini 横', 1133, 744, true],
      ['折叠屏展开', 884, 1104, true],
      ['折叠屏折叠', 360, 880, false],
      ['桌面', 1400, 1000, true],
    ]
    for (const [name, width, height, expected] of devices) {
      expect(isLargeScreen(width, height), name).toBe(expected)
    }
  })

  it('临界：599 不算、600 算，任一边不足即不算', () => {
    expect(isLargeScreen(599, 600)).toBe(false)
    expect(isLargeScreen(600, 599)).toBe(false)
    expect(isLargeScreen(1000, 599)).toBe(false)
    expect(isLargeScreen(599, 1000)).toBe(false)
    expect(isLargeScreen(600, 600)).toBe(true)
    expect(isLargeScreen(601, 1000)).toBe(true)
  })
})

describe('useLargeScreen 视口门控 hook', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('无 window（node 单测）时恒为 false', () => {
    expect(typeof window === 'undefined').toBe(true)
    expect(renderToString(createElement(Probe))).toBe('<span>small</span>')
  })

  it('挂载时按 window.innerWidth / innerHeight 判定', () => {
    stubWindow(1400, 1000)
    expect(renderToString(createElement(Probe))).toBe('<span>large</span>')
    stubWindow(390, 844)
    expect(renderToString(createElement(Probe))).toBe('<span>small</span>')
    stubWindow(600, 600)
    expect(renderToString(createElement(Probe))).toBe('<span>large</span>')
  })
})
