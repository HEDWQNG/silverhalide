import { describe, expect, it } from 'vitest'
import {
  COLLAGE_BASE_SHORT_EDGE,
  COLLAGE_MAX_SHORT_EDGE,
  PREVIEW_BASE_LONG_EDGE,
  PREVIEW_DPR_CAP,
  PREVIEW_MAX_LONG_EDGE,
  PREVIEW_MAX_LONG_EDGE_CAP,
  clampPreviewDpr,
  collagePreviewShortEdge,
  colorWalkPreviewMaxEdge,
  fittedPreviewBox,
  framedPreviewMaxEdge,
  longStitchPreviewCrossEdge,
  previewEdgeFor,
  stripCropPreviewMaxEdge,
} from './previewQuality'

describe('previewQuality 基础工具', () => {
  it('DPR 钳制到 [1, 3]，非法值按 1', () => {
    expect(PREVIEW_DPR_CAP).toBe(3)
    expect(clampPreviewDpr(1)).toBe(1)
    expect(clampPreviewDpr(2)).toBe(2)
    expect(clampPreviewDpr(3)).toBe(3)
    expect(clampPreviewDpr(4.5)).toBe(3)
    expect(clampPreviewDpr(0.5)).toBe(1)
    expect(clampPreviewDpr(0)).toBe(1)
    expect(clampPreviewDpr(Number.NaN)).toBe(1)
    expect(clampPreviewDpr(Number.POSITIVE_INFINITY)).toBe(1)
  })

  it('fittedPreviewBox 按比例 contain 到可用盒内，非法比例回退 1:1', () => {
    expect(fittedPreviewBox(2, 1000, 400)).toEqual({ width: 800, height: 400 })
    expect(fittedPreviewBox(0.5, 1000, 400)).toEqual({ width: 200, height: 400 })
    expect(fittedPreviewBox(1, 500, 500)).toEqual({ width: 500, height: 500 })
    expect(fittedPreviewBox(0, 300, 200)).toEqual({ width: 200, height: 200 })
    expect(fittedPreviewBox(Number.NaN, 300, 200)).toEqual({ width: 200, height: 200 })
  })

  it('previewEdgeFor = 展示尺寸 × DPR（向上取整），只升不降并受上限约束', () => {
    expect(previewEdgeFor(400, 1, 1200, 2400)).toBe(1200)
    expect(previewEdgeFor(700, 2, 1200, 2400)).toBe(1400)
    expect(previewEdgeFor(700.2, 1, 1200, 2400)).toBe(1200)
    expect(previewEdgeFor(4000, 3, 1200, 2400)).toBe(2400)
    expect(previewEdgeFor(Number.NaN, 2, 960, 2400)).toBe(960)
    expect(previewEdgeFor(-100, 2, 1200, 2400)).toBe(1200)
  })
})

