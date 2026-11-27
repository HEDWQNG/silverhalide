import { describe, expect, it } from 'vitest'
import { isHeic, isImageFile } from './image'

const file = (name: string, type = '') => ({ name, type }) as File

describe('isImageFile 导入白名单', () => {
  it('空 MIME 的 .heic/.heif 放行（交由 isHeic 标记不支持，而非静默丢弃）', () => {
    expect(isImageFile(file('photo.heic'))).toBe(true)
    expect(isImageFile(file('photo.HEIF'))).toBe(true)
    expect(isHeic(file('photo.heic'))).toBe(true)
  })

  it('常规图片放行', () => {
    expect(isImageFile(file('a.jpg'))).toBe(true)
    expect(isImageFile(file('a.png', 'image/png'))).toBe(true)
  })

  it('非图片拒绝', () => {
    expect(isImageFile(file('notes.txt'))).toBe(false)
    expect(isImageFile(file('archive.zip'))).toBe(false)
  })
})
