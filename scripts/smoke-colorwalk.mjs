/**
 * Color Walk 运行时冒烟：通过 CDP 驱动无头 Edge，验证
 * 1) 入口 Color Walk 卡片 → 照片导入 → 自动取色 → 海报画布完整展示整张照片
 * 2) 标题/日期/拍摄设备/分割/字号/配色控件驱动预览；自由裁剪不锁比例
 * 3) 无 EXIF 时日期回退今天；设备默认隐藏、可手动显示/改名；重置恢复默认
 * 4) 图片导出（PNG）真实产出 blob，输出画幅随裁剪与分割比例变化；页面不再有视频入口
 * 5) 手机 320px 布局无横向溢出，画布比例与输出一致
 * 6) 竖图初始化：分割比例自动收窄到不低于 9:16（最低 20:80），仍过长时居中裁剪原图；重置按当前照片重算
 * 用法：node scripts/smoke-colorwalk.mjs [devServerBase] [debugPort]
 *（默认 http://localhost:5173/、自动分配端口；本机建议传 http://localhost:5199/）
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:5173/'
const REQUESTED_PORT = process.argv[3] ? Number(process.argv[3]) : 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-cw-smoke-'))
let proc
const cleanup = () => {
  try {
    proc?.kill()
  } catch {
    /* 已退出 */
  }
  try {
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  } catch {
    /* 文件仍被占用时留给系统清理 */
  }
}

proc = spawn(EDGE, [
  '--headless',
  '--disable-gpu',
  '--no-sandbox',
  '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${userDataDir}`,
  `--remote-debugging-port=${REQUESTED_PORT}`,
  BASE,
], { stdio: 'ignore' })

const fail = (msg) => {
  console.error(`✗ ${msg}`)
  cleanup()
  process.exit(1)
}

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
  fail(e instanceof Error ? e.message : '无法读取调试端口')
}

let targets = []
for (let i = 0; i < 60; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch {
    /* 尚未就绪 */
  }
  await sleep(250)
}
const page = targets.find((t) => t.type === 'page')
if (!page) fail('无法连接 Edge DevTools')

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
// 可选截图（人工目检排版用）：CW_SHOT=d:/tmp/colorwalk.png
const SHOT = process.env.CW_SHOT

const evalJS = async (expression) => {
  for (let i = 0; ; i++) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result) {
      if (r.result.exceptionDetails) fail(`页面执行异常: ${JSON.stringify(r.result.exceptionDetails)}`)
      return r.result.result.value
    }
    if (i >= 20) fail(`CDP 调用失败: ${JSON.stringify(r.error ?? r)}`)
    await sleep(250)
  }
}

// 等待入口页挂载
await evalJS(`new Promise((res, rej) => {
  const t0 = Date.now()
  const t = setInterval(() => {
    if (document.querySelector('.tpl-card')) { clearInterval(t); res(true) }
    else if (Date.now() - t0 > 15000) { clearInterval(t); rej(new Error('入口页未挂载')) }
  }, 100)
})`)

