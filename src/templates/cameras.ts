import type { CameraBlurType, CameraModel, CameraSettings } from './types'

/**
 * 首批三台相机：素材为机身背面 PNG。
 * X-E5 / GR III 的屏幕玻璃已抠成透明洞（alpha=0）——照片绘于素材之下、经洞露出；
 * Z f 的素材是实拍级清晰版，屏幕是不透明的液晶屏——照片绘于素材之上、盖住屏幕区（overlay）。
 * screen 为屏幕区的归一化矩形（素材像素闭区间 x..x+w-1 / y..y+h-1），由像素测量标定。
 * 素材 URL 与加载在 lib/cameraFrame（模板层保持纯数据，不引入图片资源）。
 */
export const FUJIFILM_XE5: CameraModel = {
  id: 'fujifilm-xe5',
  name: 'FUJIFILM X-E5',
  width: 379,
  height: 208,
  // 洞：x 35..243、y 56..188（宽 209 × 高 133）
  screen: { x: 35 / 379, y: 56 / 208, w: 209 / 379, h: 133 / 208 },
  screenMode: 'hole',
  aliases: ['fujifilmxe5', 'xe5'],
}

export const NIKON_ZF: CameraModel = {
  id: 'nikon-zf',
  name: 'Nikon Z f',
  width: 654,
  height: 444,
  // 素材已裁掉四周透明边（原 718×610 裁去左/右 32、上/下 83）。
  // 内层显示区：原图 x 123..410、y 300..491，裁切后 x 91..378、y 217..408（288 × 192，正好 3:2）；
  // 屏幕是不透明深灰液晶屏，照片画在素材之上（overlay）。
  screen: { x: 91 / 654, y: 217 / 444, w: 288 / 654, h: 192 / 444 },
  screenMode: 'overlay',
  aliases: ['nikonzf'],
}

export const RICOH_GR3: CameraModel = {
  id: 'ricoh-gr3',
  name: 'RICOH GR III',
  width: 310,
  height: 180,
  // 透明洞是 x 20..198、y 40..160（179 × 121），四周还有 16/24/13/14px 的纯黑边框；
  // 按用户要求让内容区更大、机身显得更小：屏幕区向外扩进黑边（x 12..206、y 31..169 = 195 × 139），
  // 照片因此要画在素材之上（overlay），把这一段黑边一起盖住。
  screen: { x: 12 / 310, y: 31 / 180, w: 195 / 310, h: 139 / 180 },
  screenMode: 'overlay',
  aliases: ['ricohgriii', 'griii'],
}

export const CAMERA_MODELS: CameraModel[] = [FUJIFILM_XE5, NIKON_ZF, RICOH_GR3]

/** 默认机型（照片 EXIF 设备名未命中任何机型时使用） */
export const DEFAULT_CAMERA_ID = FUJIFILM_XE5.id

/** 背景模糊强度上限（UI 滑块范围与 store 钳制共用） */
export const CAMERA_BLUR_MAX = 100
/** 默认模糊强度：线性拖影取 0.3× 模糊轴边长（100% ≈ 0.6×，见 geometry 的 CAMERA_BLUR_FULL） */
export const CAMERA_BLUR_DEFAULT = 50

/** 模糊类型选项（UI 下拉与文案） */
export const CAMERA_BLUR_TYPES: ReadonlyArray<{ value: CameraBlurType; label: string }> = [
  { value: 'linear', label: '线性拖影' },
  { value: 'gaussian', label: '高斯模糊' },
]

/** 与照片无关的样式默认值（是否保留原图区块 / 模糊类型与强度 / 相机名与四项参数的显隐） */
export const CAMERA_STYLE_DEFAULTS = {
  showOriginal: true,
  blurType: 'linear' as CameraBlurType,
  blur: CAMERA_BLUR_DEFAULT,
  showName: true,
  showFocal: true,
  showAperture: true,
  showShutter: true,
  showIso: true,
} as const

export function findCameraModel(id: string): CameraModel | undefined {
  return CAMERA_MODELS.find((m) => m.id === id)
}

export function getCameraModel(id: string): CameraModel {
  const model = findCameraModel(id)
  if (!model) throw new Error(`未知相机机型: ${id}`)
  return model
}

/** 设备名归一化：只保留小写字母与数字（去空白、连字符、标点，忽略大小写） */
export function normalizeDeviceKey(device: string): string {
  return device.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * 按 EXIF 设备名匹配机型：归一化后以某个别名为结尾即命中。
 * 例：「FUJIFILM X-E5」→ X-E5；「NIKON Z f」→ Z f；「RICOH IMAGING COMPANY, LTD. GR III」→ GR III。
 * 「GR IIIx」不以 griii 结尾，不会被误判成 GR III。
 */
export function matchCameraModel(device: string): CameraModel | null {
  const key = normalizeDeviceKey(device)
  if (!key) return null
  return CAMERA_MODELS.find((m) => m.aliases.some((a) => key.endsWith(a))) ?? null
}

/**
 * 拍摄参数行片段：焦段 · 光圈 · 快门 · ISO。
 * 每项独立显隐：对应开关为 false 时跳过；开关缺省（未提供）视为显示。
 * 去除首尾空白，文案留空的项同样跳过（四项全跳过时整行不显示）。
 */
export function cameraParamSegments(
  settings: Pick<CameraSettings, 'focal' | 'aperture' | 'shutter' | 'iso'> &
    Partial<Pick<CameraSettings, 'showFocal' | 'showAperture' | 'showShutter' | 'showIso'>>,
): string[] {
  const items: Array<[boolean | undefined, string]> = [
    [settings.showFocal, settings.focal],
    [settings.showAperture, settings.aperture],
    [settings.showShutter, settings.shutter],
    [settings.showIso, settings.iso],
  ]
  return items
    .filter(([visible]) => visible !== false)
    .map(([, text]) => (typeof text === 'string' ? text.trim() : ''))
    .filter(Boolean)
}
