/**
 * 运行时冒烟验证：通过 CDP 驱动无头 Edge，验证
 * 1) 渲染管线像素正确性（成像区/齿孔颜色、齿孔朝向、边缘柔化、导出尺寸、纵向孔形）
 * 2) 入口页边框卡片与示例成品图 → 点卡片选图进入编辑页 → 预览 → 裁剪框拖拽缩放 的完整 DOM 流程
 * 3) 本图边框下拉切换、方向自动识别/手动切换、导出固定 100% 与画质默认 90%
 * 4) 每图独立边框/方向、全屏预览、应用至其他图片
 * 5) 返回入口 / 继续编辑 / 新一批替换确认
 * 6) 相机相框：EXIF 默认值与机型自动匹配、预览比例随「保留原图区块」/方向变化、模糊/机型/文字改动后重绘、
 *    导出尺寸、应用至其他图片只同步机型与版式、入口往返保留设置、从卡片发起新一批
 * 7) 胶片条（135胶片条）：卡片喂 2 张留在入口并提示至少 3 张、喂 3 张进入胶片条编辑页
 *    （长图预览逐帧画出、截取图只有中间画幅响应点击、两个导出按钮可用）、返回入口可「继续胶片条」
 * 用法：node scripts/smoke.mjs [devServerBase] [debugPort]（默认 http://localhost:5173/、自动分配端口）
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:5173/'
// 端口 0 = 自动分配，彻底避开残留浏览器实例；显式传端口时沿用传入值
const REQUESTED_PORT = process.argv[3] ? Number(process.argv[3]) : 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 独立用户目录：避免复用上一轮残留的浏览器实例与页面状态（残留页面会让后续断言读到旧数据）
const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-smoke-'))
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

const proc = spawn(EDGE, [
  '--headless',
  '--disable-gpu',
  '--no-sandbox',
  `--user-data-dir=${userDataDir}`,
  `--remote-debugging-port=${REQUESTED_PORT}`,
  BASE,
], { stdio: 'ignore' })

const fail = (msg) => {
  console.error(`✗ ${msg}`)
  cleanup()
  process.exit(1)
}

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
  fail(e instanceof Error ? e.message : '无法读取调试端口')
}

let targets = []
for (let i = 0; i < 60; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch { /* 尚未就绪 */ }
  await sleep(250)
}
const page = targets.find((t) => t.type === 'page')
if (!page) fail('无法连接 Edge DevTools')

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })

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
const evalJS = async (expression) => {
  // 初始导航可能销毁执行上下文：CDP 返回 error（无 result）而非页面异常，短重试等待就绪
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

// 等待应用挂载（入口页）；超时即失败，避免页面崩溃时脚本无限挂起
await evalJS(`new Promise((res, rej) => {
  const t0 = Date.now()
  const t = setInterval(() => {
    if (document.querySelector('.tpl-card')) { clearInterval(t); res(true) }
    else if (Date.now() - t0 > 15000) { clearInterval(t); rej(new Error('入口页 15 秒内未挂载')) }
  }, 100)
})`)

// 1) 渲染管线像素验证
const px = await evalJS(`(async () => {
  const { renderFramed } = await import('/src/lib/render.ts')
  const { FILM_135, XPAN } = await import('/src/templates/presets.ts')
  const { holeRects } = await import('/src/templates/geometry.ts')
  const src = document.createElement('canvas')
  src.width = 1000; src.height = 1000
  const sc = src.getContext('2d')
  sc.fillStyle = '#ff0000'; sc.fillRect(0, 0, 1000, 1000)
  const crop = { x: 0, y: 0, width: 1000, height: 1000 }
  const out = renderFramed(src, crop, FILM_135, { scale: 0.72 })
  const ctx = out.getContext('2d')
  const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
  const h0 = holeRects(FILM_135, out.width, out.height)[0]
  const midY = Math.round(h0.y + h0.height / 2)
  // 沿孔右侧向外扫描，找到从红底到白之间的过渡像素，验证柔边存在
  const scanFeather = (c, r) => {
    const cx = c.getContext('2d')
    const my = Math.round(r.y + r.height / 2)
    for (let x = Math.round(r.x + r.width); x < Math.round(r.x + r.width) + 12; x++) {
      const [, g] = Array.from(cx.getImageData(x, my, 1, 1).data)
      if (g > 0 && g < 255) return true
    }
    return false
  }
  const feathered = scanFeather(out, h0)
  const out2 = renderFramed(src, crop, XPAN, { scale: 0.72 })
  // 纵向模板：孔应旋转为横向长条，排布在左右两侧
  const { orientTemplate } = await import('/src/templates/geometry.ts')
  const pt = orientTemplate(FILM_135, 'portrait')
  const outP = renderFramed(src, crop, pt, { scale: 0.72 })
  const hp = holeRects(pt, outP.width, outP.height)[0]
  const pcx = outP.getContext('2d')
  const pHole = Array.from(pcx.getImageData(Math.round(hp.x + hp.width / 2), Math.round(hp.y + hp.height / 2), 1, 1).data)
  return {
    w: out.width, h: out.height,
    center: at(Math.round(out.width / 2), Math.round(out.height / 2)),
    hole: at(Math.round(h0.x + h0.width / 2), midY),
    holeW: Math.round(h0.width), holeH: Math.round(h0.height),
    feathered,
    xpanW: out2.width, xpanH: out2.height,
    pW: outP.width, pH: outP.height,
    pHoleW: Math.round(hp.width), pHoleH: Math.round(hp.height),
    pHole, pFeathered: scanFeather(outP, hp),
  }
})()`)
if (px.w !== 720 || px.h !== 686) fail(`135 导出尺寸错误: ${px.w}x${px.h}（应 720x686）`)
if (px.center.join() !== '255,0,0,255') fail(`成像区颜色错误: ${px.center}`)
if (px.hole.join() !== '255,255,255,255') fail(`齿孔颜色错误: ${px.hole}`)
if (px.holeH <= px.holeW) fail(`齿孔应为竖向长条，实际 ${px.holeW}x${px.holeH}`)
if (!px.feathered) fail('齿孔边缘无柔化过渡')
if (px.xpanW !== 720 || px.xpanH !== 388) fail(`XPan 导出尺寸错误: ${px.xpanW}x${px.xpanH}（应 720x388）`)
if (px.pW !== 720 || px.pH !== 756) fail(`纵向导出尺寸错误: ${px.pW}x${px.pH}（应 720x756）`)
if (px.pHoleW <= px.pHoleH) fail(`纵向齿孔应为横向长条，实际 ${px.pHoleW}x${px.pHoleH}`)
if (px.pHole.join() !== '255,255,255,255') fail(`纵向齿孔颜色错误: ${px.pHole}`)
if (!px.pFeathered) fail('纵向齿孔边缘无柔化过渡')
console.log(`✓ 渲染管线：135=720x686 / XPan=720x388 / 纵向=720x756，竖孔 ${px.holeW}x${px.holeH} / 横孔 ${px.pHoleW}x${px.pHoleH}，边缘柔化正常，成像区红色、齿孔白色`)

// 1c) 黑边模板像素验证：黑片基 / 居中成像 / 外裁齿孔仅黑带 / 无边字 / 纵向
const px2 = await evalJS(`(async () => {
  const { renderFramed } = await import('/src/lib/render.ts')
  const { FILM_135_NORMAL, XPAN_NORMAL } = await import('/src/templates/presets.ts')
  const { holeRects, imageRect, orientTemplate, withPerfSettings } = await import('/src/templates/geometry.ts')
  const mk = (w, h) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const x = c.getContext('2d')
    x.fillStyle = '#ff0000'; x.fillRect(0, 0, w, h)
    return c
  }
  // 黑边两模板默认齿孔样式2（圆角孔 1.95×2.77mm），走与编辑页/导出相同的物化路径
  const normal = withPerfSettings(FILM_135_NORMAL)
  const src = mk(3600, 2400)
  const crop = { x: 0, y: 0, width: 3600, height: 2400 }
  const out = renderFramed(src, crop, normal, { scale: 1 })
  const at = (c, x, y) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data)
  const nonBlack = (p) => p[0] > 40 || p[1] > 40 || p[2] > 40
  const img = imageRect(normal, out.width, out.height)
  const h0 = holeRects(normal, out.width, out.height)[0]
  // 外裁孔：外侧 2.2mm 被裁、样式2 孔高 2.77mm → 仅露内侧 0.57mm，采样取露出段中点（完整孔中点已在画布外）
  const visH = h0.y + h0.height
  const holeY = Math.round(visH / 2)
  const holeCX = Math.round(h0.x + h0.width / 2)
  // 顶带孔间隙中心：应为纯黑片基（样式2 孔宽 1.95mm，孔间隙 4.75-1.95=2.8mm）
  const bandX = Math.round(h0.x + h0.width + (475 - 195) / 2)
  // 无边字：黑带内侧（露出孔段以下至成像上缘 / 成像下缘至底排孔）整行纯黑
  let bandInk = 0
  for (let y = Math.round(visH) + 12; y < img.y - 4; y += 6) {
    for (let x = 4; x < out.width - 4; x += 6) if (nonBlack(at(out, x, y))) bandInk++
  }
  for (let y = img.y + img.height + 4; y < out.height - Math.round(visH) - 12; y += 6) {
    for (let x = 4; x < out.width - 4; x += 6) if (nonBlack(at(out, x, y))) bandInk++
  }
  // 侧黑边无条码：左右 1mm 黑边在成像行范围内纯黑
  let sideInk = 0
  for (let y = img.y; y <= img.y + img.height; y += 6) {
    for (let x = 2; x < img.x - 2; x += 2) if (nonBlack(at(out, x, y))) sideInk++
    for (let x = img.x + img.width + 3; x < out.width - 2; x += 2) if (nonBlack(at(out, x, y))) sideInk++
  }
  // 外裁位置：顶排孔顶边齐平画布上边界（y=0 孔中心白）、孔间隙顶边黑
  const topWhite = at(out, holeCX, 0)
  const gapTop = at(out, bandX, 0)
  // 露出高度：沿孔中心列向下扫到片基黑，应 ≈57px（0.57mm，含柔边过渡容差）
  let exposedEnd = 0
  for (let y = 0; y < 200; y++) {
    const [r, g, b] = at(out, holeCX, y)
    if (r < 40 && g < 40 && b < 40) { exposedEnd = y; break }
  }
  const pt = withPerfSettings(orientTemplate(FILM_135_NORMAL, 'portrait'))
  const srcP = mk(2400, 3600)
  const outP = renderFramed(srcP, { x: 0, y: 0, width: 2400, height: 3600 }, pt, { scale: 1 })
  const imgP = imageRect(pt, outP.width, outP.height)
  const hp = holeRects(pt, outP.width, outP.height)[0]
  const visW = hp.x + hp.width
  const holeX = Math.round(visW / 2)
  const holeCY = Math.round(hp.y + hp.height / 2)
  const pBandY = Math.round(hp.y + hp.height + (475 - 195) / 2)
  const pTopWhite = at(outP, 0, holeCY)
  let pExposedEnd = 0
  for (let x = 0; x < 200; x++) {
    const [r, g, b] = at(outP, x, holeCY)
    if (r < 40 && g < 40 && b < 40) { pExposedEnd = x; break }
  }
  // 纵向无边字：左右带内侧（露出孔列以里至成像缘）整列纯黑
  let pBandInk = 0
  for (let x = Math.round(visW) + 12; x < imgP.x - 4; x += 6) {
    for (let y = 4; y < outP.height - 4; y += 6) if (nonBlack(at(outP, x, y))) pBandInk++
  }
  for (let x = imgP.x + imgP.width + 4; x < outP.width - Math.round(visW) - 12; x += 6) {
    for (let y = 4; y < outP.height - 4; y += 6) if (nonBlack(at(outP, x, y))) pBandInk++
  }
  // 纵向上下黑边纯黑（无旋转条码/小代码）
  let pSideInk = 0
  for (let x = imgP.x; x <= imgP.x + imgP.width; x += 6) {
    for (let y = 2; y < imgP.y - 2; y += 2) if (nonBlack(at(outP, x, y))) pSideInk++
    for (let y = imgP.y + imgP.height + 3; y < outP.height - 2; y += 2) if (nonBlack(at(outP, x, y))) pSideInk++
  }
  const srcX = mk(6500, 2400)
  const xpan = withPerfSettings(XPAN_NORMAL)
  const outX = renderFramed(srcX, { x: 0, y: 0, width: 6500, height: 2400 }, xpan, { scale: 1 })
  const xRects = holeRects(xpan, outX.width, outX.height)
  return {
    w: out.width, h: out.height,
    center: at(out, Math.round(out.width / 2), Math.round(out.height / 2)),
    hole: at(out, holeCX, holeY),
    band: at(out, bandX, holeY),
    corner: at(out, 2, 2),
    imgY: img.y, imgH: img.height,
    holeW: h0.width, holeH: h0.height,
    cornerCut: at(out, img.x + 3, img.y + 3),
    edgeMid: at(out, img.x + 3, Math.round(img.y + img.height / 2)),
    pCornerCut: at(outP, imgP.x + 3, imgP.y + 3),
    bandInk, sideInk, topWhite, gapTop, exposedEnd,
    pW: outP.width, pH: outP.height,
    pHole: at(outP, holeX, holeCY),
    pBand: at(outP, holeX, pBandY),
    pImgX: imgP.x, pImgW: imgP.width,
    pTopWhite, pExposedEnd, pBandInk, pSideInk,
    xW: outX.width, xH: outX.height,
    xHoles: xRects.length, xFirstX: xRects[0].x, xLastRight: xRects[13].x + xRects[13].width,
  }
})()`)
if (px2.w !== 3800 || px2.h !== 2600) fail(`135 黑边导出尺寸错误: ${px2.w}x${px2.h}（应 3800x2600）`)
if (px2.center.join() !== '255,0,0,255') fail(`135 黑边成像区颜色错误: ${px2.center}`)
if (px2.hole.join() !== '255,255,255,255') fail(`135 黑边外裁齿孔露出段颜色错误: ${px2.hole}`)
if (px2.band.join() !== '0,0,0,255') fail(`135 黑边黑带颜色错误: ${px2.band}`)
if (px2.corner.join() !== '0,0,0,255') fail(`135 黑边片基角落颜色错误: ${px2.corner}`)
if (px2.bandInk !== 0) fail(`135 黑边黑带内侧存在边字墨迹 ${px2.bandInk} 像素`)
if (px2.sideInk !== 0) fail(`135 黑边侧黑边存在条码/小代码墨迹 ${px2.sideInk} 像素`)
if (px2.topWhite.join() !== '255,255,255,255') fail(`135 黑边顶排孔顶边应齐平画布上边界（y=0 白），实际 ${px2.topWhite}`)
if (px2.gapTop.join() !== '0,0,0,255') fail(`135 黑边顶边孔间隙应为黑片基，实际 ${px2.gapTop}`)
if (Math.abs(px2.holeW - 195) > 0.1 || Math.abs(px2.holeH - 277) > 0.1) fail(`135 黑边默认齿孔应为样式2（1.95×2.77mm），实际 ${px2.holeW.toFixed(2)}×${px2.holeH.toFixed(2)}px`)
if (px2.exposedEnd < 52 || px2.exposedEnd > 64) fail(`135 黑边齿孔露出高度应 ≈57px（0.57mm，样式2），实际 ${px2.exposedEnd}`)
if (px2.imgY !== 100 || px2.imgH !== 2400) fail(`135 黑边成像区未居中: y=${px2.imgY} h=${px2.imgH}`)
if (px2.pW !== 2600 || px2.pH !== 3800) fail(`135 黑边纵向尺寸错误: ${px2.pW}x${px2.pH}（应 2600x3800）`)
if (px2.pHole.join() !== '255,255,255,255') fail(`135 黑边纵向外裁齿孔露出段颜色错误: ${px2.pHole}`)
if (px2.pBand.join() !== '0,0,0,255') fail(`135 黑边纵向黑带颜色错误: ${px2.pBand}`)
if (px2.pImgX !== 100 || px2.pImgW !== 2400) fail(`135 黑边纵向成像区未居中: x=${px2.pImgX} w=${px2.pImgW}`)
if (px2.pTopWhite.join() !== '255,255,255,255') fail(`135 黑边纵向左列孔应齐平画布左边界（x=0 白），实际 ${px2.pTopWhite}`)
if (px2.pExposedEnd < 52 || px2.pExposedEnd > 64) fail(`135 黑边纵向齿孔露出宽度应 ≈57px（样式2），实际 ${px2.pExposedEnd}`)
if (px2.pBandInk !== 0) fail(`135 黑边纵向黑带内侧存在边字墨迹 ${px2.pBandInk} 像素`)
if (px2.pSideInk !== 0) fail(`135 黑边纵向上下黑边存在条码/小代码墨迹 ${px2.pSideInk} 像素`)
if (px2.xW !== 6700 || px2.xH !== 2600) fail(`XPan 黑边导出尺寸错误: ${px2.xW}x${px2.xH}（应 6700x2600）`)
if (px2.xHoles !== 28) fail(`XPan 黑边每排应 14 孔、上下共 28 孔，实际 ${px2.xHoles}`)
if (!(px2.xFirstX > 0 && px2.xLastRight < px2.xW)) fail(`XPan 黑边 14 孔端孔应完整落画布内（首孔 x=${px2.xFirstX}，末孔右缘=${px2.xLastRight}，画布宽 ${px2.xW}）`)
if (Math.abs(px2.xFirstX - 165) > 0.5 || Math.abs(px2.xW - px2.xLastRight - 165) > 0.5) fail(`XPan 黑边端留黑应 ≈165px（1.65mm，样式2 孔宽 1.95mm），实际起端 ${px2.xFirstX} / 末端 ${px2.xW - px2.xLastRight}`)
if (px2.cornerCut.join() !== '0,0,0,255') fail(`135 黑边成像区四角应圆角（角内像素为黑片基），实际 ${px2.cornerCut}`)
if (px2.edgeMid.join() !== '255,0,0,255') fail(`135 黑边成像区左缘中部应为照片内容，实际 ${px2.edgeMid}`)
if (px2.pCornerCut.join() !== '0,0,0,255') fail(`135 黑边纵向成像区四角应圆角，实际 ${px2.pCornerCut}`)
console.log(`✓ 黑边模板：135 黑边=3800x2600 / 纵向=2600x3800 / XPan 黑边=6700x2600（默认样式2：孔 1.95×2.77mm、14 孔端孔完整、端留黑 1.65mm），片基纯黑、成像居中四角圆角、外裁齿孔仅露内侧 0.57mm 且齐平画布边界、横纵均无边字`)

// 1d) 入口页：流式边框卡片 + 每种边框各一张示例成品图（静态图直接展示，不过渲染管线）；编辑页控件不得出现在入口
const entry = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const samples = () => [...document.querySelectorAll('.tpl-card__sample')]
  const start = performance.now()
  // 示例图异步加载（懒加载）：轮询直到全部示例图都解码出尺寸。
  // 卡片行数增多后末行（Color Walk）落在懒加载预取距离之外，逐轮滚到底部触发加载，结束后回到顶部。
  while (performance.now() - start < 8000 && samples().some((i) => !i.naturalWidth)) {
    window.scrollTo(0, document.documentElement.scrollHeight)
    await wait(50)
  }
  window.scrollTo(0, 0)
  // DOM 按列分组（左列在前），按「左1右2、左3右4」行优先交错合并，还原 GALLERY_TEMPLATES 的顺序
  const columnCards = [...document.querySelectorAll('.tpl-column')].map((c) => [...c.querySelectorAll('.tpl-card')])
  const cards = []
  for (let i = 0; i < Math.max(0, ...columnCards.map((c) => c.length)); i++) {
    for (const col of columnCards) if (col[i]) cards.push(col[i])
  }
  return {
    count: cards.length,
    roles: cards.map((c) => c.getAttribute('role')),
    focusable: cards.every((c) => c.tabIndex === 0),
    cards: cards.map((c) => {
      const s = c.querySelector('.tpl-card__sample')
      return {
        tag: s ? s.tagName : null, w: s?.naturalWidth ?? 0, h: s?.naturalHeight ?? 0, src: s?.getAttribute('src') ?? '', lazy: s ? s.loading === 'lazy' : false,
        label: c.getAttribute('aria-label'),
        name: c.querySelector('.tpl-card__name').textContent,
        ratio: c.querySelector('.tpl-card__ratio').textContent,
      }
    }),
    // 逐个取回示例图字节：入口页只应加载网页用尺寸的图（全尺寸原图会拖慢首屏、超出部分手机的解码上限）。
    // 按 cards（GALLERY_TEMPLATES 顺序）对齐，避免与两列瀑布流的 DOM 顺序混淆
    bytes: await Promise.all(
      cards.map((c) => {
        const s = c.querySelector('.tpl-card__sample')
        return s ? fetch(s.getAttribute('src')).then((r) => r.arrayBuffer()).then((b) => b.byteLength) : 0
      }),
    ),
    fileInputs: document.querySelectorAll('input[type=file]').length,
    noEditor: !document.querySelector('.editor') && !document.querySelector('.thumb-strip') && !document.querySelector('.export-bar'),
    noPickers: !document.querySelector('.header select') && !document.querySelector('.header .orientation-picker'),
  }
})()`)
if (entry.count !== 10) fail(`入口页应有 10 张边框卡片（编辑页可切换的 8 种边框 + 胶片条 + Color Walk），实际 ${entry.count}`)
if (!entry.roles.every((r) => r === 'button')) fail(`边框卡片应为可点击按钮角色，实际 ${JSON.stringify(entry.roles)}`)
if (!entry.focusable) fail('边框卡片应可键盘聚焦（Tab 进入后 Enter/空格选图）')
// 顺序与 GALLERY_TEMPLATES 一致：8 种编辑页边框在前（胶片条「135胶片条」插在 XPan 黑边之后），ColorWalk 海报殿后；
// 下标与 entry.cards 对齐。没登记 file 的卡片 = 暂无示例成品图，舞台留空占位（卡片数与样图数分开断言）
const EXPECT_ENTRY = [
  { name: 'XPan 全孔', ratio: '13:7', frame: 65 / 35, file: 'sample1_xpan.jpg' },
  // 65:24 全孔样例 = 用户提供的成品图（原图 6048×2233）缩成 1440×532 的网页版
  { name: '65:24 全孔', ratio: '65:24', frame: 65 / 24, file: 'sample7_xpan-65-24.jpg' },
  // 135 全孔排在主页第三位（顺位调整）
  { name: '135 全孔', ratio: '21:20', frame: 36.75 / 35, file: 'sample2_film-135.jpg' },
  { name: '135 黑边', ratio: '3:2', frame: 38 / 26, file: 'sample3_film-135-normal.jpg' },
  { name: 'XPan 黑边', ratio: '65:24', frame: 67 / 26, file: 'sample4_xpan-normal.jpg' },
  // 135胶片条：独立编辑页，输出比例随张数与两侧保留宽度变化；
  // 示例成品图 = 用户提供的 8413×5880 原图，按用户要求原样使用（不缩放、不覆盖）
  { name: '135片条', ratio: '动态比例', frame: 8413 / 5880, file: 'sample-film-135-strip.jpg', maxWidth: 8413, maxBytes: 3100 * 1024 },
  // 大师边框1样例 = 用户提供的成品图静态直出（1080×1119，登记于 src/assets/samples，不过渲染管线）
  { name: '大师边框1', ratio: '1:1', frame: 1080 / 1119, file: 'sample5_square-line.jpg' },
  // 大师边框2样例 = 用户提供的成品图静态直出（1176×1080，无黑线）
  { name: '大师边框2', ratio: '1:1', frame: 1176 / 1080, file: 'sample6_square-plain.jpg' },
  // 相机相框样例 = 用户提供的成品图（原图 5500×7332）缩成 1080×1440 的网页版；
  // 卡片标签写「动态比例」（输出比例随「保留原图区块」与源图比例变化），样图本身是 3:4
  { name: '相机相框', ratio: '动态比例', frame: 1080 / 1440, file: 'sample8_camera-frame.jpg' },
  // Color Walk 使用用户提供的 3000×4200 成品样图；输出比例动态，卡片标签不再写死 5:7
  {
    name: 'ColorWalk',
    ratio: '动态比例',
    frame: 5 / 7,
    file: 'sample-Colors,Moments.jpg',
    label: '使用「ColorWalk」选择照片',
    maxWidth: 3000,
    maxBytes: 900 * 1024,
  },
]
for (const [i, want] of EXPECT_ENTRY.entries()) {
  const got = entry.cards[i]
  if (got.name !== want.name) fail(`第 ${i + 1} 张卡片命名应为「${want.name}」，实际「${got.name}」`)
  if (got.ratio !== want.ratio) fail(`「${want.name}」裁剪比例标签应为 ${want.ratio}，实际「${got.ratio}」`)
  const wantLabel = want.label ?? `使用「${want.name}」选择图片`
  if (got.label !== wantLabel) fail(`「${want.name}」卡片无障碍标签错误: ${got.label}`)
  if (!want.file) {
    // 未提供示例成品图的模板：舞台留空，不塞占位图也不合成
    if (got.tag) fail(`「${want.name}」暂无示例成品图，卡片舞台应留空，实际渲染了 <${got.tag.toLowerCase()}>`)
    continue
  }
  if (got.tag !== 'IMG') fail(`「${want.name}」示例应是静态成品图 <img>（成品直接展示，不过渲染管线），实际 <${got.tag.toLowerCase()}>`)
  if (!got.src.includes(want.file)) fail(`「${want.name}」应使用示例图 ${want.file}，实际 ${got.src}`)
  if (!got.w || Math.abs(got.w / got.h - want.frame) > 0.005) {
    fail(`「${want.name}」示例图整框比例错误: ${got.w}x${got.h}（应 ${want.frame.toFixed(3)}:1）`)
  }
  if (!got.lazy) fail(`「${want.name}」示例图应懒加载（loading="lazy"）`)
  if (got.w > (want.maxWidth ?? 1440)) {
    fail(`「${want.name}」示例图宽 ${got.w}px 超出登记上限 ${want.maxWidth ?? 1440}px`)
  }
}
const registeredSamples = entry.cards.filter((c) => c.src)
if (new Set(registeredSamples.map((c) => c.src)).size !== registeredSamples.length) fail('不同边框应使用各不相同的示例图')
if (registeredSamples.length !== EXPECT_ENTRY.filter((e) => e.file).length) {
  fail(`入口页应有 ${EXPECT_ENTRY.filter((e) => e.file).length} 张示例图，实际 ${registeredSamples.length} 张`)
}
const entryTotal = entry.bytes.reduce((a, b) => a + b, 0)
// 胶片样例（长边 ≤1440）单张 ≤600KB；Color Walk 用户成品样图 3000×4200 放宽到 900KB；
// 135胶片条按用户要求原样使用 8413×5880 原图，放宽到 3100KB
EXPECT_ENTRY.forEach((want, i) => {
  if (!want.file) return
  const cap = want.maxBytes ?? 600 * 1024
  if (entry.bytes[i] > cap) {
    fail(`「${want.name}」示例图 ${Math.round(entry.bytes[i] / 1024)}KB 超过上限 ${Math.round(cap / 1024)}KB`)
  }
})
// 胶片/方形 + 相机相框网页用样例约 2MB + Color Walk 成品样图约 0.45MB + 135胶片条原图约 2.9MB：上限 5.2MB
if (entryTotal > 5200 * 1024) fail(`入口页示例图合计 ${(entryTotal / 1024).toFixed(0)}KB，超过 5.2MB`)
if (entry.fileInputs !== 1) fail(`入口页应只有一个（画廊共用的）文件选择框，实际 ${entry.fileInputs} 个`)
if (!entry.noEditor) fail('入口页不应出现编辑页控件（裁剪/预览/缩略图/导出栏）')
if (!entry.noPickers) fail('入口页顶部不应出现边框/方向选择器')
console.log(`✓ 入口页：${entry.count} 张边框卡片（${registeredSamples.length} 张成品样图，合计 ${(entryTotal / 1024).toFixed(0)}KB），无编辑页控件`)

// 1e) 入口页手机布局（320 / 360 / 390px）：两列瀑布流；卡片高度随示例图比例自适应、逐列错落，
//     竖版成品样图（相机相框 3:4、Color Walk 5:7）的卡片更高；卡片内文字不得横向溢出
const mobileReports = []
for (const width of [320, 360, 390]) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true })
  await sleep(400)
  const entryMobile = await evalJS(`(() => {
    const cards = [...document.querySelectorAll('.tpl-card')]
    const rect = (el) => el.getBoundingClientRect()
    const rows = cards.map((c) => {
      const r = rect(c)
      const s = rect(c.querySelector('.tpl-card__stage'))
      const sample = c.querySelector('.tpl-card__sample')
      const i = sample ? rect(sample) : { width: 0, height: 0 } // 未登记样例时的留空兜底
      return {
        name: c.querySelector('.tpl-card__name').textContent,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width,
        stageW: s.width, stageH: s.height, imgW: i.width, imgH: i.height,
        // 全部卡片（胶片/方形/相机相框/Color Walk）都使用静态成品样图
        sample: !!sample,
        // 卡片内文字不得横向溢出
        overflow: c.scrollWidth - c.clientWidth,
      }
    })
    return {
      vw: window.innerWidth,
      pageW: document.documentElement.scrollWidth,
      rows,
    }
  })()`)
  const where = `手机 ${width}px 入口页`
  const rowByName = Object.fromEntries(entryMobile.rows.map((r) => [r.name, r]))
  if (entryMobile.vw !== width) fail(`${where}：视口应为 ${width}px，实际 ${entryMobile.vw}`)
  if (entryMobile.pageW > width) fail(`${where}：出现横向滚动，页面宽 ${entryMobile.pageW}`)
  if (entryMobile.rows.some((r) => r.w < width * 0.4)) {
    fail(`${where}：两列下每张卡片宽应 ≥40% 视口，实际 ${entryMobile.rows.map((r) => Math.round(r.w)).join(' / ')}`)
  }
  // 两列瀑布流：按 left 归组，同列卡片自上而下排列且互不重叠
  const colLefts = [...new Set(entryMobile.rows.map((r) => Math.round(r.left)))]
  if (colLefts.length !== 2) fail(`${where}：应为两列瀑布流，实际 ${colLefts.length} 列（left=${colLefts.join(' / ')}）`)
  const colGroups = colLefts.map((l) => entryMobile.rows.filter((r) => Math.round(r.left) === l))
  if (colLefts[1] < Math.max(...colGroups[0].map((r) => r.right))) {
    fail(`${where}：两列重叠，右列 left=${colLefts[1]}、左列最右 ${Math.max(...colGroups[0].map((r) => r.right))}`)
  }
  for (const [colIdx, col] of colGroups.entries()) {
    for (let i = 1; i < col.length; i++) {
      if (col[i].top < col[i - 1].bottom) {
        fail(`${where}：第 ${colIdx + 1} 列卡片不应重叠（${col[i - 1].name} 底 ${Math.round(col[i - 1].bottom)}、${col[i].name} 顶 ${Math.round(col[i].top)}）`)
      }
    }
  }
  // 瀑布流特征：卡片高度随示例图比例各不相同，不再两两等高成行
  const cardHeights = entryMobile.rows.map((r) => r.bottom - r.top)
  if (Math.max(...cardHeights) - Math.min(...cardHeights) < 20) {
    fail(`${where}：卡片高度应随示例图比例自适应，实际 ${cardHeights.map((h) => Math.round(h)).join(' / ')}`)
  }
  // 所有有样图的卡片：图片按卡片宽度等比撑满舞台（高度自适应）
  if (entryMobile.rows.some((r) => r.sample && r.imgW < r.stageW * 0.85)) {
    fail(`${where}：示例图应撑满舞台宽度，实际 ${entryMobile.rows.filter((r) => r.sample).map((r) => `${Math.round(r.imgW)}/${Math.round(r.stageW)}`).join(' / ')}`)
  }
  // 65:24 全孔成品样图 65:24（1440×532）：舞台由样图比例撑开
  const xpan6524 = rowByName['65:24 全孔']
  if (!xpan6524.sample) fail(`${where}：65:24 全孔卡片应显示静态成品样图`)
  if (xpan6524.imgH <= 0 || Math.abs(xpan6524.imgW / xpan6524.imgH - 65 / 24) > 0.02) {
    fail(`${where}：65:24 全孔样图应保持 65:24，实际 ${xpan6524.imgW}x${xpan6524.imgH}`)
  }
  // 相机相框样图 3:4、Color Walk 样图 5:7，且竖版样图的舞台明显高于横版
  const camera = rowByName['相机相框']
  const colorWalk = rowByName['ColorWalk']
  const film135 = rowByName['135 全孔']
  if (!camera.sample) fail(`${where}：相机相框卡片应显示静态成品样图`)
  if (camera.imgH <= 0 || Math.abs(camera.imgW / camera.imgH - 3 / 4) > 0.02) {
    fail(`${where}：相机相框样图应保持 3:4，实际 ${camera.imgW}x${camera.imgH}`)
  }
  if (!colorWalk.sample) fail(`${where}：Color Walk 卡片应显示静态成品样图`)
  if (colorWalk.imgH <= 0 || Math.abs(colorWalk.imgW / colorWalk.imgH - 5 / 7) > 0.02) {
    fail(`${where}：Color Walk 样图应保持 5:7，实际 ${colorWalk.imgW}x${colorWalk.imgH}`)
  }
  if (camera.stageH <= film135.stageH) {
    fail(`${where}：竖版相机相框舞台应高于横版 135 全孔舞台，实际 ${Math.round(camera.stageH)} / ${Math.round(film135.stageH)}`)
  }
  if (entryMobile.rows.some((r) => r.overflow > 0)) fail(`${where}：卡片内文字横向溢出 ${JSON.stringify(entryMobile.rows.map((r) => r.overflow))}`)
  mobileReports.push(`${width}px 每列宽 ${Math.round(colGroups[0][0].w)}、卡片高 ${cardHeights.map((h) => Math.round(h)).join('/')}`)
}
await send('Emulation.clearDeviceMetricsOverride')
await sleep(400)
console.log(`✓ 入口页手机布局：两列瀑布流（卡片高度随示例图比例自适应、逐列错落），成品样图正常显示、文字无溢出（${mobileReports.join('；')}）`)

// 2) DOM 流程：入口页点卡片 → 文件选择 → 进入编辑页 → 预览 → 裁剪框拖拽缩放
const flow = await evalJS(`(async () => {
  // 点击卡片应拉起画廊共用的文件选择框：无头环境拦截 click 只记次数
  const input = document.querySelector('.tpl-grid input[type=file]')
  let pickerOpened = 0
  input.click = () => { pickerOpened++ }
  const cards = [...document.querySelectorAll('.tpl-card')]
  // 入口页先滚到下方：进入编辑页后应回到顶部
  window.scrollTo(0, 400)
  const scrolledBefore = window.scrollY
  cards.find((c) => c.querySelector('.tpl-card__name').textContent === '135 全孔').click()
  const c = document.createElement('canvas')
  c.width = 800; c.height = 600
  const cx = c.getContext('2d')
  cx.fillStyle = '#00ff00'; cx.fillRect(0, 0, 800, 600)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const file = new File([blob], 'test.png', { type: 'image/png' })
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 1200))
  const p = document.querySelector('.preview-canvas')
  const scrollYAfter = window.scrollY

  // 拖动右下角缩小裁剪框，验证边/角缩放
  const box = document.querySelector('.cropbox')
  const frame = document.querySelector('.cropbox__frame')
  const before = frame.getBoundingClientRect()
  const opt = (x, y) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 9, pointerType: 'mouse', isPrimary: true })
  box.dispatchEvent(new PointerEvent('pointerdown', opt(before.right, before.bottom)))
  box.dispatchEvent(new PointerEvent('pointermove', opt(before.right - 80, before.bottom - 80)))
  box.dispatchEvent(new PointerEvent('pointerup', opt(before.right - 80, before.bottom - 80)))
  await new Promise((r) => setTimeout(r, 400))
  const after = document.querySelector('.cropbox__frame').getBoundingClientRect()
  return {
    pickerOpened,
    scrolledBefore, scrollYAfter,
    templateValue: document.querySelector('.panel__control--template select')?.value,
    entryGone: !document.querySelector('.tpl-grid'),
    headerButtons: [...document.querySelectorAll('.header button')].map((b) => b.textContent),
    thumb: !!document.querySelector('.thumb'),
    w: p?.width ?? 0, h: p?.height ?? 0,
    handles: document.querySelectorAll('.cropbox__handle').length,
    before: { w: before.width, h: before.height },
    after: { w: after.width, h: after.height },
  }
})()`)
if (flow.pickerOpened !== 1) fail(`点击边框卡片应拉起 1 次文件选择框，实际 ${flow.pickerOpened} 次`)
if (!(flow.scrolledBefore > 100)) fail(`入口页应可滚动（用例前置），实际 scrollY=${flow.scrolledBefore}`)
if (flow.scrollYAfter !== 0) fail(`进入编辑页后应回到页面顶部，实际 scrollY=${flow.scrollYAfter}`)
if (!flow.entryGone) fail('选图成功后应离开入口页')
if (flow.headerButtons.join(',') !== '返回入口') fail(`编辑页顶部应只有「返回入口」按钮，实际 ${JSON.stringify(flow.headerButtons)}`)
if (flow.templateValue !== 'film-135') fail(`从「135 全孔」卡片进入后本图边框应为 film-135，实际 ${flow.templateValue}`)
if (!flow.thumb) fail('导入后未生成缩略图')
if (!flow.w || Math.abs(flow.w / flow.h - 36.75 / 35) > 0.02) fail(`预览比例错误: ${flow.w}x${flow.h}`)
if (flow.handles !== 8) fail(`裁剪框手柄数量错误: ${flow.handles}（应 8）`)
if (!(flow.after.w < flow.before.w - 10 && flow.after.h < flow.before.h - 10)) {
  fail(`拖动角缩小裁剪框无效: ${JSON.stringify(flow)}`)
}
if (Math.abs(flow.after.w / flow.after.h - flow.before.w / flow.before.h) > 0.02) {
  fail(`裁剪框缩放后比例未锁定: ${JSON.stringify(flow)}`)
}
console.log(
  `✓ 导入流程：缩略图已生成，预览 ${flow.w}x${flow.h}（21:20），` +
    `裁剪框 ${Math.round(flow.before.w)}x${Math.round(flow.before.h)} → ${Math.round(flow.after.w)}x${Math.round(flow.after.h)}（比例锁定）`,
)

// 3) 本图边框下拉框切换到 XPan
const sw = await evalJS(`(async () => {
  const sel = document.querySelector('.panel__control--template select')
  sel.value = 'xpan'
  sel.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 1200))
  const p = document.querySelector('.preview-canvas')
  return {
    w: p?.width ?? 0, h: p?.height ?? 0, value: sel.value,
    options: [...sel.options].map((o) => o.textContent),
  }
})()`)
if (!sw.w || Math.abs(sw.w / sw.h - 65 / 35) > 0.02) fail(`切换模板后预览比例错误: ${sw.w}x${sw.h}`)
if (sw.value !== 'xpan') fail(`下拉框应选中 xpan，实际 ${sw.value}`)
if (sw.options.length !== 8) fail(`本图边框下拉框应有 8 个选项，实际 ${sw.options.length} 个: ${sw.options.join(' / ')}`)
if (sw.options[1] !== 'XPan 全孔') fail(`XPan 选项应仅显示边框名「XPan 全孔」: ${sw.options[1]}`)
console.log(`✓ 本图边框下拉：${sw.options.join(' / ')}；切换后预览 ${sw.w}x${sw.h}（13:7），标签「${sw.options[1]}」`)

// 4) 方向自动识别 + 手动切换 + 导出尺寸/画质 + 导入竞态/预览长边回归
const ori = await evalJS(`(async () => {
  const itemBtn = (i) => document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')[i]
  // 本图边框切回 135，再导入大竖图（触发预览长边封顶分支）
  const sel = document.querySelector('.panel__control--template select')
  sel.value = 'film-135'
  sel.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 800))
  const c = document.createElement('canvas')
  c.width = 3000; c.height = 4000
  const cx = c.getContext('2d')
  cx.fillStyle = '#0000ff'; cx.fillRect(0, 0, 3000, 4000)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const file = new File([blob], 'portrait.png', { type: 'image/png' })
  const dt = new DataTransfer()
  dt.items.add(file)
  const input = document.querySelector('input[type=file]')
  input.files = dt.files
  const labels = [0, 1, 2].map((i) => itemBtn(i).textContent)
  input.dispatchEvent(new Event('change', { bubbles: true }))
  // 竞态：addFiles 在首个 await 让出后，立即把仅有的一张图改成横向（新图沿用的统一方向随之改变），
  // 提交时新图裁剪框须按提交时的方向重算
  itemBtn(1).click()
  await new Promise((r) => setTimeout(r, 1500))
  const thumbs = document.querySelectorAll('.thumb')
  thumbs[thumbs.length - 1].click()
  await new Promise((r) => setTimeout(r, 1200))
  const frame = document.querySelector('.cropbox__frame').getBoundingClientRect()
  const raceRatio = frame.width / frame.height
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  itemBtn(0).click() // 自动：竖图 → 纵向
  await new Promise((r) => setTimeout(r, 1200))
  const auto = preview()
  const autoRatio = auto.w / auto.h
  const autoMaxEdge = Math.max(auto.w, auto.h)
  itemBtn(1).click() // 手动横向
  await new Promise((r) => setTimeout(r, 1200))
  const land = preview()
  const landRatio = land.w / land.h
  itemBtn(2).click() // 手动纵向
  await new Promise((r) => setTimeout(r, 1200))
  const port = preview()
  const portRatio = port.w / port.h
  itemBtn(0).click() // 切回自动
  await new Promise((r) => setTimeout(r, 1200))
  const auto2 = preview()
  const auto2Ratio = auto2.w / auto2.h
  const quality = document.querySelector('.export-bar__quality input')
  const batchSelect = document.querySelector('select[aria-label="批量导出方式"]')
  const dims = document.querySelector('.export-bar__dims')
  return {
    raceRatio, autoRatio, autoMaxEdge, landRatio, portRatio, auto2Ratio, labels,
    qualityValue: quality?.value, dims: dims?.textContent,
    batchMode: batchSelect?.value,
    batchOptions: batchSelect ? [...batchSelect.options].map((o) => o.textContent) : [],
  }
})()`)
if (Math.abs(ori.raceRatio - 36.75 / 35) > 0.02) fail(`导入期间切方向后裁剪框应按当前方向重算（21:20），实际 ${ori.raceRatio.toFixed(3)}`)
if (Math.abs(ori.autoRatio - 35 / 36.75) > 0.02) fail(`竖图自动识别应为纵向 20:21，实际比例 ${ori.autoRatio.toFixed(3)}`)
if (ori.autoMaxEdge > 1201) fail(`纵向预览长边应封顶 1200，实际 ${ori.autoMaxEdge}`)
if (Math.abs(ori.landRatio - 36.75 / 35) > 0.02) fail(`手动横向应为 21:20，实际比例 ${ori.landRatio.toFixed(3)}`)
if (Math.abs(ori.portRatio - 35 / 36.75) > 0.02) fail(`手动纵向应为 20:21，实际比例 ${ori.portRatio.toFixed(3)}`)
if (Math.abs(ori.auto2Ratio - 35 / 36.75) > 0.02) fail(`切回自动应恢复纵向 20:21，实际比例 ${ori.auto2Ratio.toFixed(3)}`)
if (ori.labels.join(',') !== '自动,横向,纵向') fail(`方向控件标签错误: ${ori.labels}`)
if (ori.qualityValue !== '90') fail(`JPG 画质默认应为 90%，实际 ${ori.qualityValue}`)
if (ori.batchMode !== 'files') fail(`批量方式默认应为逐张，实际 ${ori.batchMode}`)
if (!ori.batchOptions[0]?.includes('逐张') || !ori.batchOptions[1]?.includes('ZIP')) {
  fail(`批量方式选项错误: ${ori.batchOptions.join(',')}`)
}
// 导出固定 100%：3000x4000 竖图裁 20:21 → 3000x3150，不再有缩放滑块
if (!ori.dims || !ori.dims.includes('3000×3150')) fail(`预计导出尺寸应按 100% 显示 3000×3150，实际「${ori.dims}」`)
if (await evalJS(`!!document.querySelector('.export-bar__scale')`)) fail('导出体积滑块应已移除，只保留画质滑块')
console.log(`✓ 方向识别：竖图自动 20:21 → 手动横向 21:20 → 手动纵向 → 自动恢复；画质默认 ${ori.qualityValue}%，导出尺寸「${ori.dims}」`)

// 5) 单图独立方向：每张图各自调整，互不覆盖
const perImage = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const thumbs = [...document.querySelectorAll('.thumb')]
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  const itemBtn = (i) => document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')[i]
  const activeItemBtn = () =>
    [...document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')].findIndex((b) => b.classList.contains('is-active'))

  thumbs[0].click() // 第一张：800x600 横图
  await wait(900)
  const firstAuto = preview()
  itemBtn(2).click() // 本图纵向
  await wait(900)
  const firstPortrait = preview()
  const firstActive = activeItemBtn()

  thumbs[1].click() // 第二张：3000x4000 竖图
  await wait(900)
  const secondAuto = preview()
  itemBtn(1).click() // 本图横向
  await wait(900)
  const secondLandscape = preview()

  thumbs[0].click() // 切回第一张，方向应仍是纵向
  await wait(900)
  const firstBack = preview()
  const firstBackActive = activeItemBtn()

  // 用新导入图片验证「单图调整不会成为新图的默认方向」：
  // 此时 A=纵向、B=横向，各图方向不一致 → 新图回退自动，应高亮「自动」。
  const probe = document.createElement('canvas')
  probe.width = 400
  probe.height = 300
  const pctx = probe.getContext('2d')
  pctx.fillStyle = '#ff00ff'
  pctx.fillRect(0, 0, 400, 300)
  const probeBlob = await new Promise((r) => probe.toBlob(r, 'image/png'))
  const dt = new DataTransfer()
  dt.items.add(new File([probeBlob], 'probe.png', { type: 'image/png' }))
  const input = document.querySelector('input[type=file]')
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(1500)
  const allThumbs = [...document.querySelectorAll('.thumb')]
  allThumbs[allThumbs.length - 1].click()
  await wait(900)
  const probeActive = activeItemBtn()

  // 回到第一张做键盘操作：radiogroup 方向键切换（纵向按 ← 应切到横向）
  thumbs[0].click()
  await wait(900)
  const beforeKeyboard = [...document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')]
  beforeKeyboard[firstBackActive].focus()
  beforeKeyboard[firstBackActive].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  await wait(900)
  const keyboardActive = activeItemBtn()
  const keyboardPreview = preview()

  return {
    firstAuto, firstPortrait, secondAuto, secondLandscape, firstBack,
    firstActive, firstBackActive,
    keyboardActive, keyboardPreview, probeActive,
  }
})()`)
if (Math.abs(perImage.firstAuto.w / perImage.firstAuto.h - 36.75 / 35) > 0.02) {
  fail(`横图自动方向应 21:20，实际 ${perImage.firstAuto.w}x${perImage.firstAuto.h}`)
}
if (Math.abs(perImage.firstPortrait.w / perImage.firstPortrait.h - 35 / 36.75) > 0.02) {
  fail(`单图纵向应 20:21，实际 ${perImage.firstPortrait.w}x${perImage.firstPortrait.h}`)
}
if (perImage.firstActive !== 2) fail(`单图方向控件应高亮「纵向」，实际 index=${perImage.firstActive}`)
if (Math.abs(perImage.secondAuto.w / perImage.secondAuto.h - 35 / 36.75) > 0.02) {
  fail(`竖图自动方向应 20:21，实际 ${perImage.secondAuto.w}x${perImage.secondAuto.h}`)
}
if (Math.abs(perImage.secondLandscape.w / perImage.secondLandscape.h - 36.75 / 35) > 0.02) {
  fail(`第二张单图横向应 21:20，实际 ${perImage.secondLandscape.w}x${perImage.secondLandscape.h}`)
}
if (Math.abs(perImage.firstBack.w / perImage.firstBack.h - 35 / 36.75) > 0.02) {
  fail(`切回第一张后应保持纵向 20:21，实际 ${perImage.firstBack.w}x${perImage.firstBack.h}`)
}
if (perImage.firstBackActive !== 2) fail(`切回第一张后方向控件应仍高亮「纵向」，实际 index=${perImage.firstBackActive}`)
if (perImage.keyboardActive !== 1) fail(`方向键 ← 应从纵向切到横向，实际 index=${perImage.keyboardActive}`)
if (Math.abs(perImage.keyboardPreview.w / perImage.keyboardPreview.h - 36.75 / 35) > 0.02) {
  fail(`方向键切换后应为横向 21:20，实际 ${perImage.keyboardPreview.w}x${perImage.keyboardPreview.h}`)
}
if (perImage.probeActive !== 0) fail(`各图方向不一致时新导入图应回退「自动」，实际 index=${perImage.probeActive}`)
console.log('✓ 单图方向：第一张 21:20 → 纵向 20:21；第二张自动 20:21 → 横向 21:20；切回第一张保持纵向；新导入图回退自动；方向键切换正常')

