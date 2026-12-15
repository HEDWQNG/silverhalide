import type { StyleSettings } from '../templates/types'

/**
 * 胶片风格化像素模块：HDF 高光、红晕、胶片颗粒。
 *
 * 只处理 RGBA 像素数据，不依赖 Canvas，方便单测与在离屏瓦片上复用。
 * 算法、常量与顺序照参考文档 `D:\my\Breadfilm\docs\highlight-halation-grain.md`：
 * 先按处理前的像素算高光场（HDF / 红晕各一张），再 HDF → 红晕 → 颗粒。
 * 红晕的暗部门控取处理前亮度；颗粒的亮度权重取所有效果之后的像素。
 */

/** 风格化数值字段上限（0..100） */
export const STYLE_AMOUNT_MAX = 100

/** 通用默认值：所有风格化开关全关，数值保留（拖动关闭后数值不丢）；边缘仿真默认值见 EDGE_SIMULATION_STYLE */
export const DEFAULT_STYLE_SETTINGS: StyleSettings = {
  hdf: false,
  hdfAmount: 40,
  halation: false,
  halationAmount: 55,
  grain: false,
  grainSize: 30,
  grainStrength: 30,
  edgeSimulation: false,
}

/** 135片条与黑边类模板的默认风格化设置：只打开胶片边缘仿真，颜色类三项全关 */
export const EDGE_SIMULATION_STYLE: StyleSettings = {
  ...DEFAULT_STYLE_SETTINGS,
  edgeSimulation: true,
}

/** 默认打开边缘仿真的模板：135片条与黑边类模板（135 黑边 / XPan 黑边） */
export const EDGE_SIMULATION_TEMPLATE_IDS: ReadonlySet<string> = new Set([
  'film-135-strip',
  'film-135-normal',
  'xpan-normal',
])

/**
 * 模板的未覆盖风格化默认值：135片条与黑边类模板默认打开边缘仿真，其余模板默认全关。
 * 返回共享常量（只读使用），调用方要写入覆盖值时需自行拷贝。
 */
export function defaultStyleSettingsForTemplate(templateId?: string): StyleSettings {
  return templateId && EDGE_SIMULATION_TEMPLATE_IDS.has(templateId)
    ? EDGE_SIMULATION_STYLE
    : DEFAULT_STYLE_SETTINGS
}

/** 这个模板的未覆盖默认值是否为打开边缘仿真 */
export function isEdgeSimulationDefaultTemplate(templateId?: string): boolean {
  return !!templateId && EDGE_SIMULATION_TEMPLATE_IDS.has(templateId)
}

/** 胶片边缘仿真开关是否打开 */
export function isEdgeSimulationOn(settings?: StyleSettings | null): boolean {
  return !!settings?.edgeSimulation
}

/** 颜色风格化或边缘仿真任一开启（只用于是否走完整风格化渲染路径的判断） */
export function isAnyStyleActive(settings?: StyleSettings | null): boolean {
  return isStyleActive(settings) || isEdgeSimulationOn(settings)
}

function clampPct(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(STYLE_AMOUNT_MAX, Math.max(0, value))
}

/** 把部分风格化设置补全并钳制到 0..100；非法数值回落对应默认值 */
export function clampStyleSettings(patch?: Partial<StyleSettings> | null): StyleSettings {
  const v = patch ?? {}
  return {
    hdf: v.hdf ?? DEFAULT_STYLE_SETTINGS.hdf,
    hdfAmount: clampPct(v.hdfAmount, DEFAULT_STYLE_SETTINGS.hdfAmount),
    halation: v.halation ?? DEFAULT_STYLE_SETTINGS.halation,
    halationAmount: clampPct(v.halationAmount, DEFAULT_STYLE_SETTINGS.halationAmount),
    grain: v.grain ?? DEFAULT_STYLE_SETTINGS.grain,
    grainSize: clampPct(v.grainSize, DEFAULT_STYLE_SETTINGS.grainSize),
    grainStrength: clampPct(v.grainStrength, DEFAULT_STYLE_SETTINGS.grainStrength),
    edgeSimulation: v.edgeSimulation ?? DEFAULT_STYLE_SETTINGS.edgeSimulation,
  }
}

/** 颜色类风格化是否有任何一项会实际改变像素（开关打开且强度 > 0）；边缘仿真另由 isEdgeSimulationOn 判断 */
export function isStyleActive(settings?: StyleSettings | null): boolean {
  if (!settings) return false
  return (
    (settings.hdf && settings.hdfAmount > 0) ||
    (settings.halation && settings.halationAmount > 0) ||
    (settings.grain && settings.grainStrength > 0)
  )
}

