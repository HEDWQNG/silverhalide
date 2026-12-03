import { describe, expect, it } from 'vitest'
import {
  CAMERA_MODELS,
  CAMERA_STYLE_DEFAULTS,
  FUJIFILM_XE5,
  NIKON_ZF,
  RICOH_GR3,
  cameraParamSegments,
} from './cameras'
import {
  CAMERA_BLUR_FULL,
  CAMERA_BOX_ALONG,
  CAMERA_BOX_CROSS,
  CAMERA_CAP_RATIO,
  CAMERA_GAP_FIRST,
  CAMERA_GAP_LINE,
  CAMERA_SCREEN_INSET,
  cameraLayout,
  cameraOutputSize,
  cappedScale,
  cropRatio,
  cropRatioLabel,
  orientTemplate,
  outputSize,
  withCameraSettings,
  type CameraTextLine,
} from './geometry'
import { CAMERA_FRAME, COLOR_WALK, FILM_135, FILM_135_NORMAL, SQUARE_LINE } from './presets'
import type { CameraSettings, FilmTemplate, Orientation, Rect } from './types'

/** 相机相框模板（指定朝向 + 设置覆盖；缺省 = 模板默认设置） */
function cameraTemplate(orientation: Orientation, patch: Partial<CameraSettings> = {}): FilmTemplate {
  return withCameraSettings(orientTemplate(CAMERA_FRAME, orientation), { ...CAMERA_FRAME.camera!, ...patch })
}

/** ex5 同款文案：相机名与拍摄参数都有内容（机型与样式取默认：X-E5 / 模糊 46） */
const EX5_TEXT: Partial<CameraSettings> = {
  name: 'FUJIFILM X-E5',
  focal: '56 mm',
  aperture: 'f/2.2',
  shutter: '1/900 s',
  iso: 'ISO 320',
}

const right = (r: Rect) => r.x + r.width
const bottom = (r: Rect) => r.y + r.height
const centerX = (r: Rect) => r.x + r.width / 2
const centerY = (r: Rect) => r.y + r.height / 2
/** 文字行的字顶（大写字高 = CAMERA_CAP_RATIO × 字号，基线之上） */
const capTop = (line: CameraTextLine) => line.baseline - CAMERA_CAP_RATIO * line.size
/** 矩形四边内缩 inset */
const insetRect = (r: Rect, inset: number): Rect => ({
  x: r.x + inset,
  y: r.y + inset,
  width: r.width - 2 * inset,
  height: r.height - 2 * inset,
})

/** 断言 inner 完全落在 outer 内（允许浮点误差）；tag 用于多组循环失败时定位 */
function expectInside(inner: Rect, outer: Rect, tag = ''): void {
  expect(inner.x, tag).toBeGreaterThanOrEqual(outer.x - 1e-6)
  expect(inner.y, tag).toBeGreaterThanOrEqual(outer.y - 1e-6)
  expect(right(inner), tag).toBeLessThanOrEqual(right(outer) + 1e-6)
  expect(bottom(inner), tag).toBeLessThanOrEqual(bottom(outer) + 1e-6)
}

describe('cameraOutputSize 整图尺寸（showOriginal × orientation）', () => {
  it('保留原图：portrait 左右并排（宽 ×2），landscape 上下堆叠（高 ×2）', () => {
    expect(cameraOutputSize(true, 'portrait', 4160, 5547)).toEqual({ w: 8320, h: 5547 })
    expect(cameraOutputSize(true, 'landscape', 4160, 5547)).toEqual({ w: 4160, h: 11094 })
  })

  it('关闭原图：两种朝向都只输出一块，尺寸不变', () => {
    expect(cameraOutputSize(false, 'portrait', 4160, 5547)).toEqual({ w: 4160, h: 5547 })
    expect(cameraOutputSize(false, 'landscape', 4160, 5547)).toEqual({ w: 4160, h: 5547 })
  })
})

describe('outputSize 相机分支', () => {
  it('区块 = round(裁剪区 × scale)，保留原图时沿分栏轴并排放两块', () => {
    // landscape（模板默认朝向）：上原图下相机 → 高翻倍
    expect(outputSize(CAMERA_FRAME, 4000, 1, 3000)).toEqual({ w: 4000, h: 6000 })
    expect(outputSize(CAMERA_FRAME, 4000, 0.5, 3000)).toEqual({ w: 2000, h: 3000 })
    // portrait：左原图右相机 → 宽翻倍
    const portrait = orientTemplate(CAMERA_FRAME, 'portrait')
    expect(outputSize(portrait, 3000, 1, 4000)).toEqual({ w: 6000, h: 4000 })
    expect(outputSize(portrait, 3000, 0.5, 4000)).toEqual({ w: 3000, h: 2000 })
  })

  it('scale 0.5：区块减半（各自取整）、整图随之减半', () => {
    // 5547 × 0.5 = 2773.5 → round 2774
    expect(outputSize(CAMERA_FRAME, 4160, 0.5, 5547)).toEqual({ w: 2080, h: 5548 })
    expect(outputSize(orientTemplate(CAMERA_FRAME, 'portrait'), 4160, 0.5, 5547)).toEqual({ w: 4160, h: 2774 })
  })

  it('取整发生在区块上：先 round 区块再 ×2（不是先算整图再取整）', () => {
    // 3333.4 × 0.5 = 1666.7 → 1667；2000.6 × 0.5 = 1000.3 → 1000 → 高 2000（整图取整会是 2001）
    expect(outputSize(CAMERA_FRAME, 3333.4, 0.5, 2000.6)).toEqual({ w: 1667, h: 2000 })
  })

  it('缺 cropH 回退 cropW（正方形裁剪兼容旧调用）', () => {
    expect(outputSize(CAMERA_FRAME, 1000, 1)).toEqual({ w: 1000, h: 2000 })
    expect(outputSize(orientTemplate(CAMERA_FRAME, 'portrait'), 1000, 0.5)).toEqual({ w: 1000, h: 500 })
  })

  it('关闭原图区块：只输出一块', () => {
    expect(outputSize(cameraTemplate('landscape', { showOriginal: false }), 4000, 1, 3000)).toEqual({ w: 4000, h: 3000 })
  })

  it('极小输出保底 1px', () => {
    expect(outputSize(CAMERA_FRAME, 0.4, 0.5, 0.4)).toEqual({ w: 1, h: 2 })
    expect(outputSize(cameraTemplate('portrait', { showOriginal: false }), 0.4, 0.5, 0.4)).toEqual({ w: 1, h: 1 })
  })

  it('与现有模板互不干扰（胶片 / 方形分支结果不变）', () => {
    expect(outputSize(FILM_135_NORMAL, 3600, 1)).toEqual({ w: 3800, h: 2600 })
    expect(outputSize(FILM_135, 2000, 0.9)).toEqual({ w: 1800, h: Math.round(1800 / (36.75 / 35)) })
    expect(outputSize(SQUARE_LINE, 3600, 1, 2400)).toEqual({ w: 3818, h: 3818 })
    expect(outputSize(COLOR_WALK, 1000, 1)).toEqual({ w: 1000, h: 1400 })
  })
})

