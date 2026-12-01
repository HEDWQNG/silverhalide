import { describe, expect, it } from 'vitest'
import { COLOR_WALK_SWATCH_COUNT, expandPalette } from './colorWalkMedia'

describe('expandPalette 色块补足', () => {
  it('不足 10 个时用明暗变体补足且去重', () => {
    const out = expandPalette(['#c0392b'])
    expect(out).toHaveLength(COLOR_WALK_SWATCH_COUNT)
    expect(out[0]).toBe('#c0392b')
    expect(new Set(out).size).toBe(out.length)
    out.forEach((hex) => expect(hex).toMatch(/^#[0-9a-f]{6}$/))
  })

  it('已有 10 个及以上时截断并保留原顺序', () => {
    const colors = Array.from(
      { length: 12 },
      (_, i) => `#0000${(i + 1).toString(16).padStart(2, '0')}`,
    )
    expect(expandPalette(colors)).toEqual(colors.slice(0, 10))
  })

  it('空色板返回空数组', () => {
    expect(expandPalette([])).toEqual([])
  })

  it('单个纯黑/纯白色也能补足到 10 个', () => {
    for (const base of ['#000000', '#ffffff']) {
      const out = expandPalette([base])
      expect(out).toHaveLength(10)
      expect(new Set(out).size).toBe(10)
    }
  })
})