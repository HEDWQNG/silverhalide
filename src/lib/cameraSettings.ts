import type { ImageItem } from '../store/useStore'
import {
  CAMERA_BLUR_DEFAULT,
  CAMERA_BLUR_MAX,
  CAMERA_STYLE_DEFAULTS,
  DEFAULT_CAMERA_ID,
  findCameraModel,
  getCameraModel,
  matchCameraModel,
} from '../templates/cameras'
import type { CameraSettings } from '../templates/types'
import type { PhotoExif } from './exif'

/**
 * 相机相框的「样式」字段：机型 + 版式开关（含模糊类型与四项参数的显隐）。
 * 「应用至其他图片」只同步这些；相机名与拍摄参数文字来自各图自己的 EXIF，保留各图自身。
 */
export type CameraStyle = Pick<
  CameraSettings,
  | 'cameraId'
  | 'showOriginal'
  | 'blurType'
  | 'blur'
  | 'showName'
  | 'showFocal'
  | 'showAperture'
  | 'showShutter'
  | 'showIso'
>

const clampBlur = (v: number): number =>
  Number.isFinite(v) ? Math.round(Math.min(CAMERA_BLUR_MAX, Math.max(0, v))) : CAMERA_BLUR_DEFAULT

/**
 * 由照片 EXIF 推导相机相框默认设置：
 * 机型按设备名匹配首批机型，未命中（或没有 EXIF）取默认机型；
 * 相机名：设备名命中首批机型时取机型显示名（官方写法——EXIF 的 Make 常是公司全称，
 * 如「RICOH IMAGING COMPANY, LTD. GR III」，不如「RICOH GR」简洁），
 * 未命中时原样用 EXIF 设备名，没有 EXIF 设备名时随机型显示名；
 * 拍摄参数取 EXIF，缺失为空串（不显示该项）。
 */
export function resolveCameraSettings(exif?: PhotoExif): CameraSettings {
  console.log(exif);
  
  const matched = exif?.device ? matchCameraModel(exif.device) : null
  const model = matched ?? getCameraModel(DEFAULT_CAMERA_ID)
  return {
    cameraId: model.id,
    ...CAMERA_STYLE_DEFAULTS,
    name: (matched ? matched.name : exif?.device) || model.name,
    focal: exif?.focal ?? '',
    aperture: exif?.aperture ?? '',
    shutter: exif?.shutter ?? '',
    iso: exif?.iso ?? '',
  }
}

/** 图片的相机相框有效设置：该图覆盖值 ?? 由自身 EXIF 推导的默认值 */
export function effectiveCameraSettings(
  item: Pick<ImageItem, 'cameraSettings' | 'exif'>,
): CameraSettings {
  return item.cameraSettings ?? resolveCameraSettings(item.exif)
}

export function cameraStyle(settings: CameraSettings): CameraStyle {
  return {
    cameraId: settings.cameraId,
    showOriginal: settings.showOriginal,
    blurType: settings.blurType,
    blur: settings.blur,
    showName: settings.showName,
    showFocal: settings.showFocal,
    showAperture: settings.showAperture,
    showShutter: settings.showShutter,
    showIso: settings.showIso,
  }
}

/** 相机名在换机型时的处理方式（见 patchCameraSettings） */
export interface CameraPatchOptions {
  /**
   * manual（默认）：用户手动选机型——相机名总跟着换成新机型的显示名。
   * apply：「应用至其他图片」把源图机型同步过来——保留各图自己的相机名；
   *        只有「名字本来就是自动推导的」（没有 EXIF 设备名、且等于旧机型显示名）才跟着换。
   */
  mode?: 'manual' | 'apply'
  /** apply 模式下：该图是否带 EXIF 设备名（带则不跟随机型改名） */
  hasDevice?: boolean
}

/**
 * 在有效设置上合并一次修改（已提供的字段才生效）：
 * - 模糊强度钳制到 0..CAMERA_BLUR_MAX，非法值回落默认；未知机型 id 与非法模糊类型被忽略。
 * - 切换机型时相机名按 options.mode 处理（手动选机型总跟随；应用至其他图片保留各图自己的名字）；
 *   同一 patch 里显式给了 name 时以传入值为准。
 */
export function patchCameraSettings(
  current: CameraSettings,
  patch: Partial<CameraSettings>,
  options: CameraPatchOptions = {},
): CameraSettings {
  const next: CameraSettings = { ...current }
  if (patch.showOriginal !== undefined) next.showOriginal = patch.showOriginal
  if (patch.blurType === 'linear' || patch.blurType === 'gaussian') next.blurType = patch.blurType
  if (patch.blur !== undefined) next.blur = clampBlur(patch.blur)
  if (patch.showName !== undefined) next.showName = patch.showName
  if (patch.showFocal !== undefined) next.showFocal = patch.showFocal
  if (patch.showAperture !== undefined) next.showAperture = patch.showAperture
  if (patch.showShutter !== undefined) next.showShutter = patch.showShutter
  if (patch.showIso !== undefined) next.showIso = patch.showIso
  if (patch.name !== undefined) next.name = patch.name
  if (patch.focal !== undefined) next.focal = patch.focal
  if (patch.aperture !== undefined) next.aperture = patch.aperture
  if (patch.shutter !== undefined) next.shutter = patch.shutter
  if (patch.iso !== undefined) next.iso = patch.iso
  if (patch.cameraId !== undefined && findCameraModel(patch.cameraId)) {
    const prev = findCameraModel(current.cameraId)
    const switching = patch.cameraId !== current.cameraId
    // 手动选机型：相机名总跟着换；应用至其他图片：只让「自动推导出的名字」跟着换
    const follows =
      switching &&
      patch.name === undefined &&
      (options.mode !== 'apply' || (!options.hasDevice && prev !== undefined && current.name === prev.name))
    next.cameraId = patch.cameraId
    if (follows) next.name = getCameraModel(patch.cameraId).name
  }
  return next
}
