import { describe, expect, it } from 'vitest'
import { APP_VERSION } from './appVersion'

describe('APP_VERSION 构建期注入', () => {
  it('是 package.json.version 的三段数字', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })
})
