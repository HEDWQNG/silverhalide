import { describe, expect, it } from 'vitest'
import {
  MIN_CROP_SIZE,
  applyDrag,
  cropPixelAspect,
  defaultCrop,
  fitBox,
  isFullCrop,
  normToPixels,
  pixelsToNorm,
} from './crop'

describe('fitBox 图片适配', () => {
  it('宽图按高度适配并水平居中', () => {
    expect(fitBox(400, 300, 400, 200)).toEqual({ x: 0, y: 50, width: 400, height: 200 })
  })

  it('高图按宽度适配并垂直居中', () => {
    expect(fitBox(400, 300, 200, 400)).toEqual({ x: 125, y: 0, width: 150, height: 300 })
  })

  it('未测量时返回空框', () => {
    expect(fitBox(0, 0, 100, 100)).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })
})

describe('defaultCrop 默认裁剪', () => {
  it('宽图裁宽、高度撑满', () => {
    const r = defaultCrop(4000, 2000, 1)
    expect(r.h).toBe(1)
    expect(r.w).toBeCloseTo(0.5, 6)
    expect(r.x).toBeCloseTo(0.25, 6)
    expect(r.y).toBe(0)
  })

  it('高图裁高、宽度撑满', () => {
    const r = defaultCrop(2000, 4000, 2)
    expect(r.w).toBe(1)
    expect(r.h).toBeCloseTo(0.25, 6)
    expect(r.y).toBeCloseTo(0.375, 6)
  })

  it('比例一致时占满全图', () => {
    expect(defaultCrop(3600, 3500, 36 / 35)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('归一化与像素互转', () => {
  it('往返一致', () => {
    const px = { x: 100, y: 50, width: 800, height: 400 }
    expect(normToPixels(pixelsToNorm(px, 2000, 1000), 2000, 1000)).toEqual(px)
  })
})

describe('裁剪比例快捷按钮辅助', () => {
  it('cropPixelAspect 按源图尺寸换算归一化裁剪框比例', () => {
    expect(cropPixelAspect({ x: 0, y: 0, w: 0.5, h: 0.5 }, 4000, 3000)).toBeCloseTo(4 / 3, 6)
    expect(cropPixelAspect({ x: 0, y: 0, w: 1, h: 0.5 }, 4000, 3000)).toBeCloseTo(8 / 3, 6)
  })

  it('isFullCrop 识别整图裁剪并容忍浮点误差', () => {
    expect(isFullCrop({ x: 0, y: 0, w: 1, h: 1 })).toBe(true)
    expect(isFullCrop({ x: 1e-9, y: 0, w: 1 - 1e-9, h: 1 })).toBe(true)
    expect(isFullCrop({ x: 0, y: 0.01, w: 1, h: 1 })).toBe(false)
    expect(isFullCrop({ x: 0, y: 0, w: 1, h: 0.99 })).toBe(false)
  })
})

describe('applyDrag 拖动裁剪框', () => {
  const bounds = { width: 1000, height: 800 }
  // 400×400 的框，比例 1:1
  const start = { x: 300, y: 200, width: 400, height: 400 }

  it('内部拖动平移且不越界', () => {
    expect(applyDrag(start, 'move', 50, -20, bounds)).toMatchObject({ x: 350, y: 180 })
    expect(applyDrag(start, 'move', -9999, 9999, bounds)).toMatchObject({ x: 0, y: 400 })
  })

  it('自由裁剪：单边缩放只改一个方向', () => {
    expect(applyDrag(start, 'e', 100, 0, bounds, MIN_CROP_SIZE, false)).toEqual({
      x: 300,
      y: 200,
      width: 500,
      height: 400,
    })
    expect(applyDrag(start, 's', 0, 100, bounds, MIN_CROP_SIZE, false)).toEqual({
      x: 300,
      y: 200,
      width: 400,
      height: 500,
    })
  })

  it('自由裁剪：角点同时改宽高，左边/上边锚定对侧', () => {
    expect(applyDrag(start, 'se', 100, 50, bounds, MIN_CROP_SIZE, false)).toEqual({
      x: 300,
      y: 200,
      width: 500,
      height: 450,
    })
    expect(applyDrag(start, 'nw', 50, 40, bounds, MIN_CROP_SIZE, false)).toEqual({
      x: 350,
      y: 240,
      width: 350,
      height: 360,
    })
  })

  it('自由裁剪：不越界且不小于最小尺寸', () => {
    expect(applyDrag(start, 'se', 9999, 9999, bounds, MIN_CROP_SIZE, false)).toEqual({
      x: 300,
      y: 200,
      width: 700,
      height: 600,
    })
    const small = applyDrag(start, 'se', -9999, -9999, bounds, MIN_CROP_SIZE, false)
    expect(small.width).toBe(MIN_CROP_SIZE)
    expect(small.height).toBe(MIN_CROP_SIZE)
  })

  it('拖右下角按比例放大', () => {
    const r = applyDrag(start, 'se', 100, 100, bounds)
    expect(r.width).toBeCloseTo(500, 6)
    expect(r.height).toBeCloseTo(500, 6)
    expect(r.x).toBe(300)
    expect(r.y).toBe(200)
  })

  it('拖右下角时受边界限制', () => {
    const r = applyDrag(start, 'se', 9999, 9999, bounds)
    expect(r.x).toBe(300)
    expect(r.y).toBe(200)
    expect(r.x + r.width).toBeLessThanOrEqual(bounds.width)
    expect(r.y + r.height).toBeLessThanOrEqual(bounds.height)
    // 高度方向先到界：800 - 200 = 600
    expect(r.height).toBeCloseTo(600, 6)
  })

  it('拖左上角以右下角为锚点缩放', () => {
    const r = applyDrag(start, 'nw', -100, -100, bounds)
    expect(r.width).toBeCloseTo(500, 6)
    expect(r.x).toBeCloseTo(200, 6)
    expect(r.y).toBeCloseTo(100, 6)
  })

  it('拖右边以左边为锚点，垂直居中缩放', () => {
    const r = applyDrag(start, 'e', 100, 0, bounds)
    expect(r.width).toBeCloseTo(500, 6)
    expect(r.height).toBeCloseTo(500, 6)
    expect(r.x).toBe(300)
    expect(r.y).toBeCloseTo(150, 6)
  })

  it('拖上边以下边为锚点，水平居中缩放', () => {
    const r = applyDrag(start, 'n', 0, -100, bounds)
    expect(r.height).toBeCloseTo(500, 6)
    expect(r.width).toBeCloseTo(500, 6)
    expect(r.x).toBeCloseTo(250, 6)
    expect(r.y).toBeCloseTo(100, 6)
  })

  it('缩小到最小尺寸后不再变小', () => {
    const r = applyDrag(start, 'se', -9999, -9999, bounds)
    expect(r.width).toBeCloseTo(MIN_CROP_SIZE, 6)
    expect(r.height).toBeCloseTo(MIN_CROP_SIZE, 6)
  })

  it('非正方形框同样锁定比例', () => {
    // 700×400 的框，比例 7:4
    const wide = { x: 100, y: 100, width: 700, height: 400 }
    const r = applyDrag(wide, 'e', 70, 0, bounds)
    expect(r.width / r.height).toBeCloseTo(700 / 400, 6)
  })
})
