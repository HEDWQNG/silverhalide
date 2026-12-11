import { afterEach, describe, expect, it, vi } from 'vitest'
import { openReleasePage, RELEASE_PAGE_URL } from './releasePage'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openReleasePage 打开发布页', () => {
  it('用 location 导航触发壳的外链拦截', () => {
    const fakeWindow = { location: { href: '' } }
    vi.stubGlobal('window', fakeWindow)
    openReleasePage()
    expect(fakeWindow.location.href).toBe(RELEASE_PAGE_URL)
    expect(RELEASE_PAGE_URL).toBe('https://github.com/HEDWQNG/silverhalide/releases/latest')
  })
})