// 1) 从入口 Color Walk 卡片导入一张红蓝双色照片，验证自动取色、EXIF 兜底与画布绘制
const imported = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 15000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const today = (() => {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()
  const card = [...document.querySelectorAll('.tpl-card')].find(
    (c) => c.querySelector('.tpl-card__name')?.textContent === 'ColorWalk',
  )
  if (!card) throw new Error('未找到 ColorWalk 卡片')
  const input = document.querySelector('.tpl-grid input[type=file]')
  input.click = () => {}
  card.click()
  const acceptAtPick = input.accept
  const multipleAtPick = input.multiple

  const c = document.createElement('canvas')
  c.width = 800; c.height = 600
  const x = c.getContext('2d')
  x.fillStyle = '#d94b3d'; x.fillRect(0, 0, 400, 600)
  x.fillStyle = '#2f5fbf'; x.fillRect(400, 0, 400, 600)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const file = new File([blob], 'colorwalk.png', { type: 'image/png' })
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))

  const canvas = await poll(() => document.querySelector('.cw-stage__canvas'))
  if (!canvas) throw new Error('Color Walk 预览画布未出现')
  await wait(400)
  const ctx = canvas.getContext('2d')
  const px = (x0, y0) => [...ctx.getImageData(Math.round(x0), Math.round(y0), 1, 1).data]
  const W = canvas.width, H = canvas.height
  const swatches = [...document.querySelectorAll('.cw-swatch')].map((b) => b.title)
  const title = document.querySelector('#cw-title')
  const date = document.querySelector('#cw-date')
  const device = document.querySelector('#cw-device')
  const showDevice = document.querySelector('.cw-device-toggle input')
  const split = document.querySelector('#cw-split')
  const cropFrame = document.querySelector('.cropbox__frame')
  const cr = cropFrame?.getBoundingClientRect()
  return {
    onEditor: !!document.querySelector('.cw-editor'),
    acceptAtPick,
    multipleAtPick,
    hasVideoInputOrElement: !!document.querySelector('.cw-stage video'),
    canvas: { w: W, h: H },
    top: px(W / 2, 30),
    bottomLeft: px(W / 4, H - 60),
    bottomRight: px((3 * W) / 4, H - 60),
    swatches,
    title: title?.value ?? '',
    date: date?.value ?? '',
    today,
    device: device?.value ?? '',
    showDevice: showDevice?.checked ?? null,
    dateActions: [...document.querySelectorAll('.cw-field--date button')].map((b) => b.textContent),
    split: split?.value ?? '',
    cropAspect: cr ? cr.width / cr.height : 0,
    headerNote: document.querySelector('.header__note')?.textContent ?? '',
    error: document.querySelector('.cw-error-toast')?.textContent ?? '',
  }
})()`)
if (!imported.onEditor) fail('导入照片后未进入 Color Walk 编辑页')
if (imported.acceptAtPick !== 'image/*' || imported.multipleAtPick !== false) {
  fail(`Color Walk 卡片应只放行照片且单张，实际 accept=${imported.acceptAtPick} multiple=${imported.multipleAtPick}`)
}
if (imported.hasVideoInputOrElement) fail('Color Walk 页面不应再有视频元素')
if (imported.canvas.w < 800 || imported.canvas.h < 1000) fail(`预览画布尺寸异常：${imported.canvas.w}x${imported.canvas.h}`)
// 顶栏渐变为暖色（红），下半区左右分别为红/蓝照片
if (!(imported.top[0] > 150 && imported.top[2] < 120)) fail(`顶栏应为红色系渐变，实际 ${imported.top}`)
if (!(imported.bottomLeft[0] > 150 && imported.bottomLeft[2] < 120)) fail(`照片左下应偏红，实际 ${imported.bottomLeft}`)
if (!(imported.bottomRight[2] > 130 && imported.bottomRight[0] < 120)) fail(`照片右下应偏蓝，实际 ${imported.bottomRight}`)
if (imported.swatches.length !== 10) fail(`自动取色应补足 10 个色块，实际 ${imported.swatches.length}`)
if (new Set(imported.swatches).size !== imported.swatches.length) fail('自动取色色块不应重复')
if (imported.title !== 'Colors, Moments') fail(`默认标题应为 Colors, Moments，实际「${imported.title}」`)
if (imported.date !== imported.today) fail(`无 EXIF 时日期应回退今天 ${imported.today}，实际 ${imported.date}`)
if (imported.device !== '') fail(`无 EXIF 时设备名应为空，实际「${imported.device}」`)
if (imported.showDevice !== false) fail('无 EXIF 时设备行应默认隐藏')
if (!imported.dateActions.includes('今天') || !imported.dateActions.includes('不显示')) {
  fail(`日期快捷切换应有「今天/不显示」，实际 ${JSON.stringify(imported.dateActions)}`)
}
if (imported.dateActions.includes('拍摄日')) fail('无 EXIF 日期时不应出现「拍摄日」')
if (imported.headerNote !== '照片：colorwalk.png') fail(`顶部应显示照片名，实际「${imported.headerNote}」`)
// 横图（800×600，4:3）默认裁剪框是整张照片、分割保持 50:50，画布按 4:3 × 50% = 2:3 输出（竖图见第 6 步）
if (Math.abs(imported.cropAspect - 800 / 600) > 0.03) {
  fail(`默认裁剪框应为整张照片（4:3），实际 ${imported.cropAspect.toFixed(3)}`)
}
if (Math.abs(imported.canvas.w / imported.canvas.h - 2 / 3) > 0.02) {
  fail(`默认画布应为 2:3（4:3 照片 + 对半分割），实际 ${imported.canvas.w}x${imported.canvas.h}`)
}
console.log(`✓ Color Walk 照片导入：画布 ${imported.canvas.w}x${imported.canvas.h}（整张照片 4:3 + 对半分割），自动取色 ${imported.swatches.length} 色（补足到 10），日期回退今天，设备默认隐藏`)

// 1b) 自由裁剪：拖右边只改宽度（不锁比例），双击复位
const freeCrop = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const box = document.querySelector('.cropbox')
  const frameEl = () => document.querySelector('.cropbox__frame')
  const ratio = () => {
    const r = frameEl().getBoundingClientRect()
    return r.width / r.height
  }
  const before = ratio()
  const f = frameEl().getBoundingClientRect()
  const opt = (x, y) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 9, pointerType: 'mouse', isPrimary: true })
  box.dispatchEvent(new PointerEvent('pointerdown', opt(f.right, f.bottom)))
  box.dispatchEvent(new PointerEvent('pointermove', opt(f.right - 60, f.bottom)))
  box.dispatchEvent(new PointerEvent('pointerup', opt(f.right - 60, f.bottom)))
  await wait(400)
  const after = ratio()
  box.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await wait(400)
  const reset = ratio()
  return { before, after, reset }
})()`)
if (Math.abs(freeCrop.after - freeCrop.before) < 0.05) {
  fail(`自由裁剪拖动右边应改变比例，实际 ${freeCrop.before.toFixed(3)} → ${freeCrop.after.toFixed(3)}`)
}
if (Math.abs(freeCrop.reset - 800 / 600) > 0.04) {
  fail(`双击应复位到整张照片（4:3），实际 ${freeCrop.reset.toFixed(3)}`)
}
console.log(`✓ Color Walk 自由裁剪：${freeCrop.before.toFixed(2)} → ${freeCrop.after.toFixed(2)}（不锁比例），双击复位 ${freeCrop.reset.toFixed(2)}`)

