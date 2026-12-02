import type { FilmTemplate, Rect } from '../templates/types'
import { CAMERA_MODELS, FUJIFILM_XE5, NIKON_ZF, RICOH_GR3, cameraParamSegments, findCameraModel } from '../templates/cameras'
import { cameraLayout } from '../templates/geometry'
import type { CameraLayout, CameraTextLine } from '../templates/geometry'
import { boxBlurAxis, gaussianBlurAxis, gaussianPlan, motionBlurPlan } from './boxBlur'
import { loadImage } from './image'
// 素材为机身背面 PNG，屏幕玻璃已抠成透明洞；文件名含空格，Vite 会转义成 URL
import fujifilmXe5Url from '../assets/camera/Fujifilm XE5.png'
import nikonZfUrl from '../assets/camera/Nikon Zf.png'
import ricohGr3Url from '../assets/camera/Ricoh GR3.png'

/** 相机素材 URL（按机型 id 登记；换高清素材只需替换文件，不改代码） */
const CAMERA_IMAGES: Record<string, string> = {
  [FUJIFILM_XE5.id]: fujifilmXe5Url,
  [NIKON_ZF.id]: nikonZfUrl,
  [RICOH_GR3.id]: ricohGr3Url,
}

/** 素材加载缓存（按机型 id 存 Promise，并发去重；失败时删掉条目以便重试） */
const imageCache = new Map<string, Promise<HTMLImageElement>>()

/**
 * 加载相机素材：同一机型并发请求共享同一个 Promise；加载失败抛中文错误并清掉缓存，
 * 下次调用会重新尝试。
 */
export function loadCameraImage(cameraId: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(cameraId)
  if (cached) return cached
  const model = findCameraModel(cameraId)
  const url = model ? CAMERA_IMAGES[model.id] : undefined
  if (!model || !url) {
    return Promise.reject(new Error(`相机素材加载失败：${model ? model.name : `未知机型 ${cameraId}`}`))
  }
  const p = loadImage(url).catch((err: unknown) => {
    imageCache.delete(cameraId)
    const reason = err instanceof Error && err.message ? `（${err.message}）` : ''
    throw new Error(`相机素材加载失败：${model.name}${reason}`)
  })
  imageCache.set(cameraId, p)
  return p
}

/** 预载全部机型素材：任何一台失败都不阻断（永不 reject），用到时再按需重试 */
export async function preloadCameraImages(): Promise<void> {
  await Promise.all(CAMERA_MODELS.map((m) => loadCameraImage(m.id).catch(() => undefined)))
}

/** 相机区块背景压暗：叠一层同等不透明度的黑色（ex5 实测相机区块背景亮度约为原图的 0.7 倍） */
export const CAMERA_BG_DIM = 0.28

/** 相机名字体（字重 700）：ex5 的相机名近似 Helvetica / Arial Bold；不随包打包字体文件 */
export const CAMERA_NAME_FONT = "'Helvetica Neue', Helvetica, Arial, 'Segoe UI', Roboto, sans-serif"
/** 拍摄参数字体（字重 500）：系统等宽栈，旧 WebView 不识别 ui-monospace 时依次回退 */
export const CAMERA_PARAM_FONT = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Droid Sans Mono', 'Courier New', monospace"
const CAMERA_NAME_WEIGHT = 700
const CAMERA_PARAM_WEIGHT = 500

/** 文字最大宽度占区块宽度比例（超出按比例缩小字号，保证不越出区块） */
const TEXT_MAX_WIDTH_RATIO = 0.9
/** 文字柔影：很淡的暗色模糊，亮背景下保证可读、暗背景下几乎不可见 */
const TEXT_SHADOW_ALPHA = 0.35
const TEXT_SHADOW_BLUR_RATIO = 0.25

/** 创建离屏画布（无 2D 上下文的环境返回 null）；不从 render.ts 导入，避免循环依赖 */
function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  const ctx = canvas.getContext('2d')
  return ctx ? { canvas, ctx } : null
}

/** 裁剪区按 cover 铺满 box 时实际取用的源图区域（居中裁掉溢出部分） */
function coverRect(crop: Rect, box: Rect): Rect {
  const scale = Math.max(box.width / crop.width, box.height / crop.height)
  const width = box.width / scale
  const height = box.height / scale
  return { x: crop.x + (crop.width - width) / 2, y: crop.y + (crop.height - height) / 2, width, height }
}

