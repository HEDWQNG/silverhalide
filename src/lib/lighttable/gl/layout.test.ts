import { describe, expect, it } from 'vitest'
import {
  LOUPE_TOUCH_LIFT_PX,
  MAX_DPR,
  canvasPixelSize,
  clampDpr,
  loupeCenter,
  loupeMetrics,
  loupeQuadSize,
  loupeTarget,
  rectPixelSize,
} from './layout'

describe('常量', () => {
  it('DPR 上限 2、触控放大镜上移 32 px（原 40 px 的 80%）', () => {
    expect(MAX_DPR).toBe(2)
    expect(LOUPE_TOUCH_LIFT_PX).toBe(32)
  })
})

describe('clampDpr', () => {
  it('不超过 2', () => {
    expect(clampDpr(1)).toBe(1)
    expect(clampDpr(1.5)).toBe(1.5)
    expect(clampDpr(2)).toBe(2)
    expect(clampDpr(3)).toBe(2)
    expect(clampDpr(2.25)).toBe(2)
  })

  it('非法值（0、负数、NaN、Infinity）回 1', () => {
    expect(clampDpr(0)).toBe(1)
    expect(clampDpr(-1)).toBe(1)
    expect(clampDpr(Number.NaN)).toBe(1)
    expect(clampDpr(Number.POSITIVE_INFINITY)).toBe(1)
  })
})

describe('canvasPixelSize', () => {
  it('CSS 尺寸 × DPR，向上取整', () => {
    expect(canvasPixelSize(1200, 800, 1)).toEqual({ width: 1200, height: 800 })
    expect(canvasPixelSize(1200, 800, 1.5)).toEqual({ width: 1800, height: 1200 })
    expect(canvasPixelSize(1000.5, 600.25, 2)).toEqual({ width: 2001, height: 1201 })
  })

  it('DPR 先钳到 2；非法 DPR 按 1 算', () => {
    expect(canvasPixelSize(1200, 800, 3)).toEqual({ width: 2400, height: 1600 })
    expect(canvasPixelSize(1200, 800, Number.NaN)).toEqual({ width: 1200, height: 800 })
  })

  it('非有限的 CSS 尺寸给 0（画布不能是 NaN）', () => {
    expect(canvasPixelSize(Number.NaN, 800, 1)).toEqual({ width: 0, height: 800 })
    expect(canvasPixelSize(1200, Number.POSITIVE_INFINITY, 1)).toEqual({ width: 1200, height: 0 })
    expect(canvasPixelSize(-10, -20, 1)).toEqual({ width: 0, height: 0 })
  })
})

describe('loupeQuadSize', () => {
  it('边长 = 2 × (R + Rim + Pad)', () => {
    expect(loupeQuadSize(102, 7, 36)).toBe(290)
    expect(loupeQuadSize(72, 5, 36)).toBe(226)
    expect(loupeQuadSize(50, 0, 0)).toBe(100)
  })
})

describe('loupeCenter', () => {
  it('指针在中间时原样跟随', () => {
    expect(loupeCenter({ x: 600, y: 400 }, { x: 1200, y: 800 }, false)).toEqual({ x: 600, y: 400 })
  })

  it('宽舞台（R = 102、Rim = 7）：钳制在四周留 111 px', () => {
    const stage = { x: 1200, y: 800 }
    expect(loupeCenter({ x: 0, y: 0 }, stage, false)).toEqual({ x: 111, y: 111 })
    expect(loupeCenter({ x: 1200, y: 800 }, stage, false)).toEqual({ x: 1089, y: 689 })
    expect(loupeCenter({ x: 500, y: 799.5 }, stage, false)).toEqual({ x: 500, y: 689 })
  })

  it('窄舞台（< 600，R = 72、Rim = 5）：钳制在四周留 79 px', () => {
    const stage = { x: 500, y: 400 }
    expect(loupeCenter({ x: 0, y: 0 }, stage, false)).toEqual({ x: 79, y: 79 })
    expect(loupeCenter({ x: 500, y: 400 }, stage, false)).toEqual({ x: 421, y: 321 })
  })

  it('触控：先上移 R + 32 再钳制', () => {
    const stage = { x: 1200, y: 800 }
    expect(loupeCenter({ x: 600, y: 500 }, stage, true)).toEqual({ x: 600, y: 500 - (102 + LOUPE_TOUCH_LIFT_PX) })
    // 上移后越界：钳回 111
    expect(loupeCenter({ x: 600, y: 100 }, stage, true)).toEqual({ x: 600, y: 111 })
    // 窄舞台 R = 72
    expect(loupeCenter({ x: 250, y: 300 }, { x: 500, y: 400 }, true)).toEqual({ x: 250, y: 300 - (72 + LOUPE_TOUCH_LIFT_PX) })
  })

  it('舞台比镜头还小时落在舞台中心', () => {
    expect(loupeCenter({ x: 10, y: 10 }, { x: 100, y: 100 }, false)).toEqual({ x: 50, y: 50 })
    expect(loupeCenter({ x: 10, y: 10 }, { x: 100, y: 100 }, true)).toEqual({ x: 50, y: 50 })
  })
})

describe('loupeTarget', () => {
  it('RT 边长 = ceil(3 × R × dpr)；覆盖世界宽度 = R / pxPerMm', () => {
    expect(loupeTarget(102, 1, 3.4)).toEqual({ pixels: 306, worldWidth: 30 })
    expect(loupeTarget(102, 2, 3.4)).toEqual({ pixels: 612, worldWidth: 30 })
    expect(loupeTarget(72, 1, 2)).toEqual({ pixels: 216, worldWidth: 36 })
    expect(loupeTarget(100, 1, 3)).toEqual({ pixels: 300, worldWidth: 100 / 3 })
    expect(loupeTarget(100, 1.5, 3).pixels).toBe(450)
    expect(loupeTarget(101, 1, 3).pixels).toBe(303)
  })

  it('倍率可选 2× / 3× / 4×：RT 边长随之缩放', () => {
    expect(loupeTarget(102, 1, 3.4, 2).pixels).toBe(204)
    expect(loupeTarget(102, 1, 3.4, 4).pixels).toBe(408)
    expect(loupeTarget(102, 2, 3.4, 4).pixels).toBe(816)
  })
})

describe('rectPixelSize', () => {
  it('世界矩形按 pxPerMm 放大，向上取整', () => {
    expect(rectPixelSize({ left: -162.5, right: 162.5, bottom: -161, top: 119 }, 2400 / 325)).toEqual({ width: 2400, height: 2068 })
    expect(rectPixelSize({ left: 0, right: 10, bottom: 0, top: 5 }, 2)).toEqual({ width: 20, height: 10 })
    expect(rectPixelSize({ left: 0, right: 10.1, bottom: 0, top: 5 }, 2)).toEqual({ width: 21, height: 10 })
  })
})

describe('loupeMetrics', () => {
  it('舞台宽度 < 600 → R 72 / Rim 5；否则 R 102 / Rim 7', () => {
    expect(loupeMetrics(0)).toEqual({ radius: 72, rim: 5 })
    expect(loupeMetrics(599)).toEqual({ radius: 72, rim: 5 })
    expect(loupeMetrics(599.9)).toEqual({ radius: 72, rim: 5 })
    expect(loupeMetrics(600)).toEqual({ radius: 102, rim: 7 })
    expect(loupeMetrics(1440)).toEqual({ radius: 102, rim: 7 })
  })
})