// 1c) 裁剪比例快捷按钮：原始比例/3:2/4:3/16:9/1:1/2:1，居中取最大区域
const ratioPresets = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const buttons = [...document.querySelectorAll('.cw-ratios .btn--tiny')]
  const labels = buttons.map((b) => b.textContent)
  const frameRatio = () => {
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return r.width / r.height
  }
  const activeLabels = () =>
    buttons.filter((b) => b.classList.contains('is-active')).map((b) => b.textContent)
  const outputText = () => document.querySelector('.panel .panel__hint-inline')?.textContent ?? ''
  const click = async (label) => {
    buttons.find((b) => b.textContent === label).click()
    await wait(300)
    return frameRatio()
  }
  const ratios = {}
  for (const label of ['3:2', '4:3', '16:9', '1:1', '2:1']) ratios[label] = await click(label)
  const activeAfter21 = activeLabels()
  const outputAfter21 = outputText()
  const originalRatio = await click('原始比例')
  const activeAfterOriginal = activeLabels()
  const frame = document.querySelector('.cropbox__frame').getBoundingClientRect()
  const img = document.querySelector('.cropbox__img').getBoundingClientRect()
  const fullFrame = Math.abs(frame.width - img.width) < 3 && Math.abs(frame.height - img.height) < 3
  return { labels, ratios, activeAfter21, outputAfter21, originalRatio, activeAfterOriginal, fullFrame }
})()`)
if (ratioPresets.labels.join(',') !== '原始比例,3:2,4:3,16:9,1:1,2:1') {
  fail(`裁剪快捷按钮应依次为 原始比例/3:2/4:3/16:9/1:1/2:1，实际 ${ratioPresets.labels.join(',')}`)
}
const ratioWants = { '3:2': 3 / 2, '4:3': 4 / 3, '16:9': 16 / 9, '1:1': 1, '2:1': 2 }
for (const [label, want] of Object.entries(ratioWants)) {
  if (Math.abs(ratioPresets.ratios[label] - want) > 0.02) {
    fail(`快捷比例 ${label} 应得到 ${want.toFixed(3)}:1，实际 ${ratioPresets.ratios[label].toFixed(3)}`)
  }
}
if (ratioPresets.activeAfter21.join(',') !== '2:1') {
  fail(`点击 2:1 后应只有「2:1」高亮，实际 ${JSON.stringify(ratioPresets.activeAfter21)}`)
}
if (!ratioPresets.outputAfter21.includes('1000×1000')) {
  fail(`2:1 裁剪 + 对半分割应输出 1000×1000，实际「${ratioPresets.outputAfter21}」`)
}
if (Math.abs(ratioPresets.originalRatio - 800 / 600) > 0.02) {
  fail(`点击「原始比例」应恢复整张照片（4:3），实际 ${ratioPresets.originalRatio.toFixed(3)}`)
}
if (ratioPresets.activeAfterOriginal.join(',') !== '原始比例') {
  fail(`点击「原始比例」后应只有「原始比例」高亮，实际 ${JSON.stringify(ratioPresets.activeAfterOriginal)}`)
}
if (!ratioPresets.fullFrame) fail('点击「原始比例」后裁剪框应覆盖整张照片')
console.log(
  '✓ Color Walk 裁剪快捷比例：原始比例/3:2/4:3/16:9/1:1/2:1 均居中取最大区域，' +
    '2:1 + 对半分割输出 1000×1000，原始比例恢复整图',
)

// 2) 排版控件：标题/字号/分割/日期/设备/手动配色驱动画布；重置恢复默认
const controls = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const setInput = (sel, value) => {
    const el = document.querySelector(sel)
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const checksum = () => {
    const c = document.querySelector('.cw-stage__canvas')
    const ctx = c.getContext('2d')
    const d = ctx.getImageData(0, 0, c.width, Math.round(c.height * 0.5)).data
    let s = 0
    for (let i = 0; i < d.length; i += 97) s = (s * 31 + d[i]) >>> 0
    return s
  }
  const today = (() => {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()
  await wait(200)
  const before = checksum()
  setInput('#cw-title', '旅行日记长长长长长长长长长长长长长长长长长长')
  setInput('#cw-font', '60')
  await wait(300)
  const afterTitle = checksum()
  const titleValue = document.querySelector('#cw-title').value

  // 分割比例：只改变画幅高度，不重置裁剪框
  setInput('#cw-split', '30')
  await wait(300)
  const frame = document.querySelector('.cropbox__frame').getBoundingClientRect()
  const cropAspect = frame.width / frame.height
  const stageCanvas = document.querySelector('.cw-stage__canvas')
  const splitAspect = stageCanvas.width / stageCanvas.height
  const afterSplit = checksum()

  // 日期留空隐藏
  setInput('#cw-date', '')
  await wait(200)
  const dateEmpty = document.querySelector('#cw-date').value
  const dateButtons = [...document.querySelectorAll('.cw-field--date .btn--tiny')].map((b) => b.textContent)

  // 设备：勾选显示并改名，画布应变化
  const deviceBefore = checksum()
  const checkbox = document.querySelector('.cw-device-toggle input')
  checkbox.click()
  setInput('#cw-device', 'Canon EOS R5')
  await wait(300)
  const deviceAfter = checksum()
  const deviceState = {
    checked: checkbox.checked,
    value: document.querySelector('#cw-device').value,
  }

  // 手动改色：起点换成绿色，画布顶栏应变绿
  const color = document.querySelectorAll('.cw-color input[type=color]')[0]
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(color, '#00ff00')
  color.dispatchEvent(new Event('input', { bubbles: true }))
  color.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(300)
  const c = document.querySelector('.cw-stage__canvas')
  const topPx = [...c.getContext('2d').getImageData(Math.round(c.width / 2), 20, 1, 1).data]
  const manualColor = document.querySelectorAll('.cw-color input[type=color]')[0].value

  // 重置
  const swatchesBefore = document.querySelectorAll('.cw-swatch').length
  const reset = [...document.querySelectorAll('.panel__head .btn--small')].find((b) => b.textContent === '重置')
  reset.click()
  await wait(400)
  const afterReset = {
    title: document.querySelector('#cw-title').value,
    date: document.querySelector('#cw-date').value,
    device: document.querySelector('#cw-device').value,
    showDevice: document.querySelector('.cw-device-toggle input').checked,
    split: document.querySelector('#cw-split').value,
    font: document.querySelector('#cw-font').value,
    color1: document.querySelectorAll('.cw-color input[type=color]')[0].value,
    swatches: document.querySelectorAll('.cw-swatch').length,
    crop: (() => {
      const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
      return r.width / r.height
    })(),
  }
  return {
    before,
    afterTitle,
    afterSplit,
    titleValue,
    cropAspect,
    splitAspect,
    dateEmpty,
    dateButtons,
    deviceBefore,
    deviceAfter,
    deviceState,
    topPx,
    manualColor,
    swatchesBefore,
    afterReset,
    today,
  }
})()`)
if (controls.afterTitle === controls.before) fail('修改标题/字号后上半区画布应发生变化')
if (!controls.titleValue.startsWith('旅行日记')) fail('标题输入未生效')
if (Math.abs(controls.cropAspect - 800 / 600) > 0.04) {
  fail(`自由裁剪下分割比例变化不应重置裁剪，实际 ${controls.cropAspect.toFixed(3)}`)
}
// 4:3 照片 + 30/70 分割 → 宽高比 = 4/3 × 0.7 ≈ 0.933
if (Math.abs(controls.splitAspect - (4 / 3) * 0.7) > 0.02) {
  fail(`分割 30% 后画幅应为 4:3 × 70%，实际 ${controls.splitAspect.toFixed(3)}`)
}
if (controls.afterSplit === controls.afterTitle) fail('修改分割比例后画布应发生变化')
if (controls.dateEmpty !== '') fail('日期可清空')
if (!controls.dateButtons.includes('今天') || !controls.dateButtons.includes('不显示')) fail(`日期旁应有「今天/不显示」，实际 ${JSON.stringify(controls.dateButtons)}`)
if (controls.deviceAfter === controls.deviceBefore) fail('显示设备/修改设备名后画布应发生变化')
if (!controls.deviceState.checked || controls.deviceState.value !== 'Canon EOS R5') {
  fail(`设备显示/名称未生效：${JSON.stringify(controls.deviceState)}`)
}
if (!(controls.topPx[1] > 180 && controls.topPx[0] < 120)) fail(`手动改起点为绿色后顶栏应偏绿，实际 ${controls.topPx}`)
if (controls.manualColor !== '#00ff00') fail('手动改色未生效')
if (controls.afterReset.title !== 'Colors, Moments') fail(`重置后标题应恢复默认，实际「${controls.afterReset.title}」`)
if (controls.afterReset.date !== controls.today) fail(`重置后日期应回退今天，实际 ${controls.afterReset.date}`)
if (controls.afterReset.device !== '' || controls.afterReset.showDevice !== false) {
  fail(`重置后设备应清空并隐藏，实际 ${JSON.stringify(controls.afterReset)}`)
}
if (controls.afterReset.split !== '50' || controls.afterReset.font !== '40') {
  fail(`重置后分割/字号应恢复 50/40，实际 ${controls.afterReset.split}/${controls.afterReset.font}`)
}
if (controls.afterReset.swatches !== controls.swatchesBefore) fail('重置应保留自动取色的色板')
if (Math.abs(controls.afterReset.crop - 800 / 600) > 0.04) {
  fail(`重置后裁剪框应恢复整张照片（4:3），实际 ${controls.afterReset.crop.toFixed(3)}`)
}
console.log(`✓ Color Walk 排版/配色：标题/字号/分割/日期/设备显隐与改名/手动改色均驱动画布；重置恢复默认并保留 ${controls.afterReset.swatches} 个色块`)

