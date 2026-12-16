/** 矩形区域（像素或毫米，视上下文而定） */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 齿孔规格（单位 mm，KS-1866 标准齿孔） */
export interface PerfSpec {
  /** 沿片长方向（水平）孔宽 */
  w: number
  /** 垂直片长方向（竖直）孔高 */
  h: number
  /** 孔间距（pitch） */
  pitch: number
  /** 上下边圆弧的弧高（拱起高度）；竖直侧边平直，整体非圆角矩形 */
  arcRise: number
  /** 孔外缘距胶片边缘距离（edgeCut 缺省时生效） */
  edgeMargin: number
  /** 每帧齿孔数（上下各一排） */
  count: number
  /**
   * 外裁量（mm，ex2.jpg 外裁样式）：>0 时孔排整体外移，外侧 edgeCut 落画布外被裁切，
   * 仅露内侧（直边+外凸弧底）：横向露出高度 h-edgeCut，纵向（orientTemplate 交换宽高后）
   * 露出宽度 w-edgeCut；缺省走 edgeMargin 完整孔形排布。
   */
  edgeCut?: number
  /**
   * 齿孔边缘柔化度（0..100，默认 50）：控制物理冲孔边缘羽化过渡与扫描背光微漫射光晕强度。
   */
  softness?: number
  /** 默认齿孔样式；缺省 = 1（现有孔形），2 = 圆角竖长孔（135 黑边 / XPan 黑边默认 2） */
  style?: PerfStyleId
  /** 有值 = 圆角矩形孔（齿孔样式2）；缺省 = 现有 KS-1866 弧边孔形（样式1） */
  shape?: 'rounded'
  /** 圆角半径（mm，仅 shape='rounded' 时生效）；尺寸已按模板孔距比例物化 */
  radius?: number
}

/** 齿孔样式：1 = 现有孔形，2 = 圆角竖长孔；两种样式的孔色一致（纯白） */
export type PerfStyleId = 1 | 2

/** 胶片光晕类型：cinestill-800t = CineStill 800T（红色光晕，现有）；phoenix-200 = PHOENIXⅡ 200（黄色光晕） */
export type HalationType = 'cinestill-800t' | 'phoenix-200'

/**
 * 风格化设置（每张图一份）：HDF 高光柔化、胶片光晕、胶片颗粒三个独立开关，加一个胶片边缘仿真开关。
 * 135片条与 135 / XPan 黑边默认打开边缘仿真，其余开关默认全关；数值字段即使在关闭时也保留数值（0..100）。
 */
export interface StyleSettings {
  hdf: boolean
  /** HDF 高光柔化强度 0..100，默认 40 */
  hdfAmount: number
  halation: boolean
  /** 胶片光晕类型；默认 'cinestill-800t'（CineStill 800T 红色光晕） */
  halationType: HalationType
  /** 胶片光晕强度 0..100，默认 55 */
  halationAmount: number
  grain: boolean
  /** 胶片颗粒粗细 0..100，默认 30 */
  grainSize: number
  /** 胶片颗粒强度 0..100，默认 30 */
  grainStrength: number
  /** 胶片边缘仿真：画幅边缘轻微起伏、柔化与随机缺口（仅黑边类模板与 135片条生效） */
  edgeSimulation: boolean
}

/** 片框方向：landscape 齿孔上下横排，portrait 齿孔左右竖排 */
export type Orientation = 'landscape' | 'portrait'

/** 方向模式：auto 按源图长短边自动识别 */
export type OrientationMode = 'auto' | Orientation

/**
 * 方形白框规格（百分比均占画布边长，输出恒 1:1）。
 * 窄白边 marginPct = 长边方向两端到画布边缘的距离；宽白边由图片比例自动导出。
 * 黑线 linePct 仅在 line=true 时生效（边框一/边框二的唯一区别）。
 */
export interface SquareSpec {
  /** 窄白边厚度（长边方向两端到画布边缘，占画布边长百分比） */
  marginPct: number
  /** 黑色线条厚度（占画布边长百分比） */
  linePct: number
  /** 图片边缘是否有黑色线条 */
  line: boolean
}

/**
 * ColorWalk 海报画布规格（px）。
 * w 为设计基准宽（字号按它缩放）；h 仅作入口卡片占位参考，
 * 实际输出高度由裁剪区比例与分割比例动态计算。不走胶片齿孔渲染。
 */
export interface PosterSpec {
  /** 基准画布宽 */
  w: number
  /** 参考画布高（非固定输出高度） */
  h: number
}

/** 比例矩形（x/y/w/h 均占所在边长的比例，0..1） */
export interface RatioRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * 相机机型的屏幕与素材的关系：
 * - hole：素材里的屏幕玻璃被抠成透明洞（alpha=0），照片绘于素材之下、经洞露出；
 * - overlay：屏幕是不透明的液晶屏，照片绘于素材之上、盖住屏幕区。
 */
export type CameraScreenMode = 'hole' | 'overlay'

