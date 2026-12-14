import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cancelUpdate,
  downloadUpdate,
  hasAndroidUpdater,
  installUpdate,
  openExternal,
  subscribeProgress,
} from './androidBridge'
import { errorMessageForKind } from './flow'

// Capacitor 在 Node 单测里默认判为非原生；用 hoisted 状态模拟原生环境与插件注册情况
const state = vi.hoisted(() => ({ native: true, available: true }))
const plugin = vi.hoisted(() => ({
  download: vi.fn(),
  install: vi.fn(),
  cancel: vi.fn(),
  openExternal: vi.fn(),
  addListener: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => state.native,
    isPluginAvailable: (name: string) => name === 'AppUpdater' && state.available,
  },
  registerPlugin: () => plugin,
}))

const REQUEST = {
  url: 'https://github.com/HEDWQNG/silverhalide/releases/download/v0.3.4/Silverhalide-0.3.4.apk',
  sha256: 'a'.repeat(64),
  fileName: 'Silverhalide-0.3.4.apk',
}

/** 模拟插件 reject：Capacitor 的异常带 code（失败类别）与 message（人话原因） */
function pluginError(code: unknown, message?: string) {
  return Object.assign(new Error(message ?? '插件失败'), { code })
}

beforeEach(() => {
  vi.resetAllMocks()
  state.native = true
  state.available = true
})

describe('插件可用性', () => {
  it('原生环境且插件已注册时可用', () => {
    expect(hasAndroidUpdater()).toBe(true)
  })

  it('浏览器环境或插件未注册时不可用，且不会调用插件', async () => {
    for (const unavailable of [
      { native: false, available: true },
      { native: true, available: false },
    ]) {
      Object.assign(state, unavailable)
      expect(hasAndroidUpdater()).toBe(false)
      expect(subscribeProgress(() => {})).toBeNull()
      expect(await openExternal('https://github.com/HEDWQNG/silverhalide/releases/latest')).toBe(false)
      expect(await downloadUpdate(REQUEST)).toEqual({
        ok: false,
        kind: 'unknown',
        message: errorMessageForKind('unknown'),
      })
      expect(await installUpdate()).toEqual({
        ok: false,
        kind: 'unknown',
        message: errorMessageForKind('unknown'),
      })
      await cancelUpdate()
    }
    expect(plugin.download).not.toHaveBeenCalled()
    expect(plugin.install).not.toHaveBeenCalled()
    expect(plugin.cancel).not.toHaveBeenCalled()
    expect(plugin.openExternal).not.toHaveBeenCalled()
    expect(plugin.addListener).not.toHaveBeenCalled()
  })
})

describe('下载与安装', () => {
  it('下载成功时把资产原样交给插件', async () => {
    plugin.download.mockResolvedValue({ ok: true })
    expect(await downloadUpdate(REQUEST)).toEqual({ ok: true })
    expect(plugin.download).toHaveBeenCalledWith(REQUEST)
  })

  it('下载失败时按 code 归类并保留插件给的原因', async () => {
    plugin.download.mockRejectedValue(pluginError('hash', '安装包校验失败，文件可能已损坏。'))
    expect(await downloadUpdate(REQUEST)).toEqual({
      ok: false,
      kind: 'hash',
      message: '安装包校验失败，文件可能已损坏。',
    })
  })

  it('插件没给原因时用该类别的默认文案', async () => {
    plugin.download.mockRejectedValue(pluginError('network', ''))
    expect(await downloadUpdate(REQUEST)).toEqual({
      ok: false,
      kind: 'network',
      message: errorMessageForKind('network'),
    })
  })

  it('权限与预检类别原样保留', async () => {
    plugin.install.mockRejectedValueOnce(pluginError('permission', ''))
    expect(await installUpdate()).toEqual({
      ok: false,
      kind: 'permission',
      message: errorMessageForKind('permission'),
    })
    plugin.install.mockRejectedValueOnce(pluginError('precheck', '签名不一致，无法覆盖安装。'))
    expect(await installUpdate()).toEqual({
      ok: false,
      kind: 'precheck',
      message: '签名不一致，无法覆盖安装。',
    })
  })

  it('未知 code 或非插件异常归为 unknown，不把技术信息抛给用户', async () => {
    plugin.download.mockRejectedValueOnce(pluginError('cancelled', '下载已取消'))
    expect(await downloadUpdate(REQUEST)).toEqual({
      ok: false,
      kind: 'unknown',
      message: errorMessageForKind('unknown'),
    })
    plugin.download.mockRejectedValueOnce(new TypeError('Cannot read properties of undefined'))
    expect(await downloadUpdate(REQUEST)).toEqual({
      ok: false,
      kind: 'unknown',
      message: errorMessageForKind('unknown'),
    })
  })

  it('拉起系统安装器成功', async () => {
    plugin.install.mockResolvedValue({ started: true })
    expect(await installUpdate()).toEqual({ ok: true })
    expect(plugin.install).toHaveBeenCalledWith()
  })
})

describe('取消与外链', () => {
  it('取消会调用插件；插件报错也不影响界面', async () => {
    plugin.cancel.mockRejectedValue(pluginError('unknown'))
    await expect(cancelUpdate()).resolves.toBeUndefined()
    expect(plugin.cancel).toHaveBeenCalledWith()
  })

  it('用系统浏览器打开发布页', async () => {
    const url = 'https://github.com/HEDWQNG/silverhalide/releases/latest'
    plugin.openExternal.mockResolvedValue({ opened: true })
    expect(await openExternal(url)).toBe(true)
    expect(plugin.openExternal).toHaveBeenCalledWith({ url })
  })

  it('插件打不开时返回 false，交给上层退回页内导航', async () => {
    plugin.openExternal.mockRejectedValue(pluginError('unknown'))
    expect(await openExternal('https://github.com/HEDWQNG/silverhalide/releases/latest')).toBe(false)
  })
})

describe('进度订阅', () => {
  /** 让 addListener 立刻兑现句柄，并返回回调与句柄 */
  function stubListener() {
    let listener: (event: { percent?: number }) => void = () => {}
    const remove = vi.fn().mockResolvedValue(undefined)
    plugin.addListener.mockImplementation(
      (_event: string, callback: (event: { percent?: number }) => void) => {
        listener = callback
        return Promise.resolve({ remove })
      },
    )
    return { emit: (event: { percent?: number }) => listener(event), remove }
  }

  it('订阅后收到进度并夹在 0–100，取消订阅会移除监听', async () => {
    const { emit, remove } = stubListener()
    const received: number[] = []
    const unsubscribe = subscribeProgress((percent) => received.push(percent))
    expect(unsubscribe).not.toBeNull()
    await vi.waitFor(() => expect(plugin.addListener).toHaveBeenCalledWith('progress', expect.any(Function)))

    emit({ percent: 42 })
    emit({ percent: 150 })
    emit({ percent: -3 })
    emit({})
    expect(received).toEqual([42, 100, 0, 0])

    unsubscribe?.()
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('句柄还没返回就取消订阅：句柄一到就移除', async () => {
    const remove = vi.fn().mockResolvedValue(undefined)
    let resolveHandle: (handle: { remove: () => Promise<void> }) => void = () => {}
    plugin.addListener.mockImplementation(
      () => new Promise<{ remove: () => Promise<void> }>((resolve) => (resolveHandle = resolve)),
    )
    const unsubscribe = subscribeProgress(() => {})
    unsubscribe?.()
    expect(remove).not.toHaveBeenCalled()

    resolveHandle({ remove })
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
  })
})
