import { describe, expect, it } from 'vitest'
import {
  CORNER_HANDLE_MOUSE_PX,
  CORNER_HANDLE_TOUCH_PX,
  HIT_TOLERANCE_MM,
  PLACE_GAP_MM,
  PLACE_STEP_MM,
  ROTATE_HANDLE_PX,
  TABLE_FIT_MARGIN_MM,
  TABLE_FRAME_MM,
  TABLE_LANDSCAPE,
  clampToTable,
  clampViewCenter,
  cornerHandleAt,
  findPlacement,
  fitPxPerMm,
  hitTest,
  normalizeAngle,
  placeRange,
  remapPosition,
  resizeAtCorner,
  rotateHandleAt,
  screenToWorld,
  snapAngle,
  tableHalf,
  tableOrientationFor,
  tableOuterSize,
  toLocal,
  worldToScreen,
  zoomAt,
  type FilmBox,
  type ViewState,
} from './geometry'

const INSET = { x: 20, y: 48, width: 20, height: 16 }
const view = (patch: Partial<ViewState> = {}): ViewState => ({
  width: 1400,
  height: 1000,
  cx: 0,
  cy: 0,
  pxPerMm: 2,
  orientation: 'landscape',
  ...patch,
})

describe('常量与台面尺寸', () => {
  it('发光面半宽 / 半高按方向取值', () => {
    expect(TABLE_LANDSCAPE).toEqual({ x: 148.5, y: 105 })
    expect(tableHalf('landscape')).toEqual({ x: 148.5, y: 105 })
    expect(tableHalf('portrait')).toEqual({ x: 105, y: 148.5 })
  })

  it('外廓 = 发光面 + 边框 + 余量', () => {
    expect(TABLE_FRAME_MM).toBe(2.6)
    expect(TABLE_FIT_MARGIN_MM).toBe(5)
    expect(tableOuterSize('landscape').width).toBeCloseTo(2 * (148.5 + 7.6), 6)
    expect(tableOuterSize('landscape').height).toBeCloseTo(2 * (105 + 7.6), 6)
    expect(tableOuterSize('portrait').width).toBeCloseTo(225.2, 6)
    expect(tableOuterSize('portrait').height).toBeCloseTo(312.2, 6)
  })
})

describe('tableOrientationFor 带回滞的方向判定', () => {
  it('横向时 高/宽 > 1.1 才切竖向，恰好 1.1 不切', () => {
    expect(tableOrientationFor(1000, 1000, 'landscape')).toBe('landscape')
    expect(tableOrientationFor(1000, 1100, 'landscape')).toBe('landscape')
    expect(tableOrientationFor(1000, 1101, 'landscape')).toBe('portrait')
  })

  it('竖向时 高/宽 ≤ 0.95 才切横向，区间内保持现状', () => {
    expect(tableOrientationFor(1000, 1100, 'portrait')).toBe('portrait')
    expect(tableOrientationFor(1000, 1000, 'portrait')).toBe('portrait')
    expect(tableOrientationFor(1000, 950, 'portrait')).toBe('landscape')
    expect(tableOrientationFor(1000, 900, 'portrait')).toBe('landscape')
  })
})

describe('remapPosition 横竖切换的位置映射', () => {
  it('按两个方向台面半宽的比例缩放坐标；方向不变时原样返回', () => {
    const p = remapPosition({ x: 74.25, y: 52.5 }, 'landscape', 'portrait')
    expect(p.x).toBeCloseTo(52.5, 6)
    expect(p.y).toBeCloseTo(74.25, 6)
    expect(remapPosition({ x: 1, y: 2 }, 'portrait', 'portrait')).toEqual({ x: 1, y: 2 })
  })
})

describe('fitPxPerMm 适合窗口', () => {
  it('外廓放进（舞台 − 内边距），取较紧的一边，下限 0.2', () => {
    const outer = tableOuterSize('landscape')
    const expected = Math.min((1400 - 40) / outer.width, (1000 - 64) / outer.height)
    expect(fitPxPerMm(1400, 1000, 'landscape', INSET)).toBeCloseTo(expected, 6)
    expect(fitPxPerMm(10, 10, 'landscape', INSET)).toBe(0.2)
  })
})

