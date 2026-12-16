import { useEffect, useState } from 'react'

/**
 * 预览渲染分辨率估算：按画布的展示尺寸（CSS px）× 设备像素比，保证高 DPR / 大屏下预览不发虚。
 *
 * 设计口径：
 * - 各预览仍保留原有的基准长边（单图 1200 / 拼图短边 960），分辨率只升不降，避免小屏回退；
 * - 实际需要的像素数由「画布在版面里能铺到多大」×「DPR」估算；DPR 上限 3，避免极端缩放占用过多内存；
 * - 估算只依赖视口尺寸与 CSS 常量（.app 最大宽 1100、媒体查询 860px、各舞台的 max-height），不依赖 DOM 测量；
 * - 估算偏保守（宁大勿小）时可以接受少量过采样，因为每档都有硬上限（长边 2400 / 长拼图 4096）。
 */

/** 单图预览（胶片/方形/相机相框、ColorWalk、135片条截取图）长边基准（与旧版一致） */
export const PREVIEW_BASE_LONG_EDGE = 1200
/** 单图预览长边上限：覆盖 4K / Retina 大屏，又控制单帧像素量 */
export const PREVIEW_MAX_LONG_EDGE = 2400
/** 拼图 / 长拼图预览短边（或固定轴）基准（与旧版一致） */
export const COLLAGE_BASE_SHORT_EDGE = 960
/** 拼图 / 长拼图预览短边上限 */
export const COLLAGE_MAX_SHORT_EDGE = 2400
/** 预览使用的 DPR 上限：超高 DPR 手机不再无限放大位图 */
export const PREVIEW_DPR_CAP = 3
/** 长拼图预览长边上限：防止竖向长图预览占用过大画布内存 */
export const PREVIEW_MAX_LONG_EDGE_CAP = 4096

/** 与 index.css 布局对应的估算常量（改动布局断点/最大宽度时同步） */
const APP_MAX_WIDTH = 1100
const APP_PADDING_X = 32 // .app 左右各 16
const EDITOR_GAP = 14 // .editor 双栏间距
const PANEL_PADDING_X = 24 // .panel 左右各 12
const STAGE_PADDING_X = 28 // .collage-stage 左右 padding（--stage-mat 10 + 4）
const NARROW_MAX_WIDTH = 860 // 移动端媒体查询断点
const EDITOR_PREVIEW_MAX_HEIGHT = 460 // .preview-canvas max-height

export interface PreviewViewport {
  width: number
  height: number
  dpr: number
}

/** DPR 钳制到 [1, PREVIEW_DPR_CAP]；非法值按 1 */
export function clampPreviewDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) return 1
  return Math.min(PREVIEW_DPR_CAP, Math.max(1, dpr))
}

/** 画布在给定可用盒内按比例 contain 后的显示尺寸（CSS px） */
export function fittedPreviewBox(
  aspect: number,
  availWidth: number,
  availHeight: number,
): { width: number; height: number } {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
  const aw = Number.isFinite(availWidth) ? Math.max(1, availWidth) : 1
  const ah = Number.isFinite(availHeight) ? Math.max(1, availHeight) : 1
  const width = Math.min(aw, ah * a)
  return { width, height: width / a }
}

/** 目标像素尺寸：展示边长 × DPR（向上取整），钳制在 [base, cap] 内；只升不降 */
export function previewEdgeFor(displayCss: number, dpr: number, base: number, cap: number): number {
  const safeCss = Number.isFinite(displayCss) ? Math.max(0, displayCss) : 0
  const needed = Math.ceil(safeCss * clampPreviewDpr(dpr))
  return Math.min(cap, Math.max(base, needed))
}

function appContentWidth(viewport: PreviewViewport): number {
  return Math.max(120, Math.min(APP_MAX_WIDTH, viewport.width) - APP_PADDING_X)
}

/** 拼图/长拼图单个预览容器（全屏时为整个视口）内可用于画布的宽高 */
function stageBox(viewport: PreviewViewport, fullscreen: boolean): { width: number; height: number } {
  if (fullscreen) return { width: Math.max(1, viewport.width), height: Math.max(1, viewport.height) }
  const width = Math.max(80, appContentWidth(viewport) - PANEL_PADDING_X - STAGE_PADDING_X)
  // 移动端媒体查询下拼图预览吸顶且 max-height 收紧到 54dvh
  const heightRatio = viewport.width <= NARROW_MAX_WIDTH ? 0.54 : 0.62
  return { width, height: Math.max(1, viewport.height * heightRatio) }
}

/**
 * 胶片 / 方形 / 相机相框编辑页内联预览（FramedCanvas）长边：
 * 面板内画布受 max-width:100%（双栏半宽 / 单栏全宽）与 max-height:460px 约束；
 * 宽图可铺满面板宽，高图受 460px 限制，取二者较大值做保守估算。
 */