describe('cappedScale 相机分支（预览长边封顶）', () => {
  // 裁剪区（宽×高）：横竖、超 4096 的大图、非整数缩放、贴近「跨栏边 = 2 × 区块长」分支阈值
  const CROPS: [number, number][] = [
    [4000, 3000],
    [3000, 4000],
    [6000, 4000],
    [4000, 6000],
    [1920, 1080],
    [8000, 6000],
    [3333, 2000],
    [2000, 3999],
    [2000, 4001],
    [5547, 4160],
  ]
  const EDGES = [1200, 4096]
  const ORIENTATIONS: Orientation[] = ['portrait', 'landscape']

  /** 不缩放（scale=1）时的整图长边：超过 maxEdge 才需要封顶、才应贴边 */
  const unscaledLongEdge = (t: FilmTemplate, cropW: number, cropH: number) => {
    const { w, h } = outputSize(t, cropW, 1, cropH)
    return Math.max(w, h)
  }

  it('封顶后整图长边 ≤ maxEdge，且贴边（≥ maxEdge − 3）：裁剪尺寸 × 显隐原图 × 朝向 × 上限', () => {
    for (const showOriginal of [true, false]) {
      for (const orientation of ORIENTATIONS) {
        const t = cameraTemplate(orientation, { showOriginal })
        for (const [cropW, cropH] of CROPS) {
          for (const maxEdge of EDGES) {
            const tag = `${showOriginal}/${orientation}/${cropW}x${cropH}/${maxEdge}`
            const scale = cappedScale(t, cropW, maxEdge, cropH)
            expect(scale, tag).toBeLessThanOrEqual(1)
            const { w, h } = outputSize(t, cropW, scale, cropH)
            const long = Math.max(w, h)
            expect(long, tag).toBeLessThanOrEqual(maxEdge)
            if (unscaledLongEdge(t, cropW, cropH) > maxEdge) {
              expect(long, tag).toBeGreaterThanOrEqual(maxEdge - 3)
            }
          }
        }
      }
    }
  })

  it('分支阈值两侧都贴边：跨栏边 3999（按区块长封顶）与 4001（按跨栏边封顶）', () => {
    const t = cameraTemplate('portrait')
    for (const cropH of [3999, 4001]) {
      const scale = cappedScale(t, 2000, 1200, cropH)
      const { w, h } = outputSize(t, 2000, scale, cropH)
      expect(Math.max(w, h), String(cropH)).toBe(1200)
    }
  })

  it('小图不放大：scale 恒 1', () => {
    for (const showOriginal of [true, false]) {
      for (const orientation of ORIENTATIONS) {
        const t = cameraTemplate(orientation, { showOriginal })
        for (const maxEdge of EDGES) {
          expect(cappedScale(t, 600, maxEdge, 400), `${showOriginal}/${orientation}`).toBe(1)
          expect(cappedScale(t, 400, maxEdge, 600), `${showOriginal}/${orientation}`).toBe(1)
        }
      }
    }
  })

  it('跨栏边更长的全景图（4:1）走跨栏封顶也不超限', () => {
    // landscape 横向全景：宽（跨栏边）> 2 × 高 → 直接按宽封顶，高度只有上限的一半
    const pano = cameraTemplate('landscape')
    const s = cappedScale(pano, 4000, 1200, 1000)
    expect(s).toBeCloseTo(1200 / 4000, 6)
    expect(outputSize(pano, 4000, s, 1000)).toEqual({ w: 1200, h: 600 })
    // portrait 竖向长图（1:4）：高（跨栏边）> 2 × 宽
    const tall = cameraTemplate('portrait')
    const s2 = cappedScale(tall, 1000, 1200, 4000)
    expect(s2).toBeCloseTo(1200 / 4000, 6)
    expect(outputSize(tall, 1000, s2, 4000)).toEqual({ w: 600, h: 1200 })
    // 关闭原图区块：跨栏边 ≥ 区块长即走跨栏封顶
    const only = cameraTemplate('landscape', { showOriginal: false })
    expect(cappedScale(only, 4000, 1200, 1000)).toBeCloseTo(0.3, 6)
  })

  it('极小上限 floor 到 0 仍安全（outputSize 保底 1px）', () => {
    const t = cameraTemplate('portrait')
    expect(cappedScale(t, 3600, 1, 2400)).toBe(0)
    expect(outputSize(t, 3600, 0, 2400)).toEqual({ w: 2, h: 1 })
  })
})

