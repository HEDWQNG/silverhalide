import { describe, expect, it } from 'vitest'
import {
  canCloseUpdate,
  createUpdateFlow,
  isDownloadStalled,
  isRetryableError,
  normalizeErrorKind,
  updateFlowReducer,
  type UpdateFlowState,
} from './flow'

const ASSET = { url: 'https://example.com/a.exe', sha256: 'a'.repeat(64), fileName: 'a.exe' }

function availableState(): UpdateFlowState {
  const checking = updateFlowReducer(createUpdateFlow('0.3.3'), { type: 'check' })
  return updateFlowReducer(checking, {
    type: 'available',
    latestVersion: '0.3.4',
    asset: ASSET,
    sizeBytes: 6_400_000,
  })
}

describe('updateFlowReducer 更新流程状态', () => {
  it('初始为空闲，检查后进入检查中', () => {
    const initial = createUpdateFlow('0.3.3')
    expect(initial.phase).toBe('idle')
    expect(updateFlowReducer(initial, { type: 'check' }).phase).toBe('checking')
  })

  it('已是最新与有新版', () => {
    const checking = updateFlowReducer(createUpdateFlow('0.3.3'), { type: 'check' })
    expect(
      updateFlowReducer(checking, { type: 'latest', latestVersion: '0.3.3' }).phase,
    ).toBe('latest')
    const available = availableState()
    expect(available.phase).toBe('available')
    expect(available.asset).toEqual(ASSET)
    expect(available.sizeBytes).toBe(6_400_000)
  })

  it('开始下载后不能关闭，进度会夹在 0–100 并记录最近活动时间', () => {
    const downloading = updateFlowReducer(availableState(), { type: 'download', now: 1000 })
    expect(downloading.phase).toBe('downloading')
    expect(downloading.lastActivityAt).toBe(1000)
    expect(canCloseUpdate(downloading)).toBe(false)

    const progressed = updateFlowReducer(downloading, { type: 'progress', percent: 150, now: 2000 })
    expect(progressed.percent).toBe(100)
    expect(progressed.lastActivityAt).toBe(2000)

    const negative = updateFlowReducer(progressed, { type: 'progress', percent: -5, now: 3000 })
    expect(negative.percent).toBe(0)
  })

  it('非下载态的进度消息被忽略', () => {
    const available = availableState()
    expect(updateFlowReducer(available, { type: 'progress', percent: 50, now: 1 })).toBe(available)
  })

  it('安装中不能关闭', () => {
    const downloading = updateFlowReducer(availableState(), { type: 'download', now: 1 })
    const installing = updateFlowReducer(downloading, { type: 'installing' })
    expect(installing.phase).toBe('installing')
    expect(canCloseUpdate(installing)).toBe(false)
  })

  it('失败保留资产以便重试下载', () => {
    const downloading = updateFlowReducer(availableState(), { type: 'download', now: 1 })
    const failed = updateFlowReducer(downloading, {
      type: 'fail',
      kind: 'network',
      message: '下载中断',
    })
    expect(failed.phase).toBe('failed')
    expect(failed.error).toEqual({ kind: 'network', message: '下载中断' })
    expect(failed.asset).toEqual(ASSET)
    expect(canCloseUpdate(failed)).toBe(true)
  })

  it('下载中 / 安装中关闭请求被忽略，其他状态可关闭', () => {
    const downloading = updateFlowReducer(availableState(), { type: 'download', now: 1 })
    expect(updateFlowReducer(downloading, { type: 'close' })).toBe(downloading)

    const installing = updateFlowReducer(downloading, { type: 'installing' })
    expect(updateFlowReducer(installing, { type: 'close' })).toBe(installing)

    const closed = updateFlowReducer(availableState(), { type: 'close' })
    expect(closed.phase).toBe('idle')
  })
})

describe('超时与失败类别', () => {
  it('下载连续 30 秒没有新进度判失败', () => {
    expect(isDownloadStalled(null, 10_000)).toBe(false)
    expect(isDownloadStalled(1_000, 30_999)).toBe(false)
    expect(isDownloadStalled(1_000, 31_000)).toBe(true)
    expect(isDownloadStalled(1_000, 60_000, 10_000)).toBe(true)
  })

  it('网络 / 校验 / 磁盘失败可重试，安装器 / 未知 / 手动不可重试', () => {
    expect(isRetryableError('network')).toBe(true)
    expect(isRetryableError('hash')).toBe(true)
    expect(isRetryableError('disk')).toBe(true)
    expect(isRetryableError('installer')).toBe(false)
    expect(isRetryableError('unknown')).toBe(false)
    expect(isRetryableError('manual')).toBe(false)
  })

  it('宿主失败类别只认已知值，其他归为 unknown', () => {
    expect(normalizeErrorKind('network')).toBe('network')
    expect(normalizeErrorKind('hash')).toBe('hash')
    expect(normalizeErrorKind('disk')).toBe('disk')
    expect(normalizeErrorKind('installer')).toBe('installer')
    expect(normalizeErrorKind('permission')).toBe('unknown')
    expect(normalizeErrorKind(undefined)).toBe('unknown')
  })
})