describe('screenToWorld / worldToScreen', () => {
  it('视口中心对应 (cx, cy)，x 向右、y 向上', () => {
    const v = view({ cx: 10, cy: -5 })
    expect(screenToWorld({ x: 700, y: 500 }, v)).toEqual({ x: 10, y: -5 })
    expect(screenToWorld({ x: 800, y: 500 }, v).x).toBeCloseTo(60, 6)
    expect(screenToWorld({ x: 700, y: 400 }, v).y).toBeCloseTo(45, 6)
  })

  it('互为逆运算', () => {
    const v = view({ cx: 33.3, cy: -12.5, pxPerMm: 3.7 })
    const p = { x: 123.4, y: -567.8 }
    expect(worldToScreen(screenToWorld(p, v), v).x).toBeCloseTo(p.x, 6)
    expect(worldToScreen(screenToWorld(p, v), v).y).toBeCloseTo(p.y, 6)
    expect(worldToScreen({ x: 10, y: -5 }, view({ cx: 10, cy: -5 }))).toEqual({ x: 700, y: 500 })
  })
})

describe('zoomAt 以锚点缩放', () => {
  it('锚点下的台面坐标缩放前后不变', () => {
    const v = view({ cx: 20, cy: 10 })
    const anchor = { x: 600, y: 300 }
    const next = zoomAt(v, anchor, 2, 1)
    expect(next.pxPerMm).toBeCloseTo(4, 6)
    expect(screenToWorld(anchor, next).x).toBeCloseTo(screenToWorld(anchor, v).x, 6)
    expect(screenToWorld(anchor, next).y).toBeCloseTo(screenToWorld(anchor, v).y, 6)
    expect(next.orientation).toBe('landscape')
  })

  it('新 px/mm 钳到 [fit × 1, fit × 8]', () => {
    expect(zoomAt(view(), { x: 700, y: 500 }, 10, 1).pxPerMm).toBeCloseTo(8, 6)
    expect(zoomAt(view(), { x: 700, y: 500 }, 0.01, 1).pxPerMm).toBeCloseTo(1, 6)
    expect(zoomAt(view(), { x: 700, y: 500 }, 10, 0.5).pxPerMm).toBeCloseTo(4, 6)
  })
})

describe('clampViewCenter 平移钳制', () => {
  it('可用区比台面大时在可用区居中（非对称内边距偏向留白多的一侧）', () => {
    const v = view({ cx: 999, cy: -999 })
    const next = clampViewCenter(v, INSET)
    expect(next.cx).toBeCloseTo(0, 6)
    // 上内边距 48 比下内边距 16 大：视口中心上移 (48 − 16) / (2 × 2) = 8 mm
    expect(next.cy).toBeCloseTo(8, 6)
    // 右侧托盘 300：视口中心右移 (300 − 20) / (2 × 2) = 70 mm
    expect(clampViewCenter(v, { ...INSET, width: 300 }).cx).toBeCloseTo(70, 6)
  })

  it('台面比可用区大时外廓最多拖到内边距边界', () => {
    const v = view({ pxPerMm: 5, cx: 100, cy: -100 })
    const next = clampViewCenter(v, INSET)
    const ox = tableOuterSize('landscape').width / 2
    const oy = tableOuterSize('landscape').height / 2
    expect(next.cx).toBeCloseTo(ox - 680 / 5, 6)
    expect(next.cy).toBeCloseTo(-oy + 484 / 5, 6)
    expect(clampViewCenter({ ...v, cy: 100 }, INSET).cy).toBeCloseTo(oy - 452 / 5, 6)
    expect(clampViewCenter({ ...v, cx: -100 }, INSET).cx).toBeCloseTo(-ox + 680 / 5, 6)
  })

  it('只有一个方向超出时，另一个方向仍居中', () => {
    const v = view({ pxPerMm: 4.3, cx: 50, cy: 50 })
    const next = clampViewCenter(v, INSET)
    expect(next.cx).toBeCloseTo(0, 6)
    const oy = tableOuterSize('landscape').height / 2
    expect(next.cy).toBeCloseTo(oy - 452 / 4.3, 6)
  })

  it('不修改入参', () => {
    const v = view({ cx: 100, cy: 100 })
    clampViewCenter(v, INSET)
    expect(v.cx).toBe(100)
  })

  it('验收锚点（参考站 1440×900 实测）：舞台 1440×844、内边距 l20 r180 t54 b16、3.444 px/mm、初始中心 (0, 0) → cx ≈ 23.2、cy ≈ 5.5', () => {
    const inset = { x: 20, y: 54, width: 180, height: 16 }
    const v = view({ width: 1440, height: 844, pxPerMm: 3.444, cx: 0, cy: 0 })
    const next = clampViewCenter(v, inset)
    // 宽度方向可用区（1240 px）比台面外廓（312.2 mm × 3.444 ≈ 1075 px）大 → 在可用区居中：cx = (180 − 20) / (2 × 3.444)
    expect(next.cx).toBeCloseTo((180 - 20) / (2 * 3.444), 6)
    // 高度方向外廓（225.2 mm × 3.444 ≈ 776 px）比可用区（774 px）大 → 下缘顶到下内边距
    expect(next.cy).toBeCloseTo(-225.2 / 2 + (844 / 2 - 16) / 3.444, 6)
    expect(Math.abs(next.cx - 23.2)).toBeLessThan(0.3)
    expect(Math.abs(next.cy - 5.5)).toBeLessThan(0.3)
  })
})

