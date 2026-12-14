import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorMessageForKind } from './flow'
import {
  hasWindowsHostBridge,
  parseHostEvent,
  sendCancelToHost,
  sendUpdateToHost,
  subscribeHostEvents,
} from './windowsBridge'

type Listener = (event: { data: unknown }) => void

function stubBridge(overrides: { postMessage?: (message: unknown) => void } = {}) {
  const listeners = new Set<Listener>()
  const postMessage = vi.fn(overrides.postMessage)
  vi.stubGlobal('window', {
    chrome: {
      webview: {
        postMessage,
        addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
        removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
      },
    },
  })
  return { postMessage, listeners }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Windows 宿主消息通道', () => {
  it('没有 chrome.webview 时视为通道不可用', () => {
    vi.stubGlobal('window', {})
    expect(hasWindowsHostBridge()).toBe(false)
    expect(sendUpdateToHost({ type: 'update', url: 'u', sha256: 's', fileName: 'f' })).toBe(false)
    expect(sendCancelToHost()).toBe(false)
    expect(subscribeHostEvents(() => {})).toBeNull()
  })

  it('发送 update 消息并返回成功', () => {
    const { postMessage } = stubBridge()
    const request = {
      type: 'update' as const,
      url: 'https://example.com/a.exe',
      sha256: 'a'.repeat(64),
      fileName: 'a.exe',
    }
    expect(hasWindowsHostBridge()).toBe(true)
    expect(sendUpdateToHost(request)).toBe(true)
    expect(postMessage).toHaveBeenCalledWith(request)
  })

  it('前端判超时后发送 cancel 消息叫停宿主下载', () => {
    const { postMessage } = stubBridge()
    expect(sendCancelToHost()).toBe(true)
    expect(postMessage).toHaveBeenCalledWith({ type: 'cancel' })
  })

  it('发送抛异常时返回失败，交给上层给可重试错误态', () => {
    stubBridge({
      postMessage: () => {
        throw new Error('channel closed')
      },
    })
    expect(sendUpdateToHost({ type: 'update', url: 'u', sha256: 's', fileName: 'f' })).toBe(false)
  })

  it('订阅后能收到宿主事件，取消订阅会移除监听', () => {
    const { listeners } = stubBridge()
    const received: unknown[] = []
    const unsubscribe = subscribeHostEvents((event) => received.push(event))
    expect(unsubscribe).not.toBeNull()

    listeners.forEach((listener) => listener({ data: { type: 'progress', percent: 42 } }))
    expect(received).toEqual([{ type: 'progress', percent: 42 }])

    unsubscribe?.()
    expect(listeners.size).toBe(0)
  })
})

describe('parseHostEvent 宿主消息解析', () => {
  it('解析进度并把百分比夹在 0–100', () => {
    expect(parseHostEvent({ type: 'progress', percent: 42 })).toEqual({ type: 'progress', percent: 42 })
    expect(parseHostEvent({ type: 'progress', percent: 150 })).toEqual({ type: 'progress', percent: 100 })
    expect(parseHostEvent({ type: 'progress', percent: -3 })).toEqual({ type: 'progress', percent: 0 })
  })

  it('支持 JSON 字符串形态', () => {
    expect(parseHostEvent('{"type":"progress","percent":7}')).toEqual({ type: 'progress', percent: 7 })
  })

  it('解析安装中', () => {
    expect(parseHostEvent({ type: 'installing' })).toEqual({ type: 'installing' })
  })

  it('解析失败消息，未知类别归为 unknown 并补默认文案', () => {
    expect(parseHostEvent({ type: 'error', kind: 'hash', message: '校验不符' })).toEqual({
      type: 'error',
      kind: 'hash',
      message: '校验不符',
    })
    const unknown = parseHostEvent({ type: 'error', kind: 'cancelled' })
    expect(unknown).toEqual({
      type: 'error',
      kind: 'unknown',
      message: errorMessageForKind('unknown'),
    })
  })

  it('非法消息返回 null', () => {
    expect(parseHostEvent('not json')).toBeNull()
    expect(parseHostEvent(null)).toBeNull()
    expect(parseHostEvent([])).toBeNull()
    expect(parseHostEvent({ type: 'other' })).toBeNull()
  })
})
