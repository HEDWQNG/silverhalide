import { describe, expect, it } from 'vitest'
import { CAMERA_STYLE_DEFAULTS, FUJIFILM_XE5, NIKON_ZF, RICOH_GR3 } from '../templates/cameras'
import type { PhotoExif } from './exif'
import {
  cameraStyle,
  effectiveCameraSettings,
  patchCameraSettings,
  resolveCameraSettings,
} from './cameraSettings'

/** 构造完整 EXIF（字段缺省为空串，模拟只有日期、没有拍摄信息的照片） */
const makeExif = (patch: Partial<PhotoExif> = {}): PhotoExif => ({
  date: '2024-05-20',
  device: '',
  focal: '',
  aperture: '',
  shutter: '',
  iso: '',
  ...patch,
})

/** ex5 同款 EXIF：X-E5 拍摄，四项拍摄参数齐全 */
const XE5_EXIF = makeExif({
  device: 'FUJIFILM X-E5',
  focal: '56 mm',
  aperture: 'f/2.2',
  shutter: '1/900 s',
  iso: 'ISO 320',
})

describe('resolveCameraSettings 由 EXIF 推导默认设置', () => {
  it('设备名命中机型：机型取匹配结果、相机名取机型显示名、参数取 EXIF', () => {
    expect(resolveCameraSettings(XE5_EXIF)).toEqual({
      cameraId: FUJIFILM_XE5.id,
      ...CAMERA_STYLE_DEFAULTS,
      name: 'FUJIFILM X-E5',
      focal: '56 mm',
      aperture: 'f/2.2',
      shutter: '1/900 s',
      iso: 'ISO 320',
    })
  })

  it('三台机型各按设备名命中，相机名一律取机型显示名', () => {
    expect(resolveCameraSettings(makeExif({ device: 'FUJIFILM XE5' })).cameraId).toBe(FUJIFILM_XE5.id)
    expect(resolveCameraSettings(makeExif({ device: 'NIKON Z f' })).name).toBe(NIKON_ZF.name)
    expect(resolveCameraSettings(makeExif({ device: 'NIKON Z f' })).cameraId).toBe(NIKON_ZF.id)
    expect(resolveCameraSettings(makeExif({ device: 'RICOH IMAGING COMPANY, LTD. GR III' })).cameraId).toBe(
      RICOH_GR3.id,
    )
  })

  it('Make 是公司全称时（理光真实 EXIF 写法）相机名不原样带出全称', () => {
    // 回归：早期实现原样使用设备名，GR III 的照片会显示「RICOH IMAGING COMPANY, LTD. GR III」
    const gr = resolveCameraSettings(makeExif({ device: 'RICOH IMAGING COMPANY, LTD. GR III' }))
    expect(gr.cameraId).toBe(RICOH_GR3.id)
    expect(gr.name).toBe('RICOH GR III')
    // 未命中首批机型的兄弟型号（GR IIIx）：机型回退默认，相机名仍原样保留 EXIF 设备名
    const grx = resolveCameraSettings(makeExif({ device: 'RICOH IMAGING COMPANY, LTD. GR IIIx' }))
    expect(grx.cameraId).toBe(FUJIFILM_XE5.id)
    expect(grx.name).toBe('RICOH IMAGING COMPANY, LTD. GR IIIx')
  })

  it('设备名未命中机型：回退默认机型，相机名仍保留 EXIF 设备名、参数仍取 EXIF', () => {
    const s = resolveCameraSettings(makeExif({ device: 'Canon EOS R5', focal: '50 mm', iso: 'ISO 100' }))
    expect(s.cameraId).toBe(FUJIFILM_XE5.id)
    expect(s.name).toBe('Canon EOS R5')
    expect(s.focal).toBe('50 mm')
    expect(s.iso).toBe('ISO 100')
    expect(s.aperture).toBe('')
    expect(s.shutter).toBe('')
  })

  it('完全没有 EXIF：默认机型 + 机型显示名，参数全空、样式取默认', () => {
    expect(resolveCameraSettings()).toEqual({
      cameraId: FUJIFILM_XE5.id,
      ...CAMERA_STYLE_DEFAULTS,
      name: FUJIFILM_XE5.name,
      focal: '',
      aperture: '',
      shutter: '',
      iso: '',
    })
  })

  it('有 EXIF 但设备名为空：相机名同样取机型显示名', () => {
    const s = resolveCameraSettings(makeExif({ iso: 'ISO 100' }))
    expect(s.cameraId).toBe(FUJIFILM_XE5.id)
    expect(s.name).toBe(FUJIFILM_XE5.name)
    expect(s.iso).toBe('ISO 100')
  })
})

