/** 分享图：成图版式（纯函数）、品牌条绘制（ctx 作参数）、分享 / 复制 / 保存的浏览器动作 */

import { loadImage } from '../image'
import { canvasToBlob } from '../render'
import { saveOutput, type SaveTarget } from '../save'

/** 成图长边 */
export const SHARE_LONG_SIDE = 2400
/** 导出「画布区域」（当前视口）时的成图长边 */
export const SHARE_VIEW_LONG_SIDE = 2400
export const SHARE_JPEG_QUALITY = 0.92
export const SHARE_FILE_NAME = 'silverhalide-light-table.jpg'
// 留白从「发光面」边缘量起（与参考站一致；参考站实测成图 2400×2073 / 1568×2400）
/** 左右留白 */
export const SHARE_SIDE_MARGIN_MM = 14
/** 顶部留白 */
export const SHARE_TOP_MARGIN_MM = 14
/** 台面以下整条：留白 14 + 间距 12 + 品牌条 30 */
export const SHARE_BOTTOM_BAND_MM = 56
/** 品牌条顶部距发光面下缘 */
export const SHARE_BRAND_OFFSET_MM = 26
/** 品牌条高度 */
export const SHARE_BRAND_HEIGHT_MM = 30

export const SHARE_TITLE_COLOR = '#1d1d1f'
export const SHARE_TAGLINE_COLOR = '#6e6e73'
/** 底色：与渲染器的桌面色一致，场景图缺失或透明时兜底 */
export const SHARE_BACKGROUND = '#eaeaec'
/** 品牌文案（与 README 标题一致） */
export const SHARE_TITLE = 'Silverhalide'
export const SHARE_TAGLINE = '创意胶片边框与拼图'
/** 品牌图标：public/ 下的静态资源，随构建输出；相对路径以适应 base: './' */
export const SHARE_ICON_SRC = './pwa-192.png'
/** 分享面板标题 */
export const SHARE_DIALOG_TITLE = '观片台'

/** 图标高度占品牌条高度的比例 */
const ICON_RATIO = 0.6
/** 标题 / 标语字号占品牌条高度的比例（参考站 6 mm / 3.5 mm，条高 30 mm） */
const TITLE_RATIO = 0.2
const TAGLINE_RATIO = 0.117
const FONT_FAMILY = '-apple-system, "PingFang SC", "Helvetica Neue", "Segoe UI", sans-serif'

export interface ShareLayout {
  /** px/mm */
  scale: number
  /** 成图像素尺寸，长边 = SHARE_LONG_SIDE（取整后可能差 1 px） */
  width: number
  height: number
  /** 渲染器要渲染的世界矩形（mm，原点在发光面中心、y 向上） */
  rect: { left: number; right: number; bottom: number; top: number }
  /** 品牌条顶部在成图里的 y（px） */
  brandTop: number
  /** 品牌条高度（px） */
  brandHeight: number
}

export interface ShareBrand {
  title: string
  tagline: string
  icon: HTMLImageElement | null
}

/** 成图版式：发光面 (light.width × light.height) 四周留白、底部品牌条；长边 = SHARE_LONG_SIDE */
export function shareLayout(light: { width: number; height: number }): ShareLayout {
  const mmWidth = light.width + 2 * SHARE_SIDE_MARGIN_MM
  const mmHeight = light.height + SHARE_TOP_MARGIN_MM + SHARE_BOTTOM_BAND_MM
  const scale = SHARE_LONG_SIDE / Math.max(mmWidth, mmHeight)
  return {
    scale,
    width: Math.round(mmWidth * scale),
    height: Math.round(mmHeight * scale),
    rect: {
      left: -(light.width / 2 + SHARE_SIDE_MARGIN_MM),
      right: light.width / 2 + SHARE_SIDE_MARGIN_MM,
      bottom: -(light.height / 2 + SHARE_BOTTOM_BAND_MM),
      top: light.height / 2 + SHARE_TOP_MARGIN_MM,
    },
    brandTop: (light.height + SHARE_TOP_MARGIN_MM + SHARE_BRAND_OFFSET_MM) * scale,
    brandHeight: SHARE_BRAND_HEIGHT_MM * scale,
  }
}

/**
 * 当前视口（lighttable__canvas 区域）→ 离屏渲染比例（px/mm）：成图长边 = SHARE_VIEW_LONG_SIDE px。
 * viewWidth / viewHeight 是舞台的 CSS px，pxPerMm 是当前视图的缩放；视口世界长边 = 长边 CSS px / pxPerMm。
 */
export function viewShareScale(viewWidth: number, viewHeight: number, pxPerMm: number): number {
  if (!(viewWidth > 0) || !(viewHeight > 0) || !(pxPerMm > 0)) return 0
  const worldLong = Math.max(viewWidth, viewHeight) / pxPerMm
  return SHARE_VIEW_LONG_SIDE / worldLong
}

