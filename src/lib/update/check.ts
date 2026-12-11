import { compareVersions, parseVersion } from './version'
import { parseSha256Digest, selectAsset, type ReleaseInfo } from './release'

/** 交给原生下载安装的资产信息 */
export interface UpdateAsset {
  url: string
  sha256: string
  fileName: string
}

export type UpdateCheckResult =
  /** 已是最新（远端相等或更低），不装回旧版本 */
  | { kind: 'latest'; latestVersion: string }
  /** 有新版且资产与摘要都可用 */
  | { kind: 'available'; latestVersion: string; asset: UpdateAsset; sizeBytes: number | null }
  /** 无法自动更新，只能打开发布页手动下载 */
  | { kind: 'manual'; message: string }

/**
 * 根据 Release API 响应判定检查结果：
 * 1. tag_name 解析不出三段数字 → 手动下载；
 * 2. 远端不高于本机 → 已是最新；
 * 3. 资产命中 0 / 多个 → 手动下载；
 * 4. digest 缺失或不是 sha256 → 手动下载。
 */
export function evaluateRelease(
  release: ReleaseInfo,
  currentVersion: string,
  extension: string,
): UpdateCheckResult {
  const remote = parseVersion(release.tag_name)
  if (!remote) {
    return { kind: 'manual', message: '最新版本号无法解析，请打开发布页手动下载。' }
  }
  const latestVersion = remote.join('.')
  const current = parseVersion(currentVersion)
  if (!current) {
    return { kind: 'manual', message: '当前版本号无法解析，请打开发布页手动下载安装包。' }
  }
  const comparison = compareVersions(latestVersion, currentVersion)
  if (comparison === null) {
    return { kind: 'manual', message: '版本号无法比较，请打开发布页手动下载。' }
  }
  if (comparison <= 0) return { kind: 'latest', latestVersion }

  const selected = selectAsset(release.assets, extension)
  if (!selected) {
    return { kind: 'manual', message: '发布页没有唯一可用的安装包，请打开发布页手动下载。' }
  }
  const sha256 = parseSha256Digest(selected.digest)
  if (!sha256) {
    return { kind: 'manual', message: '安装包缺少有效的 sha256 校验值，请打开发布页手动下载。' }
  }
  return {
    kind: 'available',
    latestVersion,
    asset: { url: selected.url, sha256, fileName: selected.fileName },
    sizeBytes: selected.sizeBytes,
  }
}