describe('cropRatio / cropRatioLabel 相机分支（与方形模板同款）', () => {
  const portrait = orientTemplate(CAMERA_FRAME, 'portrait')

  it('横向取源图比例 max（≥1），纵向取 min（≤1）', () => {
    expect(cropRatio(CAMERA_FRAME, 4000, 3000)).toBeCloseTo(4 / 3, 6)
    expect(cropRatio(portrait, 4000, 3000)).toBeCloseTo(3 / 4, 6)
    expect(cropRatio(CAMERA_FRAME, 1920, 1080)).toBeCloseTo(16 / 9, 6)
    expect(cropRatio(portrait, 1920, 1080)).toBeCloseTo(9 / 16, 6)
    // 源图本身是竖图时，横向仍取长边比
    expect(cropRatio(CAMERA_FRAME, 3000, 4000)).toBeCloseTo(4 / 3, 6)
    expect(cropRatio(portrait, 3000, 4000)).toBeCloseTo(3 / 4, 6)
  })

  it('正方形源图恒 1；缺尺寸回退 1', () => {
    expect(cropRatio(CAMERA_FRAME, 1000, 1000)).toBe(1)
    expect(cropRatio(portrait, 1000, 1000)).toBe(1)
    expect(cropRatio(CAMERA_FRAME)).toBe(1)
    expect(cropRatio(portrait, 0, 500)).toBe(1)
  })

  it('比例标签按源图长短边约分：横向长:短、纵向短:长', () => {
    expect(cropRatioLabel(CAMERA_FRAME, 640, 480)).toBe('4:3')
    expect(cropRatioLabel(CAMERA_FRAME, 3000, 4000)).toBe('4:3')
    expect(cropRatioLabel(CAMERA_FRAME, 6000, 4000)).toBe('3:2')
    expect(cropRatioLabel(portrait, 4000, 3000)).toBe('3:4')
    expect(cropRatioLabel(portrait, 1920, 1080)).toBe('9:16')
    expect(cropRatioLabel(CAMERA_FRAME, 1000, 1000)).toBe('1:1')
    expect(cropRatioLabel(CAMERA_FRAME)).toBe('1:1')
  })

  it('与方形模板逐值一致（同源图尺寸、同朝向）', () => {
    const sizes: [number, number][] = [
      [4000, 3000],
      [3000, 4000],
      [1920, 1080],
      [1080, 1920],
      [1000, 1000],
      [8320, 5547],
    ]
    for (const orientation of ['landscape', 'portrait'] as const) {
      const cam = orientTemplate(CAMERA_FRAME, orientation)
      const sq = orientTemplate(SQUARE_LINE, orientation)
      for (const [w, h] of sizes) {
        expect(cropRatio(cam, w, h), `${orientation}/${w}x${h}`).toBe(cropRatio(sq, w, h))
        expect(cropRatioLabel(cam, w, h), `${orientation}/${w}x${h}`).toBe(cropRatioLabel(sq, w, h))
      }
      expect(cropRatio(cam)).toBe(cropRatio(sq))
      expect(cropRatioLabel(cam)).toBe(cropRatioLabel(sq))
    }
  })

  it('orientTemplate 旋转相机模板：frame 交换宽高、camera 规格原样带走', () => {
    expect(portrait.orientation).toBe('portrait')
    expect(portrait.frame).toEqual({ w: 2, h: 3 })
    expect(portrait.camera).toEqual(CAMERA_FRAME.camera)
    expect(CAMERA_FRAME.orientation).toBe('landscape')
  })
})

describe('withCameraSettings 每图设置物化', () => {
  it('相机模板：camera 规格被覆盖，模板其余字段不变，不污染原模板', () => {
    const settings: CameraSettings = { ...CAMERA_FRAME.camera!, blur: 80, showOriginal: false, name: '我的相机' }
    const t = withCameraSettings(CAMERA_FRAME, settings)
    expect(t).not.toBe(CAMERA_FRAME)
    expect(t.camera).toEqual(settings)
    expect(t.camera).not.toBe(CAMERA_FRAME.camera)
    expect(t.id).toBe(CAMERA_FRAME.id)
    expect(t.name).toBe(CAMERA_FRAME.name)
    expect(t.frame).toEqual(CAMERA_FRAME.frame)
    expect(t.holeFill).toBe(CAMERA_FRAME.holeFill)
    expect(t.orientation).toBe(CAMERA_FRAME.orientation)
    expect(t.square).toBeUndefined()
    expect(t.perf).toBeUndefined()
    expect(t.poster).toBeUndefined()
    expect(CAMERA_FRAME.camera?.blur).toBe(CAMERA_STYLE_DEFAULTS.blur)
    expect(CAMERA_FRAME.camera?.showOriginal).toBe(true)
    expect(CAMERA_FRAME.camera?.name).toBe('')
  })

  it('缺省设置恒等返回（稳定引用）', () => {
    expect(withCameraSettings(CAMERA_FRAME)).toBe(CAMERA_FRAME)
    expect(withCameraSettings(CAMERA_FRAME, undefined)).toBe(CAMERA_FRAME)
  })

  it('非相机模板恒等返回（胶片 / 方形 / 海报）', () => {
    const settings = CAMERA_FRAME.camera!
    for (const t of [FILM_135, FILM_135_NORMAL, SQUARE_LINE, COLOR_WALK]) {
      expect(withCameraSettings(t, settings)).toBe(t)
      expect(t.camera).toBeUndefined()
    }
  })

  it('朝向旋转后再物化：camera 覆盖值随朝向一起带过去', () => {
    const t = withCameraSettings(orientTemplate(CAMERA_FRAME, 'portrait'), { ...CAMERA_FRAME.camera!, blur: 10 })
    expect(t.orientation).toBe('portrait')
    expect(t.camera?.blur).toBe(10)
    expect(t.camera?.cameraId).toBe(CAMERA_FRAME.camera!.cameraId)
  })
})