// 2b) 带 EXIF 的 JPEG：日期取拍摄日期、设备取 Make/Model 并自动显示
const exifImport = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 15000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  // 在 canvas JPEG 的 SOI 后插入最小 EXIF APP1（Make/Model/DateTimeOriginal）
  const buildExifJpeg = (jpeg) => {
    const enc = new TextEncoder()
    const make = enc.encode('TESTCAM\\0')
    const model = enc.encode('TESTCAM X1\\0')
    const date = enc.encode('2023:07:14 09:08:07\\0')
    const makeOff = 50
    const modelOff = makeOff + make.length
    const exifIfdOff = modelOff + model.length
    const dateOff = exifIfdOff + 18
    const tiff = new Uint8Array(dateOff + date.length)
    const dv = new DataView(tiff.buffer)
    tiff[0] = 0x49; tiff[1] = 0x49
    dv.setUint16(2, 0x2a, true)
    dv.setUint32(4, 8, true)
    dv.setUint16(8, 3, true)
    let p = 10
    const entry = (tag, type, count, off) => {
      dv.setUint16(p, tag, true)
      dv.setUint16(p + 2, type, true)
      dv.setUint32(p + 4, count, true)
      dv.setUint32(p + 8, off, true)
      p += 12
    }
    entry(0x010f, 2, make.length, makeOff)
    entry(0x0110, 2, model.length, modelOff)
    entry(0x8769, 4, 1, exifIfdOff)
    dv.setUint32(p, 0, true)
    tiff.set(make, makeOff)
    tiff.set(model, modelOff)
    dv.setUint16(exifIfdOff, 1, true)
    const q = exifIfdOff + 2
    dv.setUint16(q, 0x9003, true)
    dv.setUint16(q + 2, 2, true)
    dv.setUint32(q + 4, date.length, true)
    dv.setUint32(q + 8, dateOff, true)
    dv.setUint32(q + 12, 0, true)
    tiff.set(date, dateOff)
    const exifHead = enc.encode('Exif\\0\\0')
    const payload = new Uint8Array(exifHead.length + tiff.length)
    payload.set(exifHead, 0)
    payload.set(tiff, exifHead.length)
    const segLen = payload.length + 2
    const app1 = new Uint8Array(4 + payload.length)
    app1[0] = 0xff; app1[1] = 0xe1
    app1[2] = (segLen >> 8) & 0xff; app1[3] = segLen & 0xff
    app1.set(payload, 4)
    const out = new Uint8Array(jpeg.length + app1.length)
    out.set(jpeg.slice(0, 2), 0)
    out.set(app1, 2)
    out.set(jpeg.slice(2), 2 + app1.length)
    return out
  }

  const c = document.createElement('canvas')
  c.width = 480; c.height = 360
  c.getContext('2d').fillStyle = '#2fbf4f'
  c.getContext('2d').fillRect(0, 0, 480, 360)
  const jpegBlob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))
  const bytes = new Uint8Array(await jpegBlob.arrayBuffer())
  const file = new File([buildExifJpeg(bytes)], 'exif.jpg', { type: 'image/jpeg' })

  const input = document.querySelector('input[type=file]')
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))

  await poll(() => document.querySelector('.cw-stage__canvas'))
  await wait(600)
  const today = (() => {
    const d = new Date()
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  })()
  const checksum = () => {
    const cv = document.querySelector('.cw-stage__canvas')
    const ctx = cv.getContext('2d')
    const d = ctx.getImageData(0, 0, cv.width, Math.round(cv.height * 0.5)).data
    let s = 0
    for (let i = 0; i < d.length; i += 97) s = (s * 31 + d[i]) >>> 0
    return s
  }
  const dateInput = document.querySelector('#cw-date')
  const actions = [...document.querySelectorAll('.cw-field--date button')]
  const todayBtn = actions.find((b) => b.textContent === '今天')
  const shotBtn = actions.find((b) => b.textContent === '拍摄日')
  const initialDate = dateInput.value
  const beforeToggle = checksum()
  todayBtn.click()
  await wait(300)
  const afterToday = dateInput.value
  const afterTodayCk = checksum()
  shotBtn?.click()
  await wait(300)
  const afterShot = dateInput.value
  const afterShotCk = checksum()
  return {
    date: dateInput.value,
    initialDate,
    afterToday,
    afterShot,
    today,
    beforeToggle,
    afterTodayCk,
    afterShotCk,
    dateActions: actions.map((b) => b.textContent),
    hasShotButton: !!shotBtn,
    device: document.querySelector('#cw-device')?.value ?? '',
    showDevice: document.querySelector('.cw-device-toggle input')?.checked ?? null,
    title: document.querySelector('#cw-title')?.value ?? '',
    headerNote: document.querySelector('.header__note')?.textContent ?? '',
    error: document.querySelector('.cw-error-toast')?.textContent ?? '',
  }
})()`)
if (exifImport.error) fail(`EXIF 照片导入失败：${exifImport.error}`)
if (!exifImport.hasShotButton || !exifImport.dateActions.includes('拍摄日')) {
  fail(`有 EXIF 日期时应出现「拍摄日」快捷按钮，实际 ${JSON.stringify(exifImport.dateActions)}`)
}
if (exifImport.initialDate !== '2023-07-14') fail(`EXIF 日期应读为 2023-07-14，实际 ${exifImport.initialDate}`)
if (exifImport.afterToday !== exifImport.today) fail(`点「今天」后日期应为 ${exifImport.today}，实际 ${exifImport.afterToday}`)
if (exifImport.afterShot !== '2023-07-14') fail(`点「拍摄日」后日期应回到 2023-07-14，实际 ${exifImport.afterShot}`)
if (exifImport.afterTodayCk === exifImport.beforeToggle || exifImport.afterShotCk === exifImport.afterTodayCk) {
  fail('切换今天/拍摄日后海报画布日期应重新绘制')
}
if (exifImport.device !== 'TESTCAM X1') fail(`EXIF 设备应合并为 TESTCAM X1，实际「${exifImport.device}」`)
if (exifImport.showDevice !== true) fail('有 EXIF 设备时默认应显示设备行')
if (exifImport.title !== 'Colors, Moments') fail(`换照片不应重置标题，实际「${exifImport.title}」`)
if (exifImport.headerNote !== '照片：exif.jpg') fail(`顶部应显示新照片名，实际「${exifImport.headerNote}」`)
console.log(`✓ Color Walk EXIF：日期 ${exifImport.initialDate}、设备 ${exifImport.device}（自动显示），「今天/拍摄日」可快捷切换`)

if (SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(SHOT, Buffer.from(shot.result.data, 'base64'))
  // 再截一张控制面板（滚动到第二个 panel），便于目检排版控件
  await evalJS(`(document.querySelectorAll('.panel')[1] ?? document.querySelector('.cw-editor'))?.scrollIntoView({ block: 'start' })`)
  await sleep(300)
  const shot2 = await send('Page.captureScreenshot', { format: 'png' })
  const controlsPath = SHOT.replace(/\.png$/i, '-controls.png')
  writeFileSync(controlsPath, Buffer.from(shot2.result.data, 'base64'))
  console.log(`  · 截图已保存：${SHOT} / ${controlsPath}`)
}

// 3) 图片导出（PNG）真实落 blob；确认页面没有视频导出入口
const exported = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(100)
    }
    return null
  }
  const downloads = []
  // file-saver 通过 a.dispatchEvent(new MouseEvent('click')) 触发下载，不是 a.click()
  const originalDispatch = HTMLAnchorElement.prototype.dispatchEvent
  HTMLAnchorElement.prototype.dispatchEvent = function (ev) {
    if (this.download && this.href) {
      downloads.push({ href: this.href, name: this.download })
      return true
    }
    return originalDispatch.call(this, ev)
  }
  const buttons = () => [...document.querySelectorAll('.cw-export-bar button')]
  const hasVideoButton = buttons().some((b) => b.textContent.includes('视频'))
  const imageBtn = buttons().find((b) => b.textContent === '导出图片')
  imageBtn.click()
  const imageDl = await poll(() => downloads.shift(), 20000)
  HTMLAnchorElement.prototype.dispatchEvent = originalDispatch
  if (!imageDl) return { hasVideoButton, image: null }
  const b = await (await fetch(imageDl.href)).blob()
  const bitmap = await createImageBitmap(b)
  const dims = { w: bitmap.width, h: bitmap.height }
  bitmap.close?.()
  return { hasVideoButton, image: { name: imageDl.name, size: b.size, type: b.type, dims } }
})()`)
if (exported.hasVideoButton) fail('页面不应再有视频导出按钮')
if (!exported.image) fail('图片导出未产出下载')
if (!exported.image.name.endsWith('.png') || exported.image.type !== 'image/png') {
  fail(`图片导出应为 PNG，实际 ${exported.image.name} / ${exported.image.type}`)
}
if (exported.image.size < 10_000) fail(`图片导出字节数异常：${exported.image.size}`)
// 当前照片 480×360（4:3 横图，保持对半分割）→ 输出 1000×1500（2:3），不再固定 3000×4200
if (exported.image.dims.w !== 1000 || exported.image.dims.h !== 1500) {
  fail(`导出画幅应为 1000×1500，实际 ${exported.image.dims.w}×${exported.image.dims.h}`)
}
console.log(
  `✓ Color Walk 导出：${exported.image.name} ${Math.round(exported.image.size / 1024)}KB，` +
    `画幅 ${exported.image.dims.w}×${exported.image.dims.h}（跟随 4:3 裁剪 + 对半分割；无视频入口）`,
)