// 5b) 单图独立边框：每张图用下拉框各自切换，互不覆盖；缩略图角标标出与默认不同的图片
const perBorder = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const thumbs = [...document.querySelectorAll('.thumb')]
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => {
    sel().value = id
    sel().dispatchEvent(new Event('change', { bubbles: true }))
  }
  const itemOri = (i) => document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')[i]
  const cropRatio = () => {
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return r.width / r.height
  }
  const badge = (i) => document.querySelectorAll('.thumb')[i].querySelector('.thumb__meta')?.textContent ?? ''
  const badgesWith = (text) => [...document.querySelectorAll('.thumb__meta')].filter((b) => b.textContent.includes(text)).length

  thumbs[0].click() // 800x600 横图，默认 135
  await wait(900)
  const firstDefault = preview()
  const firstOptions = [...sel().options].map((o) => o.textContent)
  setTpl('xpan') // 本图 XPan
  await wait(900)
  const firstXpan = preview()
  const firstXpanCrop = cropRatio()
  const firstValue = sel().value

  // 交叉：本图边框 XPan + 本图纵向 → 下拉框选项按当前方向标注比例，预览与裁剪框都应锁 7:13
  itemOri(2).click()
  await wait(900)
  const firstXpanPortrait = preview()
  const firstXpanPortraitCrop = cropRatio()
  const portraitOptions = [...sel().options].map((o) => o.textContent)
  itemOri(1).click() // 恢复横向
  await wait(600)

  thumbs[1].click() // 第二张仍是 135
  await wait(900)
  const secondDefault = preview()
  const secondCrop = cropRatio()
  // 各图边框不一致：默认回落入口边框 135，第一张应挂「XPan 全孔」角标
  const badgeWhenMixed = badge(0)
  const secondBadge = badge(1)

  // 第三张（前面导入的 probe）也单独设为 XPan，再把第二张切到 XPan：三张一致后不应再有边框角标
  const allThumbs = [...document.querySelectorAll('.thumb')]
  allThumbs[2].click()
  await wait(900)
  setTpl('xpan')
  await wait(900)
  thumbs[1].click()
  await wait(900)
  setTpl('xpan')
  await wait(900)
  const xpanBadgesWhenUniform = badgesWith('XPan')

  // 第二张切回 135（供后续用例使用大图 135 横向）：重新不一致，差异图片挂角标
  setTpl('film-135')
  await wait(900)
  const xpanBadgesWhenMixed = badgesWith('XPan')

  return {
    firstDefault, firstOptions, firstXpan, firstXpanCrop, firstValue, firstXpanPortrait, firstXpanPortraitCrop, portraitOptions,
    secondDefault, secondCrop, badgeWhenMixed, secondBadge, xpanBadgesWhenUniform, xpanBadgesWhenMixed,
  }
})()`)
const ratioOf = (p) => (p.w && p.h ? p.w / p.h : 0)
if (Math.abs(ratioOf(perBorder.firstDefault) - 36.75 / 35) > 0.02) {
  fail(`第一张默认边框应 135（21:20），实际 ${perBorder.firstDefault.w}x${perBorder.firstDefault.h}`)
}
// 下拉框选项仅显示边框名（用户要求删除比例后缀），横纵两向一致；相机相框排在大师边框2 之后、与 TEMPLATES 顺序一致
const EXPECT_OPTIONS = ['135 全孔', 'XPan 全孔', '65:24 全孔', '135 黑边', 'XPan 黑边', '大师边框1', '大师边框2', '相机相框']
if (perBorder.firstOptions.join('|') !== EXPECT_OPTIONS.join('|')) {
  fail(`横图的下拉框选项应为 ${EXPECT_OPTIONS.join(' / ')}，实际 ${perBorder.firstOptions.join(' / ')}`)
}
if (Math.abs(ratioOf(perBorder.firstXpan) - 65 / 35) > 0.02) {
  fail(`第一张本图 XPan 应 13:7，实际 ${perBorder.firstXpan.w}x${perBorder.firstXpan.h}`)
}
if (perBorder.firstValue !== 'xpan') fail(`下拉框应选中 xpan，实际 ${perBorder.firstValue}`)
if (Math.abs(perBorder.firstXpanCrop - 65 / 35) > 0.02) {
  fail(`本图 XPan 横向裁剪框应锁 13:7，实际 ${perBorder.firstXpanCrop.toFixed(3)}`)
}
if (Math.abs(ratioOf(perBorder.firstXpanPortrait) - 35 / 65) > 0.02) {
  fail(`XPan + 本图纵向预览应为 7:13，实际 ${perBorder.firstXpanPortrait.w}x${perBorder.firstXpanPortrait.h}`)
}
if (Math.abs(perBorder.firstXpanPortraitCrop - 35 / 65) > 0.02) {
  fail(`XPan + 本图纵向裁剪框应锁 7:13，实际 ${perBorder.firstXpanPortraitCrop.toFixed(3)}`)
}
// 纵向下拉框选项与横向一致（仅边框名，不带比例）
const EXPECT_PORTRAIT = ['135 全孔', 'XPan 全孔', '65:24 全孔', '135 黑边', 'XPan 黑边', '大师边框1', '大师边框2', '相机相框']
if (perBorder.portraitOptions.join('|') !== EXPECT_PORTRAIT.join('|')) {
  fail(`纵图的下拉框选项应为 ${EXPECT_PORTRAIT.join(' / ')}，实际 ${perBorder.portraitOptions.join(' / ')}`)
}
if (Math.abs(ratioOf(perBorder.secondDefault) - 36.75 / 35) > 0.02) {
  fail(`第二张不应受第一张影响，应仍为 135（21:20），实际 ${perBorder.secondDefault.w}x${perBorder.secondDefault.h}`)
}
if (Math.abs(perBorder.secondCrop - 36.75 / 35) > 0.02) {
  fail(`第二张裁剪框应锁 21:20，实际 ${perBorder.secondCrop.toFixed(3)}`)
}
if (!perBorder.badgeWhenMixed.includes('XPan 全孔')) fail(`各图边框不一致时差异图片应挂边框角标，实际「${perBorder.badgeWhenMixed}」`)
if (perBorder.secondBadge.includes('XPan')) fail(`未改动的第二张不应挂边框角标，实际「${perBorder.secondBadge}」`)
if (perBorder.xpanBadgesWhenUniform !== 0) {
  fail(`各图单独设为同一非默认边框时不应再挂角标，实际 ${perBorder.xpanBadgesWhenUniform} 个`)
}
if (perBorder.xpanBadgesWhenMixed !== 2) {
  fail(`第二张切回 135 后应有 2 张图挂「XPan 全孔」角标，实际 ${perBorder.xpanBadgesWhenMixed} 个`)
}
console.log(`✓ 单图边框：下拉框仅边框名 ${perBorder.firstOptions.join(' / ')}（纵横向一致）；第一张 135 21:20 → 本图 XPan 13:7；第二张不受影响；缩略图角标随差异显隐`)

// 5c) 黑边模板 DOM 流程：整框预览比例 ≠ 裁剪比例（3:2 / 65:24），纵向与恢复
const blackBorder = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => {
    sel().value = id
    sel().dispatchEvent(new Event('change', { bubbles: true }))
  }
  const itemOri = (i) => document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')[i]
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  const cropRatio = () => {
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return r.width / r.height
  }
  // 长边封顶回归须用大于上限的裁剪区：显式选第二张 3000×4000 大图
  document.querySelectorAll('.thumb')[1].click()
  await wait(900)
  setTpl('film-135-normal') // 本图 135 黑边
  await wait(900)
  const n135 = preview()
  const n135Crop = cropRatio()
  const label135 = sel().options[3].textContent
  setTpl('xpan-normal') // 本图 XPan 黑边
  await wait(900)
  const nxpan = preview()
  const nxpanCrop = cropRatio()
  const labelXpan = sel().options[4].textContent
  itemOri(2).click() // 本图纵向
  await wait(900)
  const port = preview()
  const portCrop = cropRatio()
  itemOri(1).click() // 恢复横向（供后续全屏用例）
  await wait(600)
  setTpl('film-135') // 恢复 135 全齿孔
  await wait(900)
  const restored = preview()
  return { n135, n135Crop, label135, nxpan, nxpanCrop, labelXpan, port, portCrop, restored }
})()`)
const bbRatio = (p) => (p.w && p.h ? p.w / p.h : 0)
if (Math.abs(bbRatio(blackBorder.n135) - 38 / 26) > 0.02) fail(`135 黑边整框预览应 38:26，实际 ${blackBorder.n135.w}x${blackBorder.n135.h}`)
if (Math.abs(blackBorder.n135Crop - 3 / 2) > 0.02) fail(`135 黑边裁剪框应锁 3:2，实际 ${blackBorder.n135Crop.toFixed(3)}`)
if (blackBorder.label135 !== '135 黑边') fail(`135 黑边选项应仅显示边框名: ${blackBorder.label135}`)
if (Math.abs(bbRatio(blackBorder.nxpan) - 67 / 26) > 0.02) fail(`XPan 黑边整框预览应 67:26，实际 ${blackBorder.nxpan.w}x${blackBorder.nxpan.h}`)
if (Math.abs(blackBorder.nxpanCrop - 65 / 24) > 0.02) fail(`XPan 黑边裁剪框应锁 65:24，实际 ${blackBorder.nxpanCrop.toFixed(3)}`)
if (blackBorder.labelXpan !== 'XPan 黑边') fail(`XPan 黑边选项应仅显示边框名: ${blackBorder.labelXpan}`)
if (Math.abs(bbRatio(blackBorder.port) - 26 / 67) > 0.02) fail(`XPan 黑边纵向整框应 26:67，实际 ${blackBorder.port.w}x${blackBorder.port.h}`)
if (Math.abs(blackBorder.portCrop - 24 / 65) > 0.02) fail(`XPan 黑边纵向裁剪框应锁 24:65，实际 ${blackBorder.portCrop.toFixed(3)}`)
if (Math.abs(bbRatio(blackBorder.restored) - 36.75 / 35) > 0.02) fail(`恢复全齿孔 135 后应 21:20，实际 ${blackBorder.restored.w}x${blackBorder.restored.h}`)
// 黑边画布长边 = 成像长边 × 整框/成像比：封顶须作用于整框长边（旧实现 1267>1200）
const bbLong = (p) => Math.max(p.w, p.h)
for (const [label, p] of [['135 黑边横向', blackBorder.n135], ['XPan 黑边横向', blackBorder.nxpan], ['XPan 黑边纵向', blackBorder.port]]) {
  if (bbLong(p) > 1201 || bbLong(p) < 1195) fail(`${label}预览长边应封顶 1200 且贴边，实际 ${bbLong(p)}`)
}
console.log('✓ 黑边模板 DOM：135 黑边整框 38:26 / 裁剪 3:2，XPan 黑边整框 67:26 / 裁剪 65:24，XPan 纵向 24:65 锁定，横纵预览长边封顶 1200，恢复全孔正常')