/** 背景模糊类型：linear 为沿分栏方向的动态（线性）拖影，gaussian 为各向同性的高斯模糊 */
export type CameraBlurType = 'linear' | 'gaussian'

/**
 * 相机机型：机身背面素材与屏幕区。
 * 素材 URL 与加载在 lib/cameraFrame（模板层保持纯数据，不引入图片资源）。
 */
export interface CameraModel {
  id: string
  /** 显示名（照片没有 EXIF 设备名时的默认相机名） */
  name: string
  /** 素材像素尺寸 */
  width: number
  height: number
  /** 屏幕区（占素材宽高的比例） */
  screen: RatioRect
  /** 屏幕与素材的关系；缺省 hole（透明洞） */
  screenMode?: CameraScreenMode
  /** EXIF 设备名匹配别名（小写字母数字；设备名归一化后以别名结尾即命中） */
  aliases: string[]
  /**
   * 另一种匹配规则：设备名归一化后**包含**任一别名即命中（比 aliases 宽松）。
   * 用于一条产品线共用一个机型素材的情况，例如理光 GR 系列（GR III / GR IIIx / GR II…都算 GR III）。
   */
  contains?: string[]
}

/** 相机相框每图设置；缺省值由照片 EXIF 推导（见 lib/cameraSettings） */
export interface CameraSettings {
  /** 机型 id（templates/cameras） */
  cameraId: string
  /** 保留原图区块（关闭后只输出相机区块） */
  showOriginal: boolean
  /** 背景模糊类型 */
  blurType: CameraBlurType
  /** 背景模糊强度 0..100 */
  blur: number
  /** 显示相机名行 */
  showName: boolean
  /** 相机名文案（默认照片 EXIF 设备名） */
  name: string
  /** 焦段 / 光圈 / 快门 / ISO 四项独立显隐；文案留空时该项同样不显示 */
  showFocal: boolean
  showAperture: boolean
  showShutter: boolean
  showIso: boolean
  /** 焦段 / 光圈 / 快门 / ISO 文案（默认照片 EXIF） */
  focal: string
  aperture: string
  shutter: string
  iso: string
}

/**
 * 边框模板。
 * 全齿孔模板：成像覆盖整个 frame（含齿孔区），无黑边；
 * 黑边模板：imageArea 定义中央标准比例成像区，其余为 baseFill 片基，
 * 齿孔仅落黑带内（edgeCut 外裁样式），无边字。
 * 方形模板：square 定义白框/黑线百分比，无齿孔（perf 缺省），frame 恒 1:1。
 * 相机相框：camera 定义每图设置，输出比例随裁剪区与「保留原图区块」动态变化（frame 仅为占位）。
 * 海报模板（ColorWalk）：poster 定义画布尺寸，由独立编辑页渲染，不参与胶片批量流程。
 * 胶片条模板（strip）：frame 为单帧占位（帧距 × 片宽），imageArea 为画幅，perf 为完整齿孔；
 *   由独立编辑页（FilmStripPage）按张数排成胶片条渲染，不参与胶片批量流程。
 */
export interface FilmTemplate {
  id: string
  name: string
  /** 紧凑控件显示名（如 135 全孔 / XPan 黑边） */
  shortName: string
  /** 整框尺寸（mm，含帧间间隙与黑带），决定导出画布比例；方形模板为 1:1 占位，相机相框为 3:2 占位，胶片条为单帧占位 */
  frame: { w: number; h: number }
  /** 齿孔规格；方形模板无齿孔，缺省 */
  perf?: PerfSpec
  /** 风格化物化结果（由 withStyleSettings 写入；缺省或全关时不走像素处理） */
  styleSettings?: StyleSettings
  /** 风格化颗粒种子（由图片 id 派生，物化时写入模板） */
  styleSeed?: number
  /** 齿孔填充色（须不透明，柔光阴影继承其 alpha）；方形模板为白底色 */
  holeFill: string
  /** 片框方向，决定齿孔排布轴；方形模板决定裁剪比例取源图比例的 max/min */
  orientation: Orientation
  /** 成像区尺寸（mm）；缺省 = 全幅成像（全齿孔模板） */
  imageArea?: { w: number; h: number }
  /** 片基色（黑边模板 '#000'）；缺省回退 holeFill（全齿孔白底） */
  baseFill?: string
  /** 方形白框规格；存在时走方形渲染分支（白底 → 黑线 → 成像） */
  square?: SquareSpec
  /** 相机相框设置；存在时走相机相框分支（原图区块 + 动态模糊背景上嵌相机与拍摄信息） */
  camera?: CameraSettings
  /** ColorWalk 海报画布规格；存在时由独立编辑页渲染，不进入胶片批量流程 */
  poster?: PosterSpec
  /**
   * 胶片条模板标记（135胶片条）：存在时由独立编辑页把多张图排成一条胶片条渲染，
   * 不进入胶片批量流程。几何全部读自模板本身：frame.w 为帧距、frame.h 为片宽、
   * imageArea 为画幅、perf 为完整齿孔（每帧孔排居中于画幅）。
   */
  strip?: boolean
}
