import type { FilmTemplate, Rect } from '../templates/types'

/**
 * 画幅边缘仿真：确定性起伏 + 随机缺口 + 羽化柔边。
 * 135片条每一帧画幅与 135 / XPan 黑边的成像区共用同一套遮罩：
 * 图像向外出血 frameBleedRectMm，再盖上黑底 + 羽化洞遮罩；可见边缘围绕名义画幅矩形起伏。
 */
/* ---------- 画幅边缘仿真：起伏 + 柔化 + 随机缺口（135片条画幅与 135 / XPan 黑边模板成像区共用） ---------- */

/** 画幅边缘的起伏幅度（mm）：相对基准线的最大偏移，相邻起伏的峰谷差最大约为它的 2 倍 */
export const STRIP_FRAME_EDGE_WAVE_MM = 0.08
/** 画幅边缘的起伏疏密（mm）：相邻两个起伏沿画幅周长的间距，36mm 长边约 3 个起伏、24mm 短边约 2 个 */
export const STRIP_FRAME_EDGE_WAVE_SPAN_MM = 12
/** 画幅边缘的柔化宽度（mm）：边缘亮度从 10% 过渡到 90% 的宽度 */
export const STRIP_FRAME_EDGE_SOFT_MM = 0.12
/** 画幅四角圆角半径（mm）：参考图四角接近直角，只留一点收口 */
export const STRIP_FRAME_CORNER_MM = 0.15
/**
 * 画幅边缘缺口的最深深度（mm）：叠在大起伏之上、只向内咬——像翻拍的胶片边缘被偶然啃掉的小缺口。
 * 向外不超过名义画幅矩形，所以不吃黑缝、也不占出血。
 */
export const STRIP_FRAME_EDGE_JAG_MM = 0.05
/** 有缺口的段落里，相邻两个缺口中心的最小间距（mm）：挨得最近时连成一片被啃过的边 */
export const STRIP_FRAME_EDGE_JAG_GAP_MIN_MM = 0.3
/** 有缺口的段落里，相邻两个缺口中心的最大间距（mm）；隔开有缺口段落的整段空白另算（见下面的光滑段长度） */
export const STRIP_FRAME_EDGE_JAG_GAP_MAX_MM = 3
/**
 * 光滑段（几乎没有缺口的一段边）的典型长度（mm）：每帧随机有 1–2 段长的（它的 0.8–2.2 倍），
 * 另有若干短的（它的 0.4–1 倍）；段数、长短、位置都以帧序号为种子随机。
 */
export const STRIP_FRAME_EDGE_JAG_CLEAR_MM = 10
/**
 * 画幅出血量（mm）= 起伏幅度 + 柔化宽度。图像画到名义画幅向外扩这么宽的「出血矩形」上（取景按 cover 对它算）：
 * 可见边缘在名义画幅矩形上 ± 起伏幅度，边缘的羽化尾巴也还在图像范围之内，不会露出出血矩形的硬边。
 * 可见画幅因此落回 36×24mm，画幅之间可见黑缝仍是 2mm（修正轮 1 向内收时约 2.65mm）。
 * 代价是图像相对名义密度放大约 1.7%（出血矩形高 24.4mm ÷ 24mm）；导出密度规则不变。
 */
export const STRIP_FRAME_BLEED_MM = STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_SOFT_MM
/**
 * 边缘路径的采样步长（mm）：直线段按它取点，圆角弧至少 6 段。
 * 必须远小于缺口最小间距（至少 5 个采样点），否则最窄的缺口会被采乱。
 */