// 6) 全屏预览：高清重渲染、点击语义、Esc 关闭、焦点/滚动恢复
// 固定视口与 DPR，保证用例可复现：1400 长边 > 内联预览 1200 上限，可验证全屏确实按更高分辨率渲染
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false })
await sleep(300)
const full = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 6000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    throw new Error('轮询超时')
  }

  document.querySelectorAll('.thumb')[1].click() // 3000x4000 竖图（上一段已设为横向 21:20）
  await wait(1200)
  const inline = document.querySelector('.preview-canvas')
  const inlineLong = Math.max(inline?.width ?? 0, inline?.height ?? 0)

  const btn = document.querySelector('button[aria-label="全屏预览"]')
  btn.focus()
  btn.click()
  const overlay = await poll(() => document.querySelector('.preview-overlay'))
  const canvas = await poll(() => {
    const c = overlay.querySelector('canvas')
    return c && c.width > 0 ? c : null
  })
  const rect = overlay.getBoundingClientRect()
  const cw = canvas.width
  const ch = canvas.height
  const vw = window.innerWidth
  const vh = window.innerHeight
  const dialogRole = overlay.getAttribute('role')
  const locked = document.body.style.overflow
  const inert = document.getElementById('root').inert

  // 焦点陷阱：Tab 后焦点仍应留在遮罩内
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  await wait(50)
  const focusTrapOk = overlay.contains(document.activeElement)

  // 点击成品本身不应关闭
  const stage = overlay.querySelector('.preview-overlay__stage')
  stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  canvas.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await wait(120)
  const openAfterCanvasClick = !!document.querySelector('.preview-overlay')

  // 点击遮罩空白处关闭，并恢复 inert / 滚动 / 焦点
  overlay.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await wait(300)
  const closed = !document.querySelector('.preview-overlay')
  const restored = document.body.style.overflow
  const inertAfter = document.getElementById('root').inert
  const focusReturned = document.activeElement === btn

  // 重新打开后 Esc 关闭
  btn.click()
  await poll(() => document.querySelector('.preview-overlay'))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await wait(300)
  const closedByEsc = !document.querySelector('.preview-overlay')

  // 空格打开：Esc 关闭后焦点已归还按钮，先 blur 使焦点落 body，再向 window 派发 bubbles 空格
  document.activeElement.blur()
  await wait(50)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))
  await poll(() => document.querySelector('.preview-overlay'))
  const spaceOpened = !!document.querySelector('.preview-overlay')
  // 空格关闭：打开态无论焦点在关闭按钮还是 body，空格都应可靠退出
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))
  const startClose = performance.now()
  while (performance.now() - startClose < 6000 && document.querySelector('.preview-overlay')) await wait(50)
  const spaceClosed = !document.querySelector('.preview-overlay')

  // guard：焦点在按钮上（此处取「应用至其他图片」）派发空格不得劫持（按钮原生语义优先），遮罩不应出现
  const focusedBtn = document.querySelector('.panel__actions button')
  focusedBtn.focus()
  focusedBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }))
  await wait(300)
  const spaceGuardOk = !document.querySelector('.preview-overlay')

  return {
    inlineLong, cw, ch, vw, vh, dialogRole, locked, inert, focusTrapOk,
    openAfterCanvasClick, closed, restored, inertAfter, focusReturned, closedByEsc,
    spaceOpened, spaceClosed, spaceGuardOk,
    fullW: rect.width, fullH: rect.height,
  }
})()`)
if (full.dialogRole !== 'dialog') fail(`全屏遮罩 role 应为 dialog，实际 ${full.dialogRole}`)
if (!full.cw || Math.abs(full.cw / full.ch - 36.75 / 35) > 0.02) {
  fail(`全屏画布比例应 21:20，实际 ${full.cw}x${full.ch}`)
}
if (Math.max(full.cw, full.ch) <= full.inlineLong || Math.max(full.cw, full.ch) < 1300) {
  fail(`全屏应比内联预览（${full.inlineLong}px）更高清，实际 ${full.cw}x${full.ch}`)
}
if (full.locked !== 'hidden') fail(`全屏打开时应锁定页面滚动，实际 overflow=${full.locked}`)
if (!full.inert) fail('全屏打开时应将 #root 设为 inert，阻止 Tab 进入背景')
if (!full.focusTrapOk) fail('全屏打开时 Tab 不应逃出遮罩')
if (Math.abs(full.fullW - full.vw) > 1 || Math.abs(full.fullH - full.vh) > 1) {
  fail(`全屏遮罩应铺满视口，实际 ${full.fullW}x${full.fullH}，视口 ${full.vw}x${full.vh}`)
}
if (!full.openAfterCanvasClick) fail('点击成品本身不应关闭全屏')
if (!full.closed) fail('点击遮罩空白处未关闭全屏')
if (full.restored !== '' || full.inertAfter) fail(`关闭后应恢复滚动与 inert，实际 overflow=${full.restored}, inert=${full.inertAfter}`)
if (!full.focusReturned) fail('关闭全屏后焦点未归还「全屏预览」按钮')
if (!full.closedByEsc) fail('Esc 未关闭全屏预览')
if (!full.spaceOpened) fail('body 焦点下空格未打开全屏预览')
if (!full.spaceClosed) fail('打开态空格未关闭全屏预览')
if (!full.spaceGuardOk) fail('焦点在按钮上时空格被劫持打开了全屏（guard 失效）')
console.log(`✓ 全屏预览：遮罩 ${Math.round(full.fullW)}x${Math.round(full.fullH)}，画布 ${full.cw}x${full.ch}（内联 ${full.inlineLong}px 长边）、inert/焦点/滚动恢复正确，点击空白与 Esc 均可关闭；空格开/关正常、按钮焦点空格不劫持`)

// 7) 导出压缩：JPG 画质只减小体积、不改像素数；逐张批量导出按张写入目录
const compress = await evalJS(`(async () => {
  const { canvasToBlob } = await import('/src/lib/render.ts')
  const c = document.createElement('canvas')
  c.width = 480; c.height = 480
  const ctx = c.getContext('2d')
  // 随机噪声图：不同画质才会产生明显体积差（纯色图会被编码器同样压缩）
  const img = ctx.createImageData(c.width, c.height)
  let seed = 12345
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    img.data[i] = seed & 255
    img.data[i + 1] = (seed >> 8) & 255
    img.data[i + 2] = (seed >> 16) & 255
    img.data[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  const hi = await canvasToBlob(c, 'jpeg', 0.95)
  const lo = await canvasToBlob(c, 'jpeg', 0.6)
  const loBmp = await createImageBitmap(lo)
  const png = await canvasToBlob(c, 'png', 0.6)
  return { hi: hi.size, lo: lo.size, png: png.size, w: loBmp.width, h: loBmp.height, type: lo.type }
})()`)
if (!(compress.lo < compress.hi)) fail(`降低 JPG 画质应减小体积（0.6=${compress.lo}B，0.95=${compress.hi}B）`)
if (compress.w !== 480 || compress.h !== 480) fail(`JPG 画质变化不应改变像素尺寸，实际 ${compress.w}x${compress.h}`)
if (compress.type !== 'image/jpeg') fail(`JPG 编码类型错误: ${compress.type}`)
console.log(`✓ 导出压缩：同一 480x480 图 JPG 画质 95%→${compress.hi}B / 60%→${compress.lo}B，解码后仍为 ${compress.w}x${compress.h}；PNG 仍为无损编码（${compress.png}B）`)

const batch = await evalJS(`(async () => {
  const { exportAllToDirectory } = await import('/src/lib/export.ts')
  // 页面内自建真实图片文件：不依赖 store 模块实例（HMR 可能产生独立实例）
  const mkItem = async (name, w, h, color) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const x = c.getContext('2d')
    x.fillStyle = color; x.fillRect(0, 0, w, h)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    return {
      id: name, file: new File([blob], name, { type: 'image/png' }), url: '', name,
      width: w, height: h, status: 'ready', templateId: 'film-135', orientation: 'auto',
      crop: { x: 0, y: 0, w: 1, h: 1 },
    }
  }
  const items = [await mkItem('a.png', 800, 600, '#ff0000'), await mkItem('b.png', 600, 800, '#00ff00')]
  const files = []
  // 结构化假目录：只验证「逐张写入」链路，不触发真实文件夹选择框
  const dir = {
    async getFileHandle(name, options) {
      return {
        async createWritable() {
          return {
            async write(blob) { files.push({ name, size: blob.size, type: blob.type, create: options?.create }) },
            async close() { files.push({ name, closed: true }) },
          }
        },
      }
    },
  }
  const progress = []
  await exportAllToDirectory(items, dir, { format: 'jpeg', scale: 0.3, quality: 0.7 }, (d, t) => progress.push([d, t]))
  return { files, progress }
})()`)
const written = batch.files.filter((f) => f.size)
if (written.length !== 2) fail(`逐张批量导出应写 2 个文件，实际 ${written.length} 个`)
if (new Set(written.map((f) => f.name)).size !== 2) fail(`逐张导出文件名应互不重复: ${written.map((f) => f.name).join(',')}`)
for (const f of written) {
  if (!f.name.endsWith('.jpg') || f.type !== 'image/jpeg' || f.size <= 0) fail(`逐张导出文件异常: ${JSON.stringify(f)}`)
}
if (!written.some((f) => f.name.includes('-p'))) fail(`竖图逐张导出应带 -p 后缀: ${written.map((f) => f.name).join(',')}`)
if (batch.files.filter((f) => f.closed).length !== 2) fail('逐张导出应逐个关闭写入流')
if (JSON.stringify(batch.progress.at(-1)) !== '[2,2]') fail(`逐张导出进度错误: ${JSON.stringify(batch.progress)}`)
console.log(`✓ 逐张批量导出：${written.map((f) => f.name).join(' / ')} 逐个写入并关闭，进度到 2/2`)

// 8) 应用至其他图片：当前图边框套用到其余图片，不改各图朝向；源图裁剪保留；回执与角标
const applyOthers = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const thumb = (i) => document.querySelectorAll('.thumb')[i]
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => {
    sel().value = id
    sel().dispatchEvent(new Event('change', { bubbles: true }))
  }
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  const cropRatio = () => {
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return r.width / r.height
  }
  const frameW = () => document.querySelector('.cropbox__frame').getBoundingClientRect().width
  const activeOri = () =>
    [...document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')].findIndex((b) =>
      b.classList.contains('is-active'),
    )
  const note = () => document.querySelector('.panel__actions-note').textContent
  const stateOf = async (i) => {
    thumb(i).click()
    await wait(900)
    return { value: sel().value, ori: activeOri() }
  }

  // 应用前记录其余两张的边框/方向：第二张 135 全孔·横向，第三张 XPan 全孔·自动
  const before = [await stateOf(1), await stateOf(2)]

  thumb(0).click() // 源图：XPan 全孔 · 横向（800x600）
  await wait(900)
  setTpl('film-135-normal') // 本图换成 135 黑边
  await wait(900)
  // 缩小源图裁剪框：应用后源图的裁剪必须原样保留
  const defaultFrameW = frameW()
  const box = document.querySelector('.cropbox')
  const rect = document.querySelector('.cropbox__frame').getBoundingClientRect()
  const opt = (x, y) => ({ bubbles: true, clientX: x, clientY: y, pointerId: 9, pointerType: 'mouse', isPrimary: true })
  box.dispatchEvent(new PointerEvent('pointerdown', opt(rect.right, rect.bottom)))
  box.dispatchEvent(new PointerEvent('pointermove', opt(rect.right - 60, rect.bottom - 60)))
  box.dispatchEvent(new PointerEvent('pointerup', opt(rect.right - 60, rect.bottom - 60)))
  await wait(400)
  const sourceCropW = frameW()
  const idleNote = note()

  document.querySelector('.panel__actions button').click() // 应用至其他图片
  await wait(900)
  const receipt = note()
  const sourceAfter = { value: sel().value, preview: preview(), frameW: frameW() }

  const second = { ...(await stateOf(1)), preview: preview(), crop: cropRatio() }
  const third = await stateOf(2)
  // 三张边框已一致：不应再有边框角标（方向角标「横向」不算；正则覆盖全部 7 种边框名，新增边框时同步）
  const tplBadges = [...document.querySelectorAll('.thumb__meta')].filter((b) => /全孔|黑边|大师|相机/.test(b.textContent)).length
  return { before, defaultFrameW, sourceCropW, idleNote, receipt, sourceAfter, second, third, tplBadges }
})()`)
if (applyOthers.before[0].value !== 'film-135' || applyOthers.before[0].ori !== 1) {
  fail(`应用前第二张应为 135 全孔·横向，实际 ${JSON.stringify(applyOthers.before[0])}`)
}
if (applyOthers.before[1].value !== 'xpan' || applyOthers.before[1].ori !== 0) {
  fail(`应用前第三张应为 XPan 全孔·自动，实际 ${JSON.stringify(applyOthers.before[1])}`)
}
if (!(applyOthers.sourceCropW < applyOthers.defaultFrameW - 10)) fail('源图裁剪框未缩小，无法验证「应用后保留源图裁剪」')
if (!applyOthers.idleNote.includes('不改各图朝向')) fail(`应用按钮说明应注明不改朝向，实际「${applyOthers.idleNote}」`)
if (!applyOthers.receipt.includes('已套用到其他 2 张图片')) fail(`应用后应给出回执，实际「${applyOthers.receipt}」`)
if (applyOthers.sourceAfter.value !== 'film-135-normal') fail(`源图边框不应被改动，实际 ${applyOthers.sourceAfter.value}`)
if (Math.abs(applyOthers.sourceAfter.frameW - applyOthers.sourceCropW) > 1) {
  fail(`应用后源图裁剪框应原样保留：${applyOthers.sourceCropW} → ${applyOthers.sourceAfter.frameW}`)
}
if (ratioOf(applyOthers.sourceAfter.preview) <= 0 || Math.abs(ratioOf(applyOthers.sourceAfter.preview) - 38 / 26) > 0.02) {
  fail(`源图（135 黑边·横向）预览应 38:26，实际 ${applyOthers.sourceAfter.preview.w}x${applyOthers.sourceAfter.preview.h}`)
}
if (applyOthers.second.value !== 'film-135-normal') fail(`第二张应变为 135 黑边，实际 ${applyOthers.second.value}`)
if (applyOthers.second.ori !== applyOthers.before[0].ori) {
  fail(`应用不应改朝向：第二张 ${applyOthers.before[0].ori} → ${applyOthers.second.ori}`)
}
if (ratioOf(applyOthers.second.preview) <= 0 || Math.abs(ratioOf(applyOthers.second.preview) - 38 / 26) > 0.02) {
  fail(`第二张（135 黑边·横向）预览应 38:26，实际 ${applyOthers.second.preview.w}x${applyOthers.second.preview.h}`)
}
if (Math.abs(applyOthers.second.crop - 3 / 2) > 0.02) fail(`第二张裁剪框应锁 3:2，实际 ${applyOthers.second.crop.toFixed(3)}`)
if (applyOthers.third.value !== 'film-135-normal') fail(`第三张应变为 135 黑边，实际 ${applyOthers.third.value}`)
if (applyOthers.third.ori !== applyOthers.before[1].ori) {
  fail(`应用不应改朝向：第三张 ${applyOthers.before[1].ori} → ${applyOthers.third.ori}`)
}
if (applyOthers.tplBadges !== 0) fail(`三张边框一致后不应再有边框角标，实际 ${applyOthers.tplBadges} 个`)
console.log(`✓ 应用至其他图片：源图 135 黑边（裁剪保留）→ 其余 2 张同步为 135 黑边，朝向保持横向/自动，回执「${applyOthers.receipt}」`)

