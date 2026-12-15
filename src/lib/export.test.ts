import { describe, expect, it } from 'vitest'
import { cropRatio, outputSize, ratioLabel } from '../templates/geometry'
import { CAMERA_STYLE_DEFAULTS, DEFAULT_CAMERA_ID, getCameraModel } from '../templates/cameras'
import type { CameraSettings } from '../templates/types'
import type { ImageItem } from '../store/useStore'
import type { PhotoExif } from './exif'
import { EDGE_SIMULATION_STYLE } from './filmStyle'
import { effectiveCrop, itemTemplate, needsDirectoryPicker, outName, uniqueFileName, zipSuffix } from './export'

/** 构造最小图片项（itemTemplate 只依赖尺寸/边框/方向） */
function item(
  width: number,
  height: number,
  orientation: ImageItem['orientation'],
  templateId = 'film-135',
): ImageItem {
  return {
    id: 'test',
    file: null as unknown as File,
    url: '',
    name: 'test.jpg',
    width,
    height,
    status: 'ready',
    templateId,
    orientation,
    crop: { x: 0, y: 0, w: 1, h: 1 },
  }
}

describe('itemTemplate 逐图边框与方向', () => {
  it('auto 按图片自身长短边取比例', () => {
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'auto')))).toBe('21:20')
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'auto')))).toBe('20:21')
  })

  it('手动方向只覆盖该图（同批横竖图各自解析）', () => {
    const landscape = item(4000, 3000, 'portrait')
    const portrait = item(3000, 4000, 'landscape')
    expect(ratioLabel(itemTemplate(landscape))).toBe('20:21')
    expect(ratioLabel(itemTemplate(portrait))).toBe('21:20')
  })

  it('逐图边框独立：同批 135 与 XPan 各自解析', () => {
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'auto', 'film-135')))).toBe('21:20')
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'auto', 'xpan')))).toBe('13:7')
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'auto', 'xpan')))).toBe('7:13')
  })

  it('135 黑边 / XPan 黑边默认带边缘仿真设置，135 全孔默认不带', () => {
    const normal = itemTemplate(item(4000, 3000, 'auto', 'film-135-normal'))
    expect(normal.styleSettings).toEqual(EDGE_SIMULATION_STYLE)
    expect(normal.styleSeed).toBeDefined()
    const xpan = itemTemplate(item(4000, 3000, 'auto', 'xpan-normal'))
    expect(xpan.styleSettings).toEqual(EDGE_SIMULATION_STYLE)
    const full = itemTemplate(item(4000, 3000, 'auto', 'film-135'))
    expect(full.styleSettings).toBeUndefined()
    expect(full.styleSeed).toBeUndefined()
  })
})

describe('黑边模板逐图解析（裁剪比例）', () => {
  it('135 黑边横向 3:2 / 纵向 2:3', () => {
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'auto', 'film-135-normal')))).toBe('3:2')
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'auto', 'film-135-normal')))).toBe('2:3')
  })

  it('XPan 黑边横向 65:24 / 纵向 24:65', () => {
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'auto', 'xpan-normal')))).toBe('65:24')
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'auto', 'xpan-normal')))).toBe('24:65')
  })

  it('手动方向覆盖黑边模板（同批横竖各自解析）', () => {
    expect(ratioLabel(itemTemplate(item(4000, 3000, 'portrait', 'xpan-normal')))).toBe('24:65')
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'landscape', 'film-135-normal')))).toBe('3:2')
  })
})

describe('方形模板逐图解析（覆盖值物化与命名/尺寸）', () => {
  it('itemTemplate 物化每图滑块覆盖值（保留 line 开关）', () => {
    const it = { ...item(4000, 3000, 'auto', 'square-line'), squareSettings: { marginPct: 8, linePct: 1 } }
    expect(itemTemplate(it).square).toEqual({ marginPct: 8, linePct: 1, line: true })
  })

  it('无覆盖值用模板默认；胶片模板不受覆盖值影响', () => {
    expect(itemTemplate(item(4000, 3000, 'auto', 'square-plain')).square).toEqual({ marginPct: 2.4, linePct: 0.45, line: false })
    const film = { ...item(4000, 3000, 'auto', 'film-135'), squareSettings: { marginPct: 8, linePct: 1 } }
    expect(itemTemplate(film).square).toBeUndefined()
  })

  it('方形裁剪比例随源图（横 4:3），整框标签恒 1:1', () => {
    expect(cropRatio(itemTemplate(item(4000, 3000, 'auto', 'square-line')), 4000, 3000)).toBeCloseTo(4 / 3, 6)
    expect(ratioLabel(itemTemplate(item(3000, 4000, 'auto', 'square-line')))).toBe('1:1')
  })

  it('outName：横向沿用模板 id，纵向追加 -p', () => {
    const landscape = item(4000, 3000, 'auto', 'square-line')
    const portrait = item(3000, 4000, 'auto', 'square-plain')
    expect(outName(landscape, itemTemplate(landscape), 'jpeg')).toBe('test_square-line.jpg')
    expect(outName(portrait, itemTemplate(portrait), 'png')).toBe('test_square-plain-p.png')
  })

  it('导出尺寸恒 1:1：按裁剪区长边换算（4000×3000 → 4242×4242）', () => {
    const it = item(4000, 3000, 'auto', 'square-line')
    const crop = effectiveCrop(it)
    expect(outputSize(itemTemplate(it), crop.width, 1, crop.height)).toEqual({ w: 4242, h: 4242 })
  })
})