const FRAME_EDGE_SAMPLE_MM = STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 6
/** 缺口半宽的范围（mm）：随机值取平方，多数偏窄，最宽的缺口接近 1mm */
const FRAME_EDGE_NICK_HALF_MIN_MM = STRIP_FRAME_EDGE_JAG_GAP_MIN_MM / 2
const FRAME_EDGE_NICK_HALF_MAX_MM = 0.7
/** 成簇时相邻缺口的间距上限（mm）：取间距范围的靠前一小段，簇里的缺口挨得近 */
const FRAME_EDGE_NICK_CLUSTER_GAP_MM =
  STRIP_FRAME_EDGE_JAG_GAP_MIN_MM + (STRIP_FRAME_EDGE_JAG_GAP_MAX_MM - STRIP_FRAME_EDGE_JAG_GAP_MIN_MM) * 0.22
/** 撒缺口时每走一步：留一段短空白的概率 / 开始一簇缺口的概率（其余是普通间隔） */
const FRAME_EDGE_NICK_CLEAR_CHANCE = 0.035
const FRAME_EDGE_NICK_CLUSTER_CHANCE = 0.32
/** 遮罩的像素密度下限 / 上限（px/mm）：预览与导出共用同一批缓存，过低会糊、过高白费 */
export const FRAME_EDGE_MASK_MIN_DENSITY = 8
export const FRAME_EDGE_MASK_MAX_DENSITY = 32
/**
 * 遮罩需要贴的圈宽（mm，从出血矩形外沿向内算）：洞落在出血矩形之内「柔化宽度」到
 * 「柔化 + 2 × 起伏 + 缺口深度」之间，再留 3 × 柔化宽度（约 7.7σ）给两侧的羽化尾巴，圈以内遮罩全透明，不必贴。
 */
const FRAME_EDGE_RING_MM = 4 * STRIP_FRAME_EDGE_SOFT_MM + 2 * STRIP_FRAME_EDGE_WAVE_MM + STRIP_FRAME_EDGE_JAG_MM
/** 边缘遮罩缓存最多留几张（逐格绘制与逐张导出都是串行的，几帧足够来回滚动命中） */
const FRAME_EDGE_MASK_CACHE_MAX = 6

/** 画幅边缘的起伏剖面：沿周长等距的一圈法向偏移控制点，以帧序号为种子 */
export interface FrameEdgeProfile {
  /** 法向偏移控制点（mm，正值朝画幅外侧），沿周长首尾相接、正负交替，保证每一段都有起伏 */
  offsets: number[]
  /** 相邻控制点沿周长的间距（mm） */
  span: number
  /** 起伏基准线（名义画幅矩形，四角按圆角半径收角）的周长（mm） */
  perimeter: number
}

/** 确定性伪随机（mulberry32）：同一个种子每次得到同一串数，不依赖 Math.random */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 起伏基准线 = 名义画幅矩形本身（四角按圆角半径收口）：可见边缘沿外法向按起伏剖面位移，围绕它起伏，
 * 平均而言可见画幅就是 36×24mm。图像画到向外扩一个出血量的出血矩形上，
 * 起伏最大处加上羽化尾巴仍落在出血矩形之内，碰不到出血矩形的硬边（那里之外没有图像内容）。
 */
function frameEdgeBase(t: FilmTemplate): { w: number; h: number; radius: number; perimeter: number } {
  const area = t.imageArea
  if (!area) throw new Error('模板无成像区: ' + t.id)
  const w = area.w
  const h = area.h
  const radius = Math.min(STRIP_FRAME_CORNER_MM, w / 2, h / 2)
  const perimeter = 2 * (w - 2 * radius) + 2 * (h - 2 * radius) + 2 * Math.PI * radius
  return { w, h, radius, perimeter }
}