// 9) 返回入口 / 继续编辑保留原批次 / 从入口发起新一批（替换确认：取消保留，确认后全部默认为所选边框）
const roundTrip = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 6000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const onEntry = () => !!document.querySelector('.tpl-grid') && !document.querySelector('.editor')
  const onEditor = () => !!document.querySelector('.editor') && !document.querySelector('.tpl-grid')
  const note = () => document.querySelector('.header__note')?.textContent ?? ''
  const sel = () => document.querySelector('.panel__control--template select')
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }

  // 返回入口：批次保留，入口页提示可继续编辑，示例图照常显示（轮询到所有已登记的样图都解码出尺寸，返回张数）
  document.querySelector('.header button').click()
  await wait(400)
  const left = {
    onEntry: onEntry(),
    note: note(),
    samples: await poll(() => {
      // 瀑布流卡片更高，页面变长：底部样图可能落在懒加载预取距离之外，逐轮滚到底触发加载
      window.scrollTo(0, document.documentElement.scrollHeight)
      const imgs = [...document.querySelectorAll('.tpl-card__sample')]
      return imgs.length && imgs.every((i) => i.naturalWidth > 0) ? imgs.length : 0
    }),
  }
  // 继续编辑：原批次与各图边框/裁剪调整原样保留
  document.querySelector('.header button').click()
  await wait(1200)
  const resumed = { onEditor: onEditor(), thumbs: document.querySelectorAll('.thumb').length }
  document.querySelectorAll('.thumb')[1].click()
  await wait(900)
  resumed.secondValue = sel().value
  resumed.headerButtons = [...document.querySelectorAll('.header button')].map((b) => b.textContent)

  // 再次回到入口，从卡片发起新一批
  document.querySelector('.header button').click()
  await wait(400)
  const input = document.querySelector('.tpl-grid input[type=file]')
  input.click = () => {} // 无头环境拦截文件选择框
  const cards = [...document.querySelectorAll('.tpl-card')]
  const mkFile = async (name, color) => {
    const c = document.createElement('canvas')
    c.width = 640; c.height = 480
    const x = c.getContext('2d')
    x.fillStyle = color; x.fillRect(0, 0, 640, 480)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    return new File([blob], name, { type: 'image/png' })
  }
  // 替换确认改成了自定义对话框（带「以后不再提示」）：等它出现后点「继续」或「取消」，返回正文文案
  const answerConfirm = async (ok) => {
    const t0 = performance.now()
    while (performance.now() - t0 < 4000 && !document.querySelector('.confirm-dialog')) await wait(50)
    const dialog = document.querySelector('.confirm-dialog')
    const message = dialog?.querySelector('.confirm-dialog__message')?.textContent ?? ''
    const buttons = dialog ? [...dialog.querySelectorAll('button')] : []
    const primary = buttons.find((b) => b.classList.contains('btn--primary'))
    const cancel = buttons.find((b) => !b.classList.contains('btn--primary'))
    ;(ok ? primary : cancel)?.click()
    await wait(300)
    return message
  }
  // 按卡片名点选：两列瀑布流下 DOM 顺序是列优先，下标不再对应视觉顺序
  const pick = async (cardName, files) => {
    cards.find((c) => c.querySelector('.tpl-card__name').textContent === cardName).click()
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(f)
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(600)
  }
  const fresh = [await mkFile('fresh-a.png', '#ff00ff'), await mkFile('fresh-b.png', '#00ffff')]

  // 取消替换：对话框点「取消」→ 不动原批次，仍停留在入口页
  await pick('XPan 全孔', fresh)
  const confirmMessage = await answerConfirm(false)
  const afterCancel = { onEntry: onEntry(), note: note(), confirmMessage }

  // 确认替换：以所点卡片（XPan 黑边）发起新一批，全部图片默认为该边框
  await pick('XPan 黑边', fresh)
  await answerConfirm(true)
  const replaced = {
    onEditor: onEditor(),
    thumbs: document.querySelectorAll('.thumb').length,
    firstValue: sel().value,
    firstPreview: preview(),
    badges: [...document.querySelectorAll('.thumb__meta')].map((b) => b.textContent),
  }
  document.querySelectorAll('.thumb')[1].click()
  await wait(900)
  replaced.secondValue = sel().value

  // 删到只剩一张：没有其他图片时「应用至其他图片」整行隐藏
  document.querySelectorAll('.thumb__remove')[1].click()
  await wait(500)
  const lone = {
    thumbs: document.querySelectorAll('.thumb').length,
    applyRowHidden: !document.querySelector('.panel__actions'),
    applyButton: !!document.querySelector('.panel__actions button'),
  }
  return { left, resumed, afterCancel, replaced, lone }
})()`)
if (!roundTrip.left.onEntry) fail('点击「返回入口」后应回到入口页')
if (!roundTrip.left.note.includes('3 张图片')) fail(`入口页应提示正在编辑的图片数，实际「${roundTrip.left.note}」`)
// 10 张卡片都已登记样图，返回入口后都应正常解码显示
if (roundTrip.left.samples !== 10) fail(`返回入口后 10 张已登记样图的卡片示例图都应正常显示，实际 ${roundTrip.left.samples} 张`)
if (!roundTrip.resumed.onEditor) fail('点击「继续编辑」后应回到编辑页')
if (roundTrip.resumed.thumbs !== 3) fail(`继续编辑应保留原批次的 3 张图片，实际 ${roundTrip.resumed.thumbs} 张`)
if (roundTrip.resumed.secondValue !== 'film-135-normal') {
  fail(`继续编辑应保留各图边框调整，第二张应为 film-135-normal，实际 ${roundTrip.resumed.secondValue}`)
}
if (roundTrip.resumed.headerButtons.join(',') !== '返回入口') fail(`编辑页顶部应只有「返回入口」，实际 ${JSON.stringify(roundTrip.resumed.headerButtons)}`)
if (!roundTrip.afterCancel.onEntry) fail('取消替换后应仍停留在入口页')
if (!roundTrip.afterCancel.note.includes('3 张图片')) fail(`取消替换后原批次应保留，实际提示「${roundTrip.afterCancel.note}」`)
if (!roundTrip.afterCancel.confirmMessage.includes('3 张图片')) fail(`替换确认应说明将替换的图片数，实际「${roundTrip.afterCancel.confirmMessage}」`)
if (!roundTrip.replaced.onEditor) fail('确认替换并选图后应进入编辑页')
if (roundTrip.replaced.thumbs !== 2) fail(`新一批应为 2 张图片，实际 ${roundTrip.replaced.thumbs} 张`)
if (roundTrip.replaced.firstValue !== 'xpan-normal' || roundTrip.replaced.secondValue !== 'xpan-normal') {
  fail(`新一批应全部默认为入口所选边框 xpan-normal，实际 ${roundTrip.replaced.firstValue} / ${roundTrip.replaced.secondValue}`)
}
if (ratioOf(roundTrip.replaced.firstPreview) <= 0 || Math.abs(ratioOf(roundTrip.replaced.firstPreview) - 67 / 26) > 0.02) {
  fail(`新一批首图（XPan 黑边·横向）预览应 67:26，实际 ${roundTrip.replaced.firstPreview.w}x${roundTrip.replaced.firstPreview.h}`)
}
if (roundTrip.replaced.badges.length !== 0) fail(`新一批各图一致，不应有角标，实际 ${JSON.stringify(roundTrip.replaced.badges)}`)
if (roundTrip.lone.thumbs !== 1 || !roundTrip.lone.applyRowHidden || roundTrip.lone.applyButton) {
  fail(`只剩一张图时应隐藏「应用至其他图片」按钮，实际 ${JSON.stringify(roundTrip.lone)}`)
}
console.log('✓ 入口往返：返回入口保留批次（提示 3 张、示例图正常显示）→ 继续编辑保留边框调整；取消替换保留原批次；确认替换后 2 张新图全部默认为入口所选「XPan 黑边」；单图时隐藏应用按钮')

// 10) 大师边框2模板：1:1 预览、双滑块实时驱动、边框二隐藏黑线滑块、应用复制模板+滑块值（同模板也复制）、
//     裁剪标题标注源图锁定比例、应用后调滑块回执失效
const square = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const thumbs = () => [...document.querySelectorAll('.thumb')]
  const sel = () => document.querySelector('.panel__control--template select')
  const setTpl = (id) => {
    sel().value = id
    sel().dispatchEvent(new Event('change', { bubbles: true }))
  }
  const preview = () => {
    const p = document.querySelector('.preview-canvas')
    return { w: p?.width ?? 0, h: p?.height ?? 0 }
  }
  const sliders = () => [...document.querySelectorAll('.square-settings input[type=range]')]
  const setSlider = (el, v) => {
    // 绕过 React 值跟踪：原生 setter 写值后派发 input
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const readouts = () => [...document.querySelectorAll('.square-settings__value')].map((s) => s.textContent)
  const cropRatio = () => {
    const r = document.querySelector('.cropbox__frame').getBoundingClientRect()
    return r.width / r.height
  }
  const note = () => document.querySelector('.panel__actions-note').textContent
  const cropTitle = () => document.querySelector('.cropper-wrap').closest('.panel').querySelector('.panel__title').textContent

  // 上一段删到只剩一张：追加一张横图凑齐两张验证「应用至其他图片」
  const c = document.createElement('canvas')
  c.width = 900; c.height = 600
  const cx = c.getContext('2d')
  cx.fillStyle = '#8844cc'; cx.fillRect(0, 0, 900, 600)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer()
  dt.items.add(new File([blob], 'square-probe.png', { type: 'image/png' }))
  const input = document.querySelector('input[type=file]')
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(1500)

  thumbs()[0].click() // 640x480 横图
  await wait(900)
  setTpl('square-line')
  await wait(1200)
  const linePreview = preview()
  const lineSliders = sliders().length
  const lineReadouts = readouts()
  const lineCrop = cropRatio()
  const lineTitle = cropTitle()
  const w0 = linePreview.w
  setSlider(sliders()[0], 10) // 白框调厚 → 同成像下画布变大
  await wait(1200)
  const marginPreview = preview()
  const marginReadout = readouts()[0]

  setTpl('square-plain')
  await wait(1200)
  const plainPreview = preview()
  const plainSliders = sliders().length
  setSlider(sliders()[0], 5)
  await wait(900)

  document.querySelector('.panel__actions button').click() // 应用至其他图片
  await wait(900)
  const receiptNote = note()
  // 应用后再调白框滑块（模板未变）：回执应失效，避免误导「新滑块值已同步到其他图片」
  setSlider(sliders()[0], 6)
  await wait(900)
  const staleNote = note()
  thumbs()[1].click()
  await wait(1200)
  const otherValue = sel().value
  const otherMargin = sliders()[0]?.value
  const otherPreview = preview()
  const otherOri = [...document.querySelectorAll('.panel__control--orientation .orientation-picker__btn')].findIndex((b) =>
    b.classList.contains('is-active'),
  )

  // 同模板再应用：源图白框改 8 后覆盖值仍须同步到已是该模板的图片
  thumbs()[0].click()
  await wait(900)
  setSlider(sliders()[0], 8)
  await wait(900)
  document.querySelector('.panel__actions button').click()
  await wait(900)
  const receiptAgain = note()
  thumbs()[1].click()
  await wait(1200)
  const sameTplMargin = sliders()[0]?.value
  return {
    linePreview, lineSliders, lineReadouts, lineCrop, lineTitle, w0, marginPreview, marginReadout,
    plainPreview, plainSliders, otherValue, otherMargin, otherPreview, otherOri, sameTplMargin,
    receiptNote, staleNote, receiptAgain,
  }
})()`)
if (square.linePreview.w !== square.linePreview.h || square.linePreview.w <= 0) {
  fail(`大师边框1预览应 1:1，实际 ${square.linePreview.w}x${square.linePreview.h}`)
}
if (square.lineSliders !== 2) fail(`大师边框1应有两个滑块，实际 ${square.lineSliders}`)
if (square.lineReadouts.join(',') !== '2.4%,0.45%') fail(`方形默认滑块读数应为 2.4% / 0.45%，实际 ${square.lineReadouts.join(' / ')}`)
if (Math.abs(square.lineCrop - 4 / 3) > 0.02) fail(`大师边框1横图裁剪框应锁源图比例 4:3，实际 ${square.lineCrop.toFixed(3)}`)
if (square.lineTitle !== '裁剪（4:3）') fail(`方形模板裁剪面板标题应标注裁剪锁定比例 4:3（源图 640x480），实际「${square.lineTitle}」`)
if (!(square.marginPreview.w > square.w0)) fail(`白框调厚后画布应变大：${square.w0} → ${square.marginPreview.w}`)
if (square.marginReadout !== '10.0%') fail(`白框滑块读数应更新为 10.0%，实际 ${square.marginReadout}`)
if (square.plainPreview.w !== square.plainPreview.h || square.plainPreview.w <= 0) fail(`大师边框2预览应 1:1，实际 ${square.plainPreview.w}x${square.plainPreview.h}`)
if (square.plainSliders !== 1) fail(`大师边框2应隐藏黑线滑块（仅 1 个），实际 ${square.plainSliders}`)
if (square.otherValue !== 'square-plain') fail(`应用后其他图应为大师边框2，实际 ${square.otherValue}`)
if (square.otherMargin !== '5') fail(`应用应复制白框滑块值 5，实际 ${square.otherMargin}`)
if (square.otherPreview.w !== square.otherPreview.h) fail(`应用后其他图预览应 1:1，实际 ${square.otherPreview.w}x${square.otherPreview.h}`)
if (square.otherOri !== 0) fail(`应用不应改朝向（新图 auto），实际 index=${square.otherOri}`)
if (square.sameTplMargin !== '8') fail(`同模板应用也应复制覆盖值 8，实际 ${square.sameTplMargin}`)
if (!square.receiptNote.includes('已套用到其他 1 张图片')) fail(`方形应用后应给出回执，实际「${square.receiptNote}」`)
if (square.staleNote.includes('已套用')) fail(`应用后再调白框滑块（模板未变）回执应失效，实际「${square.staleNote}」`)
if (!square.receiptAgain.includes('已套用到其他 1 张图片')) fail(`再次应用后回执应重新出现，实际「${square.receiptAgain}」`)
console.log(`✓ 大师边框2：黑线版 1:1 双滑块（默认 2.4%/0.45%）实时驱动画布 ${square.w0}→${square.marginPreview.w}px，白框版隐藏黑线滑块；应用复制模板+滑块值（同模板也复制 5→8），朝向不变；裁剪标题「${square.lineTitle}」，调滑块后回执失效、再应用恢复`)

