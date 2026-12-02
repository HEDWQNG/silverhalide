import { describe, expect, it } from 'vitest'
import { LAMP_RESPONSE, MAX_FRAME_DT, SETTLE_EPS, TAU, ZOOM_DURATION, approach, easeOutCubic, lampResponse, shadowParams } from './anim'

describe('动画常量', () => {
  it('时间常数（ms）、吸附阈值、单帧上限与缩放动画时长', () => {
    expect(TAU).toEqual({
      position: 70,
      angle: 100,
      size: 100,
      lift: 100,
      presence: 130,
      pop: 90,
      popRelease: 160,
      loupe: 70,
      sheen: 600,
      sheenFast: 90,
    })
    expect(SETTLE_EPS).toBe(0.004)
    expect(MAX_FRAME_DT).toBe(50)
    expect(ZOOM_DURATION).toBe(260)
  })
})

describe('approach 一阶指数趋近', () => {
  it('与帧率无关：两步 16 ms 等于一步 32 ms', () => {
    const one = approach(0, 10, 32, 100, false)
    const twoSteps = approach(approach(0, 10, 16, 100, false), 10, 16, 100, false)
    expect(one).toBeCloseTo(10 * (1 - Math.exp(-0.32)), 6)
    expect(twoSteps).toBeCloseTo(one, 6)
  })

  it('误差小于 0.004 时直接吸附到目标', () => {
    // 9.997 再走一步只前进 0.003 × 15% ≈ 0.0004，误差仍 < 0.004 → 直接吸附
    expect(approach(9.997, 10, 16, 100, false)).toBe(10)
    // 误差 0.005 不在吸附范围内，dt 为 0 时保持原值
    expect(approach(9.995, 10, 0, 100, false)).toBe(9.995)
  })

  it('reduced 时瞬时完成', () => {
    expect(approach(3, 10, 16, 100, true)).toBe(10)
  })

  it('单帧 dt 最多按 50 ms 计', () => {
    expect(approach(0, 10, 50, 100, false)).toBeCloseTo(10 * (1 - Math.exp(-0.5)), 6)
    expect(approach(0, 10, 500, 100, false)).toBeCloseTo(10 * (1 - Math.exp(-0.5)), 6)
  })

  it('dt ≤ 0 不动；tau ≤ 0 视为无动画直接到目标', () => {
    expect(approach(3, 10, 0, 100, false)).toBe(3)
    expect(approach(3, 10, -5, 100, false)).toBe(3)
    expect(approach(3, 10, 16, 0, false)).toBe(10)
  })
})

describe('easeOutCubic', () => {
  it('t 钳到 [0, 1]', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6)
    expect(easeOutCubic(-1)).toBe(0)
    expect(easeOutCubic(2)).toBe(1)
  })
})

describe('lampResponse 开灯响应', () => {
  it('关灯瞬间：通透度与闪光都为 0', () => {
    expect(lampResponse(0)).toEqual({ transmission: 0, flare: 0 })
    // 电光爬升 0.12 s 的中点
    expect(lampResponse(LAMP_RESPONSE.rise / 2).transmission).toBeCloseTo(0.5, 6)
  })

  it('闪光在峰值后缓慢回落，1.10 s 回到稳定亮度', () => {
    // 峰值窗口内：全通透、闪光满格
    expect(lampResponse(LAMP_RESPONSE.peak)).toEqual({ transmission: 1, flare: 1 })
    expect(lampResponse(LAMP_RESPONSE.bloomRelease)).toEqual({ transmission: 1, flare: 1 })
    // 回落过程中闪光单调变小
    const early = lampResponse(LAMP_RESPONSE.bloomRelease + 0.1).flare
    const late = lampResponse(LAMP_RESPONSE.bloomRelease + 0.5).flare
    expect(early).toBeGreaterThan(late)
    expect(late).toBeGreaterThan(0)
    expect(early).toBeLessThan(1)
    // 稳定态
    expect(lampResponse(LAMP_RESPONSE.settle)).toEqual({ transmission: 1, flare: 0 })
    expect(lampResponse(5)).toEqual({ transmission: 1, flare: 0 })
  })

  it('非有限值与负值安全兜底', () => {
    expect(lampResponse(Number.POSITIVE_INFINITY)).toEqual({ transmission: 1, flare: 0 })
    expect(lampResponse(Number.NaN)).toEqual({ transmission: 1, flare: 0 })
    expect(lampResponse(-1)).toEqual({ transmission: 0, flare: 0 })
  })
})

describe('shadowParams 阴影随抬起程度插值', () => {
  it('静止与悬空两个端点', () => {
    expect(shadowParams(0)).toEqual({ offsetX: 0.5, offsetY: -1.1, blur: 2.4, alpha: 0.16 })
    expect(shadowParams(1)).toEqual({ offsetX: 2.4, offsetY: -4.6, blur: 6.5, alpha: 0.2 })
  })

  it('中间线性插值，lift 超出 [0, 1] 时钳到端点', () => {
    const mid = shadowParams(0.5)
    expect(mid.offsetX).toBeCloseTo(1.45, 6)
    expect(mid.offsetY).toBeCloseTo(-2.85, 6)
    expect(mid.blur).toBeCloseTo(4.45, 6)
    expect(mid.alpha).toBeCloseTo(0.18, 6)
    expect(shadowParams(2)).toEqual(shadowParams(1))
    expect(shadowParams(-1)).toEqual(shadowParams(0))
  })
})
