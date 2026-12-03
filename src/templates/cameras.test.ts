import { describe, expect, it } from 'vitest'
import {
  CAMERA_BLUR_DEFAULT,
  CAMERA_BLUR_MAX,
  CAMERA_BLUR_TYPES,
  CAMERA_MODELS,
  CAMERA_STYLE_DEFAULTS,
  DEFAULT_CAMERA_ID,
  FUJIFILM_XE5,
  NIKON_ZF,
  RICOH_GR3,
  cameraParamSegments,
  findCameraModel,
  getCameraModel,
  matchCameraModel,
  normalizeDeviceKey,
} from './cameras'

describe('normalizeDeviceKey 设备名归一化', () => {
  it('只保留小写字母与数字（去空白、连字符、标点，忽略大小写）', () => {
    expect(normalizeDeviceKey('FUJIFILM X-E5')).toBe('fujifilmxe5')
    expect(normalizeDeviceKey('Nikon Z f')).toBe('nikonzf')
    expect(normalizeDeviceKey('RICOH IMAGING COMPANY, LTD. GR III')).toBe('ricohimagingcompanyltdgriii')
  })

  it('纯标点与非拉丁文字归一化为空串', () => {
    expect(normalizeDeviceKey('---')).toBe('')
    expect(normalizeDeviceKey('相机')).toBe('')
  })
})

describe('matchCameraModel 按 EXIF 设备名匹配机型', () => {
  it('X-E5 的三种常见写法都命中 FUJIFILM X-E5', () => {
    for (const device of ['FUJIFILM X-E5', 'X-E5', 'FUJIFILM XE5']) {
      expect(matchCameraModel(device)).toBe(FUJIFILM_XE5)
    }
  })

  it('Nikon Z f 忽略大小写与空白差异', () => {
    expect(matchCameraModel('NIKON Z f')).toBe(NIKON_ZF)
    expect(matchCameraModel('Nikon Z f')).toBe(NIKON_ZF)
  })

  it('理光带完整厂商前缀（RICOH IMAGING COMPANY, LTD.）仍命中 GR 机型', () => {
    expect(matchCameraModel('RICOH IMAGING COMPANY, LTD. GR III')).toBe(RICOH_GR3)
    expect(matchCameraModel('RICOH GRIII')).toBe(RICOH_GR3)
  })

  it('理光 GR 系列只要设备名含「GR」就套用 GR 机型（GR II / GR IIIx / GR Digital 等）', () => {
    for (const device of [
      'GR IIIx',
      'GR II',
      'GR Digital IV',
      'RICOH IMAGING COMPANY, LTD. GR IIIx',
      'RICOH GR',
      'GR',
    ]) {
      expect(matchCameraModel(device), device).toBe(RICOH_GR3)
    }
  })

  it('Nikon Zfc 不得误命中相近机型（结尾规则仍然精确）', () => {
    expect(matchCameraModel('NIKON Zfc')).toBeNull()
    expect(matchCameraModel('Nikon Z fc')).toBeNull()
  })

  it('空串、纯标点、中文返回 null', () => {
    for (const device of ['', '   ', '---', ',,', '相机']) {
      expect(matchCameraModel(device)).toBeNull()
    }
  })
})

describe('getCameraModel / findCameraModel', () => {
  it('按 id 取回机型', () => {
    expect(getCameraModel('fujifilm-xe5')).toBe(FUJIFILM_XE5)
    expect(getCameraModel('nikon-zf')).toBe(NIKON_ZF)
    expect(getCameraModel('ricoh-gr3')).toBe(RICOH_GR3)
  })

  it('getCameraModel 未知 id 抛出中文错误', () => {
    expect(() => getCameraModel('nope')).toThrow('未知相机机型')
  })

  it('findCameraModel 未知 id 返回 undefined（不抛错）', () => {
    expect(findCameraModel('nope')).toBeUndefined()
    expect(findCameraModel('')).toBeUndefined()
  })
})