// 11) 相机相框：下拉切到 camera-frame 后 EXIF 默认值填好、机型按设备名匹配；预览比例随「保留原图区块」与方向变化；
//     模糊 0/100、三台机型、相机名与四项参数改动后预览重绘；导出尺寸与设置一致；应用至其他图片只同步机型与版式、
//     文字保留各图自身；入口往返保留设置；从「相机相框」卡片发起新一批默认即 camera-frame
const camera = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  const preview = () => { const p = q('.preview-canvas'); return { w: p?.width ?? 0, h: p?.height ?? 0 } }
  const dims = () => qa('.export-bar__dims').map((n) => n.textContent).find((t) => t.includes('当前图')) ?? ''
  const err = () => q('.preview-error')?.textContent ?? ''
  const cropTitle = () => q('.cropper-wrap').closest('.panel').querySelector('.panel__title').textContent
  const tplValue = () => q('.panel__control--template select').value
  const setTpl = (id) => { const s = q('.panel__control--template select'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })) }
  const setValue = (el, v) => {
    // 绕过 React 值跟踪：原生 setter 写值后派发 input
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const setSelect = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })) }
  const itemOri = (i) => qa('.panel__control--orientation .orientation-picker__btn')[i]
  const activeOri = () => qa('.panel__control--orientation .orientation-picker__btn').findIndex((b) => b.classList.contains('is-active'))
  const PARAM_LABELS = ['焦段', '光圈', '快门', 'ISO']
  const get = (label) => q('.camera-settings input[aria-label="' + label + '"]')
  // 相机相框设置区当前读数（非相机相框模板时 present=false，其余字段为空）
  const settings = () => {
    const cs = q('.camera-settings')
    return {
      present: !!cs,
      model: q('.camera-settings select[aria-label="相机机型"]')?.value ?? '',
      blurType: q('.camera-settings select[aria-label="模糊类型"]')?.value ?? '',
      keep: get('保留原图区块')?.checked,
      blur: get('背景模糊强度')?.value,
      showName: get('显示相机名')?.checked,
      name: get('相机名')?.value,
      nameDisabled: get('相机名')?.disabled,
      // 四项拍摄参数各自的显隐开关与文案（可独立控制）
      paramShow: PARAM_LABELS.map((l) => get('显示' + l)?.checked),
      params: PARAM_LABELS.map((l) => get(l)?.value),
      hasRestore: !!cs?.querySelector('.camera-settings__hint button'),
      hint: cs?.querySelector('.camera-settings__hint')?.textContent ?? '',
    }
  }
  const readout = () => q('.camera-settings .square-settings__value')?.textContent ?? ''
  // 等预览画布到达指定尺寸（即该轮渲染已落盘）；换边框/换图时旧画布不会先清空，所以按目标尺寸等而不是等「非 0」
  const waitSize = async (w, h, timeout = 15000) => {
    const t = performance.now()
    while (performance.now() - t < timeout) {
      const p = preview()
      if (p.w === w && p.h === h) return true
      await wait(100)
    }
    return false
  }
  // 画布像素校验和：证明预览真的重绘了（测试图带纹理，模糊/机型/文字变化都会改变像素）
  const checksum = () => {
    const p = q('.preview-canvas')
    if (!p || !p.width || !p.height) return 0
    const d = p.getContext('2d').getImageData(0, 0, p.width, p.height).data
    let s = 0
    for (let i = 0; i < d.length; i += 4 * 97) s = (s + d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7) % 1000000007
    return s
  }
  // 改动后等预览重绘：FramedCanvas 有 100ms 防抖，先等一会再取校验和，连续两次一致视为渲染完成
  const snap = async (label) => {
    await wait(500)
    let prev = -1
    let cur = checksum()
    for (let i = 0; i < 30 && cur !== prev; i++) { prev = cur; await wait(200); cur = checksum() }
    return { label, sum: cur, size: preview(), err: err() }
  }

  // 页面内拼带 EXIF 的 JPEG：把 APP1 段插到 canvas 编码出的 JPEG 的 SOI（FFD8）之后。
  // APP1 = FFE1 + 2 字节段长（含自身）+ "Exif\\0\\0" + 小端 TIFF；TIFF = 头（II + 42 + IFD0 偏移 8）
  // + IFD0（Make / Model / Exif 子 IFD 指针 0x8769）+ Exif IFD（曝光时间 / 光圈 / ISO / 焦段）+ 超过 4 字节的外置数据
  const u16 = (v) => [v & 0xff, (v >> 8) & 0xff]
  const u32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]
  const ascii = (s) => { const d = [...s].map((c) => c.charCodeAt(0)); d.push(0); return { type: 2, count: d.length, data: d } }
  const short = (v) => ({ type: 3, count: 1, data: u16(v) })
  const rational = (n, d) => ({ type: 5, count: 1, data: [...u32(n), ...u32(d)] })
  const buildTiff = (ifd0, exif) => {
    const entries = [...ifd0, { tag: 0x8769, type: 4, count: 1, data: u32(8 + 2 + (ifd0.length + 1) * 12 + 4) }]
    entries.sort((a, b) => a.tag - b.tag)
    const exifOffset = 8 + 2 + entries.length * 12 + 4
    let dataOffset = exifOffset + 2 + exif.length * 12 + 4
    for (const en of [...entries, ...exif]) {
      if (en.data.length > 4) { en.offset = dataOffset; dataOffset += en.data.length; if (dataOffset % 2) dataOffset++ }
    }
    const buf = new Uint8Array(dataOffset)
    const put = (off, bytes) => buf.set(bytes, off)
    put(0, [0x49, 0x49]); put(2, u16(42)); put(4, u32(8))
    const writeIfd = (offset, list) => {
      put(offset, u16(list.length))
      let o = offset + 2
      for (const en of list) {
        put(o, u16(en.tag)); put(o + 2, u16(en.type)); put(o + 4, u32(en.count))
        put(o + 8, en.offset === undefined ? en.data : u32(en.offset)) // ≤4 字节内联，其余写偏移
        o += 12
      }
      put(o, u32(0)) // 下一 IFD = 0
    }
    writeIfd(8, entries)
    writeIfd(exifOffset, exif)
    for (const en of [...entries, ...exif]) if (en.offset !== undefined) put(en.offset, en.data)
    return buf
  }
  const exifOf = (make, model, p) => buildTiff(
    [{ tag: 0x010f, ...ascii(make) }, { tag: 0x0110, ...ascii(model) }],
    [
      { tag: 0x829a, ...rational(1, p.shutter) },   // ExposureTime = 1/N 秒
      { tag: 0x829d, ...rational(p.aperture, 10) }, // FNumber
      { tag: 0x8827, ...short(p.iso) },             // ISOSpeedRatings
      { tag: 0x920a, ...rational(p.focal, 1) },     // FocalLength
      { tag: 0xa405, ...short(p.focal) },           // FocalLengthIn35mmFormat（焦段文案优先取它）
    ],
  )
  // 测试照片：斜向渐变 + 棋盘格 + 圆点。纯色图模糊前后像素相同，无法证明重绘，纹理必须在横竖两个方向都有变化
  const mkPhoto = async (w, h, tiff, name) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const x = c.getContext('2d')
    const g = x.createLinearGradient(0, 0, w, h)
    g.addColorStop(0, '#2b7fc2'); g.addColorStop(1, '#f0c040')
    x.fillStyle = g; x.fillRect(0, 0, w, h)
    const cell = w / 8
    for (let iy = 0; iy * cell < h; iy++) {
      for (let ix = 0; ix < 8; ix++) {
        x.fillStyle = (ix + iy) % 2 ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0.6)'
        x.fillRect(ix * cell, iy * cell, cell, cell)
      }
    }
    x.fillStyle = '#d02060'
    for (let i = 0; i < 6; i++) { x.beginPath(); x.arc(w * (0.12 + 0.15 * i), h * 0.5, w * 0.05, 0, Math.PI * 2); x.fill() }
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
    const jpeg = new Uint8Array(await blob.arrayBuffer())
    const content = new Uint8Array(6 + tiff.length)
    content.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0) // "Exif\\0\\0"
    content.set(tiff, 6)
    const len = content.length + 2
    const out = new Uint8Array(jpeg.length + 4 + content.length)
    out.set(jpeg.subarray(0, 2), 0) // SOI
    out.set([0xff, 0xe1, (len >> 8) & 0xff, len & 0xff], 2) // APP1 标记 + 段长
    out.set(content, 6)
    out.set(jpeg.subarray(2), 6 + content.length) // 原有 JPEG 段（APP0 JFIFE、DQT、SOF…）
    return new File([out], name, { type: 'image/jpeg' })
  }
  // A：竖图 900×1200，EXIF「FUJIFILM X-E5」→ 应命中 fujifilm-xe5；B：横图 1200×900，EXIF「NIKON Z f」→ nikon-zf
  // （B 的 Make 用尼康真实写法的公司全称，型号自带厂商名）
  const a = await mkPhoto(900, 1200, exifOf('FUJIFILM', 'X-E5', { shutter: 900, aperture: 22, iso: 320, focal: 56 }), 'xe5-portrait.jpg')
  const b = await mkPhoto(1200, 900, exifOf('NIKON CORPORATION', 'NIKON Z f', { shutter: 250, aperture: 18, iso: 640, focal: 35 }), 'zf-landscape.jpg')
  const input = q('input[type=file]')
  const dt = new DataTransfer()
  dt.items.add(a); dt.items.add(b)
  input.files = dt.files
  const before = qa('.thumb').length
  input.dispatchEvent(new Event('change', { bubbles: true }))
  const t0 = performance.now()
  while (performance.now() - t0 < 15000 && qa('.thumb').length < before + 2) await wait(100)
  await wait(800)
  const thumbs = qa('.thumb')
  thumbs[before].click() // A：沿用前面两张的边框（上一段留下的 square-plain）
  await wait(600)
  const aBefore = { tpl: tplValue(), ...settings() }
  setTpl('camera-frame')
  const aOk = await waitSize(1200, 800)
  const aDefault = { ok: aOk, tpl: tplValue(), ...settings(), readout: readout(), preview: preview(), dims: dims(), cropTitle: cropTitle(), err: err() }

  // 保留原图区块：开（左右分栏 3:2）→ 关（只输出相机区块 3:4）→ 开
  get('保留原图区块').click()
  const keepOffOk = await waitSize(900, 1200)
  const keepOff = { ok: keepOffOk, checked: get('保留原图区块').checked, preview: preview(), dims: dims(), err: err() }
  get('保留原图区块').click()
  const keepOnOk = await waitSize(1200, 800)
  const keepOn = { ok: keepOnOk, checked: get('保留原图区块').checked, preview: preview(), dims: dims(), err: err() }

  // 本图方向手动「横向」：上下分栏，裁剪改锁 4:3（900×675）再竖向堆叠 → 800×1200；切回「自动」恢复
  itemOri(1).click()
  const landOk = await waitSize(800, 1200)
  const land = { ok: landOk, active: activeOri(), preview: preview(), dims: dims(), cropTitle: cropTitle(), err: err() }
  itemOri(0).click()
  const autoOk = await waitSize(1200, 800)
  const autoBack = { ok: autoOk, active: activeOri(), preview: preview(), dims: dims(), cropTitle: cropTitle(), err: err() }

  // 模糊 0 / 100、两种模糊类型、三台机型各切一次：预览都要正常重绘
  const blur = get('背景模糊强度')
  setValue(blur, 0)
  const blur0 = { readout: readout(), ...(await snap('blur0')) }
  setValue(blur, 100)
  const blur100 = { readout: readout(), ...(await snap('blur100')) }
  // 模糊类型：线性拖影 → 高斯模糊，同一强度下像素应明显不同
  const blurTypeSelect = q('.camera-settings select[aria-label="模糊类型"]')
  const blurTypeOptions = [...blurTypeSelect.options].map((o) => o.textContent)
  const linear100 = await snap('linear100')
  setSelect(blurTypeSelect, 'gaussian')
  const gaussian100 = { value: blurTypeSelect.value, ...(await snap('gaussian100')) }
  setSelect(blurTypeSelect, 'linear')
  const backToLinear = { value: blurTypeSelect.value, ...(await snap('backToLinear')) }
  const model = q('.camera-settings select[aria-label="相机机型"]')
  const modelOptions = [...model.options].map((o) => o.textContent)
  const models = []
  for (const id of ['nikon-zf', 'ricoh-gr3', 'fujifilm-xe5']) {
    setSelect(model, id)
    models.push({ id, value: model.value, name: get('相机名').value, ...(await snap(id)) })
  }

  // 相机名与四项参数改动 → 重绘；取消「显示相机名」→ 预览仍正常、输入框禁用但保留内容
  setValue(get('相机名'), '我的 X-E5')
  const renamed = await snap('name')
  setValue(get('焦段'), '23 mm'); setValue(get('光圈'), 'f/1.4'); setValue(get('快门'), '1/60 s'); setValue(get('ISO'), 'ISO 800')
  const paramsEdited = { values: PARAM_LABELS.map((l) => get(l).value), ...(await snap('params')) }
  get('显示相机名').click()
  const nameHidden = { showName: get('显示相机名').checked, nameDisabled: get('相机名').disabled, nameValue: get('相机名').value, ...(await snap('hideName')) }
  get('显示相机名').click() // 恢复显示

  // 四项拍摄参数各自独立显隐：关掉光圈与 ISO，预览应重绘；输入框保留内容但禁用
  const beforeParamHide = await snap('beforeParamHide')
  get('显示光圈').click()
  get('显示ISO').click()
  const paramHidden = {
    show: PARAM_LABELS.map((l) => get('显示' + l).checked),
    disabled: PARAM_LABELS.map((l) => get(l).disabled),
    values: PARAM_LABELS.map((l) => get(l).value),
    ...(await snap('paramHidden')),
  }
  if (paramHidden.sum === beforeParamHide.sum) fail('关闭光圈与 ISO 后预览像素未变化（未重绘）')
  get('显示光圈').click()
  get('显示ISO').click() // 恢复显示

  // 应用至其他图片：源图 A 机型 GR III / 模糊 80 / 关闭原图区块 → B 同步样式，相机名与参数保留 B 自己的 EXIF
  setSelect(model, 'ricoh-gr3') // 手动选机型会把相机名同步成「RICOH GR」
  const nameAfterModelSwitch = get('相机名').value
  setValue(get('相机名'), '我的 X-E5') // 再手改一次，用于验证「源图文字不会带到其他图片」
  setValue(blur, 80)
  get('保留原图区块').click()
  await wait(500)
  const idleNote = q('.panel__actions-note').textContent
  q('.panel__actions button').click()
  await wait(600)
  const receipt = q('.panel__actions-note').textContent
  const aState = settings()
  thumbs[before + 1].click() // B
  const bOk = await waitSize(1200, 900)
  const bState = { ok: bOk, tpl: tplValue(), ...settings(), ori: activeOri(), preview: preview(), dims: dims(), cropTitle: cropTitle(), err: err() }

  // 入口往返：返回入口 → 继续编辑，相机相框与手改设置原样保留
  thumbs[before].click()
  await waitSize(900, 1200)
  q('.header button').click()
  await wait(500)
  const left = { onEntry: !!q('.tpl-grid') && !q('.editor'), cards: qa('.tpl-card').length, note: q('.header__note')?.textContent ?? '' }
  q('.header button').click()
  await wait(1200)
  qa('.thumb')[before].click()
  const rOk = await waitSize(900, 1200)
  const resumed = { ok: rOk, onEditor: !!q('.editor') && !q('.tpl-grid'), thumbs: qa('.thumb').length, tpl: tplValue(), ...settings(), preview: preview(), err: err() }

  // 从「相机相框」卡片发起新一批（替换确认）：无 EXIF 的小图默认即 camera-frame，取默认机型与其显示名
  q('.header button').click()
  await wait(500)
  const entryInput = q('.tpl-grid input[type=file]')
  entryInput.click = () => {}
  // 按卡片名点选：两列瀑布流下 DOM 顺序是列优先，下标不再对应视觉顺序
  ;[...qa('.tpl-card')].find((c) => c.querySelector('.tpl-card__name').textContent === '相机相框').click()
  const c = document.createElement('canvas')
  c.width = 400; c.height = 300
  const cx = c.getContext('2d')
  cx.fillStyle = '#3a9ad0'; cx.fillRect(0, 0, 400, 300)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt2 = new DataTransfer()
  dt2.items.add(new File([blob], 'cam-card.png', { type: 'image/png' }))
  entryInput.files = dt2.files
  entryInput.dispatchEvent(new Event('change', { bubbles: true }))
  // 替换确认改为自定义对话框：等它出现后点「继续」
  {
    const t0 = performance.now()
    while (performance.now() - t0 < 4000 && !q('.confirm-dialog')) await wait(50)
    q('.confirm-dialog .btn--primary')?.click()
    await wait(400)
  }
  const fOk = await waitSize(400, 600)
  const fromCard = { ok: fOk, onEditor: !!q('.editor') && !q('.tpl-grid'), thumbs: qa('.thumb').length, tpl: tplValue(), ...settings(), preview: preview(), dims: dims(), cropTitle: cropTitle(), err: err() }

  // 追加一张理光照片（Make 用真实写法的公司全称）：沿用当前默认边框 camera-frame；
  // 机型应自动匹配 GR III，相机名取机型显示名，不原样带出 EXIF 的公司全称
  const g = await mkPhoto(600, 800, exifOf('RICOH IMAGING COMPANY, LTD.', 'GR IIIx', { shutter: 250, aperture: 28, iso: 400, focal: 28 }), 'gr3.jpg')
  const dt3 = new DataTransfer()
  dt3.items.add(g)
  const addInput = q('input[type=file]') // 编辑页只剩「添加图片」的文件选择框
  addInput.files = dt3.files
  addInput.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(1500)
  qa('.thumb')[1].click()
  const gOk = await waitSize(1200, 800)
  const gr = { ok: gOk, thumbs: qa('.thumb').length, tpl: tplValue(), ...settings(), preview: preview(), err: err() }
  return { before, aBefore, aDefault, keepOff, keepOn, land, autoBack, blur0, blur100, blurTypeOptions, linear100, gaussian100, backToLinear, modelOptions, models, renamed, paramsEdited, nameHidden, paramHidden, nameAfterModelSwitch, idleNote, receipt, aState, bState, left, resumed, fromCard, gr }
})()`)
const camPainted = (s) => s.size.w > 0 && s.size.h > 0 && !s.err
const camBrief = (s) => `机型 ${s.model} / 保留原图 ${s.keep} / 模糊 ${s.blurType} ${s.blur} / 相机名 ${s.showName}「${s.name}」/ 参数显隐 ${JSON.stringify(s.paramShow)}「${s.params.join('·')}」`
// EXIF 默认值端到端：A 的 EXIF「FUJIFILM X-E5，56 mm f/2.2 1/900 s ISO 320」→ 机型命中 + 相机名 + 四项参数
const EXIF_A_PARAMS = ['56 mm', 'f/2.2', '1/900 s', 'ISO 320']
const EXIF_B_PARAMS = ['35 mm', 'f/1.8', '1/250 s', 'ISO 640']
if (camera.aBefore.present) fail(`非相机相框模板（${camera.aBefore.tpl}）不应出现相机相框设置区`)
if (camera.aDefault.tpl !== 'camera-frame' || !camera.aDefault.present) fail(`下拉切到 camera-frame 后本图边框应为 camera-frame 且出现设置区，实际 ${camera.aDefault.tpl}`)
if (camera.aDefault.model !== 'fujifilm-xe5') fail(`机型应由 EXIF 设备名「FUJIFILM X-E5」自动匹配为 fujifilm-xe5，实际 ${camera.aDefault.model}`)
if (camera.aDefault.name !== 'FUJIFILM X-E5') fail(`相机名应默认取机型显示名「FUJIFILM X-E5」（EXIF 设备名命中首批机型），实际「${camera.aDefault.name}」`)
if (camera.aDefault.params.join('|') !== EXIF_A_PARAMS.join('|')) {
  fail(`四项拍摄参数应默认取 EXIF 值 ${EXIF_A_PARAMS.join(' / ')}，实际 ${camera.aDefault.params.join(' / ')}`)
}
if (!camera.aDefault.hasRestore) fail('照片带 EXIF 时应提供「恢复 EXIF」按钮')
if (
  camera.aDefault.keep !== true ||
  camera.aDefault.blurType !== 'linear' ||
  camera.aDefault.blur !== '50' ||
  camera.aDefault.readout !== '50%' ||
  camera.aDefault.showName !== true ||
  !camera.aDefault.paramShow.every(Boolean)
) {
  fail(`相机相框默认读数应为 保留原图区块✓ / 模糊 线性 50% / 相机名✓ / 四项参数全部显示，实际 ${camBrief(camera.aDefault)} / 读数 ${camera.aDefault.readout}`)
}
if (camera.blurTypeOptions.join('|') !== '线性拖影|高斯模糊') {
  fail(`模糊类型下拉应为「线性拖影 / 高斯模糊」，实际 ${camera.blurTypeOptions.join(' / ')}`)
}
// 两种模糊类型的像素必须不同（同强度下高斯与线性拖影是两种效果），切回线性后应与切换前一致
if (camera.gaussian100.value !== 'gaussian' || !camPainted(camera.gaussian100)) {
  fail(`切到高斯模糊后预览应正常重绘，实际 ${JSON.stringify(camera.gaussian100)}`)
}
if (camera.gaussian100.sum === camera.linear100.sum) fail('高斯模糊与线性拖影的预览像素相同（未切换模糊类型）')
if (camera.backToLinear.value !== 'linear' || camera.backToLinear.sum !== camera.linear100.sum) {
  fail(`切回线性拖影后应与切换前像素一致，实际 ${camera.backToLinear.sum} / ${camera.linear100.sum}`)
}
// 四项参数各自显隐：只关光圈与 ISO 时输入框禁用但保留内容，预览照常重绘
const camHidden = camera.paramHidden
if (JSON.stringify(camHidden.show) !== '[true,false,true,false]') fail(`参数显隐开关应只关光圈与 ISO，实际 ${JSON.stringify(camHidden.show)}`)
if (JSON.stringify(camHidden.disabled) !== '[false,true,false,true]') fail(`被关闭的参数输入框应禁用，实际 ${JSON.stringify(camHidden.disabled)}`)
if (camHidden.values.join('|') !== '23 mm|f/1.4|1/60 s|ISO 800') fail(`关闭显隐后输入框应保留内容，实际 ${camHidden.values.join(' / ')}`)
if (!camPainted(camHidden)) fail(`关闭部分参数后预览应仍正常，实际 ${JSON.stringify(camHidden)}`)
if (camera.aDefault.cropTitle !== '裁剪（3:4）') fail(`竖图 900×1200 的裁剪标题应为 3:4，实际「${camera.aDefault.cropTitle}」`)
// 预览比例：竖图保留原图区块 → 左右分栏 3:2；关闭 → 只输出相机区块 3:4；导出尺寸 = 2 × 裁剪区宽
if (!camera.aDefault.ok || camera.aDefault.preview.w !== 1200 || camera.aDefault.preview.h !== 800 || camera.aDefault.err) {
  fail(`竖图 900×1200 保留原图区块的预览应为 1200×800（左右分栏，3:2），实际 ${camera.aDefault.preview.w}x${camera.aDefault.preview.h}${camera.aDefault.err ? `，错误「${camera.aDefault.err}」` : ''}`)
}
if (camera.aDefault.dims !== '当前图 1800×1200px') fail(`保留原图区块时导出栏应为「当前图 1800×1200px」（2 × 裁剪区宽 900），实际「${camera.aDefault.dims}」`)
if (!camera.keepOff.ok || camera.keepOff.checked !== false || camera.keepOff.preview.w !== 900 || camera.keepOff.preview.h !== 1200 || camera.keepOff.err) {
  fail(`关闭「保留原图区块」后预览应为 900×1200（3:4），实际 ${camera.keepOff.preview.w}x${camera.keepOff.preview.h}${camera.keepOff.err ? `，错误「${camera.keepOff.err}」` : ''}`)
}
if (camera.keepOff.dims !== '当前图 900×1200px') fail(`关闭原图区块后导出栏应为「当前图 900×1200px」，实际「${camera.keepOff.dims}」`)
if (!camera.keepOn.ok || camera.keepOn.checked !== true || camera.keepOn.preview.w !== 1200 || camera.keepOn.preview.h !== 800 || camera.keepOn.dims !== '当前图 1800×1200px') {
  fail(`重新勾选「保留原图区块」应恢复 1200×800 /「当前图 1800×1200px」，实际 ${camera.keepOn.preview.w}x${camera.keepOn.preview.h} /「${camera.keepOn.dims}」`)
}
// 本图方向手动「横向」→ 上下分栏：裁剪按 cropRatio 横向分支改锁 4:3（900×675），堆叠后 900×1350，高宽比 3:2
if (camera.land.active !== 1) fail(`手动横向后方向控件应高亮「横向」，实际 index=${camera.land.active}`)
if (camera.land.cropTitle !== '裁剪（4:3）') fail(`横向时裁剪标题应为 4:3，实际「${camera.land.cropTitle}」`)
if (!camera.land.ok || camera.land.preview.w !== 800 || camera.land.preview.h !== 1200 || camera.land.err) {
  fail(`横向应上下分栏：预览 800×1200（竖图裁成 4:3 后竖向翻倍），实际 ${camera.land.preview.w}x${camera.land.preview.h}${camera.land.err ? `，错误「${camera.land.err}」` : ''}`)
}
if (camera.land.dims !== '当前图 900×1350px') fail(`横向导出栏应为「当前图 900×1350px」，实际「${camera.land.dims}」`)
if (!camera.autoBack.ok || camera.autoBack.active !== 0 || camera.autoBack.preview.w !== 1200 || camera.autoBack.preview.h !== 800 || camera.autoBack.dims !== '当前图 1800×1200px' || camera.autoBack.cropTitle !== '裁剪（3:4）') {
  fail(`切回「自动」应恢复左右分栏 1200×800 /「当前图 1800×1200px」/ 3:4，实际 ${camera.autoBack.preview.w}x${camera.autoBack.preview.h} /「${camera.autoBack.dims}」/「${camera.autoBack.cropTitle}」`)
}
// 重绘：模糊 0 / 100 像素不同；三台机型像素各不相同，切回 X-E5 应与切换前（同机型同模糊）像素一致
if (camera.blur0.readout !== '0%' || camera.blur100.readout !== '100%') fail(`模糊滑块读数应为 0% / 100%，实际 ${camera.blur0.readout} / ${camera.blur100.readout}`)
if (!camPainted(camera.blur0) || !camPainted(camera.blur100)) {
  fail(`模糊设 0 / 100 后预览应正常重绘（画布 > 0、无预览错误），实际 ${JSON.stringify([camera.blur0, camera.blur100])}`)
}
if (camera.blur0.sum === camera.blur100.sum) fail(`模糊 0% 与 100% 的预览像素校验和相同（未重绘）：${camera.blur0.sum} / ${camera.blur100.sum}`)
if (camera.modelOptions.join('|') !== 'FUJIFILM X-E5|Nikon Z f|RICOH GR') fail(`机型下拉应为首批三台机型，实际 ${camera.modelOptions.join(' / ')}`)
if (camera.models.some((m) => m.value !== m.id || !camPainted(m))) fail(`三台机型切换后预览应正常重绘，实际 ${JSON.stringify(camera.models)}`)
if (new Set(camera.models.map((m) => m.sum)).size !== 3) {
  fail(`三台机型的预览像素校验和应各不相同：${camera.models.map((m) => `${m.id}=${m.sum}`).join(' / ')}`)
}
if (camera.models[2].sum !== camera.blur100.sum) fail(`切回 X-E5 后预览应与切换前（同机型同模糊 100%）像素一致，实际 ${camera.models[2].sum} / ${camera.blur100.sum}`)
// 手动选机型时相机名同步换成机型显示名（与照片 EXIF 无关）
const EXPECT_MODEL_NAMES = ['Nikon Z f', 'RICOH GR', 'FUJIFILM X-E5']
if (camera.models.map((m) => m.name).join('|') !== EXPECT_MODEL_NAMES.join('|')) {
  fail(`手动选机型后相机名应同步为机型显示名 ${EXPECT_MODEL_NAMES.join(' / ')}，实际 ${camera.models.map((m) => m.name).join(' / ')}`)
}
if (!camPainted(camera.renamed) || camera.renamed.sum === camera.models[2].sum) fail('改相机名后预览像素未变化（未重绘）')
if (camera.paramsEdited.values.join('|') !== '23 mm|f/1.4|1/60 s|ISO 800') fail(`四项参数输入应为手改值，实际 ${camera.paramsEdited.values.join(' / ')}`)
if (!camPainted(camera.paramsEdited) || camera.paramsEdited.sum === camera.renamed.sum) fail('改四项拍摄参数后预览像素未变化（未重绘）')
if (camera.nameHidden.showName !== false || !camera.nameHidden.nameDisabled || camera.nameHidden.nameValue !== '我的 X-E5') {
  fail(`取消「显示相机名」后输入框应禁用且保留内容，实际 ${JSON.stringify(camera.nameHidden)}`)
}
if (!camPainted(camera.nameHidden)) fail(`取消「显示相机名」后预览应仍正常，实际 ${JSON.stringify(camera.nameHidden)}`)
// 应用至其他图片：样式同步、文字各图自身
if (!camera.idleNote.includes('不改各图朝向')) fail(`应用前说明文案错误: ${camera.idleNote}`)
if (!camera.receipt.includes('已套用到其他 3 张图片')) fail(`应用后应给出回执（其余 3 张），实际「${camera.receipt}」`)
if (camera.aState.model !== 'ricoh-gr3' || camera.aState.blur !== '80' || camera.aState.keep !== false) fail(`源图样式状态错误: ${camBrief(camera.aState)}`)
const camB = camera.bState
if (!camB.ok || camB.tpl !== 'camera-frame' || !camB.present) fail(`应用后第二张应为 camera-frame 并出现设置区，实际 ${camB.tpl}`)
if (camB.model !== 'ricoh-gr3' || camB.blur !== '80' || camB.keep !== false) fail(`第二张应同步机型 GR III / 模糊 80 / 关闭原图区块，实际 ${camBrief(camB)}`)
// EXIF「NIKON CORPORATION / NIKON Z f」命中机型：相机名默认取机型显示名「Nikon Z f」
if (camera.nameAfterModelSwitch !== 'RICOH GR') fail(`手动选机型后相机名应同步为「RICOH GR」，实际「${camera.nameAfterModelSwitch}」`)
if (camB.name !== 'Nikon Z f') fail(`第二张相机名应保留自身默认「Nikon Z f」（源图手改的「${camera.aState.name}」不得带过去），实际「${camB.name}」`)
if (camB.params.join('|') !== EXIF_B_PARAMS.join('|')) fail(`第二张拍摄参数应保留自身 EXIF ${EXIF_B_PARAMS.join(' / ')}，实际 ${camB.params.join(' / ')}`)
if (camB.ori !== 0) fail(`应用不应改第二张朝向（应仍为自动），实际 index=${camB.ori}`)
if (camB.preview.w !== 1200 || camB.preview.h !== 900 || camB.dims !== '当前图 1200×900px' || camB.cropTitle !== '裁剪（4:3）') {
  fail(`第二张（横图 1200×900，关闭原图区块）预览应为 1200×900 /「当前图 1200×900px」/ 4:3，实际 ${camB.preview.w}x${camB.preview.h} /「${camB.dims}」/「${camB.cropTitle}」`)
}
if (camB.err) fail(`第二张不应有预览错误: ${camB.err}`)
// 入口往返不回归
if (!camera.left.onEntry || camera.left.cards !== 10) fail(`返回入口应回到入口页（10 张卡片），实际 ${JSON.stringify(camera.left)}`)
if (!camera.left.note.includes('4 张图片')) fail(`入口页应提示正在编辑的图片数，实际「${camera.left.note}」`)
const camResume = camera.resumed
if (!camResume.ok || !camResume.onEditor || camResume.thumbs !== 4) fail(`继续编辑应回到编辑页并保留 4 张图片，实际 ${JSON.stringify(camera.resumed)}`)
if (camResume.tpl !== 'camera-frame' || camResume.model !== 'ricoh-gr3' || camResume.blur !== '80' || camResume.keep !== false || camResume.name !== '我的 X-E5' || camResume.params.join('|') !== '23 mm|f/1.4|1/60 s|ISO 800') {
  fail(`继续编辑应保留相机相框与手改设置，实际 ${camBrief(camResume)}`)
}
if (camResume.preview.w !== 900 || camResume.preview.h !== 1200 || camResume.err) fail(`继续编辑后预览应为 900×1200 且无错误，实际 ${camResume.preview.w}x${camResume.preview.h}「${camResume.err}」`)
// 从「相机相框」卡片发起新一批
const camCard = camera.fromCard
if (!camCard.ok || !camCard.onEditor || camCard.thumbs !== 1) fail(`从卡片发起新一批应进入编辑页且只有 1 张图，实际 ${JSON.stringify(camera.fromCard)}`)
if (camCard.tpl !== 'camera-frame' || !camCard.present) fail(`从「相机相框」卡片进入后本图边框应为 camera-frame，实际 ${camCard.tpl}`)
if (camCard.model !== 'fujifilm-xe5' || camCard.name !== 'FUJIFILM X-E5' || camCard.params.join('') !== '' || camCard.hasRestore || !camCard.hint.includes('未从照片读到机型与拍摄参数')) {
  fail(`无 EXIF 照片应取默认机型与其显示名、参数留空、无「恢复 EXIF」按钮，实际 ${camBrief(camCard)} 提示「${camCard.hint}」`)
}
if (camCard.preview.w !== 400 || camCard.preview.h !== 600 || camCard.dims !== '当前图 400×600px' || camCard.cropTitle !== '裁剪（4:3）') {
  fail(`无 EXIF 横图 400×300 保留原图区块应上下堆叠为 400×600，实际 ${camCard.preview.w}x${camCard.preview.h} /「${camCard.dims}」/「${camCard.cropTitle}」`)
}
if (camCard.err) fail(`从卡片发起的新一批不应有预览错误: ${camCard.err}`)
// 理光真实 EXIF（Make 是公司全称）：机型命中 GR III，相机名取机型显示名「RICOH GR」，不原样带出 EXIF 全串
const EXIF_GR_PARAMS = ['28 mm', 'f/2.8', '1/250 s', 'ISO 400']
const camGr = camera.gr
if (!camGr.ok || camGr.thumbs !== 2 || camGr.tpl !== 'camera-frame' || !camGr.present) {
  fail(`追加理光照片后应为 2 张图并沿用当前默认边框 camera-frame，实际 ${JSON.stringify(camera.gr)}`)
}
if (camGr.model !== 'ricoh-gr3') fail(`机型应由设备名「RICOH IMAGING COMPANY, LTD. GR IIIx」自动匹配为 ricoh-gr3（GR 系列含 GR 即套用），实际 ${camGr.model}`)
if (camGr.name !== 'RICOH GR') fail(`相机名应取机型显示名「RICOH GR」（不原样带出 EXIF 的公司全称），实际「${camGr.name}」`)
if (camGr.params.join('|') !== EXIF_GR_PARAMS.join('|')) fail(`理光照片的四项拍摄参数应取 EXIF ${EXIF_GR_PARAMS.join(' / ')}，实际 ${camGr.params.join(' / ')}`)
if (camGr.err) fail(`理光照片不应有预览错误: ${camGr.err}`)
console.log(
  `✓ 相机相框：EXIF「FUJIFILM X-E5」→ 机型 ${camera.aDefault.model}、参数 ${camera.aDefault.params.join(' · ')}；` +
    `预览 ${camera.aDefault.preview.w}x${camera.aDefault.preview.h}（3:2）/「${camera.aDefault.dims}」→ 关原图区块 ${camera.keepOff.preview.w}x${camera.keepOff.preview.h}（3:4）→ 横向 ${camera.land.preview.w}x${camera.land.preview.h} /「${camera.land.dims}」→ 自动恢复；` +
    `模糊 0/100、三机型、改名改参数均重绘；应用至其他图片：第二张机型 ${camB.model} / 模糊 ${camB.blur}、相机名「${camB.name}」保留自身；` +
    `入口往返保留手改设置；从卡片发起新一批默认 camera-frame（${camCard.preview.w}x${camCard.preview.h}）；` +
    `理光 EXIF（Make 为公司全称）→ ${camGr.model} /「${camGr.name}」`,
)

// 11b) 胶片条（135胶片条）：卡片喂 2 张留在入口并提示「至少需要选择 3 张图片」；喂 3 张进入胶片条编辑页，
//      长图预览逐帧画出且首帧遮罩撤掉、截取图只有中间画幅响应点击（两侧露边不响应）、三个导出按钮可用
//      （拼接长图 / 截取图 / 批量截取图）；返回入口后页头可「继续胶片条」
const strip = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 8000) => {
    const t0 = performance.now()
    while (performance.now() - t0 < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  // 上一段留在逐张编辑页：先返回入口
  q('.header button').click()
  await poll(() => q('.tpl-grid'))
  const input = q('.tpl-grid input[type=file]')
  input.click = () => {} // 无头环境拦截文件选择框
  const mkFile = async (name, color) => {
    const c = document.createElement('canvas')
    c.width = 640; c.height = 480
    const x = c.getContext('2d')
    x.fillStyle = color; x.fillRect(0, 0, 640, 480)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    return new File([blob], name, { type: 'image/png' })
  }
  // 按卡片名点选：两列瀑布流下 DOM 顺序是列优先，下标不再对应视觉顺序
  const feed = async (files) => {
    qa('.tpl-card').find((c) => c.querySelector('.tpl-card__name').textContent === '135片条').click()
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(f)
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  // 喂 2 张：张数校验拦在入口，store 写提示
  await feed([await mkFile('strip-a.png', '#c23a3a'), await mkFile('strip-b.png', '#3a6cc2')])
  await wait(600)
  const tooFew = {
    onEntry: !!q('.tpl-grid') && !q('.strip-page'),
    notice: qa('.entry__error').map((n) => n.textContent).join('|'),
  }
  // 喂 3 张：进入胶片条编辑页，等两个预览的首帧遮罩都撤掉
  await feed([await mkFile('strip-1.png', '#c23a3a'), await mkFile('strip-2.png', '#3a6cc2'), await mkFile('strip-3.png', '#3ac2a0')])
  await poll(() => q('.strip-page'), 10000)
  await poll(() => q('.strip-page') && !q('.loading-overlay'), 15000)
  const entered = {
    onStrip: !!q('.strip-page') && !q('.tpl-grid'),
    title: q('.strip-page .header__title')?.textContent ?? '',
    thumbs: qa('.strip-page .thumb').length,
    cells: qa('.strip-cell').length,
    selectedCells: qa('.strip-cell.is-selected').length,
    overlays: qa('.loading-overlay').length,
    buttons: qa('.strip-export-row button').map((b) => ({ text: b.textContent, disabled: b.disabled })),
    dims: qa('.strip-page .export-bar__dims').map((n) => n.textContent),
    hitSlots: qa('.strip-page .collage-slot-hit').length,
  }
  // 返回入口：页头提示张数并可「继续胶片条」
  q('.strip-page .header button').click()
  await poll(() => q('.tpl-grid'))
  const left = {
    onEntry: !!q('.tpl-grid') && !q('.strip-page'),
    note: qa('.header__note').map((n) => n.textContent).find((t) => t.includes('片条')) ?? '',
    resume: qa('.header button').map((b) => b.textContent).includes('继续片条'),
  }
  return { tooFew, entered, left }
})()`)
if (!strip.tooFew.onEntry) fail('胶片条卡片喂 2 张应留在入口页')
if (!strip.tooFew.notice.includes('至少需要选择 3 张图片')) {
  fail(`胶片条卡片喂 2 张应提示「至少需要选择 3 张图片」，实际「${strip.tooFew.notice}」`)
}
if (!strip.entered.onStrip) fail('胶片条卡片喂 3 张应进入胶片条编辑页')
if (!strip.entered.title.includes('片条：3 张')) fail(`片条页头应标 3 张，实际「${strip.entered.title}」`)
if (strip.entered.thumbs !== 3) fail(`胶片条缩略图条应有 3 张，实际 ${strip.entered.thumbs} 张`)
if (strip.entered.cells !== 3) fail(`拼接长图预览应有 3 格，实际 ${strip.entered.cells} 格`)
if (strip.entered.selectedCells !== 1) fail(`长图预览应有且只有 1 格选中高亮，实际 ${strip.entered.selectedCells} 格`)
if (strip.entered.overlays !== 0) fail(`两个预览首帧画出后不应残留加载遮罩，实际 ${strip.entered.overlays} 个`)
if (strip.entered.buttons.length !== 3) fail(`胶片条导出条应有 3 个按钮，实际 ${strip.entered.buttons.length} 个`)
if (strip.entered.buttons[0]?.text !== '导出拼接长图' || strip.entered.buttons[0].disabled) {
  fail(`「导出拼接长图」按钮应可用，实际 ${JSON.stringify(strip.entered.buttons[0])}`)
}
if (strip.entered.buttons[1]?.text !== '导出截取图' || strip.entered.buttons[1].disabled) {
  fail(`「导出截取图」按钮应可用，实际 ${JSON.stringify(strip.entered.buttons[1])}`)
}
if (strip.entered.buttons[2]?.text !== '批量导出截取图' || strip.entered.buttons[2].disabled) {
  fail(`「批量导出截取图」按钮应可用，实际 ${JSON.stringify(strip.entered.buttons[2])}`)
}
if (strip.entered.dims.length !== 2 || strip.entered.dims.some((d) => !d.includes('×'))) {
  fail(`两种导出的预计尺寸都应显示，实际 ${JSON.stringify(strip.entered.dims)}`)
}
if (strip.entered.hitSlots !== 1) {
  fail(`截取图预览应只有中间画幅响应点击（两侧露边不响应），实际命中框 ${strip.entered.hitSlots} 个`)
}
if (!strip.left.onEntry) fail('胶片条页点「返回入口」应回到入口页')
if (!strip.left.note.includes('片条：3 张图片')) fail(`入口页头应提示片条张数，实际「${strip.left.note}」`)
if (!strip.left.resume) fail('入口页头应有「继续片条」按钮')
console.log(
  `✓ 片条：喂 2 张留在入口（提示「${strip.tooFew.notice}」）；喂 3 张进入片条页（页头「${strip.entered.title}」、` +
    `长图 3 格且 1 格选中、命中框只有中间画幅、预计尺寸 ${strip.entered.dims.join(' / ')}），三个导出按钮可用；返回入口可「继续片条」`,
)

