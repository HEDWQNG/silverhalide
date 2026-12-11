import { describe, expect, it } from 'vitest'
import { evaluateRelease } from './check'
import type { ReleaseInfo } from './release'

const HEX = 'a'.repeat(64)

const release = (overrides: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  tag_name: 'v0.3.4',
  assets: [
    {
      name: 'Silverhalide-Setup-0.3.4.exe',
      browser_download_url: 'https://example.com/Silverhalide-Setup-0.3.4.exe',
      digest: `sha256:${HEX}`,
      size: 6_400_000,
    },
  ],
  ...overrides,
})

describe('evaluateRelease 检查结果', () => {
  it('远端版本更高时给出可更新资产', () => {
    const result = evaluateRelease(release(), '0.3.3', '.exe')
    expect(result).toEqual({
      kind: 'available',
      latestVersion: '0.3.4',
      asset: {
        url: 'https://example.com/Silverhalide-Setup-0.3.4.exe',
        sha256: HEX,
        fileName: 'Silverhalide-Setup-0.3.4.exe',
      },
      sizeBytes: 6_400_000,
    })
  })

  it('版本相等或更低显示已是最新，不装回旧版本', () => {
    expect(evaluateRelease(release({ tag_name: 'v0.3.3' }), '0.3.3', '.exe')).toEqual({
      kind: 'latest',
      latestVersion: '0.3.3',
    })
    expect(evaluateRelease(release({ tag_name: 'v0.3.2' }), '0.3.3', '.exe')).toEqual({
      kind: 'latest',
      latestVersion: '0.3.2',
    })
  })

  it('tag_name 解析不出三段数字时不判有新版，给打开发布页', () => {
    for (const tag of ['nightly', 'v0.3', 'v0.3.4-beta', '', undefined, null]) {
      const result = evaluateRelease(release({ tag_name: tag }), '0.3.3', '.exe')
      expect(result.kind).toBe('manual')
      if (result.kind === 'manual') expect(result.message).toContain('版本号')
    }
  })

  it('资产命中 0 个或多个时不自动更新', () => {
    const none = evaluateRelease(release({ assets: [] }), '0.3.3', '.exe')
    expect(none.kind).toBe('manual')
    if (none.kind === 'manual') expect(none.message).toContain('安装包')

    const many = evaluateRelease(
      release({
        assets: [
          { name: 'a.exe', browser_download_url: 'https://example.com/a.exe', digest: `sha256:${HEX}` },
          { name: 'b.exe', browser_download_url: 'https://example.com/b.exe', digest: `sha256:${HEX}` },
        ],
      }),
      '0.3.3',
      '.exe',
    )
    expect(many.kind).toBe('manual')
  })

  it('digest 缺失或不是 sha256 时不自动更新', () => {
    for (const digest of [undefined, null, '', 'sha512:' + 'a'.repeat(128), 'sha256:short']) {
      const result = evaluateRelease(
        release({
          assets: [
            {
              name: 'Silverhalide-Setup-0.3.4.exe',
              browser_download_url: 'https://example.com/setup.exe',
              digest,
              size: 1,
            },
          ],
        }),
        '0.3.3',
        '.exe',
      )
      expect(result.kind).toBe('manual')
      if (result.kind === 'manual') expect(result.message).toContain('校验')
    }
  })

  it('缺 size 时仍可更新，sizeBytes 为 null', () => {
    const result = evaluateRelease(
      release({
        assets: [
          {
            name: 'Silverhalide-Setup-0.3.4.exe',
            browser_download_url: 'https://example.com/setup.exe',
            digest: `sha256:${HEX}`,
          },
        ],
      }),
      '0.3.3',
      '.exe',
    )
    expect(result.kind).toBe('available')
    if (result.kind === 'available') expect(result.sizeBytes).toBeNull()
  })
})