describe('clampToTable / placeRange', () => {
  it('照片完整留在发光面内，照片比台面大时居中', () => {
    const half = { x: 18, y: 12 }
    expect(clampToTable({ x: 200, y: -200 }, half, 'landscape')).toEqual({ x: 130.5, y: -93 })
    expect(clampToTable({ x: 200, y: -200 }, half, 'portrait')).toEqual({ x: 87, y: -136.5 })
    expect(clampToTable({ x: 0, y: 0 }, half, 'landscape')).toEqual({ x: 0, y: 0 })
    expect(clampToTable({ x: 200, y: 200 }, { x: 200, y: 200 }, 'landscape')).toEqual({ x: 0, y: 0 })
  })

  it('四个方向的越界各自钳到对应边界（下界为负）', () => {
    const half = { x: 18, y: 12 }
    expect(clampToTable({ x: -200, y: 0 }, half, 'landscape')).toEqual({ x: -130.5, y: 0 })
    expect(clampToTable({ x: 0, y: 200 }, half, 'landscape')).toEqual({ x: 0, y: 93 })
    expect(clampToTable({ x: -200, y: 200 }, half, 'portrait')).toEqual({ x: -87, y: 136.5 })
    expect(clampToTable({ x: 200, y: -200 }, half, 'portrait')).toEqual({ x: 87, y: -136.5 })
  })

  it('placeRange：上左留 10、右下留 3；照片大于范围时为 null', () => {
    const range = placeRange({ x: 18, y: 12 }, 'landscape')
    expect(range).toEqual({ min: { x: -120.5, y: -90 }, max: { x: 127.5, y: 83 } })
    expect(placeRange({ x: 150, y: 50 }, 'landscape')).toBeNull()
    expect(placeRange({ x: 18, y: 150 }, 'landscape')).toBeNull()
  })
})

describe('findPlacement 自动放置', () => {
  const half = { x: 18, y: 12 }

  const conflicts = (p: { x: number; y: number }, others: ReadonlyArray<{ x: number; y: number; half: { x: number; y: number } }>) =>
    others.some(
      (o) =>
        Math.abs(p.x - o.x) < o.half.x + PLACE_GAP_MM + half.x && Math.abs(p.y - o.y) < o.half.y + PLACE_GAP_MM + half.y,
    )

  it('无其它照片时直接返回钳进范围的首选点', () => {
    expect(findPlacement(half, { x: 500, y: 500 }, [], 'landscape')).toEqual({ x: 127.5, y: 83 })
    expect(findPlacement(half, { x: -3, y: 4 }, [], 'landscape')).toEqual({ x: -3, y: 4 })
  })

  it('首选点与其它照片冲突时，取离首选点最近的无冲突格点', () => {
    const others = [{ x: 0, y: 0, half }]
    const p = findPlacement(half, { x: 0, y: 0 }, others, 'landscape')
    // 网格自范围下沿起以 2.5 mm 步长扫描：y = −90 + 2.5k，先遇到 (−0.5, −27.5)（与上方的 (−0.5, 27.5) 等距）
    expect(p.x).toBeCloseTo(-0.5, 6)
    expect(p.y).toBeCloseTo(-27.5, 6)
    expect(conflicts(p, others)).toBe(false)
    expect(PLACE_STEP_MM).toBe(2.5)
    const range = placeRange(half, 'landscape')
    expect(range).not.toBeNull()
    if (range) {
      expect(p.x).toBeGreaterThanOrEqual(range.min.x - 1e-9)
      expect(p.x).toBeLessThanOrEqual(range.max.x + 1e-9)
      expect(p.y).toBeGreaterThanOrEqual(range.min.y - 1e-9)
      expect(p.y).toBeLessThanOrEqual(range.max.y + 1e-9)
    }
  })

  it('网格扫描覆盖整个可放范围：右侧被一列照片挡住时，在右半区找到离首选点最近的格点', () => {
    // 一列照片立在 x = 118（覆盖 x ∈ [100, 136]，y 方向每 25 mm 一张、间隙不足 27 mm → 任何 y 都冲突）
    const wall = Array.from({ length: 8 }, (_, i) => ({ x: 118, y: -90 + i * 25, half }))
    const p = findPlacement(half, { x: 120, y: 80 }, wall, 'landscape')
    // 只能从左侧绕过：x ≤ 118 − 39 = 79，网格上最近的格点是 −120.5 + 79 × 2.5 = 77
    expect(p.x).toBeCloseTo(77, 6)
    expect(p.y).toBeCloseTo(80, 6)
    expect(p.x).toBeGreaterThan(50)
    expect(conflicts(p, wall)).toBe(false)
    // 落在 2.5 mm 网格上（或恰为范围端点）
    const offsetX = (p.x + 120.5) % PLACE_STEP_MM
    expect(Math.min(offsetX, PLACE_STEP_MM - offsetX)).toBeLessThan(1e-9)
    const offsetY = (p.y + 90) % PLACE_STEP_MM
    expect(Math.min(offsetY, PLACE_STEP_MM - offsetY)).toBeLessThan(1e-9)
  })

  it('其它照片铺满台面时回退到钳制后的首选点', () => {
    const others = [{ x: 0, y: 0, half: { x: 400, y: 400 } }]
    expect(findPlacement(half, { x: 5, y: 5 }, others, 'landscape')).toEqual({ x: 5, y: 5 })
  })

  it('照片大于可放范围时退化为 clampToTable', () => {
    expect(findPlacement({ x: 200, y: 200 }, { x: 500, y: 500 }, [], 'landscape')).toEqual({ x: 0, y: 0 })
  })
})

