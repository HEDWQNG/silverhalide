import { describe, expect, it } from 'vitest'
import { compareVersions, parseVersion } from './version'

describe('parseVersion 三段版本号', () => {
  it('接受 x.y.z', () => {
    expect(parseVersion('0.3.3')).toEqual([0, 3, 3])
    expect(parseVersion('12.0.45')).toEqual([12, 0, 45])
  })

  it('去掉一个前导 v（大小写均可）并忽略首尾空白', () => {
    expect(parseVersion('v0.3.4')).toEqual([0, 3, 4])
    expect(parseVersion('V1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('  v0.3.3  ')).toEqual([0, 3, 3])
  })

  it('不是三段数字一律解析失败', () => {
    expect(parseVersion('0.3')).toBeNull()
    expect(parseVersion('0.3.3.1')).toBeNull()
    expect(parseVersion('0.3.x')).toBeNull()
    expect(parseVersion('vv0.3.3')).toBeNull()
    expect(parseVersion('')).toBeNull()
    expect(parseVersion(null)).toBeNull()
    expect(parseVersion(undefined)).toBeNull()
  })
})

describe('compareVersions 版本比较', () => {
  it('远端更高返回正数', () => {
    expect(compareVersions('0.3.4', '0.3.3')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
  })

  it('相等返回 0，更低返回负数', () => {
    expect(compareVersions('v0.3.3', '0.3.3')).toBe(0)
    expect(compareVersions('0.3.2', '0.3.3')).toBeLessThan(0)
  })

  it('任一版本解析失败返回 null', () => {
    expect(compareVersions('0.3', '0.3.3')).toBeNull()
    expect(compareVersions('0.3.3', 'oops')).toBeNull()
  })
})
