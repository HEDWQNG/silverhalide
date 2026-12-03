import { describe, expect, it } from 'vitest'
import { boxBlurAxis, gaussianBlurAxis, gaussianPlan, motionBlurPlan } from './boxBlur'

/** 以 (x, y) → RGBA 填充一张图 */
function makeImage(w: number, h: number, fill: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fill(x, y)
      data.set([r, g, b, a], (y * w + x) * 4)
    }
  }
  return data
}

const px = (data: Uint8ClampedArray, w: number, x: number, y: number): number[] =>
  Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 4))

/** 一行 / 一列的 RGB 总和（亮度守恒用） */
const sumChannel = (data: Uint8ClampedArray, w: number, y: number, ch: number): number => {
  let s = 0
  for (let x = 0; x < w; x++) s += data[(y * w + x) * 4 + ch]
  return s
}

describe('motionBlurPlan 降采样方案', () => {
  it('不模糊：拖影不足 1px、轴向不足 2px、核长算不到 1 均返回 null', () => {
    expect(motionBlurPlan(600, 1200, 0)).toBeNull()
    expect(motionBlurPlan(600, 1200, 0.9)).toBeNull()
    expect(motionBlurPlan(600, 1200, Number.NaN)).toBeNull()
    expect(motionBlurPlan(1, 1200, 100)).toBeNull()
    // 轴向 100000px、拖影 1px：至少缩 4 倍后核长 round(25000/100000)=0
    expect(motionBlurPlan(100000, 100, 1)).toBeNull()
  })

  it('预览尺寸（区块 600×1200、拖影 138px）：拖影内约 16 个采样步，跨栏不再缩小（保住线条感）', () => {
    // factor = 138/16 = 8.625 → axisSize = round(69.57) = 70，k = round(138×70/600) = 16
    // crossFactor = clamp(8.625/12, 2, 8) = 2 → crossSize = 600（跨栏细节完整保留）
    expect(motionBlurPlan(600, 1200, 138)).toEqual({ axisSize: 70, crossSize: 600, k: 16 })
  })

  it('小拖影：轴向缩放倍率下限 4、跨栏倍率下限 2', () => {
    // factor = max(4, 0.5) = 4 → axisSize = 150，k = round(8×150/600) = 2；crossFactor = clamp(1/3) = 2
    expect(motionBlurPlan(600, 1200, 8)).toEqual({ axisSize: 150, crossSize: 600, k: 2 })
  })

  it('大拖影：跨栏倍率上限 8，跨栏像素数下限 16', () => {
    // factor = 200 → axisSize = 30，k = 16；crossFactor = clamp(16.7, 2, 8) = 8 → round(375) = 375
    expect(motionBlurPlan(6000, 3000, 3200)).toEqual({ axisSize: 30, crossSize: 375, k: 16 })
    // crossFactor = clamp(0.52) = 2 → round(10) = 10 → 下限 16
    expect(motionBlurPlan(600, 20, 100)).toEqual({ axisSize: 96, crossSize: 16, k: 16 })
  })

  it('工作画布总像素有上限：超宽场景按上限收缩跨栏尺寸，保证拖动滑块时的开销可控', () => {
    // 极端全景 20000×1000、拖影 50px：factor = 4 → axisSize 5000，cappedCross = 400000/5000 = 80
    const plan = motionBlurPlan(20000, 1000, 50)!
    expect(plan.axisSize * plan.crossSize).toBeLessThanOrEqual(400000)
    expect(plan.crossSize).toBe(80)
  })
})

