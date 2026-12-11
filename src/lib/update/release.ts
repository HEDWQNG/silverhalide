/** GitHub Release API 中用到的字段（只声明用到的部分） */
export interface ReleaseAsset {
  name?: string | null
  browser_download_url?: string | null
  digest?: string | null
  size?: number | null
}

export interface ReleaseInfo {
  tag_name?: string | null
  assets?: readonly ReleaseAsset[] | null
}

/** 按扩展名挑出的唯一资产 */
export interface SelectedAsset {
  fileName: string
  url: string
  digest: string | null
  sizeBytes: number | null
}

/**
 * 按扩展名挑资产：只认带名字与下载地址的资产，扩展名忽略大小写。
 * 命中 0 个或多个都返回 null（CI 允许三端部分成功发 Release，最新版可能缺某个平台的包）。
 */
export function selectAsset(
  assets: readonly ReleaseAsset[] | null | undefined,
  extension: string,
): SelectedAsset | null {
  if (!assets || assets.length === 0) return null
  const ext = (extension.startsWith('.') ? extension : `.${extension}`).toLowerCase()
  const matches = assets.filter((asset) => {
    const name = typeof asset.name === 'string' ? asset.name : ''
    const url = typeof asset.browser_download_url === 'string' ? asset.browser_download_url : ''
    return name.length > 0 && url.length > 0 && name.toLowerCase().endsWith(ext)
  })
  if (matches.length !== 1) return null
  const [asset] = matches
  const size = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size > 0 ? asset.size : null
  return {
    fileName: asset.name as string,
    url: asset.browser_download_url as string,
    digest: typeof asset.digest === 'string' ? asset.digest : null,
    sizeBytes: size,
  }
}

/** 解析 `sha256:<64 位十六进制>`；缺失、算法不符或长度不符都返回 null */
export function parseSha256Digest(digest: string | null | undefined): string | null {
  if (typeof digest !== 'string') return null
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim())
  return match ? match[1].toLowerCase() : null
}

/** 包大小按 MB 保留一位小数；非法值返回空串（界面据此省略大小） */
export function formatSizeMb(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return ''
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}