describe('cameraLayout 对照 ex5（竖图区块 4160×5547，成图 8320×5547，X-E5 默认样式）', () => {
  const W = 8320
  const H = 5547
  const u = 4160 // 区块短边（版式常量的单位）
  const layout = cameraLayout(cameraTemplate('portrait', EX5_TEXT), W, H, u / H)
  const camBottom = bottom(layout.camera)

  it('左原图右相机，各占一半；竖向分栏素材旋转 90°', () => {
    expect(layout.original).toEqual({ x: 0, y: 0, width: u, height: H })
    expect(layout.panel).toEqual({ x: u, y: 0, width: u, height: H })
    expect(layout.rotated).toBe(true)
  })

  it('相机素材中心 = 区块中心 (6240, 2773.5)', () => {
    expect(centerX(layout.camera)).toBeCloseTo(6240, 6)
    expect(centerY(layout.camera)).toBeCloseTo(2773.5, 6)
  })

  it('相机盒：长轴（高）= 0.66u、跨栏（宽）≈ 0.3603u（素材 2048×1118 按长轴 contain）', () => {
    expect(layout.camera.height).toBeCloseTo(0.66 * u, 6)
    expect(layout.camera.height / u).toBeCloseTo(CAMERA_BOX_ALONG, 6)
    expect(layout.camera.width / u).toBeCloseTo(0.3603, 4)
    expect(layout.camera.width).toBeCloseTo((1118 * 0.66 * u) / 2048, 6)
  })

  it('相机中心与 ex5 实测一致（居中），尺寸按用户要求比 ex5 参考更大', () => {
    // ex5 实测机身框 x 5530..6937、y 1526..3981（1408 × 2456），中心相对区块中心偏 (−6.5, −20) px
    const ex5 = { cx: (5530 + 6937) / 2, cy: (1526 + 3981) / 2, w: 6937 - 5530, h: 3981 - 1526 }
    expect(Math.abs(centerX(layout.camera) - ex5.cx) / u).toBeLessThan(0.004)
    expect(Math.abs(centerY(layout.camera) - ex5.cy) / H).toBeLessThan(0.004)
    // 参考图相机为 0.338u × 0.590u；本实现按需求放大到 0.362u × 0.660u
    expect(layout.camera.width).toBeGreaterThan(ex5.w * 1.05)
    expect(layout.camera.height).toBeGreaterThan(ex5.h * 1.1)
  })

  it('相机名行：字号 123、相机底边到字顶 0.039u ≈ 162px（ex5 实测 162）、居中 x=6240', () => {
    expect(layout.name).not.toBeNull()
    expect(layout.name!.size).toBe(123)
    expect(layout.name!.x).toBeCloseTo(6240, 6)
    expect(capTop(layout.name!) - camBottom).toBeCloseTo(CAMERA_GAP_FIRST * u, 6)
    expect(capTop(layout.name!) - camBottom).toBeCloseTo(162, 0)
  })

  it('参数行：字号 114、相机名基线到字顶的行距 0.019u ≈ 79px（ex5 实测 79）、居中 x=6240', () => {
    expect(layout.params).not.toBeNull()
    expect(layout.params!.size).toBe(114)
    expect(layout.params!.x).toBeCloseTo(6240, 6)
    expect(capTop(layout.params!) - layout.name!.baseline).toBeCloseTo(CAMERA_GAP_LINE * u, 6)
    expect(capTop(layout.params!) - layout.name!.baseline).toBeCloseTo(79, 0)
  })

  it('大写字高与 ex5 实测一致：123 × 0.72 ≈ 88 px、114 × 0.72 ≈ 82 px', () => {
    expect(Math.abs(CAMERA_CAP_RATIO * layout.name!.size - 88)).toBeLessThan(1)
    expect(Math.abs(CAMERA_CAP_RATIO * layout.params!.size - 82)).toBeLessThan(1)
  })

  it('两行自相机底边向下顺排，全部落在区块内', () => {
    expect(camBottom).toBeLessThan(capTop(layout.name!))
    expect(layout.name!.baseline).toBeLessThan(capTop(layout.params!))
    expect(bottom(layout.panel)).toBeGreaterThan(layout.params!.baseline)
  })

  it('默认模糊：线性拖影（type linear / axis x），长度 = 50% × 0.6 × 区块宽 = 1248', () => {
    expect(layout.blur.type).toBe('linear')
    expect(layout.blur.axis).toBe('x')
    expect(layout.blur.length).toBeCloseTo(0.5 * CAMERA_BLUR_FULL * u, 6)
    expect(layout.blur.length).toBeCloseTo(1248, 1)
  })

  it('模糊轴 = 区块排列方向：横向分栏竖直拖影（axis y），长度按区块高度而非宽度算', () => {
    // 区块 5000×3000（宽 ≠ 高：用错轴会得到 0.5 × 0.6 × 5000 = 1500）
    const wide = cameraLayout(cameraTemplate('landscape', EX5_TEXT), 5000, 6000, 5 / 3)
    expect(wide.panel).toEqual({ x: 0, y: 3000, width: 5000, height: 3000 })
    expect(wide.blur.axis).toBe('y')
    expect(wide.blur.length).toBeCloseTo(0.5 * CAMERA_BLUR_FULL * 3000, 6)
    // 竖向分栏水平拖影，长度按区块宽度算
    const tall = cameraLayout(cameraTemplate('portrait', EX5_TEXT), 6000, 5000, 0.6)
    expect(tall.panel).toEqual({ x: 3000, y: 0, width: 3000, height: 5000 })
    expect(tall.blur.axis).toBe('x')
    expect(tall.blur.length).toBeCloseTo(0.5 * CAMERA_BLUR_FULL * 3000, 6)
  })

  it('模糊强度越界被钳制：150 → 100%（0.6 × 区块宽）、-5 → 0、NaN → 0', () => {
    const cases: [number, number][] = [
      [150, CAMERA_BLUR_FULL * u],
      [-5, 0],
      [Number.NaN, 0],
    ]
    for (const [blur, expected] of cases) {
      const l = cameraLayout(cameraTemplate('portrait', { ...EX5_TEXT, blur }), W, H, u / H)
      expect(l.blur.axis).toBe('x')
      expect(l.blur.length, String(blur)).toBeCloseTo(expected, 6)
    }
  })

  it('缩放一致性：整图缩到 50% 时相机盒与拖影精确减半，字号按比例取整', () => {
    const half = cameraLayout(cameraTemplate('portrait', EX5_TEXT), W / 2, H / 2, u / H)
    expect(half.camera.width).toBeCloseTo(layout.camera.width / 2, 6)
    expect(half.camera.height).toBeCloseTo(layout.camera.height / 2, 6)
    expect(half.blur.length).toBeCloseTo(layout.blur.length / 2, 6)
    // 0.0295 × 2080 = 61.36 → 61（字号按 u 取整，非线性缩放）
    expect(half.name!.size).toBe(61)
    expect(capTop(half.name!) - bottom(half.camera)).toBeCloseTo(CAMERA_GAP_FIRST * (u / 2), 6)
  })
})

