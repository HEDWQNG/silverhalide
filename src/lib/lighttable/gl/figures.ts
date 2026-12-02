/** 观片台刻度尺的数字图集：用 2D canvas 画 1–29 的数字（白字透明底，着色器取 alpha 当墨量），作为台面着色器的 uFigures 纹理 */

import { FIGURE_COLS, FIGURE_ROWS } from './shaders'

/** 图集每格像素（6 列 × 192 px、5 行 × 128 px → 1152 × 640） */
export const FIGURE_CELL_PX = { width: 192, height: 128 } as const
/** 图集写的数字个数（30 格只写 1–29） */
export const FIGURE_COUNT = FIGURE_COLS * FIGURE_ROWS - 1
/** 系统无衬线字体栈（与刻度尺观感一致，不引入 Web 字体） */
const FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif'
/** 字重 */
const FONT_WEIGHT = 500
/** 量数字盒高时用的字号 */
const PROBE_FONT_PX = 100
/** 目标：数字盒高（ascent + descent）按此缩放 → 100 px 下盒高 ≈ 72 px 时字号 ≈ 107 px，数字约 77 px 高占 128 px 格 */
const TARGET_BOX_SUM = 7680
/** 量不到 actualBoundingBox 时的兜底：数字高约为字号的 0.72 */
const FALLBACK_BOX_RATIO = 0.72

/** 图集画布像素尺寸 */
export function figureAtlasSize(): { width: number; height: number } {
  return { width: FIGURE_COLS * FIGURE_CELL_PX.width, height: FIGURE_ROWS * FIGURE_CELL_PX.height }
}

/** 数字在字号 fontPx 下的盒高（ascent + descent）；量不到时按 0.72 倍估算 */
function digitBoxHeight(ctx: CanvasRenderingContext2D, fontPx: number): { ascent: number; descent: number } {
  const m = ctx.measureText('0123456789')
  const a = m.actualBoundingBoxAscent
  const d = m.actualBoundingBoxDescent
  if (Number.isFinite(a) && Number.isFinite(d) && a + d > 0) return { ascent: a, descent: d }
  return { ascent: fontPx * FALLBACK_BOX_RATIO, descent: 0 }
}

/** 在 2D 画布上画数字图集：每格居中写一个数字（textAlign center、基线按 ascent − descent 居中） */
export function drawFigureAtlas(ctx: CanvasRenderingContext2D): void {
  const size = figureAtlasSize()
  ctx.clearRect(0, 0, size.width, size.height)
  ctx.font = `${FONT_WEIGHT} ${PROBE_FONT_PX}px ${FONT_STACK}`
  const probe = digitBoxHeight(ctx, PROBE_FONT_PX)
  const fontPx = TARGET_BOX_SUM / (probe.ascent + probe.descent)
  ctx.font = `${FONT_WEIGHT} ${fontPx}px ${FONT_STACK}`
  const box = digitBoxHeight(ctx, fontPx)
  const baseline = (FIGURE_CELL_PX.height + box.ascent - box.descent) / 2
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  for (let i = 1; i <= FIGURE_COUNT; i++) {
    const col = (i - 1) % FIGURE_COLS
    const row = Math.floor((i - 1) / FIGURE_COLS)
    ctx.fillText(String(i), col * FIGURE_CELL_PX.width + FIGURE_CELL_PX.width / 2, row * FIGURE_CELL_PX.height + baseline)
  }
}

/** 建一张画好数字的图集画布（上传为纹理后调用方可立即丢弃） */
export function createFigureAtlas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const size = figureAtlasSize()
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('观片台数字图集：拿不到 2D 画布上下文。')
  drawFigureAtlas(ctx)
  return canvas
}