/** 第 index 帧画幅边缘的起伏剖面：以帧序号为种子，同一帧每次算出来都一样（预览与导出一致、不闪烁） */
export function frameEdgeProfile(index: number, t: FilmTemplate): FrameEdgeProfile {
  if (!Number.isInteger(index) || index < 0) throw new Error(`画幅序号非法: ${index}`)
  const { perimeter } = frameEdgeBase(t)
  const count = Math.max(4, Math.round(perimeter / STRIP_FRAME_EDGE_WAVE_SPAN_MM))
  const rand = mulberry32(0x9e3779b9 ^ Math.imul(index + 1, 0x85ebca6b))
  const offsets = Array.from({ length: count }, (_, k) => {
    // 正负交替、幅度 40%–100% 随机：每一段都是一个起伏，起伏大小各不相同
    const magnitude = 0.4 + 0.6 * rand()
    return (k % 2 === 0 ? 1 : -1) * STRIP_FRAME_EDGE_WAVE_MM * magnitude
  })
  return { offsets, span: perimeter / count, perimeter }
}

/** 沿周长弧长 s 处的偏移（mm）：相邻控制点之间平滑插值（smoothstep），控制点首尾相接，结果落在相邻两个控制点之间 */
function cyclicAt(values: number[], span: number, s: number): number {
  const n = values.length
  const u = (((s / span) % n) + n) % n
  const k = Math.floor(u)
  const f = u - k
  const w = f * f * (3 - 2 * f)
  return values[k] * (1 - w) + values[(k + 1) % n] * w
}

/** 沿周长弧长 s 处的大起伏法向偏移（mm）：相邻控制点之间平滑插值（smoothstep），结果恒不超过起伏幅度 */
export function frameEdgeOffsetAt(profile: FrameEdgeProfile, s: number): number {
  return cyclicAt(profile.offsets, profile.span, s)
}

/** 画幅边缘的一个缺口：中心位置、深度、左右半宽与形状指数都以帧序号为种子随机 */
export interface FrameEdgeNick {
  /** 缺口最深处的弧长（mm，沿名义画幅矩形的周长，从上边左端起顺时针） */
  at: number
  /** 最深深度（mm，正数；实际偏移取负） */
  depth: number
  /** 中心左侧 / 右侧的半宽（mm）：两边不等 = 缺口是斜着咬的 */
  halfL: number
  halfR: number
  /** 底部指数（1–4）：1 = 尖底（V 形划痕），越大底部越平（像磨掉的一块） */
  flat: number
  /** 顶部指数（0.4–2.5）：越小缺口越敞（半椭圆咬口），越大越收窄（细划痕） */
  point: number
}

/**
 * 画幅边缘的缺口剖面：沿周长随机撒开的一圈缺口（按弧长升序），只向内咬，叠在大起伏之上。
 * 间距有成簇的、有稀疏的，深度多数很浅、少数接近上限，形状各不相同，另有几乎没有缺口的光滑段。
 */
export interface FrameEdgeJagProfile {
  nicks: FrameEdgeNick[]
  /** 所有缺口半宽的上界（mm）：求某处的偏移时只看这么多范围以内的缺口 */
  maxHalf: number
  /** 名义画幅矩形的周长（mm），与大起伏剖面同一条基准线 */
  perimeter: number
}

/**
 * 第 index 帧画幅边缘的缺口剖面：以帧序号为种子，同一帧每次算出来都一样（预览与导出一致、不闪烁）。
 * 先随机放 1–2 段长光滑段，再从随机起点沿周长走一圈撒缺口：
 * 每走一步要么在簇里小步挪（一簇最多 6 个），要么普通间隔（多数偏短），要么留一段短空白；
 * 每个缺口的深度取随机数的 4 次方（多数很浅、长尾到上限），半宽、左右倾斜、形状指数各自随机。
 */