describe('各预览的目标分辨率（按展示尺寸 × DPR 估算）', () => {
  it('编辑页内联预览：DPR1 桌面保持 1200；手机 DPR3 / 单栏大平板自动提高；封顶 2400', () => {
    expect(framedPreviewMaxEdge({ width: 1440, height: 900, dpr: 1 })).toBe(PREVIEW_BASE_LONG_EDGE)
    // 1440 双栏：面板可用宽 ≈503 CSS，×2 = 1006 仍低于基准
    expect(framedPreviewMaxEdge({ width: 1440, height: 900, dpr: 2 })).toBe(PREVIEW_BASE_LONG_EDGE)
    // 390×844 手机 DPR3：高图受 460px 高度约束，460×3 = 1380
    expect(framedPreviewMaxEdge({ width: 390, height: 844, dpr: 3 })).toBe(1380)
    // 768 宽平板单栏：可用宽 712，×2 = 1424
    expect(framedPreviewMaxEdge({ width: 768, height: 1024, dpr: 2 })).toBe(1424)
    // 860 宽单栏 DPR3：可用宽 804，×3 = 2412 超过上限，钳到 2400
    expect(framedPreviewMaxEdge({ width: 860, height: 1000, dpr: 3 })).toBe(PREVIEW_MAX_LONG_EDGE)
  })

  it('ColorWalk 预览：DPR1 桌面保持 1200；4K Retina 竖幅与手机 DPR3 提高', () => {
    expect(colorWalkPreviewMaxEdge({ width: 1440, height: 900, dpr: 1 }, 2 / 3)).toBe(PREVIEW_BASE_LONG_EDGE)
    // 1920×1080 CSS @2x（4K Retina）：9:16 竖幅展示高 640，×2 = 1280
    expect(colorWalkPreviewMaxEdge({ width: 1920, height: 1080, dpr: 2 }, 9 / 16)).toBe(1280)
    // 390×844 手机 DPR3（移动端 max-height 52vh）：竖幅占满 438.9 高，×3 → 1317
    expect(colorWalkPreviewMaxEdge({ width: 390, height: 844, dpr: 3 }, 9 / 16)).toBe(1317)
    // 横图长边受舞台宽 360 限制，DPR2 下 720 仍低于基准
    expect(colorWalkPreviewMaxEdge({ width: 1920, height: 1080, dpr: 2 }, 2)).toBe(PREVIEW_BASE_LONG_EDGE)
  })

  it('宫格拼图预览：DPR1 保持 960；Retina 屏与全屏按展示短边 × DPR 提高并受长边 4096 约束', () => {
    // 1400×1000 DPR1 内联：16:9 展示短边 571.5 < 960
    expect(collagePreviewShortEdge({ width: 1400, height: 1000, dpr: 1 }, 16 / 9, false)).toBe(COLLAGE_BASE_SHORT_EDGE)
    // 1440×900 DPR2 内联：展示短边 558 × 2 = 1116
    expect(collagePreviewShortEdge({ width: 1440, height: 900, dpr: 2 }, 16 / 9, false)).toBe(1116)
    // 1400×1000 DPR2 全屏：展示短边 787.5 × 2 = 1575
    expect(collagePreviewShortEdge({ width: 1400, height: 1000, dpr: 2 }, 16 / 9, true)).toBe(1575)
    // 768×1024 竖屏平板：3:4 内联展示短边 415 × 2 = 830 仍低于基准
    expect(collagePreviewShortEdge({ width: 768, height: 1024, dpr: 2 }, 3 / 4, false)).toBe(960)
    // 超大屏：短边先钳到 2400，再按 16:9 长边封顶 4096 → 2304
    expect(collagePreviewShortEdge({ width: 4000, height: 3000, dpr: 3 }, 16 / 9, true)).toBe(
      Math.floor(PREVIEW_MAX_LONG_EDGE_CAP / (16 / 9)),
    )
    expect(PREVIEW_MAX_LONG_EDGE_CAP).toBe(4096)
    expect(COLLAGE_MAX_SHORT_EDGE).toBe(2400)
  })

  it('长拼图预览：竖拼固定轴为宽、横拼固定轴为高；基准 960，全屏高 DPR 提高并封顶长边', () => {
    // 3 张 9:16 竖拼：aspect ≈ 0.1875；899 高 × 2 → 宽约 209，低于基准
    expect(longStitchPreviewCrossEdge({ width: 1440, height: 900, dpr: 2 }, 9 / 48, true, false)).toBe(960)
    // 2 张 3:2 横拼：aspect = 3；1920×1080 全屏 @2x：展示高 640，×2 = 1280
    expect(longStitchPreviewCrossEdge({ width: 1920, height: 1080, dpr: 2 }, 3, false, true)).toBe(1280)
    // aspect = 4 全屏 @3x：高 480×3 = 1440，但长边 1440×4 超过 4096 → 收到 1024
    expect(longStitchPreviewCrossEdge({ width: 1920, height: 1080, dpr: 3 }, 4, false, true)).toBe(1024)
  })

  it('135片条截取图预览：DPR1 桌面保持 1200；大平板/4K Retina 提高；手机 DPR3 仍由基准覆盖', () => {
    // 1400×1000 DPR1：左栏可用宽约 650.67，展示长边 650.67 < 1200
    expect(stripCropPreviewMaxEdge({ width: 1400, height: 1000, dpr: 1 }, 1.43)).toBe(PREVIEW_BASE_LONG_EDGE)
    // 1366×1024 DPR2：展示长边 650.67 × 2 ≈ 1302
    expect(stripCropPreviewMaxEdge({ width: 1366, height: 1024, dpr: 2 }, 1.43)).toBe(1302)
    // 390×844 手机 DPR3：单栏可用宽 306，展示长边 306 × 3 = 918 < 1200
    expect(stripCropPreviewMaxEdge({ width: 390, height: 844, dpr: 3 }, 1.43)).toBe(1200)
  })
})
