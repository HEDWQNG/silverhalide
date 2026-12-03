/**
 * 背景模糊的两个纯函数实现（都先在小工作画布上做，再由调用方放大回区块）：
 * - 线性拖影（linear）：沿一个轴做精确滑动窗口盒式均值，另一轴只做轻度降采样，线条感清晰；
 * - 高斯模糊（gaussian）：两轴可分离高斯卷积，各向同性。
 * 不用 globalAlpha=1/(i+1) 递推叠加——评审实测它在 8 位画布上每步都有舍入，整体偏暗约 5% 且随采样数变化；
 * 这里改为浮点精确均值 / 归一化核，亮度严格守恒。
 */

/** 工作画布像素上限（≈1.6MB RGBA）：保证拖动滑块时的数据拷贝与卷积开销可控 */
const MAX_TILE_PIXELS = 400_000

/**
 * 线性拖影的降采样方案：拖影内约取 16 个采样步，跨栏方向尽量保留细节（线条感），
 * 只按工作画布像素上限整体收缩。
 *
 * - length < 1 或 axisLen < 2 视为不模糊，返回 null。
 * - factor = max(4, length / 16)：拖影内约 16 个采样步，核长 k 落在 16 附近。
 * - axisSize = max(2, round(axisLen / factor))，k = round(length × axisSize / axisLen)。
 * - crossSize（跨栏方向）按 factor / 12 收缩：比沿轴方向细腻得多，拖影才能拉成「线」而不是糊成一片；
 *   再按 MAX_TILE_PIXELS 封顶，避免小模糊量时工作画布过大。
 */
export interface MotionBlurPlan {
  /** 工作画布沿拖影轴的像素数 */
  axisSize: number
  /** 工作画布跨栏方向的像素数 */
  crossSize: number
  /** 沿拖影轴的盒式核长（工作画布像素） */
  k: number
}

export function motionBlurPlan(axisLen: number, crossLen: number, length: number): MotionBlurPlan | null {
  if (!(length >= 1) || axisLen < 2 || crossLen < 2) return null
  const factor = Math.max(4, length / 16)
  const axisSize = Math.max(2, Math.round(axisLen / factor))
  const k = Math.round((length * axisSize) / axisLen)
  if (k < 1) return null
  const crossFactor = Math.min(8, Math.max(2, factor / 12))
  const idealCross = Math.round(crossLen / crossFactor)
  const cappedCross = Math.floor(MAX_TILE_PIXELS / axisSize)
  const crossSize = Math.max(16, Math.min(idealCross, Math.max(16, cappedCross)))
  return { axisSize, crossSize, k }
}

/**
 * 沿 axis 做核长 k 的滑动窗口精确均值（浮点累加），原地修改 RGB，alpha 不变。
 * 窗口取 [i − floor((k−1)/2), i + floor(k/2)]，越界下标 clamp-to-edge（边缘像素复制进窗口，
 * 既不压暗也不产生透明边，与「把区块外的像素当作边缘延伸」的视觉一致）。
 * 累加值全为整数，float64 下加减精确无漂移；k ≤ 1 直接返回。
 */
export function boxBlurAxis(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'x' | 'y',
  k: number,
): void {
  if (k <= 1 || width < 1 || height < 1) return
  const before = Math.floor((k - 1) / 2)
  const after = Math.floor(k / 2)
  const lineLen = axis === 'x' ? width : height
  const lineCount = axis === 'x' ? height : width
  /** 像素 (i, line) 在 data 中的字节偏移：x 轴逐行、y 轴逐列 */
  const offset = (i: number, line: number): number =>
    axis === 'x' ? (line * width + i) * 4 : (i * width + line) * 4
  // 行/列原值副本：窗口滑动时会读到已写回的像素，必须从副本取
  const copy = new Float64Array(lineLen * 3)
  const clampIndex = (i: number): number => Math.min(lineLen - 1, Math.max(0, i))

  for (let line = 0; line < lineCount; line++) {
    for (let i = 0; i < lineLen; i++) {
      const o = offset(i, line)
      copy[i * 3] = data[o]
      copy[i * 3 + 1] = data[o + 1]
      copy[i * 3 + 2] = data[o + 2]
    }
    let sr = 0
    let sg = 0
    let sb = 0
    for (let j = -before; j <= after; j++) {
      const c = clampIndex(j) * 3
      sr += copy[c]
      sg += copy[c + 1]
      sb += copy[c + 2]
    }
    for (let i = 0; i < lineLen; i++) {
      const o = offset(i, line)
      data[o] = sr / k
      data[o + 1] = sg / k
      data[o + 2] = sb / k
      const rm = clampIndex(i - before) * 3
      const ad = clampIndex(i + after + 1) * 3
      sr += copy[ad] - copy[rm]
      sg += copy[ad + 1] - copy[rm + 1]
      sb += copy[ad + 2] - copy[rm + 2]
    }
  }
}