describe('cameraLayout 屏幕洞映射（照片绘于素材下层经透明洞露出）', () => {
  const W = 8320
  const H = 5547
  const u = 4160
  const s = FUJIFILM_XE5.screen
  const portrait = cameraLayout(cameraTemplate('portrait', EX5_TEXT), W, H, u / H)
  // 横向分栏：区块 5547×4160（上原图下相机），裁剪比例 4:3
  const landscape = cameraLayout(cameraTemplate('landscape', EX5_TEXT), H, W, H / u)

  /** 竖向分栏：素材逆时针旋转 90°，像素点 (ax, ay) ↦ (ay, 素材宽 − ax)，洞 (x, y, w, h) ↦ (y, 1−x−w, h, w) */
  const rotatedHole = (cam: Rect): Rect => ({
    x: cam.x + s.y * cam.width,
    y: cam.y + (1 - s.x - s.w) * cam.height,
    width: s.h * cam.width,
    height: s.w * cam.height,
  })
  /** 横向分栏：洞直接按素材比例换算 */
  const directHole = (cam: Rect): Rect => ({
    x: cam.x + s.x * cam.width,
    y: cam.y + s.y * cam.height,
    width: s.w * cam.width,
    height: s.h * cam.height,
  })

  /** 断言 screen 是 hole 向四周等量垫边（1px..洞短边 5%）：由此锁定洞的位置与尺寸符合映射 */
  function expectScreenFromHole(screen: Rect, hole: Rect): void {
    const bx = (screen.width - hole.width) / 2
    const by = (screen.height - hole.height) / 2
    expect(bx).toBeCloseTo(by, 6)
    expect(bx).toBeGreaterThanOrEqual(1)
    expect(bx).toBeLessThanOrEqual(0.05 * Math.min(hole.width, hole.height))
    expect(screen.x + bx).toBeCloseTo(hole.x, 6)
    expect(screen.y + by).toBeCloseTo(hole.y, 6)
  }

  it('竖向分栏：rotated=true，洞按素材逆时针旋转 90° 映射（x 来自 screen.y、y 来自 1−x−w、宽高互换）', () => {
    expect(portrait.rotated).toBe(true)
    expectScreenFromHole(portrait.screen, rotatedHole(portrait.camera))
  })

  it('横向分栏：rotated=false，洞直接按素材比例换算', () => {
    expect(landscape.rotated).toBe(false)
    expectScreenFromHole(landscape.screen, directHole(landscape.camera))
  })

  it('照片 contain 居中于内缩后的洞：宽高比 = 裁剪比例、整张可见、落在洞内', () => {
    const cases = [
      { layout: portrait, hole: rotatedHole(portrait.camera), aspect: u / H },
      { layout: landscape, hole: directHole(landscape.camera), aspect: H / u },
    ]
    for (const { layout, hole, aspect } of cases) {
      const photo = layout.photo
      // ex5 实测屏幕照片 913×1218 = 0.75，即按高度 contain 显示整张原图
      expect(photo.width / photo.height).toBeCloseTo(aspect, 6)
      expectInside(photo, hole)
      // 内缩 5.5% × 洞短边；contain 至少贴住内缩盒的一条轴，另一轴留更多黑边
      const box = insetRect(hole, CAMERA_SCREEN_INSET * Math.min(hole.width, hole.height))
      expectInside(photo, box)
      expect(Math.abs(photo.width - box.width) < 1e-6 || Math.abs(photo.height - box.height) < 1e-6).toBe(true)
      expect(centerX(photo)).toBeCloseTo(centerX(hole), 6)
      expect(centerY(photo)).toBeCloseTo(centerY(hole), 6)
    }
  })

  it('screen 向洞外垫边：严格大于照片所在的盒子，且仍留在相机素材范围内', () => {
    const cases = [
      { layout: portrait, hole: rotatedHole(portrait.camera) },
      { layout: landscape, hole: directHole(landscape.camera) },
    ]
    for (const { layout, hole } of cases) {
      const box = insetRect(hole, CAMERA_SCREEN_INSET * Math.min(hole.width, hole.height))
      expect(layout.screen.x).toBeLessThan(box.x)
      expect(layout.screen.y).toBeLessThan(box.y)
      expect(right(layout.screen)).toBeGreaterThan(right(box))
      expect(bottom(layout.screen)).toBeGreaterThan(bottom(box))
      // 垫边藏在不透明边框下，不能跑到素材外
      expectInside(layout.screen, layout.camera)
      expectInside(layout.photo, layout.screen)
    }
  })
})

