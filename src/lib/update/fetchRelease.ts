import type { ReleaseInfo } from './release'

/** 唯一更新源：GitHub Release API（不带自定义请求头，避免 CORS 预检） */
export const RELEASE_API_URL = 'https://api.github.com/repos/HEDWQNG/silverhalide/releases/latest'

const DEFAULT_CHECK_TIMEOUT_MS = 12_000

/** 检查更新失败：网络异常、超时、HTTP 失败都归到这里 */
export class UpdateCheckError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdateCheckError'
  }
}

/**
 * 请求 GitHub 最新 Release。每次调用只发一个请求，失败不自动重试；
 * 超时用 AbortController 中止，由调用方提示一次并提供手动重试。
 */
export async function fetchLatestRelease(
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ReleaseInfo> {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null)
  if (!fetchImpl) throw new UpdateCheckError('当前环境无法检查更新，请打开发布页下载。')

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const response = await fetchImpl(RELEASE_API_URL, controller ? { signal: controller.signal } : undefined)
    if (!response.ok) throw new UpdateCheckError('检查更新失败，请稍后重试。')
    const data = (await response.json()) as ReleaseInfo | null
    return data ?? {}
  } catch (error) {
    if (error instanceof UpdateCheckError) throw error
    throw new UpdateCheckError('检查更新失败，请检查网络后重试。')
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
