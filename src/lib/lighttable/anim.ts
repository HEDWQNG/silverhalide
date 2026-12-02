/** 观片台动画工具：一阶指数趋近（与帧率无关）、缓动函数与抬起时的阴影参数插值（纯函数） */

/** 各类动画的时间常数 ms */
export const TAU = {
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
} as const
/** 趋近误差小于此值时直接吸附到目标 */
export const SETTLE_EPS = 0.004

/**
 * 开灯响应时序（秒，参考项目 LightTable 的 LightResponse 后放慢约 27%）：
 * 电光先亮（0.18 s），闪光在 0.24 s 到峰值、保持到 0.42 s，再用五次缓动回落到 1.40 s 的稳定亮度。
 */
export const LAMP_RESPONSE = {
  rise: 0.18,
  peak: 0.24,
  bloomRelease: 0.42,
  settle: 1.4,
} as const

const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

/**
 * 开灯后的亮度响应（elapsed 为关灯 → 开灯后经过的秒数）：
 * transmission 是台面通透度 0→1；flare 是闪光量，峰值 1 后缓慢回落到 0。
 * 达到 settle 后固定为 { 1, 0 }；非有限值按已稳定处理。
 */
export function lampResponse(elapsed: number): { transmission: number; flare: number } {
  if (!Number.isFinite(elapsed) || elapsed >= LAMP_RESPONSE.settle) return { transmission: 1, flare: 0 }
  const time = Math.max(0, elapsed)
  const transmission = smoothstep(time / LAMP_RESPONSE.rise)
  let flare: number
  if (time <= LAMP_RESPONSE.peak) {
    flare = smoothstep(time / LAMP_RESPONSE.peak)
  } else if (time <= LAMP_RESPONSE.bloomRelease) {
    flare = 1
  } else {
    const progress = (time - LAMP_RESPONSE.bloomRelease) / (LAMP_RESPONSE.settle - LAMP_RESPONSE.bloomRelease)
    // 五次缓动：首尾速度与加速度都为 0，光线先亮透、再匀速缓下来，不会中途变暗
    flare = 1 - progress * progress * progress * (progress * (progress * 6 - 15) + 10)
  }
  return { transmission, flare }
}
/** 单帧 dt 上限 ms（页面切回前台时避免一步跨太大） */
export const MAX_FRAME_DT = 50
/** 视口缩放动画时长 ms */
export const ZOOM_DURATION = 260

/** 阴影参数：静止 [偏移 x, 偏移 y, 模糊, 不透明度] → 悬空 */
const SHADOW_REST = { offsetX: 0.5, offsetY: -1.1, blur: 2.4, alpha: 0.16 }
const SHADOW_HOVER = { offsetX: 2.4, offsetY: -4.6, blur: 6.5, alpha: 0.2 }

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** 一阶指数趋近（与帧率无关）：k = reduced ? 1 : 1 − exp(−min(dt, 50) / tau)；误差 < 0.004 时直接吸附 */
export function approach(current: number, target: number, dt: number, tau: number, reduced: boolean): number {
  if (reduced || !(tau > 0)) return target
  const step = clamp(dt, 0, MAX_FRAME_DT)
  const k = 1 - Math.exp(-step / tau)
  const next = current + (target - current) * k
  return Math.abs(target - next) < SETTLE_EPS ? target : next
}

/** 三次方缓出；t 钳到 [0, 1] */
export function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1)
  return 1 - Math.pow(1 - x, 3)
}

/** 投影参数随抬起程度插值：静止 [0.5, −1.1, 2.4, 0.16] → 悬空 [2.4, −4.6, 6.5, 0.2]（偏移 x、偏移 y、模糊、不透明度） */
export function shadowParams(lift: number): { offsetX: number; offsetY: number; blur: number; alpha: number } {
  const t = clamp(lift, 0, 1)
  // 用 a·(1 − t) + b·t 而非 a + (b − a)·t，保证两个端点取到精确值
  const mix = (a: number, b: number): number => a * (1 - t) + b * t
  return {
    offsetX: mix(SHADOW_REST.offsetX, SHADOW_HOVER.offsetX),
    offsetY: mix(SHADOW_REST.offsetY, SHADOW_HOVER.offsetY),
    blur: mix(SHADOW_REST.blur, SHADOW_HOVER.blur),
    alpha: mix(SHADOW_REST.alpha, SHADOW_HOVER.alpha),
  }
}
