/** 着色器源码回归测试：无 GL 的单测环境里守住两个方向性约定（放大镜采样 y 翻转、镜头投影下移） */

import { describe, expect, it } from 'vitest'
import { FRAG_LOUPE } from './shaders'

describe('F-loupe', () => {
  it('采样离屏目标时翻转 y：vP 是 y 向下，纹理 t 轴向上，否则镜头画面上下镜像', () => {
    expect(FRAG_LOUPE).toContain('vec2(n.x, -n.y) / uPad')
  })

  it('镜头投影下移 9 px：y 向下的 vP 应减去 (0, 9)，而不是加上', () => {
    expect(FRAG_LOUPE).toContain('length(vP - vec2(0.0, 9.0))')
  })
})