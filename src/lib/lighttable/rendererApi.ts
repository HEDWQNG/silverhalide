/**
 * 观片台渲染器对外接口：控制器、分享模块与测试里的假渲染器只依赖这里（WebGL 2 实现在 gl/renderer.ts 的 LighttableRenderer）。
 * 本文件只有类型与方法签名，不含任何实现。
 */

import type { TableOrientation } from './geometry'

/** 渲染器要画的一张照片：目标状态（渲染器内部按动画趋近，不要求逐帧同步） */
export interface RenderItem {
  id: string
  /** 目标中心（mm，世界坐标） */
  x: number
  y: number
  /** 目标角度（弧度，逆时针为正） */
  rotation: number
  /** 目标尺寸（mm，已含 scale） */
  width: number
  height: number
  /** false = 已离台：渲染器播完离场动画后移除 */
  onTable: boolean
}

/** 手势期间的外观：draggingId 抬起最高、transformingId（旋转 / 缩放中）次之、pressedId 按下微放大 */
export interface RenderGesture {
  draggingId: string | null
  pressedId: string | null
  transformingId: string | null
}

/** 可上传为纹理的位图来源（解码位图 / 图片元素 / 画布） */
export type TextureSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas

/** 视口 uniform：视口中心对应的台面坐标、当前 px/mm 与台面方向 */
export interface ViewUniform {
  cx: number
  cy: number
  pxPerMm: number
  orientation: TableOrientation
}

export interface RendererApi {
  dispose(): void
  /** 画布像素 = CSS 尺寸 × min(dpr, 2)；同时按宽度重算放大镜尺寸与离屏目标大小 */
  resize(widthCss: number, heightCss: number, dpr: number): void
  setView(view: ViewUniform): void
  /**
   * 与 store 对账：新增且 onTable = true → 建视觉对象（presence 0 淡入、lift 0.6 起落）；新增且 onTable = false → 不建（托盘项没有视觉对象）；
   * 目标变化 → 更新目标；onTable 由 true 变 false → 不改 x / y / rotation / width / height 的目标（否则拖到托盘取下时照片会飞回原位），
   * 播离场动画后移除视觉对象但保留纹理；项消失 → 立即移除并释放纹理
   */
  syncItems(items: readonly RenderItem[]): void
  /** 同步上传 / 替换某张照片的纹理：立即 texImage2D + generateMipmap，不排队；返回后调用方即可 close() 位图。多张时由页面逐帧分摊调用 */
  uploadTexture(id: string, source: TextureSource): void
  setGesture(gesture: RenderGesture): void
  /** 手势期间的临时目标（只改位置 / 角度 / 尺寸；松手后由 syncItems 收敛到 store 的值） */
  setTarget(id: string, patch: Partial<Pick<RenderItem, 'x' | 'y' | 'rotation' | 'width' | 'height'>>): void
  /** 指针位置（舞台 CSS px）：决定眩光中心与放大镜位置；null = 指针不在舞台内（放大镜随之隐藏） */
  setPointer(pointer: { x: number; y: number } | null): void
  /** 放大镜可见 = active && 指针在舞台内 */
  setLoupe(active: boolean, touch: boolean): void
  /** 观片镜倍率（2 / 3 / 4）；变化后按新倍率重建离屏目标 */
  setLoupeMagnification(magnification: number): void
  /** 开灯 / 关灯：开灯时播放「先亮到峰值、再缓慢回落到正常亮度」的响应动画 */
  setLamp(on: boolean): void
  setReducedMotion(on: boolean): void
  /** 按需帧循环：每帧先 tick(dt) 再 render(dt)；tick 返回 false 且渲染器自身无动画时自动停 */
  start(tick: ((dtMs: number) => boolean) | null): void
  stop(): void
  isAnimating(): boolean
  /**
   * 把一段世界矩形（mm，原点在发光面中心、y 向上）离屏渲染成 2D canvas（桌面 + 台面 + 照片 + 投影，
   * 不含放大镜 / 选中态 / 界面），pxPerMm 为输出比例。分享图用；上下文丢失或尺寸超限时返回 null
   */
  renderWorldRect(rect: { left: number; right: number; bottom: number; top: number }, pxPerMm: number): HTMLCanvasElement | null
  /** 订阅上下文丢失；返回取消订阅函数 */
  onContextLost(cb: () => void): () => void
  /** 订阅上下文恢复；返回取消订阅函数 */
  onContextRestored(cb: () => void): () => void
}
