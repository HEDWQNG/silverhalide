import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getShell, isIosWeb, isMobileUi } from './platform'

// Capacitor 在 Node 单测里默认判为非原生；需要时由用例临时打开
const capacitorState = vi.hoisted(() => ({ native: false }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => capacitorState.native },
}))

/** 用给定的媒体查询结果替换 window，模拟不同设备 */
function stubWindow(matches: (query: string) => boolean) {
  vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: matches(query) }) })
}

beforeEach(() => {
  capacitorState.native = false
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isMobileUi 移动端判定', () => {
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

describe('getShell 运行壳识别', () => {
  it('Capacitor 原生环境优先判为安卓', () => {
    capacitorState.native = true
    vi.stubGlobal('window', {
      chrome: { webview: {} },
      location: { hostname: 'localhost', protocol: 'https:' },
    })
    expect(getShell()).toBe('android')
  })

  it('存在 chrome.webview 时判为 Windows 壳', () => {
    vi.stubGlobal('window', {
      chrome: { webview: {} },
      location: { hostname: 'app.local', protocol: 'https:' },
    })
    expect(getShell()).toBe('windows')
  })

  it('虚拟主机名 app.local 也判为 Windows 壳', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'app.local', protocol: 'https:' },
    })
    expect(getShell()).toBe('windows')
  })

  it('app: 协议判为 macOS 壳', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'silverhalide', protocol: 'app:' },
    })
    expect(getShell()).toBe('macos')
  })

  it('普通浏览器地址判为浏览器', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'example.com', protocol: 'https:' },
    })
    expect(getShell()).toBe('browser')
  })

  it('无 window（Node 环境）按浏览器处理', () => {
    expect(getShell()).toBe('browser')
  })
})
