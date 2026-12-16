import { CAMERA_BLUR_MAX, CAMERA_BLUR_TYPES, CAMERA_MODELS, getCameraModel } from '../templates/cameras'
import type { CameraBlurType, CameraSettings, FilmTemplate } from '../templates/types'
import { useStore, type ImageItem } from '../store/useStore'

interface CameraFrameSettingsProps {
  item: ImageItem
  /** 已物化有效设置的相机相框模板（camera 规格存在，取值 = 覆盖值 ?? 由自身 EXIF 推导的默认） */
  template: FilmTemplate
}

/** 四项拍摄参数各自的文案字段与显隐字段（顺序即渲染顺序：焦段 · 光圈 · 快门 · ISO） */
const PARAM_FIELDS: ReadonlyArray<{
  key: 'focal' | 'aperture' | 'shutter' | 'iso'
  showKey: 'showFocal' | 'showAperture' | 'showShutter' | 'showIso'
  label: string
}> = [
  { key: 'focal', showKey: 'showFocal', label: '焦段' },
  { key: 'aperture', showKey: 'showAperture', label: '光圈' },
  { key: 'shutter', showKey: 'showShutter', label: '快门' },
  { key: 'iso', showKey: 'showIso', label: 'ISO' },
]

/** 照片是否带可用的 EXIF 文案（设备名或任一拍摄参数）：决定是否提供「恢复 EXIF」 */
function hasExifText(exif: ImageItem['exif']): boolean {
  return !!(exif && (exif.device || exif.focal || exif.aperture || exif.shutter || exif.iso))
}

/**
 * 相机相框设置区（裁剪面板，仅相机相框模板）：
 * 机型 / 模糊类型 / 保留原图区块 → 背景模糊强度滑块 → 相机名显隐/输入 → 四项拍摄参数各自显隐/输入。
 * 所有控件都经 setItemCameraSettings 写入该图覆盖值；被关闭显隐的项只禁用输入框，保留已填内容。
 * 相机名与拍摄参数默认读照片 EXIF，留空即不显示该项；有 EXIF 时可一键恢复。
 */
export function CameraFrameSettings({ item, template }: CameraFrameSettingsProps) {
  const setItemCameraSettings = useStore((s) => s.setItemCameraSettings)
  const spec = template.camera
  if (!spec) return null
  const exif = item.exif
  // 恢复为 EXIF 读出的文案；照片没有设备名时相机名回到当前机型的显示名（与默认值规则一致，避免恢复后相机名行消失）
  const restoreExif = () => {
    if (!exif) return
    const patch: Partial<CameraSettings> = {
      name: exif.device || getCameraModel(spec.cameraId).name,
      focal: exif.focal,
      aperture: exif.aperture,
      shutter: exif.shutter,
      iso: exif.iso,
    }
    setItemCameraSettings(item.id, patch)
  }
  return (
    <div className="camera-settings">
      <div className="camera-settings__row">
        <label className="camera-settings__field">
          <span className="camera-settings__label">机型</span>
          <select
            className="template-select"
            aria-label="相机机型"
            value={spec.cameraId}
            onChange={(e) => setItemCameraSettings(item.id, { cameraId: e.target.value })}
          >
            {CAMERA_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="camera-settings__field">
          <span className="camera-settings__label">模糊</span>
          <select
            className="template-select"
            aria-label="模糊类型"
            value={spec.blurType}
            onChange={(e) =>
              setItemCameraSettings(item.id, { blurType: e.target.value as CameraBlurType })
            }
          >
            {CAMERA_BLUR_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="camera-settings__check">
          <input
            type="checkbox"
            aria-label="保留原图区块"
            checked={spec.showOriginal}
            onChange={(e) => setItemCameraSettings(item.id, { showOriginal: e.target.checked })}
          />
          保留原图区块
        </label>
      </div>
      <label
        className="square-settings__row"
        title={
          spec.blurType === 'gaussian'
            ? '背景做各向同性高斯模糊，0% 为清晰背景'
            : '沿两个区块的排列方向拉出线条拖影，0% 为清晰背景'
        }
      >
        <span className="square-settings__label">背景模糊强度</span>
        <input
          type="range"
          min={0}
          max={CAMERA_BLUR_MAX}
          step={1}
          value={spec.blur}
          onChange={(e) => setItemCameraSettings(item.id, { blur: Number(e.target.value) })}
          aria-label="背景模糊强度"
        />
        <span className="square-settings__value">{Math.round(spec.blur)}%</span>
      </label>
      <div className="camera-settings__row">
        <label className="camera-settings__check">
          <input
            type="checkbox"
            aria-label="显示相机名"
            checked={spec.showName}
            onChange={(e) => setItemCameraSettings(item.id, { showName: e.target.checked })}
          />
          相机名
        </label>
        <input
          className="cw-input"
          type="text"
          aria-label="相机名"
          placeholder="默认读取照片 EXIF，可自定义"
          maxLength={60}
          value={spec.name}
          disabled={!spec.showName}
          onChange={(e) => setItemCameraSettings(item.id, { name: e.target.value })}
        />
      </div>
      <div className="camera-settings__row">
        <div className="camera-settings__params">
          {PARAM_FIELDS.map(({ key, showKey, label }) => (
            <div className="camera-settings__param" key={key}>
              <label className="camera-settings__check">
                <input
                  type="checkbox"
                  aria-label={`显示${label}`}
                  checked={spec[showKey]}
                  onChange={(e) => setItemCameraSettings(item.id, { [showKey]: e.target.checked })}
                />
                {label}
              </label>
              <input
                className="cw-input"
                type="text"
                aria-label={label}
                placeholder={label}
                maxLength={20}
                value={spec[key]}
                disabled={!spec[showKey]}
                onChange={(e) => setItemCameraSettings(item.id, { [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
      </div>
      <p className="camera-settings__hint">
        相机名与拍摄参数默认读照片 EXIF；每项可单独显隐，留空同样不显示。模糊类型可选线性拖影（线条感）或高斯模糊；多图时可用「应用至其他图片」同步机型与版式，文字保留各图自身。
        {hasExifText(exif) ? (
          <button
            type="button"
            className="btn btn--tiny"
            title="把相机名与拍摄参数恢复为照片 EXIF 读出的值"
            onClick={restoreExif}
          >
            恢复 EXIF
          </button>
        ) : (
          '未从照片读到机型与拍摄参数，可手动填写。'
        )}
      </p>
    </div>
  )
}