describe('首批三台机型（素材像素标定）', () => {
  // 像素测量值：X-E5 / GR III 是对素材 alpha 通道测的透明洞（alpha<128 的连通域）；
  // Z f 是实测级素材，屏幕为不透明液晶屏，矩形由「从屏幕中心做平滑区域生长」测得（内层显示区 288×192）。
  // 均为像素闭区间 x..x+w-1 / y..y+h-1。
  const measured = [
    // X-E5 高清版素材（2048×1118）：屏幕是透明洞 x 135..1368、y 271..1051，照片经洞露出
    { model: FUJIFILM_XE5, size: [2048, 1118], hole: { x: 135, y: 271, w: 1234, h: 781 }, mode: 'hole' },
    // Z f 已裁掉四周透明边（原 718×610 → 654×444）；屏幕是不透明液晶屏，照片盖在上面
    { model: NIKON_ZF, size: [654, 444], hole: { x: 91, y: 217, w: 288, h: 192 }, mode: 'overlay' },
    // GR III 高清版：透明洞 77,193,630,397，屏幕区向外扩进深灰边框后为 48,163,687,456（overlay）
    { model: RICOH_GR3, size: [1106, 659], hole: { x: 48, y: 163, w: 687, h: 456 }, mode: 'overlay' },
  ]

  it('屏幕模式与素材结构一致：X-E5 为透明洞，Z f / GR III 为不透明屏', () => {
    for (const { model, mode } of measured) {
      expect(model.screenMode, model.id).toBe(mode)
    }
    // Z f 的屏幕正好 3:2（288×192），照片按 3:2 contain 时不留黑边
    expect(NIKON_ZF.screen.w * NIKON_ZF.width).toBeCloseTo(288, 6)
    expect(NIKON_ZF.screen.h * NIKON_ZF.height).toBeCloseTo(192, 6)
    expect((NIKON_ZF.screen.w * NIKON_ZF.width) / (NIKON_ZF.screen.h * NIKON_ZF.height)).toBeCloseTo(1.5, 6)
  })

  it('Z f 素材已裁掉透明边：不透明内容触满四边', () => {
    // 原素材 718×610 四周有 32/83 的全透明边距；裁切后屏幕矩形与尺寸都已按偏移换算
    expect(NIKON_ZF.width).toBe(654)
    expect(NIKON_ZF.height).toBe(444)
    expect(NIKON_ZF.screen.x * NIKON_ZF.width).toBeCloseTo(123 - 32, 6)
    expect(NIKON_ZF.screen.y * NIKON_ZF.height).toBeCloseTo(300 - 83, 6)
  })

  it('GR III 屏幕区扩进深灰边框：比原始透明洞更大，且仍落在机身内', () => {
    // 高清版透明洞 630×397（x 77..706、y 193..589）；扩到 687×456 后约 +9% × +15%
    const hole = { x: 77, y: 193, w: 630, h: 397 }
    const rect = {
      x: RICOH_GR3.screen.x * RICOH_GR3.width,
      y: RICOH_GR3.screen.y * RICOH_GR3.height,
      w: RICOH_GR3.screen.w * RICOH_GR3.width,
      h: RICOH_GR3.screen.h * RICOH_GR3.height,
    }
    expect(rect.w).toBeCloseTo(687, 6)
    expect(rect.h).toBeCloseTo(456, 6)
    expect(rect.w).toBeGreaterThan(hole.w)
    expect(rect.h).toBeGreaterThan(hole.h)
    // 外扩后仍完全覆盖原洞，且不越出机身
    expect(rect.x).toBeLessThanOrEqual(hole.x)
    expect(rect.y).toBeLessThanOrEqual(hole.y)
    expect(rect.x + rect.w).toBeGreaterThanOrEqual(hole.x + hole.w)
    expect(rect.y + rect.h).toBeGreaterThanOrEqual(hole.y + hole.h)
    expect(rect.x).toBeGreaterThan(0)
    expect(rect.x + rect.w).toBeLessThan(RICOH_GR3.width)
    expect(rect.y + rect.h).toBeLessThan(RICOH_GR3.height)
  })

  it('三台机型登记且 id 唯一，默认机型为 X-E5', () => {
    expect(CAMERA_MODELS).toHaveLength(3)
    expect(new Set(CAMERA_MODELS.map((m) => m.id)).size).toBe(3)
    expect(DEFAULT_CAMERA_ID).toBe('fujifilm-xe5')
    expect(getCameraModel(DEFAULT_CAMERA_ID).name).toBe('FUJIFILM X-E5')
  })

  it('素材像素尺寸与测量一致', () => {
    for (const { model, size } of measured) {
      expect([model.width, model.height]).toEqual(size)
    }
  })

  it('screen 归一化矩形与素材像素一致', () => {
    for (const { model, hole } of measured) {
      expect(model.screen.x * model.width).toBeCloseTo(hole.x, 6)
      expect(model.screen.y * model.height).toBeCloseTo(hole.y, 6)
      expect(model.screen.w * model.width).toBeCloseTo(hole.w, 6)
      expect(model.screen.h * model.height).toBeCloseTo(hole.h, 6)
    }
  })

  it('screen 落在 0..1 内且面积为正', () => {
    for (const model of CAMERA_MODELS) {
      const s = model.screen
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.y).toBeGreaterThanOrEqual(0)
      expect(s.w).toBeGreaterThan(0)
      expect(s.h).toBeGreaterThan(0)
      expect(s.x + s.w).toBeLessThanOrEqual(1)
      expect(s.y + s.h).toBeLessThanOrEqual(1)
    }
  })

  it('每台机型都带别名（EXIF 设备名归一化后的结尾匹配键）', () => {
    for (const model of CAMERA_MODELS) {
      expect(model.aliases.length).toBeGreaterThan(0)
      for (const alias of model.aliases) {
        // 别名本身必须是归一化形式，否则永远匹配不上
        expect(normalizeDeviceKey(alias)).toBe(alias)
      }
    }
  })
})

describe('样式常量', () => {
  it('模糊上限 100、默认 50（= 0.3× 区块边长，100% 为 0.6×），样式默认值为线性拖影 + 全部显示', () => {
    expect(CAMERA_BLUR_MAX).toBe(100)
    expect(CAMERA_BLUR_DEFAULT).toBe(50)
    expect(CAMERA_STYLE_DEFAULTS).toEqual({
      showOriginal: true,
      blurType: 'linear',
      blur: 50,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: true,
    })
    expect(CAMERA_BLUR_TYPES.map((t) => t.value)).toEqual(['linear', 'gaussian'])
  })
})

describe('cameraParamSegments 拍摄参数行片段', () => {
  it('顺序固定为 焦段 → 光圈 → 快门 → ISO', () => {
    expect(
      cameraParamSegments({ focal: '56 mm', aperture: 'f/2.2', shutter: '1/900 s', iso: 'ISO 320' }),
    ).toEqual(['56 mm', 'f/2.2', '1/900 s', 'ISO 320'])
  })

  it('去掉首尾空白并跳过留空项（其余项保持顺序）', () => {
    expect(
      cameraParamSegments({ focal: '  56 mm  ', aperture: '   ', shutter: '\t1/900 s\n', iso: '' }),
    ).toEqual(['56 mm', '1/900 s'])
  })

  it('四项全空返回空数组', () => {
    expect(cameraParamSegments({ focal: '', aperture: '', shutter: '', iso: '' })).toEqual([])
  })
})
