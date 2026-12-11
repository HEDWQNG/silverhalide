import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLatestRelease, RELEASE_API_URL, UpdateCheckError } from './fetchRelease'

afterEach(() => {
  vi.useRealTimers()
})

function fakeFetch(impl: () => Promise<unknown>) {
  return vi.fn(impl) as unknown as typeof fetch
}

describe('fetchLatestRelease 检查最新版本', () => {
  it('只请求 GitHub API，不带自定义请求头', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ tag_name: 'v0.3.4', assets: [] }),
    })) as unknown as typeof fetch

    const release = await fetchLatestRelease({ fetchImpl })

    expect(release.tag_name).toBe('v0.3.4')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0] as [string, RequestInit | undefined]
    expect(url).toBe(RELEASE_API_URL)
    expect(init?.headers).toBeUndefined()
  })

  it('HTTP 失败抛可读错误', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch
    await expect(fetchLatestRelease({ fetchImpl })).rejects.toThrow(UpdateCheckError)
    await expect(fetchLatestRelease({ fetchImpl })).rejects.toThrow('检查更新失败，请稍后重试。')
  })

  it('网络异常抛可读错误', async () => {
    const fetchImpl = fakeFetch(async () => {
      throw new TypeError('failed to fetch')
    })
    await expect(fetchLatestRelease({ fetchImpl })).rejects.toThrow('检查更新失败，请检查网络后重试。')
  })

  it('超时会中止请求并抛可读错误', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    ) as unknown as typeof fetch

    const pending = fetchLatestRelease({ fetchImpl, timeoutMs: 1000 })
    const assertion = expect(pending).rejects.toThrow('检查更新失败，请检查网络后重试。')
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
  })
})
