import { afterEach, describe, expect, it, vi } from 'vitest'
import { markConfirmSkipped, shouldSkipConfirm } from './confirmPreference'

function stubWindowWithStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    },
  })
  return store
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('confirmPreference', () => {
  it('默认不跳过', () => {
    stubWindowWithStorage()
    expect(shouldSkipConfirm('replace-batch')).toBe(false)
  })

  it('记录后跳过，不同业务 key 互不影响', () => {
    stubWindowWithStorage()
    markConfirmSkipped('replace-batch')
    expect(shouldSkipConfirm('replace-batch')).toBe(true)
    expect(shouldSkipConfirm('colorwalk')).toBe(false)
  })

  it('localStorage 读写异常时按未勾选处理', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('denied')
        },
        setItem: () => {
          throw new Error('denied')
        },
      },
    })
    expect(() => markConfirmSkipped('replace-batch')).not.toThrow()
    expect(shouldSkipConfirm('replace-batch')).toBe(false)
  })

  it('没有 window 时不影响调用', () => {
    expect(shouldSkipConfirm('replace-batch')).toBe(false)
    expect(() => markConfirmSkipped('replace-batch')).not.toThrow()
  })
})