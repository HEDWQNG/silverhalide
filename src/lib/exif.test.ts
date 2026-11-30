import { describe, expect, it } from 'vitest'
import { combineDevice, normalizeExifDate } from './exif'

describe('normalizeExifDate', () => {
  it('EXIF 原始字符串 YYYY:MM:DD HH:mm:ss → YYYY-MM-DD', () => {
    expect(normalizeExifDate('2026:05:20 10:30:00')).toBe('2026-05-20')
    expect(normalizeExifDate('2026-01-02 08:00:00')).toBe('2026-01-02')
    // 个别相机不补零
    expect(normalizeExifDate('2023:7:4 09:08:07')).toBe('2023-07-04')
  })

  it('Date 使用本地年月日', () => {
    expect(normalizeExifDate(new Date(2026, 4, 20, 10, 30))).toBe('2026-05-20')
  })

  it('非法/缺失值返回空串', () => {
    expect(normalizeExifDate('')).toBe('')
    expect(normalizeExifDate('not-a-date')).toBe('')
    expect(normalizeExifDate('2026:13:01 00:00:00')).toBe('')
    expect(normalizeExifDate(undefined)).toBe('')
  })
})

describe('combineDevice', () => {
  it('型号已含厂商时不重复', () => {
    expect(combineDevice('Canon', 'Canon EOS R5')).toBe('Canon EOS R5')
    expect(combineDevice('NIKON CORPORATION', 'NIKON D850')).toBe('NIKON D850')
  })

  it('型号不含厂商时拼接', () => {
    expect(combineDevice('Apple', 'iPhone 15 Pro')).toBe('Apple iPhone 15 Pro')
    expect(combineDevice('Sony', 'ILCE-7M3')).toBe('Sony ILCE-7M3')
  })

  it('单侧缺失时取另一侧，空白/引号清理', () => {
    expect(combineDevice('', '  iPhone  ')).toBe('iPhone')
    expect(combineDevice('FUJIFILM', '')).toBe('FUJIFILM')
    expect(combineDevice(undefined, undefined)).toBe('')
    expect(combineDevice('"Canon"', ' EOS   R6 ')).toBe('Canon EOS R6')
  })
})