describe('effectiveCameraSettings 图片的有效设置', () => {
  it('有覆盖值时直接用覆盖值（同一引用，不再看 EXIF）', () => {
    const override = resolveCameraSettings(XE5_EXIF)
    const item = { cameraSettings: override, exif: makeExif({ device: 'NIKON Z f' }) }
    expect(effectiveCameraSettings(item)).toBe(override)
    expect(effectiveCameraSettings(item).cameraId).toBe(FUJIFILM_XE5.id)
  })

  it('没有覆盖值时由自身 EXIF 推导', () => {
    const exif = makeExif({ device: 'NIKON Z f', focal: '35 mm' })
    expect(effectiveCameraSettings({ exif })).toEqual(resolveCameraSettings(exif))
  })

  it('既无覆盖值也无 EXIF：回落默认机型', () => {
    const s = effectiveCameraSettings({})
    expect(s.cameraId).toBe(FUJIFILM_XE5.id)
    expect(s.name).toBe(FUJIFILM_XE5.name)
  })
})

describe('cameraStyle 样式字段（应用至其他图片只同步这几项）', () => {
  it('只取机型 + 版式开关（含模糊类型与四项参数显隐），不含相机名与拍摄参数文字', () => {
    const style = cameraStyle(resolveCameraSettings(XE5_EXIF))
    expect(style).toEqual({
      cameraId: FUJIFILM_XE5.id,
      showOriginal: true,
      blurType: 'linear',
      blur: 50,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: true,
    })
    expect(Object.keys(style).sort()).toEqual([
      'blur',
      'blurType',
      'cameraId',
      'showAperture',
      'showFocal',
      'showIso',
      'showName',
      'showOriginal',
      'showShutter',
    ])
  })

  it('覆盖值里的样式改动原样带出', () => {
    const current = { ...resolveCameraSettings(), blurType: 'gaussian' as const, blur: 80, showOriginal: false, showIso: false }
    expect(cameraStyle(current)).toEqual({
      cameraId: FUJIFILM_XE5.id,
      showOriginal: false,
      blurType: 'gaussian',
      blur: 80,
      showName: true,
      showFocal: true,
      showAperture: true,
      showShutter: true,
      showIso: false,
    })
  })
})

