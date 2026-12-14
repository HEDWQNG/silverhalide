import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import {
  errorMessageForKind,
  isHostErrorKind,
  normalizeErrorKind,
  type UpdateErrorKind,
} from './flow'

/** 原生插件名（与 `AppUpdaterPlugin` 的 `@CapacitorPlugin(name)` 一致） */
const PLUGIN_NAME = 'AppUpdater'

/** 交给插件下载的资产（字段与 Windows 的 update 消息一致） */
export interface AndroidUpdateRequest {
  url: string
  sha256: string
  fileName: string
}

export type AndroidUpdateResult =
  | { ok: true }
  | { ok: false; kind: UpdateErrorKind; message: string }

/** `AppUpdater` 插件的 JS 侧接口（只声明用到的部分） */
interface AppUpdaterPlugin {
  download(options: AndroidUpdateRequest): Promise<{ ok?: boolean }>
  install(): Promise<{ started?: boolean }>
  cancel(): Promise<{ cancelled?: boolean }>
  openExternal(options: { url: string }): Promise<{ opened?: boolean }>
  addListener(
    eventName: 'progress',
    listener: (event: { percent?: number }) => void,
  ): Promise<PluginListenerHandle>
}

let registered: AppUpdaterPlugin | null = null

/**
 * 取插件代理；非原生环境或插件未注册时返回 null。
 * 插件未注册就不渲染入口，也不发任何调用（浏览器与旧版安卓包都不会出现半截功能）。
 */
function getPlugin(): AppUpdaterPlugin | null {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable(PLUGIN_NAME)) return null
  if (!registered) registered = registerPlugin<AppUpdaterPlugin>(PLUGIN_NAME)
  return registered
}

/** 安卓更新插件是否可用 */
export function hasAndroidUpdater(): boolean {
  return getPlugin() !== null
}

/**
 * 把插件的 reject 转成失败结果。
 * 插件 reject 时带 `code`（失败类别）与 `message`（人话原因）；code 不是已知类别
 * （如 JS 侧 TypeError、框架的 UNIMPLEMENTED）时一律归为 unknown，并且不把技术信息抛给用户。
 */
function toFailure(error: unknown): { ok: false; kind: UpdateErrorKind; message: string } {
  const record = error as { code?: unknown; message?: unknown } | null | undefined
  const kind = normalizeErrorKind(record?.code)
  const message =
    isHostErrorKind(record?.code) &&
    typeof record.message === 'string' &&
    record.message.trim().length > 0
      ? record.message
      : errorMessageForKind(kind)
  return { ok: false, kind, message }
}

function unavailable(): { ok: false; kind: UpdateErrorKind; message: string } {
  return { ok: false, kind: 'unknown', message: errorMessageForKind('unknown') }
}

/** 下载并校验安装包；进度由 `subscribeProgress` 订阅的 `progress` 事件回传 */
export async function downloadUpdate(request: AndroidUpdateRequest): Promise<AndroidUpdateResult> {
  const updater = getPlugin()
  if (!updater) return unavailable()
  try {
    await updater.download({ url: request.url, sha256: request.sha256, fileName: request.fileName })
    return { ok: true }
  } catch (error) {
    return toFailure(error)
  }
}

/**
 * 把刚下载的安装包交给系统安装器。
 * 插件内部会先做装前预检（包名 / 签名 / 版本号），未授权「安装未知应用」时先跳系统设置，
 * 用户返回后自动继续；这些步骤都完成后才 resolve。
 */
export async function installUpdate(): Promise<AndroidUpdateResult> {
  const updater = getPlugin()
  if (!updater) return unavailable()
  try {
    await updater.install()
    return { ok: true }
  } catch (error) {
    return toFailure(error)
  }
}

/**
 * 叫停原生侧仍在进行的下载或安装准备。
 * 界面判超时或关闭后必须调用：否则原生可能稍后悄悄拉起系统安装器。
 * 插件不可用或报错都不影响界面，静默结束。
 */
export async function cancelUpdate(): Promise<void> {
  const updater = getPlugin()
  if (!updater) return
  try {
    await updater.cancel()
  } catch {
    // 取消失败时原生侧仍有读空闲超时兜底
  }
}

/** 用系统浏览器打开外链（安卓 WebView 里的外链会留在应用内，必须走原生）；成功返回 true */
export async function openExternal(url: string): Promise<boolean> {
  const updater = getPlugin()
  if (!updater) return false
  try {
    await updater.openExternal({ url })
    return true
  } catch {
    return false
  }
}

/**
 * 订阅插件的下载进度；插件不可用时返回 null。
 * `addListener` 是异步的：对话框可能在句柄返回前就卸载，句柄一到就立刻移除。
 */
export function subscribeProgress(handler: (percent: number) => void): (() => void) | null {
  const updater = getPlugin()
  if (!updater) return null
  let handle: PluginListenerHandle | null = null
  let removed = false
  const listener = (event: { percent?: number }) => {
    const percent =
      typeof event?.percent === 'number' && Number.isFinite(event.percent) ? event.percent : 0
    handler(Math.min(100, Math.max(0, percent)))
  }
  void Promise.resolve(updater.addListener('progress', listener))
    .then((result) => {
      if (removed) void result.remove()
      else handle = result
    })
    .catch(() => {
      // 订阅失败时没有进度事件，界面按「30 秒无进度」兜底
    })
  return () => {
    removed = true
    if (handle) {
      void handle.remove()
      handle = null
    }
  }
}
