import { describe, expect, it } from 'vitest'
import { BORDER_LUMA_THRESHOLD, BORDER_SAMPLE_MAX, detectDarkBorder, type Raster } from './detect'

type Rgb = [number, number, number]

/** 合成 RGBA 像素：fill 给出每个像素的 RGB（alpha 固定 255，可单独指定） */
function raster(width: number, height: number, fill: (x: number, y: number) => Rgb, alpha = 255): Raster {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y)
      const i = (y * width + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = alpha
    }
  }
  return { data, width, height }
}

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

/** 四条边各留 band px 宽的黑色带，中间白色；sides 指定哪几条边有黑带 */
function bordered(width: number, height: number, band: number, sides: { top: boolean; right: boolean; bottom: boolean; left: boolean }, color: Rgb = BLACK): Raster {
  return raster(width, height, (x, y) => {
    const onTop = sides.top && y < band
    const onBottom = sides.bottom && y >= height - band
    const onLeft = sides.left && x < band
    const onRight = sides.right && x >= width - band
    return onTop || onBottom || onLeft || onRight ? color : WHITE
  })
}

describe('detectDarkBorder 暗片边检测', () => {
  it('常量：采样图最长边 192 px、亮度阈值 0.16', () => {
    expect(BORDER_SAMPLE_MAX).toBe(192)
    expect(BORDER_LUMA_THRESHOLD).toBe(0.16)
  })

  it('全黑判为有暗片边，全白判为没有', () => {
    expect(detectDarkBorder(raster(64, 48, () => BLACK))).toBe(true)
    expect(detectDarkBorder(raster(64, 48, () => WHITE))).toBe(false)
  })

  it('只有两条边黑不算，三条边黑才算', () => {
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: false, bottom: true, left: false }))).toBe(false)
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: false, bottom: true, left: true }))).toBe(true)
    expect(detectDarkBorder(bordered(64, 48, 8, { top: false, right: true, bottom: true, left: true }))).toBe(true)
  })

  it('黑边里夹杂亮色噪点（不到一半）仍判为暗边', () => {
    // 黑带内每 3 个像素有 1 个纯白噪点，中位数仍是黑
    const noisy = raster(64, 48, (x, y) => {
      const inBand = y < 8 || y >= 40 || x < 8
      if (!inBand) return WHITE
      return x % 3 === 0 ? WHITE : BLACK
    })
    expect(detectDarkBorder(noisy)).toBe(true)
    // 噪点超过一半则中位数变亮，不再判为暗边
    const brighter = raster(64, 48, (x, y) => {
      const inBand = y < 8 || y >= 40 || x < 8
      if (!inBand) return WHITE
      return x % 3 === 1 ? BLACK : WHITE
    })
    expect(detectDarkBorder(brighter)).toBe(false)
  })

  it('宽度或高度不足 10 px 的窄图放不下两条相距 4 px 的采样线，无法采样，判为没有暗片边', () => {
    expect(detectDarkBorder(raster(6, 64, () => BLACK))).toBe(false)
    expect(detectDarkBorder(raster(64, 6, () => BLACK))).toBe(false)
    expect(detectDarkBorder(raster(9, 9, () => BLACK))).toBe(false)
    expect(detectDarkBorder(raster(10, 10, () => BLACK))).toBe(true)
  })

  it('恰好 9 px 高时不会把同一条采样线数成两条：仅顶部一条黑带不判为暗片边', () => {
    // 9 px 高时顶、底采样行重合（都是第 4 行），左右采样列穿过顶部黑带后中位数仍偏黑 → 修复前四条「边」全暗而误判为 true
    expect(detectDarkBorder(bordered(64, 9, 5, { top: true, right: false, bottom: false, left: false }))).toBe(false)
    // 10 px 高时两条采样线分开，底部采到白：同样只有一条边暗
    expect(detectDarkBorder(bordered(64, 10, 5, { top: true, right: false, bottom: false, left: false }))).toBe(false)
    // 对照：9 px 高、顶部 5 行 + 左右两列黑（真实三条边）在 10 px 高时判为 true
    expect(detectDarkBorder(bordered(64, 10, 5, { top: true, right: true, bottom: false, left: true }))).toBe(true)
  })

  it('采样线在离边缘 4 px 处：黑带只有 4 px 厚时采到的是白，第 5 行起才是黑', () => {
    expect(detectDarkBorder(bordered(64, 48, 4, { top: true, right: true, bottom: true, left: true }))).toBe(false)
    expect(detectDarkBorder(bordered(64, 48, 5, { top: true, right: true, bottom: true, left: true }))).toBe(true)
  })

  it('亮度按 Rec.709 计算并与 0.16 严格比较：灰 40 算暗，灰 41 不算；红边不算、蓝边算', () => {
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: true, bottom: true, left: true }, [40, 40, 40]))).toBe(true)
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: true, bottom: true, left: true }, [41, 41, 41]))).toBe(false)
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: true, bottom: true, left: true }, [255, 0, 0]))).toBe(false)
    expect(detectDarkBorder(bordered(64, 48, 8, { top: true, right: true, bottom: true, left: true }, [0, 0, 255]))).toBe(true)
  })

  it('忽略 alpha：全透明的黑图仍判为有暗片边', () => {
    expect(detectDarkBorder(raster(64, 48, () => BLACK, 0))).toBe(true)
  })
})
