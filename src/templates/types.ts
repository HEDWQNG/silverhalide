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
 * Color Walk 海报画布规格（px）。
 * w 为设计基准宽（字号按它缩放）；h 仅作入口卡片占位参考，
 * 实际输出高度由裁剪区比例与分割比例动态计算。不走胶片齿孔渲染。
 */
export interface PosterSpec {
  /** 基准画布宽 */
  w: number
  /** 参考画布高（非固定输出高度） */
  h: number
}

/**
 * 边框模板。
 * 全齿孔模板：成像覆盖整个 frame（含齿孔区），无黑边；
 * 黑边模板：imageArea 定义中央标准比例成像区，其余为 baseFill 片基，
 * 齿孔仅落黑带内（edgeCut 外裁样式），无边字。
 * 方形模板：square 定义白框/黑线百分比，无齿孔（perf 缺省），frame 恒 1:1。
 * 海报模板（Color Walk）：poster 定义画布尺寸，由独立编辑页渲染，不参与胶片批量流程。
 */
export interface FilmTemplate {
  id: string
  name: string
  /** 紧凑控件显示名（如 135 全孔 / XPan 黑边） */
  shortName: string
  /** 整框尺寸（mm，含帧间间隙与黑带），决定导出画布比例；方形模板为 1:1 占位 */
  frame: { w: number; h: number }
  /** 齿孔规格；方形模板无齿孔，缺省 */
  perf?: PerfSpec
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
  /** Color Walk 海报画布规格；存在时由独立编辑页渲染，不进入胶片批量流程 */
  poster?: PosterSpec
}