describe('toLocal / hitTest', () => {
  it('世界坐标转到以中心为原点、未旋转的局部坐标', () => {
    expect(toLocal({ x: 15, y: 22 }, { x: 10, y: 20, rotation: 0, half: { x: 18, y: 12 } })).toEqual({ x: 5, y: 2 })
    // 逆时针转 90° 后，中心正上方的点落在照片的右侧
    expect(toLocal({ x: 10, y: 25 }, { x: 10, y: 20, rotation: Math.PI / 2, half: { x: 18, y: 12 } }).x).toBeCloseTo(5, 6)
    expect(toLocal({ x: 10, y: 25 }, { x: 10, y: 20, rotation: Math.PI / 2, half: { x: 18, y: 12 } }).y).toBeCloseTo(0, 6)
  })

  it('自顶向下返回第一张命中，容差 0.5 mm，支持旋转', () => {
    expect(HIT_TOLERANCE_MM).toBe(0.5)
    const bottom: FilmBox = { x: 0, y: 0, rotation: 0, half: { x: 18, y: 12 } }
    const top: FilmBox = { x: 30, y: 0, rotation: 0, half: { x: 18, y: 12 } }
    expect(hitTest({ x: 10, y: 0 }, [bottom, top])).toBe(bottom)
    expect(hitTest({ x: 20, y: 0 }, [bottom, top])).toBe(top)
    expect(hitTest({ x: 18.4, y: 0 }, [bottom])).toBe(bottom)
    expect(hitTest({ x: 18.6, y: 0 }, [bottom])).toBeNull()
    // 容差边界是闭区间：恰好 18.5 命中，再多一点点就不命中
    expect(hitTest({ x: 18.5, y: 0 }, [bottom])).toBe(bottom)
    expect(hitTest({ x: 18.5 + 1e-6, y: 0 }, [bottom])).toBeNull()
    expect(hitTest({ x: 0, y: 0 }, [])).toBeNull()
    const turned: FilmBox = { x: 0, y: 0, rotation: Math.PI / 2, half: { x: 10, y: 5 } }
    expect(hitTest({ x: 0, y: 8 }, [turned])).toBe(turned)
    expect(hitTest({ x: 8, y: 0 }, [turned])).toBeNull()
  })
})