// 11c) 编辑页：齿孔样式、风格化三个开关、应用至其他图片、清空（确认 / 取消 / 确认后回空状态）
const editorUpgrade = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 8000) => {
    const t0 = performance.now()
    while (performance.now() - t0 < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  const headerBtn = (text) => qa('.header button').find((b) => b.textContent.trim() === text)
  headerBtn('继续编辑').click()
  await poll(() => q('.panel--crop'))
  const sel = q('.panel__control--template select')
  sel.value = 'film-135'
  sel.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(500)
  await poll(() => q('.preview-canvas') && q('.preview-canvas').width > 0)
  const canvas = q('.preview-canvas')
  let draws = 0
  const proto = CanvasRenderingContext2D.prototype
  const origDraw = proto.drawImage
  proto.drawImage = function (...args) {
    if (this.canvas === canvas) draws += 1
    return origDraw.apply(this, args)
  }
  const restore = () => { proto.drawImage = origDraw }
  const radios = (label) => qa('[role="radiogroup"][aria-label="' + label + '"] button[role="radio"]')
  const styleRadiosBefore = radios('齿孔样式')
  const styleInitial = styleRadiosBefore.map((r) => ({ text: r.textContent.trim(), checked: r.getAttribute('aria-checked') }))
  const edgeInput = () => q('.panel--crop input[type=checkbox][aria-label="胶片边缘仿真"]')
  const styleState = () => ({
    edgeExists: !!edgeInput(),
    edge: !!edgeInput()?.checked,
    edgeInPerf: !!q('.panel--crop .square-settings input[type=checkbox][aria-label="胶片边缘仿真"]'),
    edgeInStyle: !!q('.style-settings input[type=checkbox][aria-label="胶片边缘仿真"]'),
    perfStyle: radios('齿孔样式').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent.trim() ?? '',
    hdf: !!q('.style-settings input[type=checkbox][aria-label="HDF 高光柔化"]')?.checked,
    halation: !!q('.style-settings input[type=checkbox][aria-label="胶片光晕"]')?.checked,
    grain: !!q('.style-settings input[type=checkbox][aria-label="胶片颗粒"]')?.checked,
  })
  const film135Default = styleState()
  const setTemplate = (id) => {
    const s = q('.panel__control--template select')
    s.value = id
    s.dispatchEvent(new Event('change', { bubbles: true }))
  }
  let before = draws
  setTemplate('film-135-normal')
  await poll(() => {
    const st = styleState()
    return st.edgeExists && st.edge && !st.hdf && !st.halation && !st.grain && draws > before && !q('.preview-error')
  }, 8000)
  const borderDefault = { state: styleState(), redraw: draws - before }
  const edgeHintPresent = document.body.innerText.includes('画幅边缘轻微起伏')
  before = draws
  edgeInput().click()
  await poll(() => {
    const st = styleState()
    return st.edgeExists && !st.edge && draws > before && !q('.preview-error')
  }, 8000)
  const edgeOff = { state: styleState(), redraw: draws - before }
  before = draws
  edgeInput().click()
  await poll(() => {
    const st = styleState()
    return st.edgeExists && st.edge && draws > before && !q('.preview-error')
  }, 8000)
  const edgeOn = { state: styleState(), redraw: draws - before }
  before = draws
  setTemplate('film-135')
  await poll(() => {
    const st = styleState()
    return !st.edgeExists && !st.hdf && !st.halation && !st.grain && draws > before
  }, 8000)
  const styleAfterTemplateRoundTrip = styleState()
  const sliderSteps = {
    style: qa('.style-settings input[type=range]').map((r) => ({ label: r.getAttribute('aria-label'), step: r.step })),
    softness: q('input[aria-label="齿孔边缘柔化度百分比"]')?.step ?? '',
  }
  const styleRadios = radios('齿孔样式')
  before = draws
  styleRadios.find((r) => r.textContent.trim() === '样式2').click()
  await poll(() => draws > before || q('.preview-error'))
  const style2Redraw = draws - before
  before = draws
  styleRadios.find((r) => r.textContent.trim() === '样式1').click()
  await poll(() => draws > before || q('.preview-error'))
  const style1Redraw = draws - before

  const switches = qa('.style-settings input[type=checkbox]:not([aria-label="胶片边缘仿真"])')
  const switchInfo = switches.map((c) => ({ label: c.getAttribute('aria-label'), checked: c.checked }))
  const hdf = switches.find((c) => c.getAttribute('aria-label') === 'HDF 高光柔化')
  const halationSwitch = switches.find((c) => c.getAttribute('aria-label') === '胶片光晕')
  const grainSwitch = switches.find((c) => c.getAttribute('aria-label') === '胶片颗粒')
  // 开关关闭时滑块行不渲染（不再以禁用滑块占位）
  const sliderHiddenOff = !q('input[aria-label="HDF 高光柔化强度"]')
  const sliderRowCountOff = qa('.style-settings__row').length
  before = draws
  hdf.click()
  await poll(() => draws > before || q('.preview-error'))
  const hdfRedraw = draws - before
  const hdfSliderOn = q('input[aria-label="HDF 高光柔化强度"]')
  const sliderVisibleOn = !!hdfSliderOn && !hdfSliderOn.disabled
  before = draws
  const range = hdfSliderOn
  // 绕过 React 值跟踪：原生 setter 写值后派发 input
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(range, '70')
  range.dispatchEvent(new Event('input', { bubbles: true }))
  await poll(() => draws > before || q('.preview-error'))
  const sliderRedraw = draws - before
  const sliderReadout = q('.style-settings__value')?.textContent ?? ''
  before = draws
  grainSwitch.click()
  await poll(() => draws > before || q('.preview-error'))
  const grainRedraw = draws - before
  const grainReadouts = qa('.style-settings__value').slice(1).map((n) => n.textContent)
  const sliderStepsOn = qa('.style-settings input[type=range]').map((r) => ({
    label: r.getAttribute('aria-label'),
    step: r.step,
  }))
  // 胶片光晕开启：出现「光晕类型」两态切换、默认 CineStill 800T，可切到 PHOENIXⅡ 200 并重绘
  before = draws
  halationSwitch.click()
  await poll(() => draws > before || q('.preview-error'))
  const halationRedraw = draws - before
  const halationTypeRadios = radios('光晕类型').map((r) => ({
    text: r.textContent.trim(),
    checked: r.getAttribute('aria-checked'),
  }))
  const halationSlider = q('input[aria-label="胶片光晕强度"]')
  const halationSliderVisible = !!halationSlider && !halationSlider.disabled
  const halationReadout = qa('.style-settings__value')[1]?.textContent ?? ''
  before = draws
  radios('光晕类型').find((r) => r.textContent.trim() === 'PHOENIXⅡ 200').click()
  await poll(() => draws > before || q('.preview-error'))
  const halationTypeRedraw = draws - before
  const halationTypeAfter = radios('光晕类型').map((r) => r.getAttribute('aria-checked'))

  const otherCount = qa('.thumb').length - 1
  const apply = qa('.panel__actions button').find((b) => b.textContent.trim() === '应用至其他图片')
  apply.click()
  await wait(60)
  const applyReceipt = q('.panel__actions-note[role="status"]')?.textContent ?? ''
  const errAfterStyle = q('.preview-error')?.textContent ?? ''

  const clearBtn = qa('button').find((b) => b.textContent.trim() === '清空')
  const beforeClear = qa('.thumb').length
  clearBtn.click()
  await poll(() => q('.confirm-dialog'))
  const dialogMessage = q('.confirm-dialog__message')?.textContent ?? ''
  const dialogHasDontAsk = qa('.confirm-dialog input[type=checkbox]').length
  const focusOnCancel = document.activeElement?.textContent?.trim() === '取消'
  q('.confirm-dialog__actions .btn:not(.btn--primary)').click()
  await poll(() => !q('.confirm-dialog'))
  const afterCancel = qa('.thumb').length
  qa('button').find((b) => b.textContent.trim() === '清空').click()
  await poll(() => q('.confirm-dialog'))
  q('.confirm-dialog .btn--primary').click()
  await poll(() => q('.dropzone') && qa('.thumb').length === 0)
  const emptyAfterClear = !!q('.dropzone') && qa('.thumb').length === 0
  restore()
  headerBtn('返回入口').click()
  await poll(() => q('.tpl-grid'))
  const entryButtons = qa('.header button').map((b) => b.textContent.trim())
  return {
    hasCanvas: !!canvas,
    styleInitial,
    film135Default,
    borderDefault,
    edgeHintPresent,
    edgeOff,
    edgeOn,
    styleAfterTemplateRoundTrip,
    sliderSteps,
    style2Redraw,
    style1Redraw,
    switchInfo,
    sliderHiddenOff,
    sliderRowCountOff,
    sliderVisibleOn,
    sliderStepsOn,
    halationRedraw,
    halationTypeRadios,
    halationSliderVisible,
    halationReadout,
    halationTypeRedraw,
    halationTypeAfter,
    hdfRedraw,
    sliderRedraw,
    sliderReadout,
    grainReadouts,
    grainRedraw,
    errAfterStyle,
    applyReceipt,
    otherCount,
    dialogMessage,
    dialogHasDontAsk,
    focusOnCancel,
    beforeClear,
    afterCancel,
    emptyAfterClear,
    entryButtons,
  }
})()`)
if (!editorUpgrade.hasCanvas) fail('编辑页切换 film-135 后应存在预览画布')
if (editorUpgrade.styleInitial.length !== 2 || editorUpgrade.styleInitial[0].text !== '样式1' || editorUpgrade.styleInitial[0].checked !== 'true' || editorUpgrade.styleInitial[1].text !== '样式2') {
  fail(`编辑页应显示齿孔样式 1 / 2 且默认样式1，实际 ${JSON.stringify(editorUpgrade.styleInitial)}`)
}
if (!(editorUpgrade.style2Redraw > 0) || !(editorUpgrade.style1Redraw > 0)) {
  fail(`编辑页切换齿孔样式后应重绘预览，实际 样式2 +${editorUpgrade.style2Redraw} / 样式1 +${editorUpgrade.style1Redraw}`)
}
if (editorUpgrade.film135Default.edgeExists || editorUpgrade.film135Default.edge || editorUpgrade.film135Default.perfStyle !== '样式1' || editorUpgrade.film135Default.hdf || editorUpgrade.film135Default.halation || editorUpgrade.film135Default.grain) {
  fail(`135 全孔不应出现边缘仿真开关、应默认样式1 且无默认风格化，实际 ${JSON.stringify(editorUpgrade.film135Default)}`)
}
if (!editorUpgrade.borderDefault.state.edge || !editorUpgrade.borderDefault.state.edgeExists || editorUpgrade.borderDefault.state.perfStyle !== '样式2' || editorUpgrade.borderDefault.state.hdf || editorUpgrade.borderDefault.state.halation || editorUpgrade.borderDefault.state.grain || !(editorUpgrade.borderDefault.redraw > 0)) {
  fail(`135 黑边应默认打开「胶片边缘仿真」、默认齿孔样式2（颜色开关仍关）并因此重绘，实际 ${JSON.stringify(editorUpgrade.borderDefault)}`)
}
if (!editorUpgrade.borderDefault.state.edgeInPerf || editorUpgrade.borderDefault.state.edgeInStyle) {
  fail(`编辑页「胶片边缘仿真」应与齿孔样式同级（齿孔设置区），不在风格化面板，实际 ${JSON.stringify(editorUpgrade.borderDefault.state)}`)
}
if (editorUpgrade.edgeHintPresent) fail('「胶片边缘仿真」开关的说明文案应已取消')
if (editorUpgrade.edgeOff.state.edge || !(editorUpgrade.edgeOff.redraw > 0)) {
  fail(`关闭 135 黑边「胶片边缘仿真」后开关应关闭并重绘，实际 ${JSON.stringify(editorUpgrade.edgeOff)}`)
}
if (!editorUpgrade.edgeOn.state.edge || !(editorUpgrade.edgeOn.redraw > 0)) {
  fail(`重新打开 135 黑边「胶片边缘仿真」后应重绘，实际 ${JSON.stringify(editorUpgrade.edgeOn)}`)
}
if (editorUpgrade.styleAfterTemplateRoundTrip.edgeExists || editorUpgrade.styleAfterTemplateRoundTrip.edge || editorUpgrade.styleAfterTemplateRoundTrip.perfStyle !== '样式1' || editorUpgrade.styleAfterTemplateRoundTrip.hdf) {
  fail(`切回 135 全孔后不应出现边缘仿真开关、应回到样式1 且不保留默认风格化，实际 ${JSON.stringify(editorUpgrade.styleAfterTemplateRoundTrip)}`)
}
const stepProblems = editorUpgrade.sliderStepsOn.filter((s) => s.step !== '5')
if (editorUpgrade.sliderSteps.style.length !== 0 || editorUpgrade.sliderStepsOn.length !== 3 || stepProblems.length || editorUpgrade.sliderSteps.softness !== '5') {
  fail(`默认全关时不应渲染风格化滑块，开启后滑块 step 应全为 5，实际 ${JSON.stringify(editorUpgrade.sliderSteps)} / ${JSON.stringify(editorUpgrade.sliderStepsOn)}`)
}
if (editorUpgrade.switchInfo.length !== 3 || editorUpgrade.switchInfo.some((s) => s.checked)) {
  fail(`编辑页应有三个默认关闭的风格化开关，实际 ${JSON.stringify(editorUpgrade.switchInfo)}`)
}
if (!editorUpgrade.sliderHiddenOff || editorUpgrade.sliderRowCountOff !== 0 || !editorUpgrade.sliderVisibleOn) {
  fail(`HDF 强度滑块应关闭时不渲染、打开后可用，实际 hiddenOff=${editorUpgrade.sliderHiddenOff} rowsOff=${editorUpgrade.sliderRowCountOff} visibleOn=${editorUpgrade.sliderVisibleOn}`)
}
if (!(editorUpgrade.hdfRedraw > 0) || !(editorUpgrade.grainRedraw > 0) || !(editorUpgrade.sliderRedraw > 0)) {
  fail(`风格化开关 / 滑块应触发预览重绘，实际 HDF +${editorUpgrade.hdfRedraw} 颗粒 +${editorUpgrade.grainRedraw} 滑块 +${editorUpgrade.sliderRedraw}`)
}
if (editorUpgrade.sliderReadout !== '70%') fail(`HDF 强度读数应为 70%，实际「${editorUpgrade.sliderReadout}」`)
if (editorUpgrade.grainReadouts.join(',') !== '30,30') {
  fail(`胶片颗粒粗细 / 强度默认读数应为 30 / 30，实际 ${JSON.stringify(editorUpgrade.grainReadouts)}`)
}
if (!(editorUpgrade.halationRedraw > 0) || !(editorUpgrade.halationTypeRedraw > 0)) {
  fail(`打开胶片光晕与切换光晕类型都应重绘预览，实际 +${editorUpgrade.halationRedraw} / +${editorUpgrade.halationTypeRedraw}`)
}
if (
  JSON.stringify(editorUpgrade.halationTypeRadios) !==
  JSON.stringify([
    { text: 'CineStill 800T', checked: 'true' },
    { text: 'PHOENIXⅡ 200', checked: 'false' },
  ])
) {
  fail(`光晕类型应默认选中 CineStill 800T，实际 ${JSON.stringify(editorUpgrade.halationTypeRadios)}`)
}
if (!editorUpgrade.halationSliderVisible || editorUpgrade.halationReadout !== '55%') {
  fail(`胶片光晕强度滑块应可用且默认 55%，实际 visible=${editorUpgrade.halationSliderVisible} readout=${editorUpgrade.halationReadout}`)
}
if (JSON.stringify(editorUpgrade.halationTypeAfter) !== '["false","true"]') {
  fail(`切换到 PHOENIXⅡ 200 后应选中该项，实际 ${JSON.stringify(editorUpgrade.halationTypeAfter)}`)
}
if (editorUpgrade.errAfterStyle) fail(`风格化预览不应报错：「${editorUpgrade.errAfterStyle}」`)
if (!editorUpgrade.applyReceipt.includes('已套用到其他 ' + editorUpgrade.otherCount + ' 张图片')) {
  fail(`编辑页「应用至其他图片」应显示回执，实际「${editorUpgrade.applyReceipt}」`)
}
if (!editorUpgrade.dialogMessage.includes('清空后将移除全部 ' + editorUpgrade.beforeClear + ' 张图片') || editorUpgrade.dialogHasDontAsk !== 0 || !editorUpgrade.focusOnCancel) {
  fail(`清空确认框文案 / 无「以后不再提示」/ 焦点在取消 不符合预期：${JSON.stringify(editorUpgrade)}`)
}
if (editorUpgrade.afterCancel !== editorUpgrade.beforeClear) fail('清空确认框点取消后不应减少照片')
if (!editorUpgrade.emptyAfterClear) fail('编辑页确认清空后应回到空状态')
if (editorUpgrade.entryButtons.includes('继续编辑')) fail('编辑页清空后入口页不应再出现「继续编辑」')
console.log(
  `✓ 编辑页：齿孔样式 1/2 切换重绘预览；风格化三开关默认关，滑块只在开启时渲染，HDF 高光柔化 / 胶片光晕 / 颗粒开关与滑块重绘；` +
    `胶片光晕可选 CineStill 800T / PHOENIXⅡ 200 并重绘；应用至其他图片回执「${editorUpgrade.applyReceipt}」；清空确认框（无「以后不再提示」、焦点取消、取消不减、确认回空状态）`,
)

// 11d) 片条页：齿孔样式整条生效、竖图默认竖视图 / 切回横视图、两个预览风格化、应用至其他图片、清空
const stripUpgrade = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 12000) => {
    const t0 = performance.now()
    while (performance.now() - t0 < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  qa('.header button').find((b) => b.textContent.trim() === '继续片条').click()
  await poll(() => q('.strip-page'))
  await poll(() => q('.strip-page') && q('.strip-cell') && !q('.loading-overlay'), 15000)
  const panelTitles = qa('.strip-page .collage-side .panel__title').map((n) => n.textContent.trim())
  const styleRadios = qa('.strip-page [role="radiogroup"][aria-label="齿孔样式"] button[role="radio"]')
  const styleInitial = styleRadios.map((r) => ({ text: r.textContent.trim(), checked: r.getAttribute('aria-checked') }))
  const viewRadios = () => qa('.strip-page [role="radiogroup"][aria-label="视图"] button[role="radio"]')
  const checkedView = () => viewRadios().find((r) => r.getAttribute('aria-checked') === 'true')?.textContent.trim() ?? ''
  const count0 = qa('.strip-page .thumb').length
  const viewBefore = checkedView()

  // 加一张竖图（600×900）并选中它
  const input = q('.strip-page input[type=file]')
  const c = document.createElement('canvas')
  c.width = 600; c.height = 900
  const x = c.getContext('2d')
  x.fillStyle = '#20262e'; x.fillRect(0, 0, 600, 900)
  x.fillStyle = '#ffffff'; x.fillRect(220, 120, 160, 240)
  x.fillStyle = '#e8b04b'; x.fillRect(100, 500, 400, 160)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer()
  dt.items.add(new File([blob], 'strip-vertical.png', { type: 'image/png' }))
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await poll(() => qa('.strip-page .thumb').length === count0 + 1, 15000)
  // 可排序缩略图用 Pointer 事件点选；这里用键盘 Enter（同一 onSelect 入口）稳定选中新加的竖图
  const newThumb = qa('.strip-page .thumb')[count0]
  newThumb.focus()
  newThumb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await poll(() => checkedView() === '竖视图')
  const viewAfterAdd = checkedView()
  const hintVertical = qa('.strip-page p').some((p) => p.textContent.includes('当前为竖视图，导出截取图时会转回竖图'))
  await wait(500)

  const stage = q('.strip-page .collage-stage__canvas')
  const cell = q('.strip-cell.is-selected canvas')
  let stageDraws = 0
  let cellDraws = 0
  const proto = CanvasRenderingContext2D.prototype
  const origDraw = proto.drawImage
  proto.drawImage = function (...args) {
    if (this.canvas === stage) stageDraws += 1
    if (this.canvas === cell) cellDraws += 1
    return origDraw.apply(this, args)
  }
  const restore = () => { proto.drawImage = origDraw }
  const resetCounts = () => { stageDraws = 0; cellDraws = 0 }

  resetCounts()
  viewRadios().find((r) => r.textContent.trim() === '横视图').click()
  await poll(() => checkedView() === '横视图' && stageDraws > 0 && cellDraws > 0, 12000)
  const horizontalRedraw = stageDraws > 0 && cellDraws > 0
  const hintHorizontal = qa('.strip-page p').some((p) => p.textContent.includes('当前为竖视图，导出截取图时会转回竖图'))
  resetCounts()
  viewRadios().find((r) => r.textContent.trim() === '竖视图').click()
  await poll(() => checkedView() === '竖视图' && stageDraws > 0 && cellDraws > 0, 12000)
  const verticalRedraw = stageDraws > 0 && cellDraws > 0

  await wait(400)
  const edgeSwitch = () => q('.strip-page input[type=checkbox][aria-label="胶片边缘仿真"]')
  const edgeSimDefault = edgeSwitch()?.checked ?? false
  const edgeInHolesPanel = !!q('.strip-page .collage-side > .panel:first-child .square-settings input[type=checkbox][aria-label="胶片边缘仿真"]')
  const edgeInStyle = !!q('.strip-page .style-settings input[type=checkbox][aria-label="胶片边缘仿真"]')
  const edgeHintPresent = document.body.innerText.includes('画幅边缘轻微起伏')
  const styleSwitchesDefault = ['HDF 高光柔化', '胶片光晕', '胶片颗粒'].map(
    (label) => q('.strip-page .style-settings input[type=checkbox][aria-label="' + label + '"]')?.checked ?? false,
  )
  const loopDefault = q('.strip-page .strip-check input[type=checkbox]')?.checked ?? false
  resetCounts()
  const hdf = q('.strip-page .style-settings input[type=checkbox][aria-label="HDF 高光柔化"]')
  hdf.click()
  await poll(() => stageDraws > 0 && cellDraws > 0, 12000)
  const styleRedraw = { stage: stageDraws, cell: cellDraws }
  await poll(() => !q('.strip-page .loading-overlay'), 5000)
  const overlaysAfterStyle = qa('.strip-page .loading-overlay').length
  await wait(400)
  resetCounts()
  edgeSwitch()?.click()
  await poll(() => !edgeSwitch()?.checked && stageDraws > 0 && cellDraws > 0, 12000)
  const edgeOffRedraw = { stage: stageDraws, cell: cellDraws }
  await wait(300)
  resetCounts()
  edgeSwitch()?.click()
  await poll(() => edgeSwitch()?.checked && stageDraws > 0 && cellDraws > 0, 12000)
  const edgeOnRedraw = { stage: stageDraws, cell: cellDraws }
  await wait(400)

  resetCounts()
  const apply = qa('.strip-page .panel__actions button').find((b) => b.textContent.trim() === '应用至其他图片')
  const applyNoteBefore = q('.strip-page .panel__actions-note')?.textContent ?? ''
  apply.click()
  await wait(80)
  const applyReceipt = q('.strip-page .panel__actions-note')?.textContent ?? ''
  const applyCount = qa('.strip-page .thumb').length - 1

  await wait(300)
  resetCounts()
  styleRadios.find((r) => r.textContent.trim() === '样式2').click()
  await poll(() => stageDraws > 0 && cellDraws > 0, 12000)
  const perfRedraw = { stage: stageDraws, cell: cellDraws }
  const style2Checked = styleRadios.find((r) => r.textContent.trim() === '样式2').getAttribute('aria-checked')

  // 没有其他图片时「应用至其他图片」整行隐藏：删到只剩 1 张再检查（随后清空回空状态）
  while (qa('.strip-page .thumb').length > 1) {
    qa('.strip-page .thumb__remove')[0].click()
    await wait(250)
  }
  const loneApplyRowHidden = !q('.strip-page .panel__actions')
  const loneThumbs = qa('.strip-page .thumb').length

  const countBeforeClear = qa('.strip-page .thumb').length
  const clearBtn = qa('.strip-page button').find((b) => b.textContent.trim() === '清空')
  clearBtn.click()
  await poll(() => q('.confirm-dialog'))
  const dialogMessage = q('.confirm-dialog__message')?.textContent ?? ''
  const dialogHasDontAsk = qa('.confirm-dialog input[type=checkbox]').length
  const focusOnCancel = document.activeElement?.textContent?.trim() === '取消'
  q('.confirm-dialog__actions .btn:not(.btn--primary)').click()
  await poll(() => !q('.confirm-dialog'))
  const countAfterCancel = qa('.strip-page .thumb').length
  qa('.strip-page button').find((b) => b.textContent.trim() === '清空').click()
  await poll(() => q('.confirm-dialog'))
  q('.confirm-dialog .btn--primary').click()
  await poll(() => qa('.strip-page .thumb').length === 0 && q('.strip-page .notice'))
  const emptyText = q('.strip-page .notice')?.textContent ?? ''
  const clearDisabled = qa('.strip-page button').find((b) => b.textContent.trim() === '清空')?.disabled ?? false
  const titleAfterClear = q('.strip-page .header__title')?.textContent ?? ''
  restore()
  q('.strip-page .header button').click()
  await poll(() => q('.tpl-grid'))
  const bodyText = document.body.innerText
  const entryButtons = qa('.header button').map((b) => b.textContent.trim())
  return {
    panelTitles,
    styleInitial,
    viewBefore,
    viewAfterAdd,
    hintVertical,
    horizontalRedraw,
    hintHorizontal,
    verticalRedraw,
    styleRedraw,
    edgeSimDefault,
    edgeInHolesPanel,
    edgeInStyle,
    edgeHintPresent,
    styleSwitchesDefault,
    loopDefault,
    edgeOffRedraw,
    edgeOnRedraw,
    overlaysAfterStyle,
    applyNoteBefore,
    applyReceipt,
    applyCount,
    perfRedraw,
    style2Checked,
    loneApplyRowHidden,
    loneThumbs,
    dialogMessage,
    dialogHasDontAsk,
    focusOnCancel,
    count0,
    countBeforeClear,
    countAfterCancel,
    emptyText,
    clearDisabled,
    titleAfterClear,
    entryButtons,
    hasOrigName: bodyText.includes('胶片条'),
  }
})()`)
const titles = stripUpgrade.panelTitles
if (titles.length !== 4 || titles[0] !== '齿孔' || !titles[1].startsWith('当前图片 · 第 ') || titles[2] !== '截取图设置' || titles[3] !== '导出') {
  fail(`片条页右栏应依次为 齿孔 / 当前图片 / 截取图设置 / 导出，实际 ${JSON.stringify(titles)}`)
}
if (stripUpgrade.styleInitial.length !== 2 || stripUpgrade.styleInitial[0].text !== '样式1' || stripUpgrade.styleInitial[0].checked !== 'true') {
  fail(`片条页应有整条齿孔样式 1/2，默认样式1，实际 ${JSON.stringify(stripUpgrade.styleInitial)}`)
}
if (stripUpgrade.viewBefore !== '横视图' || stripUpgrade.viewAfterAdd !== '竖视图' || !stripUpgrade.hintVertical) {
  fail(`片条页：横图应默认横视图；新加竖图应默认竖视图并提示会转回竖图，实际 ${JSON.stringify(stripUpgrade)}`)
}
if (!stripUpgrade.horizontalRedraw || !stripUpgrade.verticalRedraw || stripUpgrade.hintHorizontal) {
  fail(`片条页切换横/竖视图应重绘两个预览，且仅竖视图显示转回提示，实际 ${JSON.stringify(stripUpgrade)}`)
}
if (!(stripUpgrade.styleRedraw.stage > 0) || !(stripUpgrade.styleRedraw.cell > 0) || stripUpgrade.overlaysAfterStyle !== 0) {
  fail(`片条页打开风格化应重绘两个预览且不残留加载遮罩，实际 ${JSON.stringify(stripUpgrade.styleRedraw)} / ${stripUpgrade.overlaysAfterStyle}`)
}
if (!stripUpgrade.edgeSimDefault || stripUpgrade.styleSwitchesDefault.some(Boolean)) {
  fail(`135片条应默认打开「胶片边缘仿真」，HDF 高光柔化 / 胶片光晕 / 颗粒颜色开关默认关，实际 ${JSON.stringify(stripUpgrade.styleSwitchesDefault)}`)
}
if (!stripUpgrade.loopDefault) fail('135片条「首尾相连」应默认勾选')
if (!stripUpgrade.edgeInHolesPanel || stripUpgrade.edgeInStyle) {
  fail(`片条页「胶片边缘仿真」应放在「齿孔」面板与齿孔样式同级，不在风格化面板，实际 inHoles=${stripUpgrade.edgeInHolesPanel} inStyle=${stripUpgrade.edgeInStyle}`)
}
if (stripUpgrade.edgeHintPresent) fail('片条页「胶片边缘仿真」开关的说明文案应已取消')
if (!(stripUpgrade.edgeOffRedraw.stage > 0) || !(stripUpgrade.edgeOffRedraw.cell > 0)) {
  fail(`关闭「胶片边缘仿真」应让两个预览重绘，实际 ${JSON.stringify(stripUpgrade.edgeOffRedraw)}`)
}
if (!(stripUpgrade.edgeOnRedraw.stage > 0) || !(stripUpgrade.edgeOnRedraw.cell > 0)) {
  fail(`重新打开「胶片边缘仿真」应让两个预览重绘，实际 ${JSON.stringify(stripUpgrade.edgeOnRedraw)}`)
}
if (stripUpgrade.applyNoteBefore !== '只同步风格化设置' || stripUpgrade.applyReceipt !== '已套用到其他 ' + stripUpgrade.applyCount + ' 张图片') {
  fail(`片条页「应用至其他图片」应只同步风格化并出回执，实际「${stripUpgrade.applyNoteBefore}」→「${stripUpgrade.applyReceipt}」`)
}
if (!(stripUpgrade.perfRedraw.stage > 0) || !(stripUpgrade.perfRedraw.cell > 0) || stripUpgrade.style2Checked !== 'true') {
  fail(`片条页切换整条齿孔样式后两个预览应重绘，实际 ${JSON.stringify(stripUpgrade.perfRedraw)} / ${stripUpgrade.style2Checked}`)
}
if (stripUpgrade.loneThumbs !== 1 || !stripUpgrade.loneApplyRowHidden) {
  fail(`片条页只剩一张图时应隐藏「应用至其他图片」，实际 thumbs=${stripUpgrade.loneThumbs} hidden=${stripUpgrade.loneApplyRowHidden}`)
}
if (!stripUpgrade.dialogMessage.includes('清空后将移除全部 ' + stripUpgrade.countBeforeClear + ' 张图片') || stripUpgrade.dialogHasDontAsk !== 0 || !stripUpgrade.focusOnCancel) {
  fail(`片条页清空确认框不符：${JSON.stringify(stripUpgrade)}`)
}
if (stripUpgrade.countAfterCancel !== stripUpgrade.countBeforeClear) fail('片条页清空确认框点取消不应减少照片')
if (!stripUpgrade.emptyText.includes('片条里没有图片了') || !stripUpgrade.clearDisabled || !stripUpgrade.titleAfterClear.includes('片条：0 张')) {
  fail(`片条页确认清空后应回空状态并禁用清空，实际「${stripUpgrade.emptyText}」/${stripUpgrade.clearDisabled}/${stripUpgrade.titleAfterClear}`)
}
if (stripUpgrade.entryButtons.includes('继续片条') || stripUpgrade.hasOrigName) {
  fail(`片条清空后入口不应再出现「继续片条」，入口不应残留旧名「胶片条」：${JSON.stringify(stripUpgrade.entryButtons)}`)
}
console.log(
  `✓ 片条页：右栏 ${titles.join(' / ')}；齿孔样式 1/2；新加 600×900 竖图默认竖视图，横/竖切换两个预览重绘；` +
    `风格化后两个预览首帧遮罩正常、开关重绘；应用回执「${stripUpgrade.applyReceipt}」；清空确认后回空状态`,
)

