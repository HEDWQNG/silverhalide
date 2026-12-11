/** 更新流程的失败类别（manual 只用于前端判定「不能自动更新」） */
export type UpdateErrorKind = 'network' | 'hash' | 'disk' | 'installer' | 'unknown' | 'manual'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'failed'

export interface UpdateAsset {
  url: string
  sha256: string
  fileName: string
}

export interface UpdateFlowState {
  phase: UpdatePhase
  currentVersion: string
  latestVersion: string | null
  asset: UpdateAsset | null
  sizeBytes: number | null
  percent: number
  error: { kind: UpdateErrorKind; message: string } | null
  /** 最近一次收到进度 / 开始下载的时间戳；无活动为 null */
  lastActivityAt: number | null
}

export type UpdateFlowAction =
  | { type: 'check' }
  | { type: 'latest'; latestVersion: string }
  | { type: 'available'; latestVersion: string; asset: UpdateAsset; sizeBytes: number | null }
  | { type: 'download'; now: number }
  | { type: 'progress'; percent: number; now: number }
  | { type: 'installing' }
  | { type: 'fail'; kind: UpdateErrorKind; message: string }
  | { type: 'close' }

/** 下载连续 30 秒没有新进度就判失败（草案 §4.1 第 10 条） */
export const DEFAULT_DOWNLOAD_STALL_MS = 30_000

/** 安装中兜底超时：宿主正常会在 1 秒内退出，超过 30 秒仍无结果就允许用户关闭对话框 */
export const DEFAULT_INSTALLING_TIMEOUT_MS = 30_000

/** 网络 / 校验 / 磁盘失败可重试；安装器 / 未知 / 手动不可重试 */
export function isRetryableError(kind: UpdateErrorKind): boolean {
  return kind === 'network' || kind === 'hash' || kind === 'disk'
}

/** 宿主回传的失败类别只认已知值，其他一律归为 unknown */
export function normalizeErrorKind(raw: unknown): UpdateErrorKind {
  return raw === 'network' || raw === 'hash' || raw === 'disk' || raw === 'installer'
    ? raw
    : 'unknown'
}

/** 下载中与安装中不允许关闭对话框（草案 §4.1 第 11 条） */
export function canCloseUpdate(state: UpdateFlowState): boolean {
  return state.phase !== 'downloading' && state.phase !== 'installing'
}

/** 距离最近一次进度是否已超过超时阈值 */
export function isDownloadStalled(
  lastActivityAt: number | null,
  now: number,
  timeoutMs = DEFAULT_DOWNLOAD_STALL_MS,
): boolean {
  if (lastActivityAt === null) return false
  return now - lastActivityAt >= timeoutMs
}

export function createUpdateFlow(currentVersion: string): UpdateFlowState {
  return {
    phase: 'idle',
    currentVersion,
    latestVersion: null,
    asset: null,
    sizeBytes: null,
    percent: 0,
    error: null,
    lastActivityAt: null,
  }
}

function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.min(100, Math.max(0, percent))
}

export function updateFlowReducer(state: UpdateFlowState, action: UpdateFlowAction): UpdateFlowState {
  switch (action.type) {
    case 'check':
      return {
        ...state,
        phase: 'checking',
        latestVersion: null,
        asset: null,
        sizeBytes: null,
        percent: 0,
        error: null,
        lastActivityAt: null,
      }
    case 'latest':
      return { ...state, phase: 'latest', latestVersion: action.latestVersion, error: null }
    case 'available':
      return {
        ...state,
        phase: 'available',
        latestVersion: action.latestVersion,
        asset: action.asset,
        sizeBytes: action.sizeBytes,
        percent: 0,
        error: null,
        lastActivityAt: null,
      }
    case 'download':
      return {
        ...state,
        phase: 'downloading',
        percent: 0,
        error: null,
        lastActivityAt: action.now,
      }
    case 'progress':
      if (state.phase !== 'downloading') return state
      return { ...state, percent: clampPercent(action.percent), lastActivityAt: action.now }
    case 'installing':
      return { ...state, phase: 'installing', percent: 100, lastActivityAt: null }
    case 'fail':
      return {
        ...state,
        phase: 'failed',
        error: { kind: action.kind, message: action.message },
        lastActivityAt: null,
      }
    case 'close':
      if (!canCloseUpdate(state)) return state
      return createUpdateFlow(state.currentVersion)
    default:
      return state
  }
}
