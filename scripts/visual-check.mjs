/**
 * 可视验证：驱动无头 Edge 截取真实渲染结果，便于目视比对入口页、齿孔形态与裁剪框。
 * 用法：node scripts/visual-check.mjs [devServerBase] [debugPort]
 * 产物写入 .tmp-shots/
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:5175/'
// 端口 0 = 自动分配，彻底避开残留浏览器实例；显式传端口时沿用传入值
const REQUESTED_PORT = process.argv[3] ? Number(process.argv[3]) : 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const OUT = resolve('.tmp-shots')
mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 独立用户目录：避免复用上一轮残留的浏览器实例与页面状态
const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-visual-'))
const cleanup = () => {
  try {
    proc.kill()
  } catch {
    /* 已退出 */
  }
  try {
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  } catch {
    /* 文件仍被占用时留给系统清理 */
  }
}

const proc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--window-size=1400,1100',
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${REQUESTED_PORT}`,
    BASE,
  ],
  { stdio: 'ignore' },
)

/** 端口 0 时从 DevToolsActivePort 读取浏览器实际分配的端口 */
async function resolvePort() {
  if (REQUESTED_PORT) return REQUESTED_PORT
  const file = join(userDataDir, 'DevToolsActivePort')
  for (let i = 0; i < 80; i++) {
    try {
      const [port] = readFileSync(file, 'utf8').split(/\r?\n/)
      if (port) return Number(port)
    } catch {
      /* 文件尚未写入 */
    }
    await sleep(100)
  }
  throw new Error('无法从 DevToolsActivePort 读取调试端口')
}

let PORT
try {
  PORT = await resolvePort()
} catch (e) {
  console.error(`✗ ${e instanceof Error ? e.message : '无法读取调试端口'}`)
  cleanup()
  process.exit(1)
}

let targets = []
for (let i = 0; i < 80; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch {
    /* 等待就绪 */
  }
  await sleep(250)
}
const page = targets.find((t) => t.type === 'page')
if (!page) {
  console.error('✗ 无法连接 Edge DevTools')
  cleanup()
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = rej
})

let seq = 0
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
}
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq
    pending.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })

await send('Runtime.enable')
await send('Page.enable')

const evalJS = async (expression) => {
  // 初始导航可能销毁执行上下文：CDP 返回 error（无 result）而非页面异常，短重试等待就绪
  for (let i = 0; ; i++) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result) {
      if (r.result.exceptionDetails) {
        console.error('✗ 页面异常:', JSON.stringify(r.result.exceptionDetails))
        cleanup()
        process.exit(1)
      }
      return r.result.result.value
    }
    if (i >= 20) {
      console.error('✗ CDP 调用失败:', JSON.stringify(r.error ?? r))
      cleanup()
      process.exit(1)
    }
    await sleep(250)
  }
}

// 等待入口页挂载；超时即失败，避免页面崩溃时脚本无限挂起
await evalJS(`new Promise((res, rej) => {
  const t0 = Date.now()
  const t = setInterval(() => {
    if (document.querySelector('.tpl-card')) { clearInterval(t); res(true) }
    else if (Date.now() - t0 > 15000) { clearInterval(t); rej(new Error('入口页 15 秒内未挂载')) }
  }, 100)
})`)

// 入口页：等全部示例成品图（8 张卡片，相机相框暂未提供样图）加载并解码完成后再截整页（流式边框卡片）。
// naturalWidth 只说明拿到了尺寸，像素未必已解码：据此截图会拍到空舞台
const entrySamples = await evalJS(`(async () => {
  const imgs = [...document.querySelectorAll('.tpl-card__sample')]
  const decoded = Promise.all(imgs.map((i) => i.decode().catch(() => null)))
  const timeout = new Promise((r) => setTimeout(() => r(null), 8000))
  await Promise.race([decoded, timeout])
  return imgs.map((i) => i.naturalWidth + 'x' + i.naturalHeight)
})()`)
if (entrySamples.some((s) => s.startsWith('0x'))) {
  console.error(`✗ 入口页示例图未加载完成: ${entrySamples.join(' / ')}`)
  cleanup()
  process.exit(1)
}
const shotEntry = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'entry.png'), Buffer.from(shotEntry.result.data, 'base64'))
console.log(`✓ 入口页截图 entry.png（示例图 ${entrySamples.join(' / ')}）`)

// 从「135 全孔」卡片进入编辑页，导入一张合成照片（避免参考图自带齿孔造成的叠影）
await evalJS(`(async () => {
  const input = document.querySelector('.tpl-grid input[type=file]')
  input.click = () => {} // 无头环境拦截文件选择框
  document.querySelectorAll('.tpl-card')[0].click()
  const c = document.createElement('canvas')
  c.width = 3000; c.height = 2000
  const x = c.getContext('2d')
  const sky = x.createLinearGradient(0, 0, 0, 2000)
  sky.addColorStop(0, '#2b7fc2')
  sky.addColorStop(0.55, '#8fcbe8')
  sky.addColorStop(0.56, '#1d5f8f')
  sky.addColorStop(1, '#0e3550')
  x.fillStyle = sky
  x.fillRect(0, 0, 3000, 2000)
  const sun = x.createRadialGradient(2300, 700, 10, 2300, 700, 420)
  sun.addColorStop(0, 'rgba(255,246,214,0.95)')
  sun.addColorStop(1, 'rgba(255,246,214,0)')
  x.fillStyle = sun
  x.fillRect(0, 0, 3000, 2000)
  x.fillStyle = '#1b4a68'
  for (let i = 0; i < 5; i++) {
    x.beginPath()
    x.ellipse(600 + i * 520, 1120, 420 + i * 40, 90, 0, Math.PI, 0)
    x.fill()
  }
  x.fillStyle = '#c9a24a'
  x.fillRect(0, 1500, 3000, 12)
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))
  const file = new File([blob], 'sample.jpg', { type: 'image/jpeg' })
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 2000))
  return true
})()`)

// 1) 齿孔细节：纯色底渲染，便于看清孔形与边缘过渡
const detail = await evalJS(`(async () => {
  const { renderFramed } = await import('/src/lib/render.ts')
  const { FILM_135 } = await import('/src/templates/presets.ts')
  const src = document.createElement('canvas')
  src.width = 3675; src.height = 3500
  const sc = src.getContext('2d')
  sc.fillStyle = '#3f8fca'
  sc.fillRect(0, 0, src.width, src.height)
  const crop = { x: 0, y: 0, width: src.width, height: src.height }
  const out = renderFramed(src, crop, FILM_135, { scale: 1 })
  const cut = (sx, sy, sw, sh) => {
    const c = document.createElement('canvas')
    c.width = sw; c.height = sh
    c.getContext('2d').drawImage(out, sx, sy, sw, sh, 0, 0, sw, sh)
    return c.toDataURL('image/png')
  }
  const zoom = (sx, sy, sw, sh, k) => {
    const c = document.createElement('canvas')
    c.width = sw * k; c.height = sh * k
    const z = c.getContext('2d')
    z.imageSmoothingEnabled = false
    z.drawImage(out, sx, sy, sw, sh, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  }
  return {
    w: out.width, h: out.height,
    full135: (() => {
      // 135 全孔整帧（1.05:1 = 21:20）：缩到 1400 宽供目视核对比例与 8 孔排布
      const c = document.createElement('canvas')
      c.width = 1400; c.height = Math.round((out.height / out.width) * 1400)
      const z = c.getContext('2d')
      z.imageSmoothingQuality = 'high'
      z.drawImage(out, 0, 0, c.width, c.height)
      return c.toDataURL('image/png')
    })(),
    band11: cut(0, 0, 900, 560),
    zoom: zoom(0, 0, 460, 300, 3),
    edgesoft: zoom(196, 270, 90, 90, 8),
    dark: (() => {
      // 暗色底再渲染一次，检查白孔在暗部照片上的过渡
      const d = document.createElement('canvas')
      d.width = 900; d.height = 560
      const dc = d.getContext('2d')
      dc.fillStyle = '#2a2a2a'; dc.fillRect(0, 0, 900, 560)
      dc.drawImage(out, 0, 0, 900, 560, 0, 0, 900, 560)
      dc.globalCompositeOperation = 'multiply'
      dc.fillStyle = '#3a3a3a'; dc.fillRect(0, 0, 900, 560)
      dc.globalCompositeOperation = 'source-over'
      return d.toDataURL('image/png')
    })(),
  }
})()`)
for (const [name, url] of [
  ['film-135-full.png', detail.full135],
  ['holes-1to1.png', detail.band11],
  ['holes-zoom.png', detail.zoom],
  ['holes-edge-8x.png', detail.edgesoft],
  ['holes-dark.png', detail.dark],
]) {
  writeFileSync(resolve(OUT, name), Buffer.from(url.split(',')[1], 'base64'))
}
console.log(`✓ 齿孔细节图（成品 ${detail.w}x${detail.h}）`)

// 1b) 纵向齿孔细节：孔旋转为横向长条、左右两列
const portrait = await evalJS(`(async () => {
  const { renderFramed } = await import('/src/lib/render.ts')
  const { FILM_135 } = await import('/src/templates/presets.ts')
  const { orientTemplate } = await import('/src/templates/geometry.ts')
  const src = document.createElement('canvas')
  src.width = 3500; src.height = 3675
  const sc = src.getContext('2d')
  sc.fillStyle = '#3f8fca'
  sc.fillRect(0, 0, src.width, src.height)
  const crop = { x: 0, y: 0, width: src.width, height: src.height }
  const out = renderFramed(src, crop, orientTemplate(FILM_135, 'portrait'), { scale: 1 })
  const zoom = (sx, sy, sw, sh, k) => {
    const c = document.createElement('canvas')
    c.width = sw * k; c.height = sh * k
    const z = c.getContext('2d')
    z.imageSmoothingEnabled = false
    z.drawImage(out, sx, sy, sw, sh, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  }
  return {
    w: out.width, h: out.height,
    zoom: zoom(120, 0, 440, 300, 3),
    edgesoft: zoom(430, 92, 90, 90, 8),
  }
})()`)
for (const [name, url] of [
  ['portrait-zoom.png', portrait.zoom],
  ['portrait-edge-8x.png', portrait.edgesoft],
]) {
  writeFileSync(resolve(OUT, name), Buffer.from(url.split(',')[1], 'base64'))
}
console.log(`✓ 纵向齿孔细节图（成品 ${portrait.w}x${portrait.h}）`)

// 1c) 黑边模板：横/纵整帧 + 黑带/外裁齿孔局部放大（对照 ex2.jpg 外裁孔形观感，无边字）
const black = await evalJS(`(async () => {
  const { renderFramed } = await import('/src/lib/render.ts')
  const { FILM_135_NORMAL, XPAN_NORMAL } = await import('/src/templates/presets.ts')
  const { orientTemplate } = await import('/src/templates/geometry.ts')
  const mk = (w, h) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const x = c.getContext('2d')
    const g = x.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#2b7fc2')
    g.addColorStop(0.55, '#8fcbe8')
    g.addColorStop(0.56, '#1d5f8f')
    g.addColorStop(1, '#0e3550')
    x.fillStyle = g
    x.fillRect(0, 0, w, h)
    return c
  }
  const zoom = (out, sx, sy, sw, sh, k) => {
    const c = document.createElement('canvas')
    c.width = Math.round(sw * k); c.height = Math.round(sh * k)
    const z = c.getContext('2d')
    z.imageSmoothingEnabled = false
    z.drawImage(out, sx, sy, sw, sh, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  }
  const down = (out, w) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = Math.round((out.height / out.width) * w)
    const z = c.getContext('2d')
    z.imageSmoothingQuality = 'high'
    z.drawImage(out, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  }
  const shots = {}
  const o135 = renderFramed(mk(3600, 2400), { x: 0, y: 0, width: 3600, height: 2400 }, FILM_135_NORMAL, { scale: 1 })
  shots['black-135-full.png'] = down(o135, 1400)
  // 局部放大覆盖整条黑带（1.0mm=100px）+ 少量成像上缘：外裁孔形顶边齐平画布边界
  shots['black-135-band-left.png'] = zoom(o135, 0, 0, 1400, 110, 1.5)
  shots['black-135-band-right.png'] = zoom(o135, 2400, 0, 1400, 110, 1.5)
  // 单孔 6x 放大：直边 + 外凸弧底，外侧 2.2mm 被裁仅露 0.59mm，孔底→画面留黑 ≈0.41mm（对照 ref-e2-top-left.png）
  shots['black-135-perf-cut-6x.png'] = zoom(o135, 120, 0, 260, 110, 6)
  // 侧黑边回归：应纯黑无条码/小代码（采样行落在成像区 100..2500 内）
  shots['black-135-right-edge.png'] = zoom(o135, 3680, 1150, 120, 1300, 2)
  const oX = renderFramed(mk(6500, 2400), { x: 0, y: 0, width: 6500, height: 2400 }, XPAN_NORMAL, { scale: 1 })
  shots['black-xpan-full.png'] = down(oX, 1400)
  shots['black-xpan-band-left.png'] = zoom(oX, 0, 0, 1600, 110, 1.5)
  shots['black-xpan-band-right.png'] = zoom(oX, 5100, 0, 1600, 110, 1.5)
  // 单孔取首孔（x=163.5..361.5，14 孔端孔完整）：sx=130 宽 260 完整覆盖
  shots['black-xpan-perf-cut-6x.png'] = zoom(oX, 130, 0, 260, 110, 6)
  shots['black-xpan-right-edge.png'] = zoom(oX, 6580, 1150, 120, 1300, 2)
  const o135P = renderFramed(mk(2400, 3600), { x: 0, y: 0, width: 2400, height: 3600 }, orientTemplate(FILM_135_NORMAL, 'portrait'), { scale: 1 })
  shots['black-135-portrait-full.png'] = down(o135P, 1200)
  // 纵向右带（1.0mm=100px）+ 少量成像右缘：外裁横孔列右缘齐平画布右边界
  shots['black-135-portrait-band.png'] = zoom(o135P, 2490, 0, 110, 1400, 1.5)
  shots['black-135-portrait-perf-cut-6x.png'] = zoom(o135P, 2490, 100, 110, 260, 6)
  const oXP = renderFramed(mk(2400, 6500), { x: 0, y: 0, width: 2400, height: 6500 }, orientTemplate(XPAN_NORMAL, 'portrait'), { scale: 1 })
  shots['black-xpan-portrait-full.png'] = down(oXP, 900)
  shots['black-xpan-portrait-band.png'] = zoom(oXP, 2490, 0, 110, 1600, 1.5)
  // 单孔取首孔（y=163.5..361.5，14 孔端孔完整）：sy=130 高 260 完整覆盖
  shots['black-xpan-portrait-perf-cut-6x.png'] = zoom(oXP, 2490, 130, 110, 260, 6)
  return shots
})()`)
for (const [name, url] of Object.entries(black)) {
  writeFileSync(resolve(OUT, name), Buffer.from(url.split(',')[1], 'base64'))
}
console.log(`✓ 黑边模板截图 ${Object.keys(black).length} 张（横/纵整帧 + 黑带/外裁齿孔/侧黑边放大，无边字）`)

// 2) 成品整图
const full = await evalJS(`document.querySelector('.preview-canvas').toDataURL('image/png')`)
writeFileSync(resolve(OUT, 'preview.png'), Buffer.from(full.split(',')[1], 'base64'))
console.log('✓ 成品预览 preview.png')

// 3) 截取整个编辑器
const shot = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'editor.png'), Buffer.from(shot.result.data, 'base64'))
console.log('✓ 编辑器截图 editor.png')

// 4) 模拟拖动右下角，验证裁剪框缩放
const dragResult = await evalJS(`(async () => {
  const box = document.querySelector('.cropbox')
  const r = box.getBoundingClientRect()
  const frame = document.querySelector('.cropbox__frame')
  const before = frame.getBoundingClientRect()
  const opt = (x, y) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true })
  const hx = before.right
  const hy = before.bottom
  box.dispatchEvent(new PointerEvent('pointerdown', opt(hx, hy)))
  box.dispatchEvent(new PointerEvent('pointermove', opt(hx - 120, hy - 120)))
  box.dispatchEvent(new PointerEvent('pointerup', opt(hx - 120, hy - 120)))
  await new Promise((r) => setTimeout(r, 400))
  const after = document.querySelector('.cropbox__frame').getBoundingClientRect()
  return { before: { w: before.width, h: before.height }, after: { w: after.width, h: after.height } }
})()`)
console.log('✓ 拖拽右下角缩放:', JSON.stringify(dragResult))

const shot2 = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'editor-after-drag.png'), Buffer.from(shot2.result.data, 'base64'))
console.log('✓ 缩放后截图 editor-after-drag.png')

// 5) 全屏预览：打开遮罩并截图（画布按更高分辨率重渲染）
const fullscreen = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  document.querySelector('button[aria-label="全屏预览"]').click()
  const start = performance.now()
  while (performance.now() - start < 6000) {
    const c = document.querySelector('.preview-overlay__canvas')
    if (c && c.width > 0) return { w: c.width, h: c.height }
    await wait(50)
  }
  return { w: 0, h: 0 }
})()`)
if (!fullscreen.w) {
  console.error('✗ 全屏预览未渲染')
  cleanup()
  process.exit(1)
}
const shot3 = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'fullscreen.png'), Buffer.from(shot3.result.data, 'base64'))
console.log('✓ 全屏预览截图 fullscreen.png（画布 ' + `${fullscreen.w}x${fullscreen.h}` + '）')