export function framedPreviewMaxEdge(viewport: PreviewViewport): number {
  const inner = appContentWidth(viewport)
  const column = viewport.width > NARROW_MAX_WIDTH ? (inner - EDITOR_GAP) / 2 : inner
  const availWidth = Math.max(80, column - PANEL_PADDING_X)
  const displayLong = Math.max(EDITOR_PREVIEW_MAX_HEIGHT, availWidth)
  return previewEdgeFor(displayLong, viewport.dpr, PREVIEW_BASE_LONG_EDGE, PREVIEW_MAX_LONG_EDGE)
}

/** ColorWalk 效果预览长边：舞台宽固定 ≤380px，画布 max-height 62vh（移动端 52vh） */
export function colorWalkPreviewMaxEdge(viewport: PreviewViewport, aspect: number): number {
  const stageWidth = Math.min(380, Math.max(120, appContentWidth(viewport) - PANEL_PADDING_X))
  const canvasWidth = Math.max(80, stageWidth - 20) // .cw-stage 左右 padding 10
  const maxHeight = viewport.height * (viewport.width <= NARROW_MAX_WIDTH ? 0.52 : 0.62)
  const box = fittedPreviewBox(aspect, canvasWidth, maxHeight)
  return previewEdgeFor(Math.max(box.width, box.height), viewport.dpr, PREVIEW_BASE_LONG_EDGE, PREVIEW_MAX_LONG_EDGE)
}

/** 按长边上限与画布宽高比收短边，避免长图预览超过像素预算（只在高于基准时收敛） */
function capEdgeByLongSide(edge: number, aspect: number, base: number): number {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
  const factor = Math.max(a, 1 / a)
  if (edge > base && edge * factor > PREVIEW_MAX_LONG_EDGE_CAP) {
    return Math.max(base, Math.floor(PREVIEW_MAX_LONG_EDGE_CAP / factor))
  }
  return edge
}

/**
 * 宫格拼图预览短边（传给 renderGridCollage 的 shortEdgeOverride）：
 * 画布 max-height 62vh（移动端 54dvh）；全屏时按整个视口铺满。
 */
export function collagePreviewShortEdge(viewport: PreviewViewport, aspect: number, fullscreen: boolean): number {
  const box = stageBox(viewport, fullscreen)
  const fitted = fittedPreviewBox(aspect, box.width, box.height)
  const displayShort = Math.min(fitted.width, fitted.height)
  const edge = previewEdgeFor(displayShort, viewport.dpr, COLLAGE_BASE_SHORT_EDGE, COLLAGE_MAX_SHORT_EDGE)
  return capEdgeByLongSide(edge, aspect, COLLAGE_BASE_SHORT_EDGE)
}

/**
 * 长拼图预览固定轴（竖拼为宽、横拼为高）：
 * 按画布 aspect 在预览容器内的展示尺寸计算固定轴像素数，并给长边设上限防止竖向长图画布过大。
 */
export function longStitchPreviewCrossEdge(
  viewport: PreviewViewport,
  aspect: number,
  vertical: boolean,
  fullscreen: boolean,
): number {
  const box = stageBox(viewport, fullscreen)
  const fitted = fittedPreviewBox(aspect, box.width, box.height)
  const displayCross = vertical ? fitted.width : fitted.height
  const edge = previewEdgeFor(displayCross, viewport.dpr, COLLAGE_BASE_SHORT_EDGE, COLLAGE_MAX_SHORT_EDGE)
  return capEdgeByLongSide(edge, aspect, COLLAGE_BASE_SHORT_EDGE)
}

/** 135片条截取图预览（CollageStage）长边：左栏 2fr（移动端单栏），画布 max-height 62vh */
export function stripCropPreviewMaxEdge(viewport: PreviewViewport, aspect: number): number {
  const inner = appContentWidth(viewport)
  const column = viewport.width > NARROW_MAX_WIDTH ? ((inner - EDITOR_GAP) * 2) / 3 : inner
  const availWidth = Math.max(80, column - PANEL_PADDING_X - STAGE_PADDING_X)
  const maxHeight = Math.max(1, viewport.height * 0.62)
  const box = fittedPreviewBox(aspect, availWidth, maxHeight)
  return previewEdgeFor(Math.max(box.width, box.height), viewport.dpr, PREVIEW_BASE_LONG_EDGE, PREVIEW_MAX_LONG_EDGE)
}

function readPreviewViewport(): PreviewViewport {
  if (typeof window === 'undefined') return { width: 0, height: 0, dpr: 1 }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  }
}

/** 当前视口尺寸与 DPR；窗口缩放、旋转时更新，供各预览组件重算目标像素尺寸 */
export function usePreviewViewport(): PreviewViewport {
  const [viewport, setViewport] = useState(readPreviewViewport)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const update = () => setViewport(readPreviewViewport())
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
    }
  }, [])
  return viewport
}
