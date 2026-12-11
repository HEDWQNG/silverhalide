import { normalizeErrorKind, type UpdateErrorKind } from './flow'

/** 前端 → 宿主：开始下载并安装 */
export interface UpdateRequest {
  type: 'update'
  url: string
  sha256: string
  fileName: string
}

/** 前端 → 宿主：取消仍在进行的下载 */
export interface CancelRequest {
  type: 'cancel'
}

/** 宿主 → 前端事件 */
export type HostUpdateEvent =
  | { type: 'progress'; percent: number }
  | { type: 'installing' }
  | { type: 'error'; kind: UpdateErrorKind; message: string }

/** WebView2 注入的 `window.chrome.webview` 子集 */
interface WebView2Host {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}

const KIND_MESSAGES: Record<UpdateErrorKind, string> = {
  network: '网络连接失败，更新包下载未完成。',
  hash: '安装包校验失败，文件可能已损坏。',
  disk: '写入安装包失败，请检查磁盘空间。',
  installer: '无法启动安装程序，请打开发布页手动安装。',
  unknown: '更新失败，请打开发布页手动下载安装。',
  manual: '无法自动更新，请打开发布页手动下载。',
}

/** 失败类别的默认人话文案（宿主没给 message 时兜底） */
export function errorMessageForKind(kind: UpdateErrorKind): string {
  return KIND_MESSAGES[kind]
}

function getHostBridge(): WebView2Host | null {
  if (typeof window === 'undefined') return null
  const chrome = (window as unknown as { chrome?: { webview?: WebView2Host } }).chrome
  const bridge = chrome?.webview
  if (
    !bridge ||
    typeof bridge.postMessage !== 'function' ||
    typeof bridge.addEventListener !== 'function' ||
    typeof bridge.removeEventListener !== 'function'
  ) {
    return null
  }
  return bridge
}

/** 是否具备 Windows 宿主消息通道（WebView2 的 chrome.webview） */
export function hasWindowsHostBridge(): boolean {
  return getHostBridge() !== null
}

/** 发送任意消息；通道不存在或发送抛异常时返回 false，由上层给可重试错误态 */
function postToHost(message: unknown): boolean {
  const bridge = getHostBridge()
  if (!bridge) return false
  try {
    bridge.postMessage(message)
    return true
  } catch {
    return false
  }
}

/** 发送 update 消息；通道不存在或发送抛异常时返回 false，由上层给可重试错误态 */
export function sendUpdateToHost(request: UpdateRequest): boolean {
  return postToHost(request)
}

/**
 * 通知宿主取消正在进行的下载。
 * 前端「下载连续 30 秒无新进度」判失败后调用：否则宿主可能仍在后台下载，
 * 网络恢复后会在用户已看到失败（甚至已关闭对话框）的情况下悄悄安装并重启应用。
 */
export function sendCancelToHost(): boolean {
  const request: CancelRequest = { type: 'cancel' }
  return postToHost(request)
}

/** 解析宿主消息：支持对象与 JSON 字符串两种形态，非法消息返回 null */
export function parseHostEvent(raw: unknown): HostUpdateEvent | null {
  let data = raw
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data) as unknown
    } catch {
      return null
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const record = data as Record<string, unknown>
  if (record.type === 'progress') {
    const percent =
      typeof record.percent === 'number' && Number.isFinite(record.percent) ? record.percent : 0
    return { type: 'progress', percent: Math.min(100, Math.max(0, percent)) }
  }
  if (record.type === 'installing') return { type: 'installing' }
  if (record.type === 'error') {
    const kind = normalizeErrorKind(record.kind)
    const message =
      typeof record.message === 'string' && record.message.trim().length > 0
        ? record.message
        : errorMessageForKind(kind)
    return { type: 'error', kind, message }
  }
  return null
}

/** 订阅宿主事件；通道不可用时返回 null */
export function subscribeHostEvents(handler: (event: HostUpdateEvent) => void): (() => void) | null {
  const bridge = getHostBridge()
  if (!bridge) return null
  const listener = (event: { data: unknown }) => {
    const parsed = parseHostEvent(event.data)
    if (parsed) handler(parsed)
  }
  bridge.addEventListener('message', listener)
  return () => bridge.removeEventListener('message', listener)
}
