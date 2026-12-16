import type { FilmTemplate, PerfStyleId } from './types'
import { CAMERA_STYLE_DEFAULTS, DEFAULT_CAMERA_ID } from './cameras'

/**
 * KS-1866 标准齿孔（135 规格胶片通用）。
 * 真实齿孔为竖向长条：1.98mm 宽 × 2.79mm 高，
 * 竖直侧边平直，上下边为外凸浅圆弧（弧高约 0.4mm），不是圆角矩形。
 */
const KS_1866 = {
  w: 1.98,
  h: 2.79,
  pitch: 4.75,
  arcRise: 0.4,
  edgeMargin: 2.0,
}

/** 齿孔样式规格表：只管孔形、孔色与基础孔尺寸；孔距 / 距片边 / 孔数 / 外裁仍归各模板 */
export const PERF_STYLES: Record<
  PerfStyleId,
  { w: number; h: number; arcRise?: number; radius?: number; fill: string }
> = {
  1: { w: 1.98, h: 2.79, arcRise: 0.4, fill: '#ffffff' },
  2: { w: 1.95, h: 2.77, radius: 0.4, fill: '#ffffff' },
}

/** 齿孔样式2 规格表的基准孔距（mm）：其他模板按「该模板孔距 ÷ 4.75」缩放 */
export const PERF_STYLE_PITCH = 4.75

/** 135 全孔：36.75×35mm 成像铺满含齿孔区（1.05:1 = 21:20），白孔叠成像，每帧 8 孔 */
export const FILM_135: FilmTemplate = {
  id: 'film-135',
  name: '135 全孔',
  shortName: '135 全孔',
  frame: { w: 36.75, h: 35 },
  perf: { ...KS_1866, count: 8 },
  holeFill: '#ffffff',
  orientation: 'landscape',
}

/** XPan 全孔：65×35mm 成像铺满含齿孔区（13:7），白孔叠成像，每帧约 13 孔 */
export const XPAN: FilmTemplate = {
  id: 'xpan',
  name: 'XPan 全孔',
  shortName: 'XPan 全孔',
  frame: { w: 65, h: 35 },
  perf: { ...KS_1866, count: 13 },
  holeFill: '#ffffff',
  orientation: 'landscape',
}

/**
 * 65:24 全孔：宽幅全齿孔，整框（含上下齿孔）即 65×24mm（65:24 ≈ 2.71:1）。
 * 齿孔以 XPan 全孔（65×35）的短边为基准等比缩放 24/35：
 * 孔宽/孔高/孔距/弧高/边距同比例缩小，孔数按 13×35/24≈18.96 取 19，
 * 使齿孔在画面中的视觉占比与 XPan 全孔一致。
 */
const PERF_SCALE_65_24 = 24 / 35

export const XPAN_65_24: FilmTemplate = {
  id: 'xpan-65-24',
  name: '65:24 全孔',
  shortName: '65:24 全孔',
  frame: { w: 65, h: 24 },
  perf: {
    w: KS_1866.w * PERF_SCALE_65_24,
    h: KS_1866.h * PERF_SCALE_65_24,
    pitch: KS_1866.pitch * PERF_SCALE_65_24,
    arcRise: KS_1866.arcRise * PERF_SCALE_65_24,
    edgeMargin: KS_1866.edgeMargin * PERF_SCALE_65_24,
    count: Math.round(13 / PERF_SCALE_65_24),
  },
  holeFill: '#ffffff',
  orientation: 'landscape',
}

/**
 * 135 黑边（黑底外裁孔）：36×24mm 标准 3:2 成像，整框 38×26mm
 * （左右各 1mm 黑边、上下 1.0mm 黑带，四边等厚；孔→画面留黑 ≈0.41mm），每帧 8 孔，无边字。
 * 齿孔外裁样式（参考 ex2.jpg）：孔排外移 2.2mm 被画布裁切，仅露内侧 0.59mm。
 * 整框高为风格化比例（以 ex2 裁切扫描校准为基准，按用户要求黑带 1.0mm 等于侧黑边），非物理 35mm 片高。
 * 齿孔默认样式2（perf.style=2，圆角竖长孔）：这里仍是 KS-1866 基础几何，孔形由 withPerfSettings 按模板默认样式物化。
 */