// 11e) 宫格拼图 / 长拼图：照片列表的「清空」确认、取消与空状态
const collageClear = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 15000) => {
    const t0 = performance.now()
    while (performance.now() - t0 < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  const mkFiles = async (names, w, h) => {
    const files = []
    for (let i = 0; i < names.length; i++) {
      const c = document.createElement('canvas')
      c.width = w; c.height = h
      const x = c.getContext('2d')
      x.fillStyle = ['#c23a3a', '#3a6cc2', '#3ac2a0', '#e8b04b'][i % 4]
      x.fillRect(0, 0, w, h)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      files.push(new File([blob], names[i], { type: 'image/png' }))
    }
    return files
  }
  const tabCollage = qa('.mode-tabs__btn').find((b) => b.textContent.includes('拼图'))
  tabCollage.click()
  await poll(() => q('.collage-hub'))
  // 宫格拼图：从入口卡片导入 4 张
  const hubInputEl = qa('input[type=file]').find((i) => !i.closest('.collage-workspace'))
  hubInputEl.click = () => {}
  qa('.collage-hub-card')[0].click()
  const files4 = await mkFiles(['g1.png', 'g2.png', 'g3.png', 'g4.png'], 640, 480)
  const dt4 = new DataTransfer()
  for (const f of files4) dt4.items.add(f)
  hubInputEl.files = dt4.files
  hubInputEl.dispatchEvent(new Event('change', { bubbles: true }))
  await poll(() => q('.collage-workspace'), 15000)
  await poll(() => !q('.loading-overlay'), 15000)
  const gridThumbs = qa('.collage-workspace .thumb').length
  const gridClear = qa('.collage-workspace button').find((b) => b.textContent.trim() === '清空')
  const gridClearDisabled = gridClear?.disabled ?? true
  gridClear.click()
  await poll(() => q('.confirm-dialog'))
  const gridDialogMessage = q('.confirm-dialog__message')?.textContent ?? ''
  const gridDialogHasDontAsk = qa('.confirm-dialog input[type=checkbox]').length
  const gridFocusCancel = document.activeElement?.textContent?.trim() === '取消'
  q('.confirm-dialog__actions .btn:not(.btn--primary)').click()
  await poll(() => !q('.confirm-dialog'))
  const gridAfterCancel = qa('.collage-workspace .thumb').length
  qa('.collage-workspace button').find((b) => b.textContent.trim() === '清空').click()
  await poll(() => q('.confirm-dialog'))
  q('.confirm-dialog .btn--primary').click()
  await poll(() => q('.collage-workspace .dropzone') && qa('.collage-workspace .thumb').length === 0)
  const gridEmpty = q('.collage-workspace .dropzone')?.textContent.includes('点击选择多张照片开始宫格拼图') ?? false

  // 返回拼图入口，再进长拼图
  qa('.mode-tabs__btn').find((b) => b.textContent.includes('拼图')).click()
  await poll(() => q('.collage-hub'))
  const stitchInput = qa('input[type=file]').find((i) => !i.closest('.collage-workspace'))
  stitchInput.click = () => {}
  qa('.collage-hub-card')[1].click()
  const files3 = await mkFiles(['s1.png', 's2.png', 's3.png'], 800, 600)
  const dt3 = new DataTransfer()
  for (const f of files3) dt3.items.add(f)
  stitchInput.files = dt3.files
  stitchInput.dispatchEvent(new Event('change', { bubbles: true }))
  await poll(() => q('.stitch-preset-grid'), 15000)
  await poll(() => !q('.loading-overlay'), 15000)
  const stitchThumbs = qa('.collage-workspace .thumb').length
  const stitchClear = qa('.collage-workspace button').find((b) => b.textContent.trim() === '清空')
  const stitchClearDisabled = stitchClear?.disabled ?? true
  stitchClear.click()
  await poll(() => q('.confirm-dialog'))
  const stitchDialogMessage = q('.confirm-dialog__message')?.textContent ?? ''
  q('.confirm-dialog__actions .btn:not(.btn--primary)').click()
  await poll(() => !q('.confirm-dialog'))
  const stitchAfterCancel = qa('.collage-workspace .thumb').length
  qa('.collage-workspace button').find((b) => b.textContent.trim() === '清空').click()
  await poll(() => q('.confirm-dialog'))
  q('.confirm-dialog .btn--primary').click()
  await poll(() => q('.collage-workspace .dropzone') && qa('.collage-workspace .thumb').length === 0)
  const stitchEmpty = q('.collage-workspace .dropzone')?.textContent.includes('点击选择 3 张（或多张）横屏照片拼成竖屏图') ?? false
  // 回入口
  qa('.mode-tabs__btn').find((b) => b.textContent.includes('胶片边框与海报')).click()
  await poll(() => q('.tpl-grid'))
  return {
    gridThumbs,
    gridClearDisabled,
    gridDialogMessage,
    gridDialogHasDontAsk,
    gridFocusCancel,
    gridAfterCancel,
    gridEmpty,
    stitchThumbs,
    stitchClearDisabled,
    stitchDialogMessage,
    stitchAfterCancel,
    stitchEmpty,
  }
})()`)
if (collageClear.gridThumbs !== 4 || collageClear.gridClearDisabled || collageClear.gridAfterCancel !== 4 || !collageClear.gridEmpty) {
  fail(`宫格拼图清空流程不符：${JSON.stringify(collageClear)}`)
}
if (!collageClear.gridDialogMessage.includes('清空后将移除全部 4 张图片') || collageClear.gridDialogHasDontAsk !== 0 || !collageClear.gridFocusCancel) {
  fail(`宫格拼图清空确认框不符：${JSON.stringify(collageClear)}`)
}
if (collageClear.stitchThumbs !== 3 || collageClear.stitchClearDisabled || collageClear.stitchAfterCancel !== 3 || !collageClear.stitchEmpty) {
  fail(`长拼图清空流程不符：${JSON.stringify(collageClear)}`)
}
if (!collageClear.stitchDialogMessage.includes('清空后将移除全部 3 张图片')) {
  fail(`长拼图清空确认框文案不符：${JSON.stringify(collageClear)}`)
}
console.log('✓ 宫格拼图 / 长拼图：清空按钮在列表标题行，确认框取消不减、确认后归零并回各自空状态')

// 12) 移动端：入口文案不再提拖拽（触屏没有拖放场景），导出栏隐藏「批量方式」下拉框、固定逐张
await send('Page.enable')
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
await send('Emulation.setEmulatedMedia', {
  media: 'screen',
  features: [
    { name: 'hover', value: 'none' },
    { name: 'pointer', value: 'coarse' },
  ],
})
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
await send('Page.reload')
const mobileUi = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const t0 = performance.now()
  while (performance.now() - t0 < 15000 && !document.querySelector('.tpl-card')) await wait(100)
  const lead = document.querySelector('.entry__lead')?.textContent ?? ''
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches
  const input = document.querySelector('.tpl-grid input[type=file]')
  input.click = () => {}
  [...document.querySelectorAll('.tpl-card')]
    .find((c) => c.querySelector('.tpl-card__name')?.textContent === '135 全孔')
    .click()
  const c = document.createElement('canvas')
  c.width = 800; c.height = 600
  const cx = c.getContext('2d')
  cx.fillStyle = '#00ff00'; cx.fillRect(0, 0, 800, 600)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer()
  dt.items.add(new File([blob], 'mobile.png', { type: 'image/png' }))
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await wait(1500)
  return {
    touch,
    lead,
    hasEditor: !!document.querySelector('.editor'),
    batchSelect: !!document.querySelector('select[aria-label="批量导出方式"]'),
    hints: [...document.querySelectorAll('.export-bar__dims')].map((n) => n.textContent),
  }
})()`)
if (!mobileUi.touch) fail('触屏模拟未生效（matchMedia 仍为桌面），无法验证移动端文案')
if (mobileUi.lead.includes('拖')) fail(`移动端入口文案不应再提拖拽：「${mobileUi.lead}」`)
if (!mobileUi.lead.includes('点击卡片并选择照片后开始')) fail(`移动端入口文案应引导点击卡片选图：「${mobileUi.lead}」`)
if (!mobileUi.hasEditor) fail('移动端选图后未进入编辑页')
if (mobileUi.batchSelect) fail('移动端不应出现「批量导出方式」下拉框')
const batchHint = mobileUi.hints.find((t) => t.startsWith('批量：逐张'))
if (!batchHint) fail(`移动端应固定逐张导出，实际 ${JSON.stringify(mobileUi.hints)}`)
console.log(`✓ 移动端：入口文案「${mobileUi.lead}」，导出栏隐藏批量方式下拉框（${batchHint}）`)