/**
 * 逐级减半的降采样链（返回每级画布尺寸，首项即第一级）：
 * 每级只把「再减半仍不低于目标」的那个轴减半（尺寸取 ceil），两轴都不能再减半后
 * 若仍大于目标，则再一次画到目标尺寸（此时倍率 < 2，双线性不走样）。
 * 源本身已不超过目标时，链只剩原尺寸一项（仍需落盘一次供 getImageData）。
 */
function downsampleSteps(srcW: number, srcH: number, targetW: number, targetH: number): [number, number][] {
  const steps: [number, number][] = []
  let w = srcW
  let h = srcH
  for (;;) {
    const nw = Math.ceil(w / 2) >= targetW ? Math.ceil(w / 2) : w
    const nh = Math.ceil(h / 2) >= targetH ? Math.ceil(h / 2) : h
    if (nw === w && nh === h) break
    steps.push([nw, nh])
    w = nw
    h = nh
  }
  if (w > targetW || h > targetH) steps.push([Math.min(w, targetW), Math.min(h, targetH)])
  if (!steps.length) steps.push([w, h])
  return steps
}

/**
 * 生成模糊底图：从 source 的 cover 区域逐级减半降到工作画布（每级 2× 缩小即双线性的盒式平均），
 * getImageData 后交给 apply 做模糊，再 putImageData。不依赖 ctx.filter（兼容旧 iOS Safari / WKWebView）。
 * 第一级直接从 source 画，不建区块全尺寸的中间画布。画布创建失败返回 null（调用方退回直接铺底）。
 */
function buildBlurredTile(
  source: CanvasImageSource,
  cover: Rect,
  targetW: number,
  targetH: number,
  apply: (data: Uint8ClampedArray, width: number, height: number) => void,
): HTMLCanvasElement | null {
  const steps = downsampleSteps(
    Math.max(1, Math.round(cover.width)),
    Math.max(1, Math.round(cover.height)),
    targetW,
    targetH,
  )
  let from: CanvasImageSource = source
  let sx = cover.x
  let sy = cover.y
  let sw = cover.width
  let sh = cover.height
  let work: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null
  for (const [tw, th] of steps) {
    work = createCanvas(tw, th)
    if (!work) return null
    work.ctx.imageSmoothingQuality = 'high'
    work.ctx.drawImage(from, sx, sy, sw, sh, 0, 0, tw, th)
    from = work.canvas
    sx = 0
    sy = 0
    sw = tw
    sh = th
  }
  if (!work) return null
  const image = work.ctx.getImageData(0, 0, work.canvas.width, work.canvas.height)
  apply(image.data, image.width, image.height)
  work.ctx.putImageData(image, 0, 0)
  return work.canvas
}

/** 按模糊类型生成底图：线性沿分栏方向做盒式拖影，高斯两轴各做一次可分离卷积 */
function buildBlurTile(
  source: CanvasImageSource,
  cover: Rect,
  blur: CameraLayout['blur'],
  axisLen: number,
  crossLen: number,
): HTMLCanvasElement | null {
  if (blur.type === 'gaussian') {
    const plan = gaussianPlan(axisLen, crossLen, blur.length)
    if (!plan) return null
    const [targetW, targetH] =
      blur.axis === 'x' ? [plan.axisSize, plan.crossSize] : [plan.crossSize, plan.axisSize]
    const [sigmaX, sigmaY] = blur.axis === 'x' ? [plan.sigmaAxis, plan.sigmaCross] : [plan.sigmaCross, plan.sigmaAxis]
    return buildBlurredTile(source, cover, targetW, targetH, (data, w, h) => {
      gaussianBlurAxis(data, w, h, 'x', sigmaX)
      gaussianBlurAxis(data, w, h, 'y', sigmaY)
    })
  }
  const plan = motionBlurPlan(axisLen, crossLen, blur.length)
  if (!plan) return null
  const [targetW, targetH] =
    blur.axis === 'x' ? [plan.axisSize, plan.crossSize] : [plan.crossSize, plan.axisSize]
  return buildBlurredTile(source, cover, targetW, targetH, (data, w, h) => {
    boxBlurAxis(data, w, h, blur.axis, plan.k)
  })
}