export function frameEdgeJagProfile(index: number, t: FilmTemplate): FrameEdgeJagProfile {
  if (!Number.isInteger(index) || index < 0) throw new Error(`画幅序号非法: ${index}`)
  const { perimeter } = frameEdgeBase(t)
  const rand = mulberry32(0x27d4eb2f ^ Math.imul(index + 1, 0x165667b1))
  const between = (lo: number, hi: number) => lo + (hi - lo) * rand()
  // 长光滑段：环形区间，记 [起点, 长度]
  const clears: Array<[number, number]> = []
  for (let n = 1 + Math.floor(rand() * 2); n > 0; n--) {
    clears.push([rand() * perimeter, STRIP_FRAME_EDGE_JAG_CLEAR_MM * between(0.8, 2.2)])
  }
  // s 落在某段光滑段里时返回那段的终点，否则返回 −1
  const clearEnd = (s: number): number => {
    let end = -1
    for (const [from, length] of clears) {
      const base = from + Math.floor((s - from) / perimeter) * perimeter
      if (s < base + length) end = end < 0 ? base + length : Math.min(end, base + length)
    }
    return end
  }
  const start = rand() * perimeter
  const nicks: FrameEdgeNick[] = []
  let s = start
  let cluster = 0
  while (s < start + perimeter) {
    const end = clearEnd(s)
    if (end >= 0) {
      // 光滑段里不撒缺口：走到段尾再继续
      s = end
      continue
    }
    const half = FRAME_EDGE_NICK_HALF_MIN_MM + (FRAME_EDGE_NICK_HALF_MAX_MM - FRAME_EDGE_NICK_HALF_MIN_MM) * rand() * rand()
    nicks.push({
      at: s - start,
      depth: STRIP_FRAME_EDGE_JAG_MM * (0.2 + 0.8 * rand() ** 4),
      halfL: half * between(0.6, 1.4),
      halfR: half * between(0.6, 1.4),
      flat: between(1, 4),
      point: between(0.4, 2.5),
    })
    if (cluster > 0) {
      cluster -= 1
      s += between(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM, FRAME_EDGE_NICK_CLUSTER_GAP_MM)
      continue
    }
    const roll = rand()
    const gapSpan = STRIP_FRAME_EDGE_JAG_GAP_MAX_MM - FRAME_EDGE_NICK_CLUSTER_GAP_MM
    if (roll < FRAME_EDGE_NICK_CLEAR_CHANCE) {
      s += STRIP_FRAME_EDGE_JAG_CLEAR_MM * between(0.4, 1)
    } else if (roll < FRAME_EDGE_NICK_CLEAR_CHANCE + FRAME_EDGE_NICK_CLUSTER_CHANCE) {
      cluster = Math.floor(rand() * 6)
      s += between(STRIP_FRAME_EDGE_JAG_GAP_MIN_MM, FRAME_EDGE_NICK_CLUSTER_GAP_MM)
    } else {
      // 普通间隔：随机值取平方，偏短的多、偶尔拉得很开
      s += FRAME_EDGE_NICK_CLUSTER_GAP_MM + gapSpan * rand() * rand()
    }
  }
  // 绕回起点处首尾两口可能挨得太近：去掉浅的那口
  if (nicks.length > 1 && nicks[0].at + perimeter - nicks[nicks.length - 1].at < STRIP_FRAME_EDGE_JAG_GAP_MIN_MM * 0.85) {
    if (nicks[nicks.length - 1].depth > nicks[0].depth) nicks.shift()
    else nicks.pop()
  }
  return { nicks, maxHalf: FRAME_EDGE_NICK_HALF_MAX_MM * 1.4, perimeter }
}

/** 一个缺口在离中心 ds（mm）处的深度：按左右半宽归一后落在 (−1, 1) 之外为 0，中心为满深度 */
function nickDepthAt(nick: FrameEdgeNick, ds: number): number {
  const t = Math.abs(ds < 0 ? ds / nick.halfL : ds / nick.halfR)
  if (t >= 1) return 0
  return nick.depth * Math.pow(1 - Math.pow(t, nick.flat), nick.point)
}

/**
 * 弧长 s 处缺口的法向偏移（mm，恒 ≤ 0 = 只向内咬）：附近每个缺口的深度相加，封顶到缺口最深深度。
 * 缺口的影响范围可以跨过周长起点，弧长加上或减去一个周长结果不变。
 */