/** NIKON Z f 拍的照片的 EXIF：设备名命中机型 nikon-zf */
const ZF_EXIF: PhotoExif = {
  date: '2026-12-01',
  device: 'NIKON Z f',
  focal: '35 mm',
  aperture: 'f/1.8',
  shutter: '1/250 s',
  iso: 'ISO 320',
}

/** 完整的相机相框覆盖值（未指定字段取无 EXIF 时的默认文案），便于只写用例关心的字段 */
function cameraOverride(patch: Partial<CameraSettings> = {}): CameraSettings {
  return {
    cameraId: DEFAULT_CAMERA_ID,
    ...CAMERA_STYLE_DEFAULTS,
    name: getCameraModel(DEFAULT_CAMERA_ID).name,
    focal: '',
    aperture: '',
    shutter: '',
    iso: '',
    ...patch,
  }
}

describe('相机相框逐图解析（有效设置物化与命名/尺寸）', () => {
  it('无覆盖值时由自身 EXIF 推导：机型按设备名匹配，相机名取机型显示名，四项参数取 EXIF', () => {
    const it = { ...item(4000, 3000, 'auto', 'camera-frame'), exif: ZF_EXIF }
    expect(itemTemplate(it).camera).toEqual({
      cameraId: 'nikon-zf',
      showOriginal: true,
      blurType: 'linear',
      blur: 50,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: true,
      name: 'Nikon Z f',
      focal: '35 mm',
      aperture: 'f/1.8',
      shutter: '1/250 s',
      iso: 'ISO 320',
    })
  })

  it('没有 EXIF 时取默认机型：相机名随机型显示名，参数留空', () => {
    expect(itemTemplate(item(4000, 3000, 'auto', 'camera-frame')).camera).toEqual(cameraOverride())
  })

  it('覆盖值优先于 EXIF（含手改文案与留空项）', () => {
    const override = cameraOverride({ cameraId: 'ricoh-gr3', name: '我的相机', focal: '28 mm', aperture: '', iso: 'ISO 400' })
    const it = { ...item(4000, 3000, 'auto', 'camera-frame'), exif: ZF_EXIF, cameraSettings: override }
    expect(itemTemplate(it).camera).toEqual(override)
  })

  it('非相机模板不受相机覆盖值影响', () => {
    const film = { ...item(4000, 3000, 'auto', 'film-135'), cameraSettings: cameraOverride({ blur: 90 }) }
    expect(itemTemplate(film).camera).toBeUndefined()
    expect(ratioLabel(itemTemplate(film))).toBe('21:20')
  })

  it('导出尺寸：保留原图区块时沿分栏轴翻倍（横图上下、竖图左右），关闭后只输出相机区块', () => {
    const landscape = item(4000, 3000, 'auto', 'camera-frame')
    const portrait = item(3000, 4000, 'auto', 'camera-frame')
    expect(outputSize(itemTemplate(landscape), 4000, 1, 3000)).toEqual({ w: 4000, h: 6000 })
    expect(outputSize(itemTemplate(portrait), 3000, 1, 4000)).toEqual({ w: 6000, h: 4000 })
    const noOriginal = { ...landscape, cameraSettings: cameraOverride({ showOriginal: false }) }
    expect(outputSize(itemTemplate(noOriginal), 4000, 1, 3000)).toEqual({ w: 4000, h: 3000 })
  })

  it('outName：-p 跟随成图方向——保留原图区块时上下分栏的成图是竖向，关闭后随照片区块', () => {
    const landscape = item(4000, 3000, 'auto', 'camera-frame')
    const portrait = item(3000, 4000, 'auto', 'camera-frame')
    // 横图上下堆叠 → 成图 4000×6000（竖向）；竖图左右并排 → 成图 6000×4000（横向）
    expect(outName(landscape, itemTemplate(landscape), 'jpeg')).toBe('test_camera-frame-p.jpg')
    expect(outName(portrait, itemTemplate(portrait), 'png')).toBe('test_camera-frame.png')
    // 关闭原图区块：只输出相机区块，方向与照片区块一致
    const onlyLandscape = { ...landscape, cameraSettings: cameraOverride({ showOriginal: false }) }
    const onlyPortrait = { ...portrait, cameraSettings: cameraOverride({ showOriginal: false }) }
    expect(outName(onlyLandscape, itemTemplate(onlyLandscape), 'jpeg')).toBe('test_camera-frame.jpg')
    expect(outName(onlyPortrait, itemTemplate(onlyPortrait), 'png')).toBe('test_camera-frame-p.png')
  })
})