// 13) 单次选图最多 10 张：普通边框入口与片条入口一次给 12 个文件都只入库前 10 张
await send('Page.reload')
const limit10 = await evalJS(`(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const poll = async (fn, timeout = 20000) => {
    const t0 = performance.now()
    while (performance.now() - t0 < timeout) {
      const v = fn()
      if (v) return v
      await wait(50)
    }
    return null
  }
  const q = (s) => document.querySelector(s)
  const qa = (s) => [...document.querySelectorAll(s)]
  await poll(() => q('.tpl-card'))
  const c = document.createElement('canvas')
  c.width = 40; c.height = 30
  c.getContext('2d').fillRect(0, 0, 40, 30)
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
  const files = Array.from({ length: 12 }, (_, i) => new File([blob], 'limit-' + i + '.png', { type: 'image/png' }))
  // 普通边框：入口卡片一次选 12 张
  let input = q('.tpl-grid input[type=file]')
  input.click = () => {}
  qa('.tpl-card').find((card) => card.querySelector('.tpl-card__name')?.textContent === '135 全孔').click()
  let dt = new DataTransfer()
  for (const f of files) dt.items.add(f)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await poll(() => q('.editor') && qa('.thumb').length > 0, 20000)
  await wait(500)
  const editorThumbs = qa('.thumb').length
  qa('.header button').find((b) => b.textContent.trim() === '返回入口').click()
  await poll(() => q('.tpl-grid'))
  const entryFoot = q('.entry__foot')?.textContent ?? ''
  // 片条：再选 12 张
  input = q('.tpl-grid input[type=file]')
  input.click = () => {}
  qa('.tpl-card').find((card) => card.querySelector('.tpl-card__name')?.textContent === '135片条').click()
  dt = new DataTransfer()
  for (const f of files) dt.items.add(f)
  input.files = dt.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await poll(() => q('.strip-page') && qa('.strip-page .thumb').length > 0, 20000)
  await wait(500)
  const stripThumbs = qa('.strip-page .thumb').length
  return {
    editorThumbs,
    stripThumbs,
    foot: entryFoot,
  }
})()`)
if (limit10.editorThumbs !== 10) fail(`普通边框入口单次选 12 张应只入库前 10 张，实际 ${limit10.editorThumbs} 张`)
if (limit10.stripThumbs !== 10) fail(`135片条入口单次选 12 张应只入库前 10 张，实际 ${limit10.stripThumbs} 张`)
if (!limit10.foot.includes('单次最多 10 张')) fail(`入口应提示单次选图上限，实际「${limit10.foot}」`)
console.log(`✓ 单次选图上限：普通边框 12 张 → ${limit10.editorThumbs} 张；135片条 12 张 → ${limit10.stripThumbs} 张；入口提示「${limit10.foot}」`)

console.log('冒烟验证全部通过')
ws.close()
cleanup()
process.exit(0)