describe('boxBlurAxis 滑动窗口盒式模糊', () => {
  it('k ≤ 1 恒等返回', () => {
    const original = makeImage(5, 4, (x, y) => [x * 40, y * 60, (x + y) * 25, 255])
    const data = original.slice()
    boxBlurAxis(data, 5, 4, 'x', 1)
    expect(Array.from(data)).toEqual(Array.from(original))
    boxBlurAxis(data, 5, 4, 'y', 0)
    expect(Array.from(data)).toEqual(Array.from(original))
  })

  it('纯色图不变，alpha 不变', () => {
    const original = makeImage(7, 5, () => [90, 120, 200, 128])
    const data = original.slice()
    boxBlurAxis(data, 7, 5, 'x', 4)
    boxBlurAxis(data, 7, 5, 'y', 3)
    expect(Array.from(data)).toEqual(Array.from(original))
  })

  it('单像素冲量沿 x 扩散到 k 个像素各 1/k，行总亮度守恒', () => {
    // 冲量 249 = 3 × 83，避开 8 位舍入；k=3 窗口 [i−1, i+1]
    const data = makeImage(9, 1, (x) => (x === 4 ? [249, 0, 0, 255] : [0, 0, 0, 255]))
    boxBlurAxis(data, 9, 1, 'x', 3)
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((x) => px(data, 9, x, 0)[0])).toEqual([0, 0, 0, 83, 83, 83, 0, 0, 0])
    expect(sumChannel(data, 9, 0, 0)).toBe(249)
  })

  it('单像素冲量沿 y 扩散（k=2 窗口 [i, i+1]）', () => {
    const data = makeImage(1, 5, (_x, y) => (y === 2 ? [0, 200, 0, 255] : [0, 0, 0, 255]))
    boxBlurAxis(data, 1, 5, 'y', 2)
    expect([0, 1, 2, 3, 4].map((y) => px(data, 1, 0, y)[1])).toEqual([0, 100, 100, 0, 0])
  })

  it('偶数核窗口偏右半像素：k=4 取 [i−1, i+2]', () => {
    const data = makeImage(8, 1, (x) => (x === 3 ? [248, 0, 0, 255] : [0, 0, 0, 255]))
    boxBlurAxis(data, 8, 1, 'x', 4)
    // 冲量落在 x=1..4 的窗口内，各 248/4 = 62
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((x) => px(data, 8, x, 0)[0])).toEqual([0, 62, 62, 62, 62, 0, 0, 0])
  })

  it('边缘 clamp-to-edge：左缘冲量不丢能量（奇数核），纯色边缘不压暗', () => {
    const data = makeImage(6, 1, (x) => (x === 0 ? [249, 0, 0, 255] : [0, 0, 0, 255]))
    boxBlurAxis(data, 6, 1, 'x', 3)
    // x=0 窗口 [−1, 1] clamp 后为 [0, 0, 1] → 166；x=1 窗口 [0, 2] → 83
    expect([0, 1, 2, 3, 4, 5].map((x) => px(data, 6, x, 0)[0])).toEqual([166, 83, 0, 0, 0, 0])
    expect(sumChannel(data, 6, 0, 0)).toBe(249)

    const solid = makeImage(3, 3, () => [120, 60, 30, 255])
    boxBlurAxis(solid, 3, 3, 'y', 3)
    boxBlurAxis(solid, 3, 3, 'x', 5)
    expect(px(solid, 3, 0, 0)).toEqual([120, 60, 30, 255])
    expect(px(solid, 3, 2, 2)).toEqual([120, 60, 30, 255])
  })

  it('x 与 y 两轴互不影响', () => {
    // 每行常量（沿 x 无变化）：x 轴模糊后逐像素不变
    const rows = makeImage(4, 3, (_x, y) => [10 * (y + 1), 0, 0, 255])
    const afterX = rows.slice()
    boxBlurAxis(afterX, 4, 3, 'x', 3)
    expect(Array.from(afterX)).toEqual(Array.from(rows))
    // 同一张图做 y 轴模糊：行间混合（clamp 后首行窗口 [10,10,20]→13，中行 20，末行 [20,30,30]→27）
    boxBlurAxis(afterX, 4, 3, 'y', 3)
    expect([0, 1, 2].map((y) => px(afterX, 4, 2, y)[0])).toEqual([13, 20, 27])

    // 每列常量（沿 y 无变化）：y 轴模糊后逐像素不变
    const cols = makeImage(4, 3, (x) => [0, 15 * (x + 1), 0, 255])
    const afterY = cols.slice()
    boxBlurAxis(afterY, 4, 3, 'y', 3)
    expect(Array.from(afterY)).toEqual(Array.from(cols))
  })

  it('只改 RGB，alpha 通道逐字节不变', () => {
    const original = makeImage(5, 5, (x, y) => [x * 50, y * 50, 128, (x * 7 + y * 13) % 256])
    const data = original.slice()
    boxBlurAxis(data, 5, 5, 'x', 3)
    boxBlurAxis(data, 5, 5, 'y', 4)
    const alphaBefore: number[] = []
    const alphaAfter: number[] = []
    for (let i = 3; i < original.length; i += 4) {
      alphaBefore.push(original[i])
      alphaAfter.push(data[i])
    }
    expect(alphaAfter).toEqual(alphaBefore)
  })
})

