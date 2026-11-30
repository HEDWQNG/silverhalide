import { afterEach, describe, expect, it, vi } from 'vitest'
import { isIosWeb, isMobileUi } from './platform'

/** 用给定的媒体查询结果替换 window，模拟不同设备 */
function stubWindow(matches: (query: string) => boolean) {
  vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: matches(query) }) })
}

describe('isMobileUi 移动端判定', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('无 window（Node/单测环境）按桌面处理', () => {
    expect(isMobileUi()).toBe(false)
  })

  it('触屏设备（hover: none + pointer: coarse）判为移动端', () => {
    stubWindow((q) => q === '(hover: none) and (pointer: coarse)')
    expect(isMobileUi()).toBe(true)
  })

  it('有鼠标悬停的桌面（含触屏笔记本）保持桌面', () => {
    stubWindow((q) => q === '(hover: hover) and (pointer: fine)')
    expect(isMobileUi()).toBe(false)
  })

  it('iPhone / iPad Safari UA 识别为 iOS Web 环境', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      platform: 'iPhone',
      maxTouchPoints: 5,
    })
    expect(isIosWeb()).toBe(true)
  })
})