/** 所有风格化开关是否全关（不管数值：关着的滑块保留数值） */
export function isStyleSwitchedOff(settings?: StyleSettings | null): boolean {
  if (!settings) return true
  return !settings.hdf && !settings.halation && !settings.grain && !settings.edgeSimulation
}

/** 两份风格化设置是否逐字段相等（用于「应用至其他图片」的回执判定） */
export function styleSettingsEqual(a?: StyleSettings | null, b?: StyleSettings | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.hdf === b.hdf &&
    a.hdfAmount === b.hdfAmount &&
    a.halation === b.halation &&
    a.halationAmount === b.halationAmount &&
    a.grain === b.grain &&
    a.grainSize === b.grainSize &&
    a.grainStrength === b.grainStrength &&
    a.edgeSimulation === b.edgeSimulation
  )
}

/**
 * 由图片 id 派生 32 位颗粒种子（FNV-1a）：同一张图每次渲染一致，
 * 重排 / 删除别的图不影响它，不同图片种子不同。
 */
export function styleSeedFromId(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h | 0
}

/**
 * 可重复的 2D 值噪声：只在水平间距 step 的列上生成随机值，像素之间与相邻行线性插值。
 * 每行用 32 位线性同余生成器，种子由行号混合；取三个字节相加并居中，近似零均值。
 * 返回逐行取数的函数（只缓存两行数组，内存恒定）。
 */
function grainLayer(width: number, step: number, seed: number): (y: number) => Float32Array {
  const cols = Math.ceil(width / step) + 2
  let lo = new Float32Array(cols)
  let hi = new Float32Array(cols)
  let row = -1
  const at = new Int32Array(width)
  const mix = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    at[x] = Math.floor(x / step)
    mix[x] = x / step - at[x]
  }
  function fill(a: Float32Array, y: number) {
    let v = (seed ^ Math.imul(y + 1, 0x9e3779b9)) | 0
    for (let j = 0; j < cols; j++) {
      v = (Math.imul(v, 1664525) + 1013904223) | 0
      a[j] = ((v >>> 24) + ((v >>> 16) & 255) + ((v >>> 8) & 255) - 382.5) / 128
    }
  }
  fill(hi, 0)
  const line = new Float32Array(width)
  return (y: number) => {
    const b = y / step
    const j = Math.floor(b)
    const f = b - j
    if (j !== row) {
      row = j
      const tmp = lo
      lo = hi
      hi = tmp
      fill(hi, row + 1)
    }
    for (let x = 0; x < width; x++) {
      const p = at[x]
      const t = mix[x]
      const a = lo[p] + t * (lo[p + 1] - lo[p])
      const z = hi[p] + t * (hi[p + 1] - hi[p])
      line[x] = a + f * (z - a)
    }
    return line
  }
}

/** 高光场采样函数签名：返回当前像素位置的双线性采样值 */
type HighlightSampler = (x: number, y: number) => number

function boxPass(
  a: Float32Array,
  b: Float32Array,
  n: number,
  lines: number,
  stride: number,
  offset: number,
  r: number,
): void {
  for (let line = 0; line < lines; line++) {
    const p = line * offset
    let sum = 0
    for (let j = -r; j <= r; j++) sum += a[p + Math.min(n - 1, Math.max(0, j)) * stride]
    for (let j = 0; j < n; j++) {
      b[p + j * stride] = sum / (2 * r + 1)
      sum += a[p + Math.min(n - 1, j + r + 1) * stride] - a[p + Math.max(0, j - r) * stride]
    }
  }
}

/** 高光能量逐像素累加到网格（与参考实现一致：先逐像素算能量，再按网格单元汇总） */
function accumulateHighlightRow(
  data: Uint8ClampedArray,
  width: number,
  step: number,
  w: number,
  y: number,
  src: Float32Array,
  red: boolean,
): void {
  const row = Math.floor(y / step) * w
  for (let x = 0; x < width; x++) {
    const k = (y * width + x) * 4
    const l = (data[k] * 0.25 + data[k + 1] * 0.65 + data[k + 2] * 0.1) / 255
    // 保留饱和灯，压掉普通中间调。
    const peak = red ? 0.26 * l + 0.74 * Math.max(data[k], data[k + 1], data[k + 2]) / 255 : l
    const t = Math.max(0, red ? (peak - 0.59) / 0.41 : (l - 0.54) / 0.46)
    const energy = t * t * (3 - 2 * t) * peak * peak
    src[row + Math.floor(x / step)] += red ? energy * energy : energy
  }
}

