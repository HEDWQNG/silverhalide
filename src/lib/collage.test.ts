import { describe, expect, it } from 'vitest'
import {
  collageCanvasSize,
  computeCoverSourceRect,
  computeLongStitchLayout,
  computeSlotRects,
  DEFAULT_LONG_STITCH_SETTINGS,
  getLayoutsForCount,
  itemPositions,
  MAX_COLLAGE_CANVAS_EDGE,
  type CollageSlot,
} from './collage'

function intersectionArea(a: CollageSlot, b: CollageSlot): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return ox * oy
}

describe('getLayoutsForCount 任意数量拼图版式几何完整性', () => {
  it('1..20 张任意数量均生成完整无重叠、无缝铺满 [0,1]×[0,1] 的版式', () => {
    for (let count = 1; count <= 20; count++) {
      const layouts = getLayoutsForCount(count)
      expect(layouts.length).toBeGreaterThanOrEqual(1)
      for (const layout of layouts) {
        expect(layout.slots).toHaveLength(count)
        let areaSum = 0
        for (let i = 0; i < layout.slots.length; i++) {
          const s = layout.slots[i]
          expect(s.x).toBeGreaterThanOrEqual(-1e-9)
          expect(s.y).toBeGreaterThanOrEqual(-1e-9)
          expect(s.w).toBeGreaterThan(0)
          expect(s.h).toBeGreaterThan(0)
          expect(s.x + s.w).toBeLessThanOrEqual(1 + 1e-9)
          expect(s.y + s.h).toBeLessThanOrEqual(1 + 1e-9)
          areaSum += s.w * s.h
          for (let j = i + 1; j < layout.slots.length; j++) {
            expect(intersectionArea(s, layout.slots[j])).toBeLessThan(1e-9)
          }
        }
        expect(areaSum).toBeCloseTo(1, 6)
      }
    }
  })

  it('4 / 6 / 9 宫格同时提供等大（equal）与大小混排（mixed）版式', () => {
    for (const count of [4, 6, 9]) {
      const layouts = getLayoutsForCount(count)
      expect(layouts.some((l) => l.kind === 'equal')).toBe(true)
      expect(layouts.some((l) => l.kind === 'mixed')).toBe(true)
      expect(layouts.length).toBeGreaterThanOrEqual(4)
    }
  })
})

describe('computeSlotRects 外边距与跨格接缝像素对齐', () => {
  it('6宫格左上1大+5小环绕：外缘恒等于 padPx，大格与相邻小格边缘及间距严格对齐', () => {
    const tlHero = getLayoutsForCount(6).find((l) => l.id === '6-tl-hero')!
    const rects = computeSlotRects(tlHero.slots, 1000, 1000, 4, 2)
    // pad = 40px, gap = 20px
    expect(rects[0].x).toBeCloseTo(40, 6)
    expect(rects[0].y).toBeCloseTo(40, 6)
    // 右上小格左缘 - 左上大格右缘 = 20px
    expect(rects[1].x - (rects[0].x + rects[0].width)).toBeCloseTo(20, 6)
    // 左上大格底缘 === 右侧第2小格底缘
    expect(rects[0].y + rects[0].height).toBeCloseTo(rects[2].y + rects[2].height, 6)
    // 右下角末格右底缘 === 1000 - 40 = 960
    expect(rects[5].x + rects[5].width).toBeCloseTo(960, 6)
    expect(rects[5].y + rects[5].height).toBeCloseTo(960, 6)
  })
})

describe('computeCoverSourceRect 格内缩放与平移采样安全边界', () => {
  it('任意平移与缩放倍率均不越出源图边界', () => {
    for (const zoom of [1, 1.5, 3]) {
      for (const panX of [-1, 0, 1]) {
        for (const panY of [-1, 0, 1]) {
          const r = computeCoverSourceRect(4000, 3000, 500, 800, { zoom, panX, panY })
          expect(r.x).toBeGreaterThanOrEqual(-1e-6)
          expect(r.y).toBeGreaterThanOrEqual(-1e-6)
          expect(r.x + r.width).toBeLessThanOrEqual(4000 + 1e-6)
          expect(r.y + r.height).toBeLessThanOrEqual(3000 + 1e-6)
        }
      }
    }
  })
})

describe('computeLongStitchLayout 长拼图（横图拼竖屏）', () => {
  it('3 张横屏图按 16:9 竖拼生成标准手机竖屏画幅（高 > 宽，三图等宽对齐）', () => {
    const threeHoriz = [
      { width: 4000, height: 2667 },
      { width: 3840, height: 2160 },
      { width: 4032, height: 3024 },
    ]
    const { canvasW, canvasH, rects } = computeLongStitchLayout(threeHoriz, {
      ...DEFAULT_LONG_STITCH_SETTINGS,
      direction: 'vertical',
      itemAspectId: '16:9',
      paddingPct: 0,
      gapPct: 0,
      crossAxisPx: 1600,
    })
    expect(canvasW).toBe(1600)
    // 每张高 900px，3 张无缝竖拼总高 2700px（16:27 ≈ 9:15.2 手机竖屏）
    expect(canvasH).toBe(2700)
    expect(rects).toHaveLength(3)
    expect(rects.map((r) => [r.x, r.y, r.width, r.height])).toEqual([
      [0, 0, 1600, 900],
      [0, 900, 1600, 900],
      [0, 1800, 1600, 900],
    ])
  })

  it('超多张拼接自动按硬件安全长边封顶，不溢出 Canvas 显存上限', () => {
    const many = Array.from({ length: 15 }, () => ({ width: 4000, height: 3000 }))
    const { canvasW, canvasH } = computeLongStitchLayout(many, {
      ...DEFAULT_LONG_STITCH_SETTINGS,
      crossAxisPx: 2160,
    })
    expect(Math.max(canvasW, canvasH)).toBeLessThanOrEqual(MAX_COLLAGE_CANVAS_EDGE + 2)
    expect(collageCanvasSize(9 / 16, 6000).h).toBeLessThanOrEqual(MAX_COLLAGE_CANVAS_EDGE)
  })
})

describe('itemPositions 预览解码失败提示用的图片序号', () => {
  it('按 id 给出列表里 1 起的序号并保持传入顺序；不在列表里的 id 跳过', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(itemPositions(items, ['c', 'a'])).toEqual([3, 1])
    expect(itemPositions(items, ['b', 'zzz', 'b'])).toEqual([2, 2])
    expect(itemPositions(items, ['zzz'])).toEqual([])
    expect(itemPositions([], ['a'])).toEqual([])
  })
})