/** 画一行居中文字：白色、极淡的暗色柔影；实测宽度超过上限时按比例缩小字号后重设 font */
function drawTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  line: CameraTextLine,
  weight: number,
  family: string,
  maxWidth: number,
): void {
  const font = (size: number): string => `${weight} ${size}px ${family}`
  ctx.save()
  ctx.font = font(line.size)
  const measured = ctx.measureText(text).width
  let size = line.size
  if (measured > maxWidth && measured > 0) {
    size = Math.max(1, (line.size * maxWidth) / measured)
    ctx.font = font(size)
  }
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.shadowColor = `rgba(0, 0, 0, ${TEXT_SHADOW_ALPHA})`
  ctx.shadowBlur = TEXT_SHADOW_BLUR_RATIO * size
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0
  ctx.fillText(text, line.x, line.baseline)
  ctx.restore()
}

/**
 * 绘制相机相框成图（画布 w×h，坐标由 cameraLayout 决定），顺序固定：
 * 原图区块 → 相机区块背景（模糊底图放大铺满，不模糊时裁剪区 cover 直接铺满）→ 压暗 → 相机素材 → 屏幕 →
 * 文字。屏幕与素材的叠放顺序由机型决定：hole 先画黑底与照片、再盖素材（经透明洞露出）；
 * overlay 先画素材、再在屏幕矩形上画黑底与照片（盖住液晶屏）。
 */
export function drawCameraFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  source: CanvasImageSource,
  crop: Rect,
  template: FilmTemplate,
  cameraImage: CanvasImageSource,
): void {
  const settings = template.camera
  if (!settings) throw new Error(`非相机相框模板: ${template.id}`)
  const { original, panel, blur, camera, rotated, screenMode, screen, photo, name, params } = cameraLayout(
    template,
    w,
    h,
    crop.width / crop.height,
  )
  ctx.imageSmoothingQuality = 'high'

  // (1) 原图区块
  if (original) {
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, original.x, original.y, original.width, original.height)
  }

  // (2) 相机区块背景：线性拖影沿两个区块的排列方向，高斯为各向同性；不模糊时裁剪区 cover 直接铺满
  const cover = coverRect(crop, panel)
  const axisLen = blur.axis === 'x' ? panel.width : panel.height
  const crossLen = blur.axis === 'x' ? panel.height : panel.width
  const tile = blur.length < 1 ? null : buildBlurTile(source, cover, blur, axisLen, crossLen)
  if (tile) {
    ctx.drawImage(tile, 0, 0, tile.width, tile.height, panel.x, panel.y, panel.width, panel.height)
  } else {
    ctx.drawImage(source, cover.x, cover.y, cover.width, cover.height, panel.x, panel.y, panel.width, panel.height)
  }

  // (3) 压暗
  ctx.fillStyle = `rgba(0, 0, 0, ${CAMERA_BG_DIM})`
  ctx.fillRect(panel.x, panel.y, panel.width, panel.height)

  // (4) 屏幕黑底与照片（整张裁剪区 contain，比例不符时在屏幕内留黑边）
  const drawScreen = () => {
    ctx.fillStyle = '#000'
    ctx.fillRect(screen.x, screen.y, screen.width, screen.height)
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, photo.x, photo.y, photo.width, photo.height)
  }
  // (5) 相机素材：竖向布局逆时针旋转 90°（素材顶板朝左、手柄朝上），与 cameraLayout 的屏幕映射一致
  const drawCamera = () => {
    if (rotated) {
      ctx.save()
      ctx.translate(camera.x + camera.width / 2, camera.y + camera.height / 2)
      ctx.rotate(-Math.PI / 2)
      ctx.drawImage(cameraImage, -camera.height / 2, -camera.width / 2, camera.height, camera.width)
      ctx.restore()
    } else {
      ctx.drawImage(cameraImage, camera.x, camera.y, camera.width, camera.height)
    }
  }
  if (screenMode === 'overlay') {
    drawCamera()
    drawScreen()
  } else {
    drawScreen()
    drawCamera()
  }

  // (6) 文字：相机名、拍摄参数（焦段 · 光圈 · 快门 · ISO，按四项各自的显隐开关拼装）；宽度上限按区块宽算
  const maxWidth = TEXT_MAX_WIDTH_RATIO * panel.width
  if (name) drawTextLine(ctx, settings.name, name, CAMERA_NAME_WEIGHT, CAMERA_NAME_FONT, maxWidth)
  if (params) {
    drawTextLine(ctx, cameraParamSegments(settings).join(' · '), params, CAMERA_PARAM_WEIGHT, CAMERA_PARAM_FONT, maxWidth)
  }
}