describe('cornerHandleAt / rotateHandleAt', () => {
  it('角点半径 = min(鼠标 14 / 触控 22 px, 短边 px 的 1/4)，换算成 mm', () => {
    expect(CORNER_HANDLE_MOUSE_PX).toBe(14)
    expect(CORNER_HANDLE_TOUCH_PX).toBe(22)
    const film: FilmBox = { x: 0, y: 0, rotation: 0, half: { x: 18, y: 12 } }
    // 短边 24 mm × 2 px/mm = 48 px，1/4 = 12 px → 6 mm 半径；(21, −15) 离 br 角 (18, −12) 约 4.2 mm
    expect(cornerHandleAt({ x: 21, y: -15 }, film, 2, false)).toBe('br')
    expect(cornerHandleAt({ x: 21, y: -15 }, film, 2, true)).toBe('br')
    // 触控半径 22 px 也被短边 1/4 封顶：离 8.5 mm 的点鼠标 / 触控都不命中
    expect(cornerHandleAt({ x: 24, y: -18 }, film, 2, true)).toBeNull()
    expect(cornerHandleAt({ x: 0, y: 0 }, film, 2, false)).toBeNull()
    // 小照片：短边 4 mm × 2 = 8 px，1/4 = 2 px → 1 mm 半径
    const tiny: FilmBox = { x: 0, y: 0, rotation: 0, half: { x: 2, y: 2 } }
    expect(cornerHandleAt({ x: 2.5, y: 2.5 }, tiny, 2, false)).toBe('tr')
    expect(cornerHandleAt({ x: 3.5, y: 3.5 }, tiny, 2, false)).toBeNull()
    // 旋转的照片按局部坐标判定
    const turned: FilmBox = { x: 0, y: 0, rotation: Math.PI / 2, half: { x: 10, y: 5 } }
    expect(cornerHandleAt({ x: -3, y: 10 }, turned, 2, false)).toBe('tr')
  })

  it('大照片的角点半径由 px 常数决定：触控 22 px 命中、鼠标 14 px 不命中；超出触控半径不命中', () => {
    // 短边 60 mm × 2 px/mm = 120 px，1/4 = 30 px 不封顶 → 触控半径 11 mm、鼠标半径 7 mm
    const big: FilmBox = { x: 0, y: 0, rotation: 0, half: { x: 30, y: 30 } }
    // 离 tr 角 (30, 30) 沿对角线向外 9 mm（= 18 px）
    const d = 9 / Math.SQRT2
    expect(cornerHandleAt({ x: 30 + d, y: 30 + d }, big, 2, true)).toBe('tr')
    expect(cornerHandleAt({ x: 30 + d, y: 30 + d }, big, 2, false)).toBeNull()
    // 离角 11.5 mm（= 23 px）超出触控半径
    const far = 11.5 / Math.SQRT2
    expect(cornerHandleAt({ x: 30 + far, y: 30 + far }, big, 2, true)).toBeNull()
    // 离角 6.5 mm（= 13 px）在鼠标半径内
    const near = 6.5 / Math.SQRT2
    expect(cornerHandleAt({ x: 30 + near, y: 30 + near }, big, 2, false)).toBe('tr')
  })

  it('旋转手柄：离最近角 ≤ 20 px 返回该角及其方向角', () => {
    expect(ROTATE_HANDLE_PX).toBe(20)
    const film: FilmBox = { x: 0, y: 0, rotation: 0, half: { x: 18, y: 12 } }
    expect(rotateHandleAt({ x: 20, y: 14 }, film, 2)).toEqual({ corner: 'tr', angle: Math.atan2(12, 18) })
    expect(rotateHandleAt({ x: 18, y: -12 }, film, 2)?.corner).toBe('br')
    expect(rotateHandleAt({ x: 18, y: -12 }, film, 2)?.angle).toBeCloseTo(-Math.atan2(12, 18), 6)
    expect(rotateHandleAt({ x: 0, y: 0 }, film, 2)).toBeNull()
    // 放大后 20 px 换算的 mm 变小，同一世界点不再命中
    expect(rotateHandleAt({ x: 20, y: 14 }, film, 20)).toBeNull()
    // 边界是闭区间：恰好 20 px（= 10 mm）命中，10.001 mm 不命中
    expect(rotateHandleAt({ x: 28, y: 12 }, film, 2)?.corner).toBe('tr')
    expect(rotateHandleAt({ x: 28.001, y: 12 }, film, 2)).toBeNull()
  })
})

