/**
 * 参考图像素测量：以 example/ex4.jpg（方形白框样式权威参考）校准默认滑块值。
 * 复用 measure-ref 的无头 Edge + CDP canvas 采样模式：
 * 沿中行/中列及 25%/75% 偏移线扫「白底 → 黑线 → 成像」游程，
 * 报告窄白边（长边两端）、宽白边（长边所在侧）、黑线厚度占画布边长比例与成像比例。
 * ex4 为 1970×1920 近方形扫描（非精确 1:1），自检按 ≤3% 边长偏差容差判定近方形。
 * 用法：node scripts/measure-ex4.mjs [devServerBase] [debugPort]（默认 http://127.0.0.1:5199/、端口 0 自动分配）
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://127.0.0.1:5199/'
const REQUESTED_PORT = process.argv[3] ? Number(process.argv[3]) : 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-measex4-'))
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
  '--headless=new',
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
// 等待导航落到 dev server：初始空白页上相对 URL 会解析失败导致 decode 报错
for (let i = 0; i < 40; i++) {
  const href = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })
  if (String(href.result.result.value).startsWith(BASE)) break
  await sleep(250)
}
const evalJS = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result.exceptionDetails) fail(`页面执行异常: ${JSON.stringify(r.result.exceptionDetails)}`)
  return r.result.result.value
}

// 测量主体：canvas 采样 ex4，全部坐标为原图像素
const m = await evalJS(`(async () => {
  const img = new Image()
  img.src = '/example/ex4.jpg'
  await img.decode()
  const W = img.naturalWidth
  const H = img.naturalHeight
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, W, H).data
  const px = (x, y) => {
    const i = (y * W + x) * 4
    return [data[i], data[i + 1], data[i + 2]]
  }
  const isWhite = (p) => Math.min(p[0], p[1], p[2]) > 200
  const isDark = (p) => Math.max(p[0], p[1], p[2]) < 80

  // 沿一条水平线从左扫：白边结束 x0、黑线游程 [x0, x1]、成像起点 x1+1
  const scanRow = (y) => {
    let x0 = -1
    for (let x = 0; x < W; x++) if (!isWhite(px(x, y))) { x0 = x; break }
    if (x0 < 0) return null
    let x1 = x0
    while (x1 + 1 < W && isDark(px(x1 + 1, y))) x1++
    // 从右扫：白边起点 x3、黑线游程 [x2, x3]
    let x3 = -1
    for (let x = W - 1; x >= 0; x--) if (!isWhite(px(x, y))) { x3 = x; break }
    let x2 = x3
    while (x2 - 1 >= 0 && isDark(px(x2 - 1, y))) x2--
    return { y, leftWhite: x0, leftLine: x1 - x0 + 1, rightWhite: W - 1 - x3, rightLine: x3 - x2 + 1, photoW: x2 - x1 - 1 }
  }
  // 沿一条竖直线从上扫：白边结束 y0、黑线游程 [y0, y1]、成像起点 y1+1
  const scanCol = (x) => {
    let y0 = -1
    for (let y = 0; y < H; y++) if (!isWhite(px(x, y))) { y0 = y; break }
    if (y0 < 0) return null
    let y1 = y0
    while (y1 + 1 < H && isDark(px(x, y1 + 1))) y1++
    let y3 = -1
    for (let y = H - 1; y >= 0; y--) if (!isWhite(px(x, y))) { y3 = y; break }
    let y2 = y3
    while (y2 - 1 >= 0 && isDark(px(x, y2 - 1))) y2--
    return { x, topWhite: y0, topLine: y1 - y0 + 1, bottomWhite: H - 1 - y3, bottomLine: y3 - y2 + 1, photoH: y2 - y1 - 1 }
  }
  const rows = [0.25, 0.5, 0.75].map((f) => scanRow(Math.round(H * f)))
  const cols = [0.25, 0.5, 0.75].map((f) => scanCol(Math.round(W * f)))
  return { W, H, rows, cols }
})()`)

const f = (v) => v.toFixed(3)
const pct = (v, base) => f((v / base) * 100)
const nearSquare = Math.abs(m.W - m.H) / Math.max(m.W, m.H) <= 0.03
console.log(`ex4.jpg 原图 ${m.W}x${m.H}（近方形校验：${nearSquare ? '是' : '否'}，容差 3%）`)
for (const r of m.rows) {
  if (!r) { fail(`行 y=${r?.y} 未找到非白边界`); continue }
  console.log(`行 y=${r.y}：左白边 ${r.leftWhite}px(${pct(r.leftWhite, m.W)}%) 左黑线 ${r.leftLine}px(${pct(r.leftLine, m.W)}%) | 右白边 ${r.rightWhite}px(${pct(r.rightWhite, m.W)}%) 右黑线 ${r.rightLine}px(${pct(r.rightLine, m.W)}%) | 成像宽 ${r.photoW}px`)
}
for (const c of m.cols) {
  if (!c) { fail(`列 x=${c?.x} 未找到非白边界`); continue }
  console.log(`列 x=${c.x}：上白边 ${c.topWhite}px(${pct(c.topWhite, m.H)}%) 上黑线 ${c.topLine}px(${pct(c.topLine, m.H)}%) | 下白边 ${c.bottomWhite}px(${pct(c.bottomWhite, m.H)}%) 下黑线 ${c.bottomLine}px(${pct(c.bottomLine, m.H)}%) | 成像高 ${c.photoH}px`)
}
const midRow = m.rows[1]
const midCol = m.cols[1]
if (!midRow || !midCol) fail('中行/中列测量缺失')
const aspect = midRow.photoW / midCol.photoH
console.log(`\n成像比例 ≈ ${f(aspect)}（${midRow.photoW}x${midCol.photoH}）`)
console.log(`窄白边（长边两端）≈ ${pct(midRow.leftWhite, m.W)}%；宽白边（长边所在侧）≈ ${pct(midCol.topWhite, m.H)}%；黑线 ≈ ${pct(midCol.topLine, m.H)}%`)

const bad = []
if (!nearSquare) bad.push('画布非近方形（边长偏差 >3%）')
if (Math.abs(midRow.leftWhite - midRow.rightWhite) > 2) bad.push('左右白边不对称')
if (Math.abs(midCol.topWhite - midCol.bottomWhite) > 2) bad.push('上下白边不对称')
if (midRow.leftLine < 1 || midCol.topLine < 1) bad.push('未检出黑线')
if (Math.abs(midRow.leftLine - midCol.topLine) > 2) bad.push('横竖黑线厚度不一致')
if (bad.length) fail(`测量自检失败：${bad.join('；')}`)
console.log('\n✓ ex4 参考测量完成（自检通过）')
ws.close()
cleanup()
process.exit(0)
