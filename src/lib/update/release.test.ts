import { describe, expect, it } from 'vitest'
import { formatSizeMb, parseSha256Digest, selectAsset, type ReleaseAsset } from './release'

const asset = (name: string, url = `https://example.com/${name}`): ReleaseAsset => ({
  name,
  browser_download_url: url,
  digest: 'sha256:' + 'a'.repeat(64),
  size: 6_400_000,
})

describe('selectAsset 按扩展名挑资产', () => {
  it('Windows 只挑唯一的 .exe，扩展名忽略大小写', () => {
    const selected = selectAsset(
      [asset('Silverhalide-0.3.4.apk'), asset('Silverhalide-0.3.4.EXE'), asset('Silverhalide-macOS.dmg')],
      '.exe',
    )
    expect(selected?.fileName).toBe('Silverhalide-0.3.4.EXE')
    expect(selected?.url).toBe('https://example.com/Silverhalide-0.3.4.EXE')
  })

  it('命中 0 个返回 null', () => {
    expect(selectAsset([asset('a.apk'), asset('b.dmg')], '.exe')).toBeNull()
    expect(selectAsset([], '.exe')).toBeNull()
    expect(selectAsset(null, '.exe')).toBeNull()
  })

  it('命中多个返回 null', () => {
    expect(selectAsset([asset('a.exe'), asset('b.exe')], '.exe')).toBeNull()
  })

  it('缺少下载地址的资产不算命中', () => {
    expect(selectAsset([asset('a.exe', '')], '.exe')).toBeNull()
  })

  it('扩展名可省略前导点', () => {
    expect(selectAsset([asset('a.exe')], 'exe')?.fileName).toBe('a.exe')
  })
})

describe('parseSha256Digest 解析摘要', () => {
  it('接受 sha256:<64 位十六进制> 并统一小写', () => {
    expect(parseSha256Digest('sha256:' + 'AB'.repeat(32))).toBe('ab'.repeat(32))
    expect(parseSha256Digest('SHA256:' + 'c'.repeat(64))).toBe('c'.repeat(64))
  })

  it('缺失、算法不符、长度不符都返回 null', () => {
    expect(parseSha256Digest(undefined)).toBeNull()
    expect(parseSha256Digest(null)).toBeNull()
    expect(parseSha256Digest('')).toBeNull()
    expect(parseSha256Digest('sha512:' + 'a'.repeat(128))).toBeNull()
    expect(parseSha256Digest('sha256:' + 'a'.repeat(63))).toBeNull()
    expect(parseSha256Digest('sha256:not-hex')).toBeNull()
  })
})

describe('formatSizeMb 包大小', () => {
  it('按 MB 保留一位小数', () => {
    expect(formatSizeMb(6_400_000)).toBe('6.1 MB')
    expect(formatSizeMb(1024 * 1024)).toBe('1.0 MB')
  })

  it('非法大小返回空串', () => {
    expect(formatSizeMb(0)).toBe('')
    expect(formatSizeMb(-1)).toBe('')
    expect(formatSizeMb(Number.NaN)).toBe('')
  })
})