describe('cameraLayout 屏幕覆盖（overlay：Z f 的不透明液晶屏）', () => {
  // 竖向分栏：Z f 的屏幕是不透光液晶屏，照片画在素材之上盖住屏幕区；屏幕矩形不外扩
  const zf = (orientation: 'portrait' | 'landscape', w: number, h: number, aspect: number) =>
    cameraLayout(cameraTemplate(orientation, { ...EX5_TEXT, cameraId: NIKON_ZF.id }), w, h, aspect)
  const portrait = zf('portrait', 8320, 5547, 4160 / 5547)

  it('screenMode 来自机型：Z f / GR III 为 overlay（照片盖在素材上），X-E5 为 hole', () => {
    expect(portrait.screenMode).toBe('overlay')
    expect(cameraLayout(cameraTemplate('portrait', EX5_TEXT), 8320, 5547, 4160 / 5547).screenMode).toBe('hole')
    expect(
      cameraLayout(cameraTemplate('portrait', { ...EX5_TEXT, cameraId: RICOH_GR3.id }), 8320, 5547, 4160 / 5547)
        .screenMode,
    ).toBe('overlay')
  })

  it('overlay 的屏幕矩形严格等于拍摄屏本身：落在素材内、宽高比 3:2、不含外扩垫边', () => {
    const cam = portrait.camera
    // 竖向分栏时素材逆时针转 90°：素材横向的 288×192 屏幕在画布上变成 192×288（宽高互换）
    const pxW = NIKON_ZF.screen.h * NIKON_ZF.height
    const pxH = NIKON_ZF.screen.w * NIKON_ZF.width
    expect(pxW).toBeCloseTo(192, 6)
    expect(pxH).toBeCloseTo(288, 6)
    expect(portrait.screen.width / portrait.screen.height).toBeCloseTo(pxW / pxH, 6)
    expectInside(portrait.screen, cam)
    // 不外扩：屏幕矩形四边都落在素材内部（hole 模式的黑底垫边会略微超出屏幕区）
    expect(portrait.screen.x).toBeGreaterThan(cam.x)
    expect(portrait.screen.y).toBeGreaterThan(cam.y)
    expect(right(portrait.screen)).toBeLessThan(right(cam))
    expect(bottom(portrait.screen)).toBeLessThan(bottom(cam))
    // 屏幕在画布上是 2:3 的竖矩形，而裁剪区是 3:4（更方）：整张照片 contain 后上下留黑，照片宽度撑满屏幕
    expectInside(portrait.photo, portrait.screen)
    expect(portrait.photo.width).toBeCloseTo(portrait.screen.width, 6)
    expect(portrait.photo.height).toBeLessThan(portrait.screen.height)
  })

  it('横向分栏同样按屏幕矩形覆盖，照片落在屏幕内', () => {
    const l = zf('landscape', 5547, 8320, 5547 / 4160)
    expect(l.screenMode).toBe('overlay')
    expectInside(l.screen, l.camera)
    expectInside(l.photo, l.screen)
  })
})

describe('cameraLayout 区块排布', () => {
  it('横向分栏：上原图下相机，竖直拖影，素材不旋转', () => {
    const l = cameraLayout(cameraTemplate('landscape', EX5_TEXT), 5547, 8320, 5547 / 4160)
    expect(l.original).toEqual({ x: 0, y: 0, width: 5547, height: 4160 })
    expect(l.panel).toEqual({ x: 0, y: 4160, width: 5547, height: 4160 })
    expect(l.rotated).toBe(false)
    expect(l.blur.axis).toBe('y')
  })

  it('关闭原图区块：original 为 null，相机区块占满画布，相机仍居中', () => {
    const p = cameraLayout(cameraTemplate('portrait', { ...EX5_TEXT, showOriginal: false }), 4160, 5547, 0.75)
    expect(p.original).toBeNull()
    expect(p.panel).toEqual({ x: 0, y: 0, width: 4160, height: 5547 })
    expect(centerX(p.camera)).toBeCloseTo(2080, 6)
    expect(centerY(p.camera)).toBeCloseTo(5547 / 2, 6)

    const l = cameraLayout(cameraTemplate('landscape', { ...EX5_TEXT, showOriginal: false }), 5547, 4160, 4 / 3)
    expect(l.original).toBeNull()
    expect(l.panel).toEqual({ x: 0, y: 0, width: 5547, height: 4160 })
    expect(centerX(l.camera)).toBeCloseTo(5547 / 2, 6)
    expect(centerY(l.camera)).toBeCloseTo(2080, 6)
  })

  it('原图区块与相机区块互不重叠、合起来恰好铺满画布', () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const l = cameraLayout(cameraTemplate(orientation, EX5_TEXT), 8320, 5547, 1.5)
      expect(l.original).not.toBeNull()
      const o = l.original!
      const p = l.panel
      if (orientation === 'portrait') {
        expect(o.x).toBe(0)
        expect(o.width).toBeCloseTo(p.x, 6)
        expect(o.y).toBe(p.y)
        expect(o.height).toBeCloseTo(p.height, 6)
      } else {
        expect(o.y).toBe(0)
        expect(o.height).toBeCloseTo(p.y, 6)
        expect(o.x).toBe(p.x)
        expect(o.width).toBeCloseTo(p.width, 6)
      }
      expectInside(o, { x: 0, y: 0, width: 8320, height: 5547 })
      expectInside(p, { x: 0, y: 0, width: 8320, height: 5547 })
    }
  })
})