// 4) 手机 320px 下编辑页不得横向溢出，画布比例与输出一致
await send('Emulation.setDeviceMetricsOverride', {
  width: 320,
  height: 844,
  deviceScaleFactor: 1,
  mobile: true,
})
await sleep(500)
const mobile = await evalJS(`(() => {
  const rect = (el) => el.getBoundingClientRect()
  const stage = rect(document.querySelector('.cw-stage'))
  const canvasEl = document.querySelector('.cw-stage__canvas')
  const canvas = rect(canvasEl)
  const header = rect(document.querySelector('.header'))
  const panels = [...document.querySelectorAll('.cw-editor .panel')].map((p) => ({
    overflow: p.scrollWidth - p.clientWidth,
    width: p.clientWidth,
  }))
  const dateEls = [...document.querySelectorAll('.cw-field--date .cw-input--date, .cw-field--date .btn--tiny')]
  const dateCenters = dateEls.map((el) => {
    const r = rect(el)
    return r.top + r.height / 2
  })
  return {
    vw: window.innerWidth,
    pageW: document.documentElement.scrollWidth,
    headerOverflow: document.querySelector('.header').scrollWidth - document.querySelector('.header').clientWidth,
    headerRight: header.right,
    panels,
    stage: { w: stage.width, h: stage.height },
    canvas: { w: canvas.width, h: canvas.height, nw: canvasEl.width, nh: canvasEl.height },
    buttons: [...document.querySelectorAll('.cw-export-bar button')].map((b) => rect(b).width),
    dateCount: dateEls.length,
    dateRowSameLine: dateCenters.length >= 2 && Math.max(...dateCenters) - Math.min(...dateCenters) < 4,
  }
})()`)
await send('Emulation.clearDeviceMetricsOverride')
if (mobile.vw !== 320) fail(`手机模拟视口应为 320，实际 ${mobile.vw}`)
if (mobile.pageW > 320) fail(`手机 320px 出现横向滚动：页面宽 ${mobile.pageW}`)
if (mobile.headerOverflow > 0) fail(`手机 320px 顶部栏横向溢出 ${mobile.headerOverflow}px`)
if (mobile.headerRight > 320) fail(`手机 320px 顶部栏超出视口：right=${mobile.headerRight}`)
if (mobile.panels.some((p) => p.overflow > 0)) {
  fail(`手机 320px 面板横向溢出：${JSON.stringify(mobile.panels)}`)
}
if (Math.abs(mobile.canvas.w / mobile.canvas.h - 2 / 3) > 0.02) {
  fail(`手机 320px 画布应保持 2:3（4:3 照片 + 对半分割），实际 ${mobile.canvas.w.toFixed(0)}x${mobile.canvas.h.toFixed(0)}`)
}
if (mobile.canvas.nw !== 800 || mobile.canvas.nh !== 1200) {
  fail(`手机 320px 画布内部分辨率应为 800×1200，实际 ${mobile.canvas.nw}×${mobile.canvas.nh}`)
}
if (mobile.buttons.some((w) => w <= 0 || w > 320)) fail(`手机 320px 导出按钮宽度异常：${mobile.buttons}`)
if (!mobile.dateRowSameLine || mobile.dateCount < 3) {
  fail(`手机 320px 日期选择器与今天/拍摄日应在同一行（元素数 ${mobile.dateCount}）`)
}
console.log(
  `✓ Color Walk 手机布局：320px 无横向溢出，日期选择器与今天/拍摄日同排，` +
    `画布 2:3（显示 ${mobile.canvas.w.toFixed(0)}x${mobile.canvas.h.toFixed(0)}，内部 800×1200）正常`,
)

