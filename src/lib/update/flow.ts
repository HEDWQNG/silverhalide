/** 更新流程的失败类别（manual 只用于前端判定「不能自动更新」） */
export type UpdateErrorKind =
  | 'network'
  | 'hash'
  | 'disk'
  | 'permission'
  | 'precheck'
  | 'installer'
  | 'unknown'
  | 'manual'

/** 更新所在的原生壳：决定资产扩展名、安装阶段的关闭规则与文案 */
export type UpdatePlatform = 'windows' | 'android'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  /** Windows：宿主已启动安装器、即将退出；安卓：安装包已就绪，正在交给系统安装器 */
  | 'installing'
  /** 仅安卓：系统安装器已拉起，等用户点「安装」 */
  | 'awaitingInstall'
  | 'failed'

export interface UpdateAsset {
  url: string
  sha256: string
  fileName: string
}

export interface UpdateFlowState {
  phase: UpdatePhase
  platform: UpdatePlatform
  currentVersion: string
  latestVersion: string | null
  asset: UpdateAsset | null
  sizeBytes: number | null
  percent: number
  error: { kind: UpdateErrorKind; message: string } | null
  /** 最近一次收到进度 / 开始下载的时间戳；无活动为 null */
  lastActivityAt: number | null
  /** 安装包是否已下载并校验通过（安卓权限类失败重试时不必重新下载） */
  downloaded: boolean
}

export type UpdateFlowAction =
  | { type: 'check' }
  | { type: 'latest'; latestVersion: string }
  | { type: 'available'; latestVersion: string; asset: UpdateAsset; sizeBytes: number | null }
  | { type: 'download'; now: number }
  | { type: 'progress'; percent: number; now: number }
  /** Windows 宿主回推「安装中」 */
  | { type: 'installing' }
  /** 安卓：下载校验完成，开始把安装包交给系统 */
  | { type: 'install' }
  /** 安卓：系统安装器已拉起 */
  | { type: 'awaitingInstall' }
  | { type: 'fail'; kind: UpdateErrorKind; message: string }
  | { type: 'close' }

/** 下载连续 30 秒没有新进度就判失败（草案 §4.1 第 10 条） */
export const DEFAULT_DOWNLOAD_STALL_MS = 30_000

/** 安装中兜底超时：宿主正常会在 1 秒内退出，超过 30 秒仍无结果就允许用户关闭对话框 */
export const DEFAULT_INSTALLING_TIMEOUT_MS = 30_000

const KIND_MESSAGES: Record<UpdateErrorKind, string> = {
  network: '网络连接失败，更新包下载未完成。',
  hash: '安装包校验失败，文件可能已损坏。',
  disk: '写入安装包失败，请检查磁盘空间。',
  permission: '未开启「安装未知应用」权限，无法安装更新。',
  precheck: '无法覆盖安装，请打开发布页手动下载。',
  installer: '无法启动安装程序，请打开发布页手动安装。',
  unknown: '更新失败，请打开发布页手动下载安装。',
  manual: '无法自动更新，请打开发布页手动下载。',
}

/** 失败类别的默认人话文案（宿主没给 message 时兜底） */
export function errorMessageForKind(kind: UpdateErrorKind): string {
  return KIND_MESSAGES[kind]
}

/** 网络 / 校验 / 磁盘 / 权限失败可重试；预检 / 安装器 / 未知 / 手动不可重试 */
export function isRetryableError(kind: UpdateErrorKind): boolean {
  return kind === 'network' || kind === 'hash' || kind === 'disk' || kind === 'permission'
}

const HOST_ERROR_KINDS: readonly UpdateErrorKind[] = [
  'network',
  'hash',
  'disk',
  'permission',
  'precheck',
  'installer',
  'unknown',
]

/** 是否为宿主可能回传的失败类别（manual 只由前端自己判定，不会来自宿主） */
export function isHostErrorKind(raw: unknown): raw is UpdateErrorKind {
  return HOST_ERROR_KINDS.includes(raw as UpdateErrorKind)
}

/** 宿主回传的失败类别只认已知值，其他一律归为 unknown */
export function normalizeErrorKind(raw: unknown): UpdateErrorKind {
  return isHostErrorKind(raw) ? raw : 'unknown'
}

/**
 * 是否允许关闭对话框。
 * 下载中一律不能关（草案 §4.1 第 11 条）；Windows 安装中宿主即将退出，关闭没有意义；
 * 安卓的「安装中」只是把安装包交给系统（可能正在跳系统设置授权），可以关闭。
 */
export function canCloseUpdate(state: UpdateFlowState): boolean {
  if (state.phase === 'downloading') return false
  if (state.phase === 'installing') return state.platform === 'android'
  return true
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

export function createUpdateFlow(
  currentVersion: string,
  platform: UpdatePlatform = 'windows',
): UpdateFlowState {
  return {
    phase: 'idle',
    platform,
    currentVersion,
    latestVersion: null,
    asset: null,
    sizeBytes: null,
    percent: 0,
    error: null,
    lastActivityAt: null,
    downloaded: false,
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
        downloaded: false,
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
        downloaded: false,
      }
    case 'download':
      return {
        ...state,
        phase: 'downloading',
        percent: 0,
        error: null,
        lastActivityAt: action.now,
        downloaded: false,
      }
    case 'progress':
      if (state.phase !== 'downloading') return state
      return { ...state, percent: clampPercent(action.percent), lastActivityAt: action.now }
    case 'installing':
      return { ...state, phase: 'installing', percent: 100, lastActivityAt: null }
    case 'install':
      return {
        ...state,
        phase: 'installing',
        percent: 100,
        error: null,
        lastActivityAt: null,
        downloaded: true,
      }
    case 'awaitingInstall':
      if (state.phase !== 'installing') return state
      return { ...state, phase: 'awaitingInstall', lastActivityAt: null }
    case 'fail':
      return {
        ...state,
        phase: 'failed',
        error: { kind: action.kind, message: action.message },
        lastActivityAt: null,
      }
    case 'close':
      if (!canCloseUpdate(state)) return state
      return createUpdateFlow(state.currentVersion, state.platform)
    default:
      return state
  }
}