export function frameEdgeJagOffsetAt(jag: FrameEdgeJagProfile, s: number): number {
  const p = jag.perimeter
  const x = (((s % p) + p) % p)
  const nicks = jag.nicks
  // 二分找到第一个够得着 x 的缺口（中心 ≥ x − 最大半宽），向后累加到够不着为止
  let lo = 0
  let hi = nicks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (nicks[mid].at < x - jag.maxHalf) lo = mid + 1
    else hi = mid
  }
  let sum = 0
  for (let k = lo; k < nicks.length && nicks[k].at <= x + jag.maxHalf; k++) sum += nickDepthAt(nicks[k], x - nicks[k].at)
  // 周长首尾相接
  if (x < jag.maxHalf) {
    for (let k = nicks.length - 1; k >= 0 && nicks[k].at > p - jag.maxHalf; k--) sum += nickDepthAt(nicks[k], x + p - nicks[k].at)
  } else if (x > p - jag.maxHalf) {
    for (let k = 0; k < nicks.length && nicks[k].at < jag.maxHalf; k++) sum += nickDepthAt(nicks[k], x - p - nicks[k].at)
  }
  if (sum <= 0) return 0
  return sum > STRIP_FRAME_EDGE_JAG_MM ? -STRIP_FRAME_EDGE_JAG_MM : -sum
}

/**
 * 弧长 s 处画幅边缘的总法向偏移（mm，正 = 朝画幅外侧）：大起伏 + 缺口。
 * 向外不超过起伏幅度（可见边缘不超出名义画幅矩形），向内不超过 起伏 + 缺口深度。
 */
export function frameEdgeTotalOffsetAt(wave: FrameEdgeProfile, jag: FrameEdgeJagProfile, s: number): number {
  return frameEdgeOffsetAt(wave, s) + frameEdgeJagOffsetAt(jag, s)
}

/**
 * 第 index 帧画幅「可见边缘」的闭合路径（mm，原点在名义画幅矩形左上角，x 向右 y 向下，不闭合首尾点）：
 * 名义画幅矩形（四角按圆角半径收口）沿外法向按「大起伏 + 随机缺口」的总偏移位移后的采样点，从上边左端起顺时针走一圈。
 * 直边上的点落在名义画幅矩形的边上：向外不超过起伏幅度，向内最多再咬进一个缺口深度；预览与导出盖的是同一层遮罩。
 */
export function frameEdgePathMm(index: number, t: FilmTemplate): Array<[number, number]> {
  const profile = frameEdgeProfile(index, t)
  const jag = frameEdgeJagProfile(index, t)
  const { w, h, radius } = frameEdgeBase(t)
  const points: Array<[number, number]> = []
  let s = 0
  const put = (x: number, y: number, nx: number, ny: number, at: number) => {
    const d = frameEdgeTotalOffsetAt(profile, jag, at)
    points.push([x + nx * d, y + ny * d])
  }
  const line = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.max(1, Math.ceil(len / FRAME_EDGE_SAMPLE_MM))
    for (let k = 0; k < n; k++) {
      const f = k / n
      put(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, nx, ny, s + len * f)
    }
    s += len
  }
  const arc = (cx: number, cy: number, a0: number, a1: number) => {
    const len = radius * (a1 - a0)
    const n = Math.max(6, Math.ceil(len / (FRAME_EDGE_SAMPLE_MM / 4)))
    for (let k = 0; k < n; k++) {
      const a = a0 + (a1 - a0) * (k / n)
      put(cx + radius * Math.cos(a), cy + radius * Math.sin(a), Math.cos(a), Math.sin(a), s + len * (k / n))
    }
    s += len
  }
  line(radius, 0, w - radius, 0, 0, -1)
  arc(w - radius, radius, -Math.PI / 2, 0)
  line(w, radius, w, h - radius, 1, 0)
  arc(w - radius, h - radius, 0, Math.PI / 2)
  line(w - radius, h, radius, h, 0, 1)
  arc(radius, h - radius, Math.PI / 2, Math.PI)
  line(0, h - radius, 0, radius, -1, 0)
  arc(radius, radius, Math.PI, Math.PI * 1.5)
  return points
}