/** 归一化池化 + 两级盒式模糊 + 合成高光场，返回双线性采样函数 */
function finishHighlightField(
  src: Float32Array,
  w: number,
  h: number,
  step: number,
  width: number,
  height: number,
  amount: number,
  red: boolean,
): HighlightSampler {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      src[y * w + x] /= Math.min(step, width - x * step) * Math.min(step, height - y * step)
    }
  }
  // RMS 池化保住降采样格子里的小亮点。
  if (red) for (let i = 0; i < src.length; i++) src[i] = Math.sqrt(src[i])
  const tmp = new Float32Array(w * h)
  const blur = (scale: number): Float32Array => {
    const r = Math.max(1, Math.round(Math.min(w, h) * scale))
    const out = src.slice()
    for (let i = 0; i < 2; i++) {
      boxPass(out, tmp, w, h, 1, w, r)
      boxPass(tmp, out, h, w, w, 1, r)
    }
    return out
  }
  const core = blur(red ? 0.0035 : 0.006)
  const veil = blur(red ? 0.015 : 0.028)
  for (let i = 0; i < src.length; i++) {
    // 只取向外扩散的部分：均匀受光的表面不产生光晕。
    const excess = Math.max(0, core[i] - src[i]) + 0.24 * Math.max(0, veil[i] - src[i])
    src[i] = amount * (red ? 4.3 * Math.sqrt(excess) : 0.85 * core[i] + 0.55 * veil[i])
  }
  return (x: number, y: number) => {
    const u = Math.max(0, (x + 0.5) / step - 0.5)
    const v = Math.max(0, (y + 0.5) / step - 0.5)
    const i = Math.floor(u)
    const j = Math.floor(v)
    const a = u - i
    const b = v - j
    const p = j * w + i
    const q = Math.min(j + 1, h - 1) * w + i
    const d = i + 1 < w ? 1 : 0
    return (src[p] * (1 - a) + src[p + d] * a) * (1 - b) + (src[q] * (1 - a) + src[q + d] * a) * b
  }
}

/** 同步计算高光场（HDF: red=false，红晕: red=true） */
function highlightField(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  red: boolean,
): HighlightSampler {
  const step = Math.ceil(Math.max(width, height) / 960)
  const w = Math.ceil(width / step)
  const h = Math.ceil(height / step)
  const src = new Float32Array(w * h)
  for (let y = 0; y < height; y++) accumulateHighlightRow(data, width, step, w, y, src, red)
  return finishHighlightField(src, w, h, step, width, height, amount, red)
}

/** 默认让出主线程：setTimeout 0，等下一轮事件循环刷新遮罩/进度 */
const defaultYield = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
}

export interface StyleAsyncOptions {
  /** 单次连续计算预算（毫秒，默认 50）：超过就让出一次主线程 */
  sliceMs?: number
  /** 让出主线程的实现（单测可注入） */
  yieldFn?: () => void | Promise<void>
}

/** 异步分条计算高光场：逐行累加，超过预算就让出主线程 */
async function highlightFieldAsync(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  red: boolean,
  maybeYield: () => Promise<void>,
): Promise<HighlightSampler> {
  const step = Math.ceil(Math.max(width, height) / 960)
  const w = Math.ceil(width / step)
  const h = Math.ceil(height / step)
  const src = new Float32Array(w * h)
  for (let y = 0; y < height; y++) {
    accumulateHighlightRow(data, width, step, w, y, src, red)
    await maybeYield()
  }
  return finishHighlightField(src, w, h, step, width, height, amount, red)
}