// 6) 竖图初始化：导入 450×800（9:16）照片 → 分割自动收到 20:80，裁剪框居中裁高 80%，
//    画布恰为 9:16；「重置」按当前竖图重算；双击复位整图只改裁剪、分割保持 20%（手动语义不变）
const portrait = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 15000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const snapshot = () => {
    const c = document.querySelector('.cw-stage__canvas')
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return {
      split: document.querySelector('#cw-split').value,
      frame: r.width / r.height,
      canvas: c.width / c.height,
    }
  }
  const activeRatios = () =>
    [...document.querySelectorAll('.cw-ratios .btn--tiny.is-active')].map((b) => b.textContent)
  // 上黄下蓝的竖图：裁剪后照片区顶部偏黄、底部偏蓝
  const c = document.createElement('canvas')
  c.width = 450; c.height = 800
  const x = c.getContext('2d')
  const g = x.createLinearGradient(0, 0, 0, 800)
  g.addColorStop(0, '#f0d080'); g.addColorStop(1, '#3a6fb0')
  x.fillStyle = g; x.fillRect(0, 0, 450, 800)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const file = new File([blob], 'portrait.png', { type: 'image/png' })
  const input = document.querySelector('input[type=file]')
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  // 等新照片的画布出现且画幅已收到 9:16（旧的 4:3 画布是 2:3）
  const ready = await poll(() => {
    const cv = document.querySelector('.cw-stage__canvas')
    return (
      cv &&
      Math.abs(cv.width / cv.height - 9 / 16) < 0.01 &&
      document.querySelector('.header__note')?.textContent === '照片：portrait.png'
    )
  })
  if (!ready) throw new Error('竖图画布未出现或画幅未收到 9:16')
  await wait(200)
  const cv = document.querySelector('.cw-stage__canvas')
  const px = (x0, y0) => [...cv.getContext('2d').getImageData(Math.round(x0), Math.round(y0), 1, 1).data]
  const initial = snapshot()
  // 照片区顶部对应原图 10% 高度处（偏黄），底部对应 90% 高度处（偏蓝）
  const photoTop = px(cv.width / 2, cv.height * 0.2 + 12)
  const photoBottom = px(cv.width / 2, cv.height - 12)
  const hint = document.querySelector('.cw-crop-panel .panel__hint')?.textContent ?? ''
  // 先手动改分割比例与裁剪框，再点重置，验证重置会按当前竖图重算布局（否则恒等于 initial 无法区分）
  const splitInput = document.querySelector('#cw-split')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(splitInput, '40')
  splitInput.dispatchEvent(new Event('input', { bubbles: true }))
  splitInput.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(300)
  const beforeReset = snapshot()
  const reset = [...document.querySelectorAll('.panel__head .btn--small')].find((b) => b.textContent === '重置')
  reset.click()
  await wait(400)
  const afterReset = snapshot()
  document.querySelector('.cropbox').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await wait(400)
  const afterDblClick = { ...snapshot(), activeRatios: activeRatios() }
  return {
    initial,
    photoTop,
    photoBottom,
    hint,
    beforeReset,
    afterReset,
    afterDblClick,
    error: document.querySelector('.cw-error-toast')?.textContent ?? '',
  }
})()`)
const CROP_9_16 = (9 / 16) / 0.8 // 9:16 竖图裁高 80% 后的裁剪框宽高比 0.703125
if (portrait.error) fail(`竖图导入失败：${portrait.error}`)
if (portrait.initial.split !== '20') fail(`9:16 竖图初始分割应为 20:80，实际 ${portrait.initial.split}`)
if (Math.abs(portrait.initial.frame - CROP_9_16) > 0.02) {
  fail(`9:16 竖图初始裁剪框应为整宽 × 80% 高（${CROP_9_16.toFixed(3)}），实际 ${portrait.initial.frame.toFixed(3)}`)
}
if (Math.abs(portrait.initial.canvas - 9 / 16) > 0.01) {
  fail(`9:16 竖图初始画布应为 9:16，实际 ${portrait.initial.canvas.toFixed(3)}`)
}
if (!(portrait.photoTop[0] > portrait.photoTop[2] && portrait.photoBottom[2] > portrait.photoBottom[0])) {
  fail(`竖图裁剪后照片区顶部应偏黄、底部应偏蓝，实际 ${portrait.photoTop} / ${portrait.photoBottom}`)
}
if (portrait.beforeReset.split !== '40') {
  fail(`重置前手动把分割调到 40，实际 ${portrait.beforeReset.split}`)
}
if (
  portrait.afterReset.split !== '20' ||
  Math.abs(portrait.afterReset.frame - CROP_9_16) > 0.02 ||
  Math.abs(portrait.afterReset.canvas - 9 / 16) > 0.01
) {
  fail(`重置应按当前竖图重算布局（20:80 + 裁高 80%），实际 ${JSON.stringify(portrait.afterReset)}`)
}
if (portrait.afterDblClick.split !== '20') fail(`双击复位整图不应改变分割比例，实际 ${portrait.afterDblClick.split}`)
if (Math.abs(portrait.afterDblClick.frame - 450 / 800) > 0.02) {
  fail(`双击应复位整张照片（9:16），实际 ${portrait.afterDblClick.frame.toFixed(3)}`)
}
if (Math.abs(portrait.afterDblClick.canvas - (9 / 16) * 0.8) > 0.01) {
  fail(`双击复位整图后画幅应为 9:16 × 80% = 0.45，实际 ${portrait.afterDblClick.canvas.toFixed(3)}`)
}
if (portrait.afterDblClick.activeRatios.join(',') !== '原始比例') {
  fail(`双击复位整图后应高亮「原始比例」，实际 ${JSON.stringify(portrait.afterDblClick.activeRatios)}`)
}
if (!portrait.hint.includes('9:16')) fail(`裁剪面板提示应说明竖图按 9:16 自动调整，实际「${portrait.hint}」`)
console.log(
  `✓ Color Walk 竖图初始化：9:16 照片分割自动 20:80、居中裁高 80%（裁剪框 ${portrait.initial.frame.toFixed(3)}，画布 ${portrait.initial.canvas.toFixed(3)}），` +
    '重置按当前照片重算，双击复位整图保持分割 20%',
)

cleanup()
console.log('Color Walk 冒烟验证全部通过')