/**
 * 画幅出血矩形（mm，原点在名义画幅矩形左上角）：名义画幅四边各向外扩一个出血量。
 * 图像按取景 cover 画到这里，边缘遮罩盖住它、洞（可见边缘）围绕名义画幅矩形；预览解码尺寸同样按它算。
 */
export function frameBleedRectMm(t: FilmTemplate): Rect {
  const { w, h } = frameEdgeBase(t)
  return {
    x: -STRIP_FRAME_BLEED_MM,
    y: -STRIP_FRAME_BLEED_MM,
    width: w + 2 * STRIP_FRAME_BLEED_MM,
    height: h + 2 * STRIP_FRAME_BLEED_MM,
  }
}

/**
 * 边缘遮罩的像素密度（px/mm）：目标密度钳到 8–32 并按 4 取整。
 * 取整是为了不同密度（预览、截取图、导出）尽量共用同一张缓存；形状以 mm 定义，放大后观感一致。
 */
export function frameEdgeMaskDensity(density: number): number {
  if (!Number.isFinite(density) || density <= 0) throw new Error(`密度非法: ${density}`)
  const clamped = Math.min(FRAME_EDGE_MASK_MAX_DENSITY, Math.max(FRAME_EDGE_MASK_MIN_DENSITY, density))
  return Math.min(FRAME_EDGE_MASK_MAX_DENSITY, Math.ceil(clamped / 4) * 4)
}

/**
 * 画幅边缘遮罩：黑底 + 羽化起伏洞的小画布。遮罩覆盖出血矩形，pad 是出血矩形之外留出的边（px），给羽化尾巴用
 */
export interface FrameEdgeMask {
  canvas: HTMLCanvasElement
  /** 遮罩的像素密度（px/mm） */
  density: number
  pad: number
  /** 需要贴的圈宽（px，含 pad）：圈以内遮罩全透明，不必贴 */
  ring: number
}

const frameEdgeMaskCache = new Map<string, FrameEdgeMask>()

/**
 * 取第 index 帧画幅的边缘遮罩（黑底，中间是羽化后的起伏画幅洞），盖在已画好的出血矩形上：
 * 洞外是黑片基、洞缘亮度渐变，画幅边缘因此略有起伏并带柔化，起伏围绕名义画幅矩形。
 * 遮罩按「帧序号 @ 遮罩密度」缓存，先在低分辨率生成、绘制时放大到窗口密度（36 张导出与逐格预览不卡）。
 */