describe('resizeAtCorner 角点缩放（投影模型）', () => {
  /** 底框 36 × 24（135 仅画幅）与其缩放范围 */
  const base = { x: 36, y: 24 }
  const limits = { min: 10 / 24, max: 190 / 36 }

  /** 以中心 (x, y)、旋转 rotation、缩放 scale 的 36 × 24 照片 */
  const filmAt = (scale: number, x = 0, y = 0, rotation = 0): FilmBox => ({ x, y, rotation, half: { x: 18 * scale, y: 12 * scale } })

  it('实测锚点 1：从角上沿对角线拖到 1.5 倍对角线处 → 1.5（参考站实测 1.501 为像素取整）', () => {
    const film = filmAt(1)
    // br 角在 (18, −12)，锚点 tl (−18, 12)，对角线向量 (36, −24)；沿对角线拖到锚点外 1.5 倍处 = (−18 + 54, 12 − 36) = (36, −24)
    const r = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1, press: { x: 18, y: -12 }, pointer: { x: 36, y: -24 }, limits })
    expect(r.scale).toBeCloseTo(1.5, 2)
    // 新半尺寸 27 × 18；锚点不动 → 中心 = (−18 + 27, 12 − 18) = (9, −6)，新右下角正好落在指针上
    expect(r.center.x).toBeCloseTo(9, 6)
    expect(r.center.y).toBeCloseTo(-6, 6)
  })

  it('实测锚点 2：scale 1.125 时从角上水平向外拖 0.5 × 当前半宽 → 1.320', () => {
    const film = filmAt(1.125)
    // 半尺寸 20.25 × 13.5，br 角 (20.25, −13.5)；水平外拖 0.5 × 20.25 = 10.125
    const r = resizeAtCorner({
      film,
      corner: 'br',
      base,
      scaleAtPress: 1.125,
      press: { x: 20.25, y: -13.5 },
      pointer: { x: 30.375, y: -13.5 },
      limits,
    })
    expect(r.scale).toBeCloseTo(1.32, 3)
    // 锚点 tl (−20.25, 13.5) 在世界坐标中不动：仍落在新矩形的左上角
    const anchorAfter = toLocal({ x: -20.25, y: 13.5 }, { ...film, x: r.center.x, y: r.center.y })
    expect(anchorAfter.x).toBeCloseTo(-18 * r.scale, 6)
    expect(anchorAfter.y).toBeCloseTo(12 * r.scale, 6)
  })

  it('实测锚点 3：从 1.5 向内拖回当前对角线的 1/4 → 1.125', () => {
    const film = filmAt(1.5)
    // 半尺寸 27 × 18，br 角 (27, −18)；向内拖回 1/4 个对角线 → 角落在 (27 − 13.5, −18 + 9) = (13.5, −9)
    const r = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.5, press: { x: 27, y: -18 }, pointer: { x: 13.5, y: -9 }, limits })
    expect(r.scale).toBeCloseTo(1.125, 3)
    // 新半尺寸 20.25 × 13.5，锚点 (−27, 18) 不动 → 中心 (−27 + 20.25, 18 − 13.5) = (−6.75, 4.5)
    expect(r.center.x).toBeCloseTo(-6.75, 6)
    expect(r.center.y).toBeCloseTo(4.5, 6)
  })

  it('按下点不在角上（落在手柄内偏内处）时按下不动 scale 不跳变，中心不动', () => {
    const film = filmAt(1.125)
    // br 角手柄内离角 3 mm（沿对角线向内）的位置
    const inset = 3 / Math.SQRT2
    const press = { x: 20.25 - inset, y: -13.5 + inset }
    const still = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.125, press, pointer: press, limits })
    expect(still.scale).toBe(1.125)
    expect(still.center).toEqual({ x: 0, y: 0 })
    // 已缩放的照片抓住角点不动同样保持
    const corner = { x: 20.25, y: -13.5 }
    const kept = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.125, press: corner, pointer: corner, limits })
    expect(kept.scale).toBe(1.125)
    expect(kept.center).toEqual({ x: 0, y: 0 })
  })

  it('按下未动时 scale 与 scaleAtPress 逐位相等：先算比值再乘，避免 (s × u) / u 的舍入差 1 ulp', () => {
    // 这组数按 (scaleAtPress × projection) / unit 计算会得到 1.5000000000000002，让 store 误判「有变化」
    const film = filmAt(1.5)
    const press = { x: 27, y: -15 }
    const r = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.5, press, pointer: press, limits })
    expect(r.scale).toBe(1.5)
    expect(r.center).toEqual({ x: 0, y: 0 })
    const larger = filmAt(2.7)
    const far = { x: 48.6, y: -31.4 }
    expect(resizeAtCorner({ film: larger, corner: 'br', base, scaleAtPress: 2.7, press: far, pointer: far, limits }).scale).toBe(2.7)
  })

  it('比例以按下时的投影为单位：按在照片正中（投影 = 半条对角线），指针移到 br 角 → 投影翻倍 → 2.25', () => {
    const film = filmAt(1.125)
    const r = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.125, press: { x: 0, y: 0 }, pointer: { x: 20.25, y: -13.5 }, limits })
    expect(r.scale).toBeCloseTo(2.25, 6)
    // 新半尺寸 40.5 × 27，锚点 (−20.25, 13.5) 不动 → 中心 (−20.25 + 40.5, 13.5 − 27) = (20.25, −13.5)
    expect(r.center.x).toBeCloseTo(20.25, 6)
    expect(r.center.y).toBeCloseTo(-13.5, 6)
  })

  it('四个角：各自以对角为锚点，从角上沿对角线拖到 1.5 倍 → 1.5，锚点在世界坐标中不动', () => {
    const signs = { tl: { x: -1, y: 1 }, tr: { x: 1, y: 1 }, br: { x: 1, y: -1 }, bl: { x: -1, y: -1 } }
    const center = { x: 3, y: -4 }
    for (const corner of ['tl', 'tr', 'br', 'bl'] as const) {
      const s = signs[corner]
      const film = filmAt(1, center.x, center.y)
      const press = { x: center.x + s.x * 18, y: center.y + s.y * 12 }
      // 锚点外 1.5 倍对角线处 = 原中心 + sign ⊙ (36, 24)
      const pointer = { x: center.x + s.x * 36, y: center.y + s.y * 24 }
      const r = resizeAtCorner({ film, corner, base, scaleAtPress: 1, press, pointer, limits })
      expect(r.scale).toBeCloseTo(1.5, 6)
      // 锚点 = 中心 − sign ⊙ (18, 12) 不动；新中心 = 锚点 + sign ⊙ (27, 18) = 原中心 + sign ⊙ (9, 6)
      expect(r.center.x).toBeCloseTo(center.x + s.x * 9, 6)
      expect(r.center.y).toBeCloseTo(center.y + s.y * 6, 6)
      const anchor = { x: center.x - s.x * 18, y: center.y - s.y * 12 }
      const anchorAfter = toLocal(anchor, { ...film, x: r.center.x, y: r.center.y })
      expect(anchorAfter.x).toBeCloseTo(-s.x * 27, 6)
      expect(anchorAfter.y).toBeCloseTo(-s.y * 18, 6)
    }
  })

  it('旋转 30° / 90° 的照片：press / pointer 取世界坐标，结果与未旋转时一致，锚点在世界坐标中不动', () => {
    const center = { x: 10, y: 20 }
    for (const rotation of [Math.PI / 6, Math.PI / 2]) {
      const film = filmAt(1, center.x, center.y, rotation)
      /** 局部点 → 世界 */
      const world = (lx: number, ly: number) => ({
        x: center.x + lx * Math.cos(rotation) - ly * Math.sin(rotation),
        y: center.y + lx * Math.sin(rotation) + ly * Math.cos(rotation),
      })
      const anchorBefore = world(-18, 12)
      const r = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1, press: world(18, -12), pointer: world(36, -24), limits })
      expect(r.scale).toBeCloseTo(1.5, 6)
      const expected = world(9, -6)
      expect(r.center.x).toBeCloseTo(expected.x, 6)
      expect(r.center.y).toBeCloseTo(expected.y, 6)
      // 锚点仍是新矩形的 tl 角（局部 (−27, 18)）
      const anchorAfter = toLocal(anchorBefore, { ...film, x: r.center.x, y: r.center.y })
      expect(anchorAfter.x).toBeCloseTo(-27, 6)
      expect(anchorAfter.y).toBeCloseTo(18, 6)
    }
  })

  it('钳进范围并吸附到 1：拖到极远钳到上限、拖到锚点附近钳到下限，中心仍按锚点不动反推', () => {
    const film = filmAt(1)
    const press = { x: 18, y: -12 }
    const far = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1, press, pointer: { x: 1800, y: -1200 }, limits })
    expect(far.scale).toBeCloseTo(190 / 36, 6)
    // 半尺寸 95 × 63.33 → 中心 (−18 + 95, 12 − 63.33)
    expect(far.center.x).toBeCloseTo(-18 + 95, 6)
    expect(far.center.y).toBeCloseTo(12 - (190 / 36) * 12, 6)
    // 拖到锚点 tl (−18, 12) 旁（离锚点约 0.05 条对角线）→ 钳到下限 10 / 24：半尺寸 7.5 × 5 → 中心 (−10.5, 7)
    const near = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1, press, pointer: { x: -17, y: 11.33 }, limits })
    expect(near.scale).toBeCloseTo(10 / 24, 6)
    expect(near.center.x).toBeCloseTo(-18 + 7.5, 6)
    expect(near.center.y).toBeCloseTo(12 - 5, 6)
  })

  it('吸附：离 1 不到 0.04 或从 previous 的一侧跨过 1 时回到 1（同侧不吸附）', () => {
    // 0.9 倍时半尺寸 16.2 × 10.8，锚点 (−16.2, 10.8)，对角线向量 (32.4, −21.6)
    const anchor09 = { x: -16.2, y: 10.8 }
    const along09 = (ratio: number) => ({ x: anchor09.x + ratio * 32.4, y: anchor09.y - ratio * 21.6 })
    // 从 0.9 拖到 1.02（比例 1.1333，离 1 不到 0.04）→ 1
    const from09 = resizeAtCorner({ film: filmAt(0.9), corner: 'br', base, scaleAtPress: 0.9, press: { x: 16.2, y: -10.8 }, pointer: along09(1.02 / 0.9), limits })
    expect(from09.scale).toBe(1)
    // 同侧：0.9 → 0.81（比例 0.9）不吸附
    const sameSide = resizeAtCorner({ film: filmAt(0.9), corner: 'br', base, scaleAtPress: 0.9, press: { x: 16.2, y: -10.8 }, pointer: along09(0.9), limits })
    expect(sameSide.scale).toBeCloseTo(0.81, 6)
    // 从 1.5 向内拖到 0.97（跨过 1）→ 1：锚点 (−27, 18)，对角线向量 (54, −36)
    const crossed = resizeAtCorner({
      film: filmAt(1.5),
      corner: 'br',
      base,
      scaleAtPress: 1.5,
      press: { x: 27, y: -18 },
      pointer: { x: -27 + (0.97 / 1.5) * 54, y: 18 - (0.97 / 1.5) * 36 },
      limits,
    })
    expect(crossed.scale).toBe(1)
  })

  it('无效按下：按下点落在锚点上或越过锚点（沿对角线的投影 ≤ 0）时原样返回', () => {
    const film = filmAt(1.25, 3, -4)
    // 锚点 tl = (3 − 22.5, −4 + 15)
    const atAnchor = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.25, press: { x: 3 - 22.5, y: -4 + 15 }, pointer: { x: 100, y: 100 }, limits })
    expect(atAnchor).toEqual({ scale: 1.25, center: { x: 3, y: -4 } })
    const beyond = resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1.25, press: { x: 3 - 30, y: -4 + 20 }, pointer: { x: 100, y: 100 }, limits })
    expect(beyond).toEqual({ scale: 1.25, center: { x: 3, y: -4 } })
    // 底框尺寸为 0（对角线退化）同样原样返回
    const degenerate = resizeAtCorner({ film, corner: 'br', base: { x: 0, y: 0 }, scaleAtPress: 1, press: { x: 10, y: 10 }, pointer: { x: 20, y: 20 }, limits })
    expect(degenerate).toEqual({ scale: 1, center: { x: 3, y: -4 } })
  })

  it('不修改入参', () => {
    const film = filmAt(1, 3, -4, 0.3)
    const press = { x: 20, y: -14 }
    const pointer = { x: 30, y: -20 }
    resizeAtCorner({ film, corner: 'br', base, scaleAtPress: 1, press, pointer, limits })
    expect(film).toEqual({ x: 3, y: -4, rotation: 0.3, half: { x: 18, y: 12 } })
    expect(press).toEqual({ x: 20, y: -14 })
    expect(pointer).toEqual({ x: 30, y: -20 })
  })
})

describe('normalizeAngle / snapAngle', () => {
  it('归一到 (−π, π]', () => {
    expect(normalizeAngle(Math.PI)).toBeCloseTo(Math.PI, 6)
    expect(normalizeAngle(-Math.PI)).toBeCloseTo(Math.PI, 6)
    expect(normalizeAngle((3 * Math.PI) / 2)).toBeCloseTo(-Math.PI / 2, 6)
    expect(normalizeAngle((-3 * Math.PI) / 2)).toBeCloseTo(Math.PI / 2, 6)
    expect(normalizeAngle(2 * Math.PI)).toBeCloseTo(0, 6)
    expect(normalizeAngle(0)).toBe(0)
    expect(normalizeAngle(7 * Math.PI)).toBeCloseTo(Math.PI, 6)
  })

  it('吸附到 step 的整数倍', () => {
    expect(snapAngle(0.3, Math.PI / 2)).toBeCloseTo(0, 6)
    expect(snapAngle(0.8, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 6)
    expect(snapAngle(-0.8, Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 6)
    expect(snapAngle(0.1, (4 * Math.PI) / 180)).toBeCloseTo((4 * Math.PI) / 180, 6)
    expect(snapAngle(1.2, 0)).toBeCloseTo(1.2, 6)
  })
})