/** 分享对话框的按钮可用性（纯函数，便于测试）：canShareFiles / canCopy 由页面用 canShareFile / canCopyImages 探测 */
export function shareSupport(input: {
  canShareFiles: boolean
  canCopy: boolean
  touch: boolean
  inAppBrowser: boolean
}): { share: boolean; copy: boolean; save: boolean; longPressSave: boolean } {
  return {
    share: input.canShareFiles,
    copy: !input.touch && input.canCopy,
    save: !input.inAppBrowser,
    longPressSave: input.inAppBrowser,
  }
}

/** 微信 / 微博 / QQ / 钉钉 / 支付宝内置浏览器 */
export function isInAppBrowser(ua: string): boolean {
  return /MicroMessenger|Weibo|QQ\/|DingTalk|AlipayClient/i.test(ua)
}

/** 绘制：铺底 → 画入台面图 → 品牌条（图标 + 标题 + 标语）；右侧留空 */
export function paintShare(ctx: CanvasRenderingContext2D, scene: CanvasImageSource, layout: ShareLayout, brand: ShareBrand): void {
  ctx.fillStyle = SHARE_BACKGROUND
  ctx.fillRect(0, 0, layout.width, layout.height)
  // 渲染器 renderWorldRect 的像素尺寸向上取整，可能比版式多 1 px：显式按版式尺寸绘制，避免右/下缘被裁
  ctx.drawImage(scene, 0, 0, layout.width, layout.height)

  const { brandTop, brandHeight, scale } = layout
  let textX = SHARE_SIDE_MARGIN_MM * scale
  if (brand.icon) {
    const size = brandHeight * ICON_RATIO
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.22)'
    ctx.shadowBlur = size * 0.12
    ctx.shadowOffsetY = size * 0.04
    ctx.drawImage(brand.icon, textX, brandTop + (brandHeight - size) / 2, size, size)
    ctx.restore()
    textX += size * 1.2
  }
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = SHARE_TITLE_COLOR
  ctx.font = `600 ${brandHeight * TITLE_RATIO}px ${FONT_FAMILY}`
  ctx.fillText(brand.title, textX, brandTop + brandHeight * 0.45)
  ctx.fillStyle = SHARE_TAGLINE_COLOR
  ctx.font = `400 ${brandHeight * TAGLINE_RATIO}px ${FONT_FAMILY}`
  ctx.fillText(brand.tagline, textX, brandTop + brandHeight * 0.68)
}

/** 在同尺寸画布上合成分享图；scene 是渲染器 renderWorldRect(layout.rect, layout.scale) 的产物 */
export function composeShareCanvas(scene: HTMLCanvasElement, layout: ShareLayout, brand: ShareBrand): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  paintShare(ctx, scene, layout, brand)
  return canvas
}

/** 浏览器能否把这张图交给系统分享面板（Web Share Level 2） */
export function canShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false
  return navigator.canShare({ files: [file] }) === true
}

/** 非安全上下文（app:// / file://）与旧浏览器下 clipboard 或 ClipboardItem 可能缺失 */
export function canCopyImages(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  )
}

/** 加载品牌图标；失败不画（返回 null，原因写入 console） */
export async function loadBrandIcon(url: string = SHARE_ICON_SRC): Promise<HTMLImageElement | null> {
  try {
    return await loadImage(url)
  } catch (e) {
    console.warn(`观片台：品牌图标加载失败（${url}）`, e)
    return null
  }
}

/** 成图 → JPEG 0.92 → File；编码失败抛错（对话框显示失败态） */
export async function makeShareFile(canvas: HTMLCanvasElement): Promise<File> {
  const blob = await canvasToBlob(canvas, 'jpeg', SHARE_JPEG_QUALITY)
  return new File([blob], SHARE_FILE_NAME, { type: 'image/jpeg' })
}

/** 系统分享面板；用户取消不算失败（返回 'cancelled'），其它错误带上下文向上抛 */
export async function shareImage(file: File): Promise<'shared' | 'cancelled'> {
  try {
    await navigator.share({ files: [file], title: SHARE_DIALOG_TITLE })
    return 'shared'
  } catch (e) {
    if (e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message))) return 'cancelled'
    throw new Error(`分享失败：${e instanceof Error ? e.message : String(e)}`)
  }
}

/** 复制 PNG（无 JPEG 压缩）；ClipboardItem 用 Promise 形式兼容 Safari。不可用或失败返回 false（界面提示改用保存） */
export async function copyCanvasAsPng(canvas: HTMLCanvasElement): Promise<boolean> {
  if (!canCopyImages()) return false
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasToBlob(canvas, 'png') })])
    return true
  } catch (e) {
    console.warn('观片台：复制图片失败', e)
    return false
  }
}

/** 保存图片：saveOutput 自动覆盖桌面下载 / iOS 分享 / macOS 桥 / 安卓相册 */
export function saveShareImage(blob: Blob): Promise<SaveTarget> {
  return saveOutput(blob, SHARE_FILE_NAME)
}