describe('outName / zipSuffix 导出命名', () => {
  it('横向沿用原模板名，纵向追加 -p 以区分同模板横竖产物', () => {
    const landscape = item(4000, 3000, 'auto', 'film-135')
    const portrait = item(3000, 4000, 'auto', 'xpan')
    expect(outName(landscape, itemTemplate(landscape), 'jpeg')).toBe('test_film-135.jpg')
    expect(outName(portrait, itemTemplate(portrait), 'png')).toBe('test_xpan-p.png')
  })

  it('zip 后缀：同批模板一致用模板 id，混合标注 mixed', () => {
    expect(zipSuffix([item(4000, 3000, 'auto', 'film-135'), item(3000, 4000, 'auto', 'film-135')])).toBe('film-135')
    expect(zipSuffix([item(4000, 3000, 'auto', 'film-135'), item(4000, 3000, 'auto', 'xpan')])).toBe('mixed')
  })
})

describe('uniqueFileName 批量导出文件名去重（zip 与逐张落盘共用）', () => {
  it('无冲突时保持原名', () => {
    const used = new Set<string>()
    expect(uniqueFileName(used, 'a_film-135.jpg')).toBe('a_film-135.jpg')
  })

  it('同名源文件（a.jpg 与 a.png）依次加后缀', () => {
    const used = new Set<string>(['a_film-135.jpg'])
    expect(uniqueFileName(used, 'a_film-135.jpg')).toBe('a_film-135_2.jpg')
    used.add('a_film-135_2.jpg')
    expect(uniqueFileName(used, 'a_film-135.jpg')).toBe('a_film-135_3.jpg')
  })

  it('后缀保留扩展名', () => {
    const used = new Set<string>(['photo_xpan.png'])
    expect(uniqueFileName(used, 'photo_xpan.png')).toBe('photo_xpan_2.png')
  })

  it('跳过已被占用的后缀序号', () => {
    const used = new Set<string>(['a_film-135.jpg', 'a_film-135_2.jpg'])
    expect(uniqueFileName(used, 'a_film-135.jpg')).toBe('a_film-135_3.jpg')
  })
})

describe('needsDirectoryPicker 批量导出是否拉起目录选择器', () => {
  it('桌面端逐张落盘且支持目录选择器时使用', () => {
    expect(needsDirectoryPicker('files', true, false)).toBe(true)
  })

  it('移动端即使 WebView 暴露 showDirectoryPicker 也不使用（避免不弹窗的 picker 静默取消整批导出）', () => {
    expect(needsDirectoryPicker('files', true, true)).toBe(false)
  })

  it('打包 ZIP 与不支持目录选择器时不使用', () => {
    expect(needsDirectoryPicker('zip', true, false)).toBe(false)
    expect(needsDirectoryPicker('files', false, false)).toBe(false)
  })
})

describe('effectiveCrop 裁剪区解析', () => {
  it('已解码图片：归一化裁剪换算为源图像素', () => {
    const ready = item(4000, 3000, 'auto', 'film-135-normal')
    ready.crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }
    expect(effectiveCrop(ready)).toEqual({ x: 400, y: 600, width: 2000, height: 1500 })
  })

  it('尺寸缺失（unsupported 0×0）快速失败，不产出退化裁剪', () => {
    const bad = { ...item(0, 0, 'auto'), status: 'unsupported' as const }
    expect(() => effectiveCrop(bad)).toThrow(/尺寸缺失/)
  })

  it('仅高度缺失同样快速失败', () => {
    expect(() => effectiveCrop(item(4000, 0, 'auto'))).toThrow(/尺寸缺失/)
  })
})