describe('cameraLayout 文字流（自相机底边向下顺排，隐藏或无内容的行跳过）', () => {
  const W = 8320
  const H = 5547
  const u = 4160
  const layoutOf = (patch: Partial<CameraSettings>) =>
    cameraLayout(cameraTemplate('portrait', { ...EX5_TEXT, ...patch }), W, H, u / H)

  it('两行都显示：相机名在前（首行间距 0.039u）、参数在后（行距 0.019u）', () => {
    const l = layoutOf({})
    expect(l.name).not.toBeNull()
    expect(l.params).not.toBeNull()
    expect(capTop(l.name!) - bottom(l.camera)).toBeCloseTo(CAMERA_GAP_FIRST * u, 6)
    expect(capTop(l.params!) - l.name!.baseline).toBeCloseTo(CAMERA_GAP_LINE * u, 6)
  })

  it('隐藏相机名：name 为 null，参数行上移改用首行间距', () => {
    const l = layoutOf({ showName: false })
    expect(l.name).toBeNull()
    expect(l.params).not.toBeNull()
    expect(capTop(l.params!) - bottom(l.camera)).toBeCloseTo(CAMERA_GAP_FIRST * u, 6)
  })

  it('隐藏参数行：四项全关时 params 为 null，相机名位置不受影响', () => {
    const l = layoutOf({ showFocal: false, showAperture: false, showShutter: false, showIso: false })
    expect(l.params).toBeNull()
    expect(l.name!.size).toBe(123)
    expect(capTop(l.name!) - bottom(l.camera)).toBeCloseTo(CAMERA_GAP_FIRST * u, 6)
  })

  it('四项参数各自独立显隐：只关光圈时其余三项照常成行', () => {
    const l = layoutOf({ showAperture: false })
    expect(l.params).not.toBeNull()
    expect(cameraParamSegments({ ...CAMERA_FRAME.camera!, ...EX5_TEXT, showAperture: false })).toEqual([
      '56 mm',
      '1/900 s',
      'ISO 320',
    ])
  })

  it('参数四项全空：params 为 null（相机名照常）', () => {
    const l = layoutOf({ focal: '', aperture: '', shutter: '', iso: '' })
    expect(l.params).toBeNull()
    expect(l.name).not.toBeNull()
  })

  it('参数只有空白也算全空', () => {
    expect(layoutOf({ focal: '  ', aperture: '\t', shutter: ' ', iso: '' }).params).toBeNull()
  })

  it('相机名只有空白：name 为 null，参数行改用首行间距', () => {
    const l = layoutOf({ name: '   ' })
    expect(l.name).toBeNull()
    expect(l.params).not.toBeNull()
    expect(capTop(l.params!) - bottom(l.camera)).toBeCloseTo(CAMERA_GAP_FIRST * u, 6)
  })

  it('两行都没有：两个 null', () => {
    const l = layoutOf({ showName: false, focal: '', aperture: '', shutter: '', iso: '' })
    expect(l.name).toBeNull()
    expect(l.params).toBeNull()
    const both = layoutOf({ showName: false, showFocal: false, showAperture: false, showShutter: false, showIso: false })
    expect(both.name).toBeNull()
    expect(both.params).toBeNull()
  })

  it('模板默认设置文案为空：两行都不显示', () => {
    const l = cameraLayout(orientTemplate(CAMERA_FRAME, 'landscape'), 5547, 8320, 4 / 3)
    expect(l.name).toBeNull()
    expect(l.params).toBeNull()
  })
})

describe('cameraLayout 三台机型 × 两种分栏', () => {
  // 竖向：成图 8320×5547（区块 4160×5547，裁剪 3:4）；横向：成图 5547×8320（区块 5547×4160，裁剪 4:3）
  const CANVAS: Record<Orientation, { w: number; h: number; aspect: number }> = {
    portrait: { w: 8320, h: 5547, aspect: 4160 / 5547 },
    landscape: { w: 5547, h: 8320, aspect: 5547 / 4160 },
  }
  const layoutOf = (modelId: string, orientation: Orientation) => {
    const { w, h, aspect } = CANVAS[orientation]
    return cameraLayout(cameraTemplate(orientation, { ...EX5_TEXT, cameraId: modelId }), w, h, aspect)
  }

  it('都不抛错，rotated 标记与朝向一致', () => {
    for (const model of CAMERA_MODELS) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        const l = layoutOf(model.id, orientation)
        expect(l.rotated, `${model.id}/${orientation}`).toBe(orientation === 'portrait')
        expect(l.name?.size, `${model.id}/${orientation}`).toBe(123)
        expect(l.params?.size, `${model.id}/${orientation}`).toBe(114)
      }
    }
  })

  it('相机盒不超过「长轴 0.59u × 跨栏 0.34u」（长轴 = 区块长边），居中于区块', () => {
    for (const model of CAMERA_MODELS) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        const l = layoutOf(model.id, orientation)
        const tag = `${model.id}/${orientation}`
        const u = Math.min(l.panel.width, l.panel.height)
        // 竖向分栏区块竖长（长轴 = 高）、横向分栏区块横长（长轴 = 宽）
        const along = orientation === 'portrait' ? l.camera.height : l.camera.width
        const cross = orientation === 'portrait' ? l.camera.width : l.camera.height
        expect(along / u, tag).toBeLessThanOrEqual(CAMERA_BOX_ALONG + 1e-9)
        expect(cross / u, tag).toBeLessThanOrEqual(CAMERA_BOX_CROSS + 1e-9)
        expect(along, tag).toBeGreaterThan(0)
        expectInside(l.camera, l.panel, tag)
        expect(centerX(l.camera), tag).toBeCloseTo(centerX(l.panel), 6)
        expect(centerY(l.camera), tag).toBeCloseTo(centerY(l.panel), 6)
      }
    }
  })

  it('竖向分栏按 ex5 标定：相机素材 contain 到盒子后必有一边贴限', () => {
    for (const model of CAMERA_MODELS) {
      const l = layoutOf(model.id, 'portrait')
      const u = Math.min(l.panel.width, l.panel.height)
      const tag = model.id
      expect(
        Math.abs(l.camera.height / u - CAMERA_BOX_ALONG) < 1e-9 || Math.abs(l.camera.width / u - CAMERA_BOX_CROSS) < 1e-9,
        tag,
      ).toBe(true)
    }
  })

  it('横向分栏与竖向构图旋转对称：素材长边沿区块长轴，占区块短边的比例与竖向一致', () => {
    // 回归：早期实现把「跨栏轴」误当成画布宽度，横向分栏下 X-E5 只有 0.34u × 0.19u，相机明显偏小
    const u = 4160
    const xe5 = layoutOf('fujifilm-xe5', 'landscape')
    expect(xe5.camera.width / u).toBeCloseTo(CAMERA_BOX_ALONG, 6)
    expect(xe5.camera.height / u).toBeCloseTo((CAMERA_BOX_ALONG * FUJIFILM_XE5.height) / FUJIFILM_XE5.width, 6)
    // Z f（裁边后 1.47）更方：高度贴跨栏上限；GR III（1.72）仍由长轴封顶
    expect(layoutOf('nikon-zf', 'landscape').camera.height / u).toBeCloseTo(CAMERA_BOX_CROSS, 6)
    expect(layoutOf('ricoh-gr3', 'landscape').camera.width / u).toBeCloseTo(CAMERA_BOX_ALONG, 6)
    for (const model of CAMERA_MODELS) {
      const sides = (orientation: Orientation) => {
        const c = layoutOf(model.id, orientation).camera
        return [Math.min(c.width, c.height) / u, Math.max(c.width, c.height) / u]
      }
      expect(sides('landscape'), model.id).toEqual(sides('portrait'))
    }
  })

  it('未知机型 id 抛中文错误', () => {
    const bad = cameraTemplate('portrait', { cameraId: 'nope' })
    expect(() => cameraLayout(bad, 8320, 5547, 0.75)).toThrow('未知相机机型')
  })

  it('非相机模板快速失败', () => {
    expect(() => cameraLayout(FILM_135, 8320, 5547, 1.5)).toThrow('非相机相框模板')
  })
})