export const FILM_135_NORMAL: FilmTemplate = {
  id: 'film-135-normal',
  name: '135 黑边',
  shortName: '135 黑边',
  frame: { w: 38, h: 26 },
  imageArea: { w: 36, h: 24 },
  perf: { ...KS_1866, count: 8, edgeCut: 2.2, style: 2 },
  holeFill: '#ffffff',
  baseFill: '#000',
  orientation: 'landscape',
}

/**
 * XPan 黑边（黑底外裁孔）：65×24mm 宽幅成像，整框 67×26mm（上下 1.0mm 黑带，四边等厚），每帧 14 孔，无边字。
 * 齿孔外裁样式同 135 黑边（参考 ex2.jpg）：孔排外移 2.2mm，仅露内侧 0.59mm，孔→画面留黑 ≈0.41mm。
 * 孔排总长 (14-1)×4.75+1.98 = 63.73mm < 67mm，居中后端孔完整，端留黑 1.635mm（< 孔宽 1.98mm）；
 * 纵向时孔排沿 67mm 轴，上下端留黑同样 1.635mm。
 * 齿孔默认样式2（perf.style=2，圆角竖长孔）：这里仍是 KS-1866 基础几何，孔形由 withPerfSettings 按模板默认样式物化。
 */
export const XPAN_NORMAL: FilmTemplate = {
  id: 'xpan-normal',
  name: 'XPan 黑边',
  shortName: 'XPan 黑边',
  frame: { w: 67, h: 26 },
  imageArea: { w: 65, h: 24 },
  perf: { ...KS_1866, count: 14, edgeCut: 2.2, style: 2 },
  holeFill: '#ffffff',
  baseFill: '#000',
  orientation: 'landscape',
}

/**
 * 135胶片条（原名「135 黑边全齿孔」）：至少 3 张图排成一条 35mm 胶片条，黑色片基 + 上下两排完整齿孔，无边字。
 * 几何口径：片宽 35mm、帧距 38mm（frame.w，即整框宽）、画幅 36×24mm 垂直居中（黑缝 2mm）、
 * 完整 KS-1866 孔（距片边 2.0mm、不外裁）、每帧 8 孔且孔排居中于画幅——8 × 4.75 = 38 = 帧距，
 * 整条胶片上的孔连续等距。frame 仅是单帧占位，实际输出随张数与两侧保留宽度变化。
 * 由独立编辑页（FilmStripPage）渲染：既能导出整条拼接长图，又能导出当前选中图的截取图（两侧露出相邻图）。
 */
export const FILM_135_STRIP: FilmTemplate = {
  id: 'film-135-strip',
  name: '135片条',
  shortName: '135片条',
  frame: { w: 38, h: 35 },
  imageArea: { w: 36, h: 24 },
  perf: { ...KS_1866, count: 8 },
  holeFill: '#ffffff',
  baseFill: '#000',
  orientation: 'landscape',
  strip: true,
}

/** 方形滑块上限（占画布边长百分比）：UI 滑块范围与 store 钳制共用 */
export const SQUARE_MARGIN_MAX = 20
export const SQUARE_LINE_MAX = 2

/** 齿孔边缘柔化度默认值与上限（0..100，50 为自然透扫默认观感） */
export const PERF_SOFTNESS_DEFAULT = 50
export const PERF_SOFTNESS_MAX = 100

/**
 * 大师边框1（边框一，方形黑线）：1:1 白框 + 图片边缘黑色线条，无齿孔无边字。
 * 默认值按 ex4.jpg 实测校准：窄白边（长边两端）2.4%、黑线 0.45%；
 * 宽白边由图片比例自动导出（3:2 时约 17.3%）。
 */