// 5b) UI：本图边框下拉框选项（仅边框名）+ 单图切换黑边模板互不覆盖 + 比例标签与裁剪锁定一致
const ui = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => {
    sel().value = id
    sel().dispatchEvent(new Event('change', { bubbles: true }))
  }
  const preview = () => { const p = document.querySelector('.preview-canvas'); return { w: p?.width ?? 0, h: p?.height ?? 0 } }
  const cropRatio = () => { const r = document.querySelector('.cropbox__frame').getBoundingClientRect(); return r.width / r.height }
  const optionLabels = [...sel().options].map((o) => o.textContent.trim())
  // 导入第二张横图，验证单图边框独立
  const c = document.createElement('canvas')
  c.width = 2400; c.height = 1600
  const cx = c.getContext('2d')
  cx.fillStyle = '#3fa34d'; cx.fillRect(0, 0, 2400, 1600)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer()
  dt.items.add(new File([blob], 'second.png', { type: 'image/png' }))
  const input = document.querySelector('input[type=file]')
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(1500)
  const thumbs = () => [...document.querySelectorAll('.thumb')]
  thumbs()[0].click(); await wait(900)
  setTpl('film-135-normal'); await wait(900)
  const firstNormal = preview()
  const firstCrop = cropRatio()
  const firstTitle = document.querySelector('.panel__title').textContent
  const firstValue = sel().value
  thumbs()[1].click(); await wait(900)
  const secondDefault = preview()
  setTpl('xpan-normal'); await wait(900)
  const secondXpan = preview()
  const secondCrop = cropRatio()
  const secondTitle = document.querySelector('.panel__title').textContent
  thumbs()[0].click(); await wait(900)
  const firstBack = preview()
  // 两张边框互不相同：与当前默认（入口边框 135 全孔）不同的图片挂边框角标
  const badges = thumbs().map((t) => t.querySelector('.thumb__meta')?.textContent ?? '')
  return { optionLabels, firstNormal, firstCrop, firstTitle, firstValue, secondDefault, secondXpan, secondCrop, secondTitle, firstBack, badges }
})()`)
const uiFail = (msg) => {
  console.error(`✗ ${msg}`)
  cleanup()
  process.exit(1)
}
const uiRatio = (p) => (p.w && p.h ? p.w / p.h : 0)
if (ui.optionLabels.length !== 7) uiFail(`本图边框下拉框应 7 个选项，实际 ${ui.optionLabels.length}`)
// 选项仅显示边框名（用户要求删除比例后缀）；裁剪比例见面板标题断言。相机相框排在大师边框2 之后，与 TEMPLATES 顺序一致
const EXPECT_NAMES = ['135 全孔', 'XPan 全孔', '135 黑边', 'XPan 黑边', '大师边框1', '大师边框2', '相机相框']
if (ui.optionLabels.join('|') !== EXPECT_NAMES.join('|')) uiFail(`下拉选项应仅显示边框名：${ui.optionLabels.join(' / ')}`)
if (Math.abs(uiRatio(ui.firstNormal) - 38 / 26) > 0.02) uiFail(`单图 135 黑边整框应 38:26，实际 ${ui.firstNormal.w}x${ui.firstNormal.h}`)
if (Math.abs(ui.firstCrop - 3 / 2) > 0.02) uiFail(`单图 135 黑边裁剪应锁 3:2，实际 ${ui.firstCrop.toFixed(3)}`)
if (!ui.firstTitle.includes('3:2')) uiFail(`裁剪面板标题应含 3:2：${ui.firstTitle}`)
if (ui.firstValue !== 'film-135-normal') uiFail(`下拉框应选中 film-135-normal，实际 ${ui.firstValue}`)
if (Math.abs(uiRatio(ui.secondDefault) - 36.75 / 35) > 0.02) uiFail(`第二张不应受第一张影响，应仍 21:20，实际 ${ui.secondDefault.w}x${ui.secondDefault.h}`)
if (Math.abs(uiRatio(ui.secondXpan) - 67 / 26) > 0.02) uiFail(`第二张 XPan 黑边应 67:26，实际 ${ui.secondXpan.w}x${ui.secondXpan.h}`)
if (Math.abs(ui.secondCrop - 65 / 24) > 0.02) uiFail(`第二张 XPan 黑边裁剪应锁 65:24，实际 ${ui.secondCrop.toFixed(3)}`)
if (!ui.secondTitle.includes('65:24')) uiFail(`裁剪面板标题应含 65:24：${ui.secondTitle}`)
if (Math.abs(uiRatio(ui.firstBack) - 38 / 26) > 0.02) uiFail(`切回第一张应保持 135 黑边 38:26，实际 ${ui.firstBack.w}x${ui.firstBack.h}`)
if (!ui.badges[0].includes('135 黑边') || !ui.badges[1].includes('XPan 黑边')) uiFail(`两张边框不同时应各挂边框角标，实际 ${JSON.stringify(ui.badges)}`)
console.log(`✓ UI：本图边框下拉框 7 选项仅边框名（${ui.optionLabels.join(' / ')}），单图黑边切换独立、裁剪锁定与面板标题 3:2 / 65:24 一致`)
const shotUi = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'ui-perimage-black.png'), Buffer.from(shotUi.result.data, 'base64'))
console.log('✓ 单图黑边切换截图 ui-perimage-black.png')

// 5c) 相机相框：第一张切到 camera-frame，设置区出现且预览按新尺寸渲染完成后截图（之后切回 135 黑边，不影响后续用例）
const cameraFrame = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => { sel().value = id; sel().dispatchEvent(new Event('change', { bubbles: true })) }
  const preview = () => { const p = document.querySelector('.preview-canvas'); return { w: p?.width ?? 0, h: p?.height ?? 0 } }
  const before = preview()
  setTpl('camera-frame')
  // 同一张图换边框时画布不会先清空：等到尺寸与切换前不同（或超时）才算新成品上屏
  const start = performance.now()
  let size = preview()
  while (performance.now() - start < 10000) {
    await wait(200)
    size = preview()
    if (document.querySelector('.camera-settings') && size.w > 0 && (size.w !== before.w || size.h !== before.h)) break
  }
  await wait(600) // 等像素稳定
  return {
    present: !!document.querySelector('.camera-settings'),
    value: sel().value,
    size: preview(),
    error: document.querySelector('.preview-error')?.textContent ?? '',
    models: [...document.querySelectorAll('.camera-settings select[aria-label="相机机型"] option')].map((o) => o.textContent),
  }
})()`)
if (!cameraFrame.present || cameraFrame.value !== 'camera-frame' || !cameraFrame.size.w || cameraFrame.error) {
  console.error(`✗ 相机相框编辑页未正常渲染: ${JSON.stringify(cameraFrame)}`)
  cleanup()
  process.exit(1)
}
const shotCamera = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'camera-frame-editor.png'), Buffer.from(shotCamera.result.data, 'base64'))
console.log(
  `✓ 相机相框编辑页截图 camera-frame-editor.png（预览 ${cameraFrame.size.w}x${cameraFrame.size.h}，机型 ${cameraFrame.models.join(' / ')}）`,
)
await evalJS(`(async () => {
  const sel = document.querySelector('.panel__control--template select')
  sel.value = 'film-135-normal'
  sel.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 900))
})()`)