describe('cameraLayout 几何自检（相机、屏幕、两行文字都落在区块内）', () => {
  /** 区块尺寸随裁剪比例变化（长边 3600），短边即 u */
  const panelFor = (aspect: number): { w: number; h: number } =>
    aspect >= 1 ? { w: 3600, h: Math.round(3600 / aspect) } : { w: Math.round(3600 * aspect), h: 3600 }
  // 1:1、9:16、3:1、3:4、16:9
  const ASPECTS = [1, 9 / 16, 3, 3 / 4, 16 / 9]

  it('比例 × 横竖 × 保留/关闭原图：区块铺满画布，相机 / 屏幕 / 照片 / 文字都在区块内', () => {
    for (const aspect of ASPECTS) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        for (const showOriginal of [true, false]) {
          const tag = `${aspect}/${orientation}/${showOriginal}`
          const p = panelFor(aspect)
          const w = orientation === 'portrait' && showOriginal ? p.w * 2 : p.w
          const h = orientation === 'landscape' && showOriginal ? p.h * 2 : p.h
          const l = cameraLayout(cameraTemplate(orientation, { ...EX5_TEXT, showOriginal }), w, h, aspect)

          // 相机区块贴到画布尽头；保留原图时原图区块占据另一半
          expect(l.panel.x, tag).toBeGreaterThanOrEqual(0)
          expect(l.panel.y, tag).toBeGreaterThanOrEqual(0)
          expect(right(l.panel), tag).toBeCloseTo(w, 6)
          expect(bottom(l.panel), tag).toBeCloseTo(h, 6)
          if (showOriginal) {
            const o = l.original!
            if (orientation === 'portrait') {
              expect(o, tag).toEqual({ x: 0, y: 0, width: w / 2, height: h })
              expect(l.panel.x, tag).toBeCloseTo(w / 2, 6)
            } else {
              expect(o, tag).toEqual({ x: 0, y: 0, width: w, height: h / 2 })
              expect(l.panel.y, tag).toBeCloseTo(h / 2, 6)
            }
          } else {
            expect(l.original, tag).toBeNull()
            expect(l.panel, tag).toEqual({ x: 0, y: 0, width: w, height: h })
          }

          // 层层包含：照片 ⊂ 屏幕 ⊂ 相机 ⊂ 区块
          expectInside(l.screen, l.camera, tag)
          expectInside(l.photo, l.screen, tag)
          expectInside(l.camera, l.panel, tag)
          expect(centerX(l.camera), tag).toBeCloseTo(centerX(l.panel), 6)
          expect(centerY(l.camera), tag).toBeCloseTo(centerY(l.panel), 6)

          // 两行文字：锚点在区块中线上，字顶与基线都在区块内
          for (const line of [l.name, l.params]) {
            if (!line) continue
            expect(line.x, tag).toBeCloseTo(centerX(l.panel), 6)
            expect(capTop(line), tag).toBeGreaterThanOrEqual(l.panel.y)
            expect(line.baseline, tag).toBeLessThanOrEqual(bottom(l.panel))
          }
        }
      }
    }
  })

  it('相机盒尺寸只取决于区块短边 u：同 u、不同长边的区块，相机盒 / 字号 / 拖影一致', () => {
    const tall = cameraLayout(cameraTemplate('portrait', EX5_TEXT), 4050, 3600, 9 / 16) // 区块 2025×3600
    const square = cameraLayout(cameraTemplate('portrait', EX5_TEXT), 4050, 2025, 1) // 区块 2025×2025
    expect(tall.camera.width).toBeCloseTo(square.camera.width, 6)
    expect(tall.camera.height).toBeCloseTo(square.camera.height, 6)
    expect(tall.name!.size).toBe(square.name!.size)
    expect(tall.blur.length).toBeCloseTo(square.blur.length, 6)
  })
})