describe('patchCameraSettings 在有效设置上合并一次修改', () => {
  // 无 EXIF 的默认设置：X-E5，相机名 = 机型显示名
  const base = resolveCameraSettings()

  it('只合并给出的字段，其余保持不变，且不改动入参', () => {
    const next = patchCameraSettings(base, { blur: 80 })
    expect(next).toEqual({ ...base, blur: 80 })
    expect(next).not.toBe(base)
    expect(base.blur).toBe(50)
  })

  it('空 patch 不改变任何字段', () => {
    expect(patchCameraSettings(base, {})).toEqual(base)
  })

  it('版式开关与文案字段都可单独修改', () => {
    const next = patchCameraSettings(
      base,
      {
        showOriginal: false,
        showName: false,
        blurType: 'gaussian',
        showFocal: false,
        showIso: false,
        name: '我的 X-E5',
        focal: '23 mm',
        aperture: 'f/2',
        shutter: '1/250 s',
        iso: 'ISO 640',
      },
    )
    expect(next).toEqual({
      ...base,
      showOriginal: false,
      showName: false,
      blurType: 'gaussian',
      showFocal: false,
      showIso: false,
      name: '我的 X-E5',
      focal: '23 mm',
      aperture: 'f/2',
      shutter: '1/250 s',
      iso: 'ISO 640',
    })
  })

  it('四项参数显隐互不影响，非法模糊类型被忽略', () => {
    const next = patchCameraSettings(base, { showAperture: false, showShutter: false })
    expect([next.showFocal, next.showAperture, next.showShutter, next.showIso]).toEqual([true, false, false, true])
    expect(patchCameraSettings(base, { blurType: 'blur' as never }).blurType).toBe('linear')
  })

  it('模糊强度钳制到 0..100', () => {
    expect(patchCameraSettings(base, { blur: 150 }).blur).toBe(100)
    expect(patchCameraSettings(base, { blur: -5 }).blur).toBe(0)
    expect(patchCameraSettings(base, { blur: 100 }).blur).toBe(100)
    expect(patchCameraSettings(base, { blur: 0 }).blur).toBe(0)
    expect(patchCameraSettings(base, { blur: 73 }).blur).toBe(73)
  })

  it('模糊强度非法值（NaN / ±Infinity）回落默认 50', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(patchCameraSettings(base, { blur: bad }).blur).toBe(50)
    }
  })

  it('未知机型 id 被忽略：机型与相机名都不变', () => {
    const next = patchCameraSettings(base, { cameraId: 'nope' })
    expect(next.cameraId).toBe(FUJIFILM_XE5.id)
    expect(next.name).toBe(FUJIFILM_XE5.name)
  })

  it('未知机型 id 不影响同一 patch 里其他字段生效', () => {
    const next = patchCameraSettings(base, { cameraId: 'nope', blur: 20, showName: false })
    expect(next.cameraId).toBe(FUJIFILM_XE5.id)
    expect(next.blur).toBe(20)
    expect(next.showName).toBe(false)
  })
})

describe('patchCameraSettings 切换机型时的相机名跟随', () => {
  const base = resolveCameraSettings()

  it('选机型时相机名同步换成新机型的显示名（不论照片有没有 EXIF 设备名）', () => {
    const next = patchCameraSettings(base, { cameraId: NIKON_ZF.id })
    expect(next.cameraId).toBe(NIKON_ZF.id)
    expect(next.name).toBe(NIKON_ZF.name)
  })

  it('连续切换两次都跟随（始终等于当前机型显示名）', () => {
    const first = patchCameraSettings(base, { cameraId: NIKON_ZF.id })
    const second = patchCameraSettings(first, { cameraId: RICOH_GR3.id })
    expect(second.cameraId).toBe(RICOH_GR3.id)
    expect(second.name).toBe(RICOH_GR3.name)
  })

  it('相机名被手改过：选另一个机型时仍同步成新机型名（以选中的机型为准）', () => {
    const current = { ...base, name: '旅行机' }
    const next = patchCameraSettings(current, { cameraId: NIKON_ZF.id })
    expect(next.cameraId).toBe(NIKON_ZF.id)
    expect(next.name).toBe(NIKON_ZF.name)
  })

  it('重复选中当前机型：相机名不变（不覆盖手改过的名字）', () => {
    const current = { ...base, cameraId: NIKON_ZF.id, name: '旅行机' }
    expect(patchCameraSettings(current, { cameraId: NIKON_ZF.id }).name).toBe('旅行机')
  })

  it('未知机型 id：既不改机型也不改相机名', () => {
    const current = { ...base, name: FUJIFILM_XE5.name }
    const next = patchCameraSettings(current, { cameraId: 'nope' })
    expect(next.cameraId).toBe(FUJIFILM_XE5.id)
    expect(next.name).toBe(FUJIFILM_XE5.name)
  })

  it('patch 同时显式给了 name：以 name 为准（即使为空串）', () => {
    const next = patchCameraSettings(base, { cameraId: NIKON_ZF.id, name: '自定义名' })
    expect(next.cameraId).toBe(NIKON_ZF.id)
    expect(next.name).toBe('自定义名')
    expect(patchCameraSettings(base, { cameraId: NIKON_ZF.id, name: '' }).name).toBe('')
  })
})