/** 同步风格化：直接改写传入的 RGBA 像素数据 */
export function applyStylePixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  settings: StyleSettings,
  seed: number,
): void {
  if (!isStyleActive(settings) || width < 1 || height < 1) return
  const s = clampStyleSettings(settings)
  const glow = s.hdf && s.hdfAmount > 0 ? highlightField(data, width, height, s.hdfAmount / 100, false) : null
  const red = s.halation && s.halationAmount > 0 ? highlightField(data, width, height, s.halationAmount / 100, true) : null
  const noise = s.grain && s.grainStrength > 0
  const step = 1.01 + Math.min(width, height) * 0.005 * (s.grainSize / 100) ** 1.6
  const base = noise ? grainLayer(width, step, seed) : null
  const fine = noise ? grainLayer(width, Math.max(1.01, step * 0.43), seed ^ 0x7f4a7c15) : null

  for (let y = 0; y < height; y++) {
    const br = base ? base(y) : null
    const fr = fine ? fine(y) : null
    for (let x = 0, k = y * width * 4; x < width; x++, k += 4) {
      // 红晕门控取处理前（HDF 之前）的亮度。
      const pre = (data[k] * 0.25 + data[k + 1] * 0.65 + data[k + 2] * 0.1) / 245
      const dark = red ? Math.max(0, 1 - pre * pre * pre) : 0
      if (glow) {
        const light = glow(x, y)
        // 带压缩的 screen 混合：保留高光纹理。
        const blend = light / (1 + light)
        data[k] += (255 - data[k]) * blend
        data[k + 1] += (255 - data[k + 1]) * blend
        data[k + 2] += (255 - data[k + 2]) * blend
      }
      if (red && dark) {
        const spill = red(x, y) * dark
        const tint = spill / (1 + spill)
        data[k] += (255 - data[k]) * tint
        data[k + 1] += (255 - data[k + 1]) * tint * 0.17
        data[k + 2] += (255 - data[k + 2]) * tint * 0.035
      }
      if (!noise || !br || !fr) continue
      const lum = (data[k] * 0.25 + data[k + 1] * 0.65 + data[k + 2] * 0.1) / 255
      const delta = Math.round((br[x] + fr[x] * 0.55) * s.grainStrength * 0.235 * (0.12 + 3.52 * lum * (1 - lum)))
      data[k] += delta
      data[k + 1] += delta
      data[k + 2] += delta
    }
  }
}

/**
 * 异步分条风格化：与同步入口结果逐字节一致，只是每处理若干横条让出一次主线程。
 * 导出时使用，保证整页遮罩的转圈与进度文案能刷新。
 */
export async function applyStylePixelsAsync(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  settings: StyleSettings,
  seed: number,
  options: StyleAsyncOptions = {},
): Promise<void> {
  if (!isStyleActive(settings) || width < 1 || height < 1) return
  const s = clampStyleSettings(settings)
  const sliceMs = options.sliceMs ?? 50
  const yieldFn = options.yieldFn ?? defaultYield
  let last = now()
  const maybeYield = async () => {
    if (now() - last >= sliceMs) {
      await yieldFn()
      last = now()
    }
  }

  const glow = s.hdf && s.hdfAmount > 0 ? await highlightFieldAsync(data, width, height, s.hdfAmount / 100, false, maybeYield) : null
  const red = s.halation && s.halationAmount > 0 ? await highlightFieldAsync(data, width, height, s.halationAmount / 100, true, maybeYield) : null
  const noise = s.grain && s.grainStrength > 0
  const step = 1.01 + Math.min(width, height) * 0.005 * (s.grainSize / 100) ** 1.6
  const base = noise ? grainLayer(width, step, seed) : null
  const fine = noise ? grainLayer(width, Math.max(1.01, step * 0.43), seed ^ 0x7f4a7c15) : null

  for (let y = 0; y < height; y++) {
    const br = base ? base(y) : null
    const fr = fine ? fine(y) : null
    for (let x = 0, k = y * width * 4; x < width; x++, k += 4) {
      const pre = (data[k] * 0.25 + data[k + 1] * 0.65 + data[k + 2] * 0.1) / 245
      const dark = red ? Math.max(0, 1 - pre * pre * pre) : 0
      if (glow) {
        const light = glow(x, y)
        const blend = light / (1 + light)
        data[k] += (255 - data[k]) * blend
        data[k + 1] += (255 - data[k + 1]) * blend
        data[k + 2] += (255 - data[k + 2]) * blend
      }
      if (red && dark) {
        const spill = red(x, y) * dark
        const tint = spill / (1 + spill)
        data[k] += (255 - data[k]) * tint
        data[k + 1] += (255 - data[k + 1]) * tint * 0.17
        data[k + 2] += (255 - data[k + 2]) * tint * 0.035
      }
      if (!noise || !br || !fr) continue
      const lum = (data[k] * 0.25 + data[k + 1] * 0.65 + data[k + 2] * 0.1) / 255
      const delta = Math.round((br[x] + fr[x] * 0.55) * s.grainStrength * 0.235 * (0.12 + 3.52 * lum * (1 - lum)))
      data[k] += delta
      data[k + 1] += delta
      data[k + 2] += delta
    }
    await maybeYield()
  }
}