// 6) 移动端布局：关闭全屏后切到 390×844 视口
const closed = await evalJS(`(async () => {
  document.querySelector('.preview-overlay__close')?.click()
  await new Promise((r) => setTimeout(r, 400))
  return !document.querySelector('.preview-overlay')
})()`)
if (!closed) {
  console.error('✗ 全屏预览未关闭，移动端截图会拍到遮罩')
  cleanup()
  process.exit(1)
}
// 6a) 应用至其他图片（桌面尺寸）：点击后另一张同步换框，操作行给出回执
const applied = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const btn = document.querySelector('.panel__actions button')
  const before = [...document.querySelectorAll('.thumb__meta')].map((b) => b.textContent)
  btn.click()
  await wait(900)
  return {
    note: document.querySelector('.panel__actions-note').textContent,
    before,
    after: [...document.querySelectorAll('.thumb__meta')].map((b) => b.textContent),
  }
})()`)
if (!applied.note.includes('已套用到其他 1 张图片')) {
  console.error(`✗ 应用至其他图片回执错误: ${JSON.stringify(applied)}`)
  cleanup()
  process.exit(1)
}
const shotApply = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'ui-apply-others.png'), Buffer.from(shotApply.result.data, 'base64'))
console.log(`✓ 应用至其他图片截图 ui-apply-others.png（角标 ${JSON.stringify(applied.before)} → ${JSON.stringify(applied.after)}，回执「${applied.note}」）`)

await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
  mobile: true,
})
await sleep(600)
const shot4 = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'editor-mobile.png'), Buffer.from(shot4.result.data, 'base64'))
console.log('✓ 移动端布局截图 editor-mobile.png（390x844）')

// 7) 入口页移动端布局：返回入口（两列卡片 + 「继续编辑」提示），示例图解码完成后截图
const mobileSamples = await evalJS(`(async () => {
  document.querySelector('.header button').click() // 返回入口
  const imgs = [...document.querySelectorAll('.tpl-card__sample')]
  const decoded = Promise.all(imgs.map((i) => i.decode().catch(() => null)))
  const timeout = new Promise((r) => setTimeout(() => r(null), 8000))
  await Promise.race([decoded, timeout])
  await new Promise((r) => setTimeout(r, 200))
  return imgs.map((i) => i.naturalWidth + 'x' + i.naturalHeight)
})()`)
if (mobileSamples.some((s) => s.startsWith('0x'))) {
  console.error(`✗ 移动端入口页示例图未加载完成: ${mobileSamples.join(' / ')}`)
  cleanup()
  process.exit(1)
}
const shot5 = await send('Page.captureScreenshot', { format: 'png' })
writeFileSync(resolve(OUT, 'entry-mobile.png'), Buffer.from(shot5.result.data, 'base64'))
console.log('✓ 入口页移动端布局截图 entry-mobile.png（390x844）')

ws.close()
cleanup()
process.exit(0)