export function frameEdgeMask(index: number, density: number, t: FilmTemplate): FrameEdgeMask {
  const maskDensity = frameEdgeMaskDensity(density)
  const key = `${index}@${t.id}@${t.imageArea?.w}x${t.imageArea?.h}@${maskDensity}`
  const cached = frameEdgeMaskCache.get(key)
  if (cached) {
    // 最近用过的放到末尾，淘汰时从最久未用的开始
    frameEdgeMaskCache.delete(key)
    frameEdgeMaskCache.set(key, cached)
    return cached
  }
  const bleed = frameBleedRectMm(t)
  // 阴影模糊量 = 2σ；10%–90% 的过渡宽度 ≈ 2.56σ = 1.28 × 模糊量
  const blur = (STRIP_FRAME_EDGE_SOFT_MM * maskDensity) / 1.28
  const pad = Math.ceil(blur) + 1
  const canvas = document.createElement('canvas')
  // 遮罩盖住整个出血矩形：画幅之外多画的那一圈图像落在遮罩的纯黑区里，只会从洞里露出来
  canvas.width = Math.ceil(bleed.width * maskDensity) + pad * 2
  canvas.height = Math.ceil(bleed.height * maskDensity) + pad * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.fillStyle = t.baseFill ?? '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // 在黑底上抠出画幅洞：本体移到画布左侧外，只有阴影（羽化后的画幅形状）落在画布上
  ctx.globalCompositeOperation = 'destination-out'
  ctx.shadowColor = '#fff'
  ctx.shadowBlur = blur
  const off = canvas.width + pad
  ctx.shadowOffsetX = off
  ctx.beginPath()
  // 洞 = 可见边缘路径（原点在名义画幅矩形左上角）画进出血矩形坐标系：原点落在出血矩形内 (−x, −y) 处
  frameEdgePathMm(index, t).forEach(([x, y], k) => {
    const px = pad + (x - bleed.x) * maskDensity - off
    const py = pad + (y - bleed.y) * maskDensity
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
  ctx.fill()
  const ring = Math.min(pad + Math.ceil(FRAME_EDGE_RING_MM * maskDensity), (canvas.width - 2) / 2, (canvas.height - 2) / 2)
  const mask = { canvas, density: maskDensity, pad, ring }
  frameEdgeMaskCache.set(key, mask)
  while (frameEdgeMaskCache.size > FRAME_EDGE_MASK_CACHE_MAX) {
    const oldest = frameEdgeMaskCache.keys().next().value
    if (oldest === undefined) break
    frameEdgeMaskCache.delete(oldest)
  }
  return mask
}

/** 清空边缘遮罩缓存（单测隔离用） */
export function clearFrameEdgeMasks(): void {
  frameEdgeMaskCache.clear()
}

/**
 * 把第 index 帧的边缘遮罩贴到 dest（像素坐标，密度 density px/mm）上：
 * 只贴画幅四周一圈（遮罩的透明芯不贴），圈的内沿对齐整像素；洞外露黑片基、洞缘带羽化。
 */
export function drawFrameEdgeMask(
  ctx: CanvasRenderingContext2D,
  dest: Rect,
  density: number,
  t: FilmTemplate,
  index = 0,
): void {
  const mask = frameEdgeMask(index, density, t)
  const sw = mask.canvas.width
  const sh = mask.canvas.height
  const k = density / mask.density
  const x0 = dest.x - mask.pad * k
  const y0 = dest.y - mask.pad * k
  // 圈的内沿对齐到整像素：分条贴图若在接缝处各覆盖半个像素，半透明区会出现一道深线
  const left = Math.round(x0 + mask.ring * k)
  const right = Math.round(x0 + (sw - mask.ring) * k)
  const top = Math.round(y0 + mask.ring * k)
  const bottom = Math.round(y0 + (sh - mask.ring) * k)
  if (right - left < 1 || bottom - top < 1) {
    // 画幅只有几个像素时圈占满了，整张贴
    ctx.drawImage(mask.canvas, 0, 0, sw, sh, x0, y0, sw * k, sh * k)
    return
  }
  const sx = (px: number) => (px - x0) / k
  const sy = (py: number) => (py - y0) / k
  // 上、下两条横带（全宽）
  ctx.drawImage(mask.canvas, 0, 0, sw, sy(top), x0, y0, sw * k, top - y0)
  ctx.drawImage(mask.canvas, 0, sy(bottom), sw, sh - sy(bottom), x0, bottom, sw * k, y0 + sh * k - bottom)
  // 左、右两条竖带（中间高度，不与横带重叠）
  ctx.drawImage(mask.canvas, 0, sy(top), sx(left), sy(bottom) - sy(top), x0, top, left - x0, bottom - top)
  ctx.drawImage(
    mask.canvas,
    sx(right),
    sy(top),
    sw - sx(right),
    sy(bottom) - sy(top),
    right,
    top,
    x0 + sw * k - right,
    bottom - top,
  )
}
