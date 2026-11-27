import { describe, expect, it } from 'vitest'
import { uniformValue } from './uniform'

describe('uniformValue 各图一致性判定', () => {
  it('单一取值视为一致', () => {
    expect(uniformValue(['xpan'])).toBe('xpan')
    expect(uniformValue(['xpan', 'xpan', 'xpan'])).toBe('xpan')
  })

  it('存在多种取值返回 null', () => {
    expect(uniformValue(['xpan', 'film-135'])).toBeNull()
    expect(uniformValue(['a', 'a', 'b'])).toBeNull()
  })

  it('空列表返回 null（由调用方回退到默认值）', () => {
    expect(uniformValue([])).toBeNull()
  })

  it('与默认值无关：全部图片单独改成同一非默认值仍算一致', () => {
    // 默认可能是 film-135，但各图都是 xpan —— 仍是一致的
    const items = [{ templateId: 'xpan' }, { templateId: 'xpan' }]
    expect(uniformValue(items.map((i) => i.templateId))).toBe('xpan')
  })
})