describe('gaussianPlan 高斯模糊降采样方案', () => {
  it('σ < 0.5 或边长过小时视为不模糊', () => {
    expect(gaussianPlan(600, 1200, 0)).toBeNull()
    expect(gaussianPlan(600, 1200, 1)).toBeNull()
    expect(gaussianPlan(2, 1200, 100)).toBeNull()
  })

  it('工作画布按「σ ≈ 10 像素」定尺度：轴向与跨栏的 σ 都落在 10 附近', () => {
    // σ = 1200/4 = 300；scale = 10/300 → 600×1200 的区块缩到 20×40
    const plan = gaussianPlan(600, 1200, 1200)!
    expect(plan.axisSize).toBe(20)
    expect(plan.crossSize).toBe(40)
    expect(plan.sigmaAxis).toBeCloseTo(10, 6)
    expect(plan.sigmaCross).toBeCloseTo(10, 6)
  })

  it('工作画布总像素有上限：模糊很弱时按上限整体收缩', () => {
    // σ = 8/4 = 2 → 原始 scale = 5，4160×5547 会到 1 亿像素，必须收缩到 40 万以内
    const plan = gaussianPlan(4160, 5547, 8)!
    expect(plan.axisSize * plan.crossSize).toBeLessThanOrEqual(400000)
    expect(plan.axisSize).toBeGreaterThan(3)
    expect(plan.crossSize).toBeGreaterThan(3)
    expect(plan.sigmaAxis).toBeGreaterThan(0.5)
  })
})

describe('gaussianBlurAxis 可分离高斯卷积', () => {
  it('σ 过小恒等返回', () => {
    const original = makeImage(5, 4, (x, y) => [x * 40, y * 60, 128, 255])
    const data = original.slice()
    gaussianBlurAxis(data, 5, 4, 'x', 0.2)
    expect(Array.from(data)).toEqual(Array.from(original))
  })

  it('纯色图不变，alpha 不变', () => {
    const original = makeImage(9, 7, () => [90, 120, 200, (7 * 9) % 256])
    const data = original.slice()
    gaussianBlurAxis(data, 9, 7, 'x', 2)
    gaussianBlurAxis(data, 9, 7, 'y', 2)
    expect(Array.from(data)).toEqual(Array.from(original))
  })

  it('单像素冲量对称扩散且总亮度守恒（内部点远离边缘）', () => {
    const data = makeImage(21, 1, (x) => (x === 10 ? [255, 0, 0, 255] : [0, 0, 0, 255]))
    gaussianBlurAxis(data, 21, 1, 'x', 1.5)
    const row = Array.from({ length: 21 }, (_, x) => px(data, 21, x, 0)[0])
    // 对称：第 9 与第 11 个像素相等
    expect(row[9]).toBe(row[11])
    expect(row[10]).toBeGreaterThan(row[9])
    // 守恒：各行亮度总和仍为 255（±1 的 8 位舍入）
    expect(Math.abs(sumChannel(data, 21, 0, 0) - 255)).toBeLessThanOrEqual(1)
  })

  it('边界按 clamp 归一：边缘冲量扩散成单调衰减的亮带，不越界、不出现负值', () => {
    const data = makeImage(11, 1, (x) => (x === 0 ? [240, 0, 0, 255] : [0, 0, 0, 255]))
    gaussianBlurAxis(data, 11, 1, 'x', 2)
    const row = Array.from({ length: 11 }, (_, x) => px(data, 11, x, 0)[0])
    // 钳制把越界窗口全部映射到边缘像素，边缘仍是最亮处且保持足够亮度
    expect(row[0]).toBeGreaterThan(100)
    expect(Math.max(...row)).toBe(row[0])
    for (let x = 1; x < 11; x++) expect(row[x]).toBeLessThanOrEqual(row[x - 1])
    for (const v of row) expect(v).toBeGreaterThanOrEqual(0)
    expect(row[10]).toBe(0)
  })
})