export const SQUARE_LINE: FilmTemplate = {
  id: 'square-line',
  name: '大师边框1',
  shortName: '大师边框1',
  frame: { w: 1, h: 1 },
  holeFill: '#ffffff',
  orientation: 'landscape',
  square: { marginPct: 2.4, linePct: 0.45, line: true },
}

/** 大师边框2（边框二，方形白框）：与大师边框1唯一区别 = 图片边缘无黑色线条 */
export const SQUARE_PLAIN: FilmTemplate = {
  id: 'square-plain',
  name: '大师边框2',
  shortName: '大师边框2',
  frame: { w: 1, h: 1 },
  holeFill: '#ffffff',
  orientation: 'landscape',
  square: { marginPct: 2.4, linePct: 0.45, line: false },
}

/**
 * ColorWalk 海报模板：以 1000px 设计宽为基准，上半渐变取色区放标题/日期/设备、
 * 下半完整展示裁剪后的照片。输出高度由裁剪区比例与分割比例动态决定，不再固定 5:7；
 * frame/poster 里的 1400 仅为入口卡片的占位参考值。
 * 不参与胶片齿孔/批量流程，由独立编辑页（ColorWalkPage）渲染；登记在画廊里供入口选择。
 */
export const COLOR_WALK: FilmTemplate = {
  id: 'color-walk',
  name: 'ColorWalk',
  shortName: 'ColorWalk',
  frame: { w: 1000, h: 1400 },
  holeFill: '#ffffff',
  orientation: 'landscape',
  poster: { w: 1000, h: 1400 },
}

/**
 * 相机相框：成图 = 原图区块 + 相机区块（竖图左右分栏、横图上下分栏，原图区块可关闭）。
 * 相机区块背景是加了动态模糊的原图，中央嵌一台相机（屏幕里显示原图），
 * 下方为相机名与拍摄参数（默认读 EXIF，可显隐、可编辑）。
 * 输出比例随裁剪区与「保留原图区块」动态变化，frame 的 3:2 仅为入口卡片占位；
 * camera 里与照片无关的字段是样式默认值，文案默认值由各图 EXIF 推导（lib/cameraSettings）。
 */
export const CAMERA_FRAME: FilmTemplate = {
  id: 'camera-frame',
  name: '相机相框',
  shortName: '相机相框',
  frame: { w: 3, h: 2 },
  holeFill: '#ffffff',
  orientation: 'landscape',
  camera: {
    cameraId: DEFAULT_CAMERA_ID,
    ...CAMERA_STYLE_DEFAULTS,
    name: '',
    focal: '',
    aperture: '',
    shutter: '',
    iso: '',
  },
}

/** 胶片类模板：编辑页「本图边框」下拉只列这些（ColorWalk 有独立编辑页，不混入） */
export const TEMPLATES: FilmTemplate[] = [
  FILM_135,
  XPAN,
  XPAN_65_24,
  FILM_135_NORMAL,
  XPAN_NORMAL,
  SQUARE_LINE,
  SQUARE_PLAIN,
  CAMERA_FRAME,
]

/**
 * 入口画廊展示的全部模板：8 种逐张边框 + 胶片条（135胶片条，独立编辑页，
 * 排在「XPan 黑边」之后）+ ColorWalk 海报。胶片条与 ColorWalk 只在画廊登记，不进 TEMPLATES。
 * 画廊顺位与编辑页「本图边框」下拉（TEMPLATES）相互独立：这里「135 全孔」排第三。
 */
export const GALLERY_TEMPLATES: FilmTemplate[] = [
  XPAN,
  XPAN_65_24,
  FILM_135,
  FILM_135_NORMAL,
  XPAN_NORMAL,
  FILM_135_STRIP,
  SQUARE_LINE,
  SQUARE_PLAIN,
  CAMERA_FRAME,
  COLOR_WALK,
]

export function getTemplate(id: string): FilmTemplate {
  const t = GALLERY_TEMPLATES.find((t) => t.id === id)
  if (!t) throw new Error(`未知模板: ${id}`)
  return t
}