/** 高斯模糊的降采样方案：让 σ 在工作画布上约 10 像素（核半径 30），再按像素上限整体收缩 */
export interface GaussianBlurPlan {
  /** 工作画布宽（沿 blur.axis 的轴） */
  axisSize: number
  /** 工作画布高（跨栏方向） */
  crossSize: number
  /** 沿 blur.axis 的 σ（工作画布像素） */
  sigmaAxis: number
  /** 跨栏方向的 σ（工作画布像素） */
  sigmaCross: number
}

/**
 * 高斯模糊方案。length 为模糊直径：σ = length / 4（高斯在 ±2σ 内落下绝大部分能量）。
 * 工作画布按「σ ≈ 10 像素」定尺度：既让卷积核足够短，又保留平滑渐变的层次；
 * 再按 MAX_TILE_PIXELS 整体收缩（小模糊量时 σ 相应变小，但仍然有效）。
 */
export function gaussianPlan(axisLen: number, crossLen: number, length: number): GaussianBlurPlan | null {
  if (!(length >= 2) || axisLen < 3 || crossLen < 3) return null
  const sigmaOut = Math.max(1, length / 4)
  let scale = 10 / sigmaOut
  const pixels = axisLen * crossLen * scale * scale
  if (pixels > MAX_TILE_PIXELS) scale *= Math.sqrt(MAX_TILE_PIXELS / pixels)
  const axisSize = Math.max(4, Math.round(axisLen * scale))
  // 取整可能让总像素略微超标：按上限把跨栏尺寸再收一收（floor 后仍不低于 4）
  const crossSize = Math.max(
    4,
    Math.min(Math.round(crossLen * scale), Math.floor(MAX_TILE_PIXELS / axisSize)),
  )
  return {
    axisSize,
    crossSize,
    sigmaAxis: Math.max(0.6, (sigmaOut * axisSize) / axisLen),
    sigmaCross: Math.max(0.6, (sigmaOut * crossSize) / crossLen),
  }
}

/** 归一化一维高斯核（半径 ceil(3σ)，边缘钳制时按实际权重归一） */
function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(sigma * 3))
  const kernel = new Float64Array(radius * 2 + 1)
  for (let i = -radius; i <= radius; i++) {
    kernel[i + radius] = Math.exp(-(i * i) / (2 * sigma * sigma))
  }
  return kernel
}

/**
 * 沿 axis 的可分离高斯卷积（原地修改 RGB、alpha 不变），边界 clamp-to-edge。
 * 每个输出点的权重按「窗口内实际采到的像素」重新归一（边缘处窗口越界，钳制会让部分像素重复计入），
 * 保证边缘平滑过渡且亮度守恒。σ < 0.5 直接返回。
 */
export function gaussianBlurAxis(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'x' | 'y',
  sigma: number,
): void {
  if (!(sigma >= 0.5) || width < 1 || height < 1) return
  const kernel = gaussianKernel(sigma)
  const radius = (kernel.length - 1) / 2
  const lineLen = axis === 'x' ? width : height
  const lineCount = axis === 'x' ? height : width
  const offset = (i: number, line: number): number =>
    axis === 'x' ? (line * width + i) * 4 : (i * width + line) * 4
  const copy = new Float64Array(lineLen * 3)
  const clampIndex = (i: number): number => Math.min(lineLen - 1, Math.max(0, i))

  for (let line = 0; line < lineCount; line++) {
    for (let i = 0; i < lineLen; i++) {
      const o = offset(i, line)
      copy[i * 3] = data[o]
      copy[i * 3 + 1] = data[o + 1]
      copy[i * 3 + 2] = data[o + 2]
    }
    for (let i = 0; i < lineLen; i++) {
      let sr = 0
      let sg = 0
      let sb = 0
      let sum = 0
      // 窗口整体落在 [0, lineLen) 内时权重已知为核的总和，避免逐点重复归一
      if (i - radius >= 0 && i + radius < lineLen) {
        for (let j = -radius; j <= radius; j++) {
          const w = kernel[j + radius]
          const c = (i + j) * 3
          sr += copy[c] * w
          sg += copy[c + 1] * w
          sb += copy[c + 2] * w
          sum += w
        }
      } else {
        for (let j = -radius; j <= radius; j++) {
          const w = kernel[j + radius]
          const c = clampIndex(i + j) * 3
          sr += copy[c] * w
          sg += copy[c + 1] * w
          sb += copy[c + 2] * w
          sum += w
        }
      }
      const o = offset(i, line)
      data[o] = sr / sum
      data[o + 1] = sg / sum
      data[o + 2] = sb / sum
    }
  }
}