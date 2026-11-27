/**
 * 参考图像素测量：以 example/ex2.jpg（黑边样式权威参考）校准黑带厚度。
 * 复用 smoke/visual-check 的无头 Edge + CDP canvas 采样模式：
 * 加载 ex2 进 canvas，沿孔列扫白孔底缘 y1、多列投票+持续行+梯度交叉校验成像顶缘 y2 / 底缘 y3、片底 y4，
 * 以片高 = 35mm 换算报告 band = y2、gap = y2 - y1（mm）。
 * ex2 为裁切扫描（齿孔上下被裁、可见片高可能不足 35mm），另按 KS-1866 间距 4.75mm 反推像素/mm 交叉报告。
 * 用法：node scripts/measure-ref.mjs [devServerBase] [debugPort]（默认 http://localhost:5175/、自动分配端口）
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:5175/'
// 端口 0 = 自动分配，彻底避开残留浏览器实例；显式传端口时沿用传入值
const REQUESTED_PORT = process.argv[3] ? Number(process.argv[3]) : 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 独立用户目录：避免复用上一轮残留的浏览器实例与页面状态
const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-measref-'))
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
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result.exceptionDetails) fail(`页面执行异常: ${JSON.stringify(r.result.exceptionDetails)}`)
  return r.result.result.value
}

// 测量主体：canvas 采样 ex2，全部坐标为原图像素
const m = await evalJS(`(async () => {
  const img = new Image()
  img.src = '/example/ex2.jpg'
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
  const nonBlack = (p) => Math.max(p[0], p[1], p[2]) > 24

  // 顶排白孔列区间：取首个含 >=4 个白孔游程的行（孔顶缘齐平画布上边界）
  let holeRow = -1
  let runs = []
  for (let y = 0; y < 24 && holeRow < 0; y++) {
    const rs = []
    let start = -1
    for (let x = 0; x < W; x++) {
      const w = isWhite(px(x, y))
      if (w && start < 0) start = x
      if (!w && start >= 0) { rs.push([start, x - 1]); start = -1 }
    }
    if (start >= 0) rs.push([start, W - 1])
    if (rs.length >= 4) { holeRow = y; runs = rs }
  }
  if (holeRow < 0) throw new Error('ex2 顶排未找到白孔游程')

  // y1：各孔列白孔底缘（弧底最深点取 max，即孔→成像最近距离）
  const bottoms = []
  for (const [a, b] of runs) {
    for (let x = a + 2; x <= b - 2; x += 3) {
      let y = holeRow
      while (y + 1 < H && isWhite(px(x, y + 1))) y++
      bottoms.push(y)
    }
  }
  const y1 = Math.max(...bottoms)
  const y1Median = bottoms.sort((p, q) => p - q)[Math.floor(bottoms.length / 2)]

  // 多列投票：采样列上非黑像素占比；持续行排除孔行/噪点，梯度交叉校验防照片暗区误判
  const cols = []
  for (let i = 0; i < 240; i++) cols.push(Math.round(W * (0.05 + (0.9 * i) / 239)))
  const vote = new Array(H)
  const rowMean = new Array(H)
  for (let y = 0; y < H; y++) {
    let n = 0
    let sum = 0
    for (const x of cols) {
      const p = px(x, y)
      if (nonBlack(p)) n++
      sum += (p[0] + p[1] + p[2]) / 3
    }
    vote[y] = n / cols.length
    rowMean[y] = sum / cols.length
  }
  const sustain = Math.max(8, Math.round((0.8 * H) / 35))
  const sustainedFrom = (y) => {
    for (let k = 0; k < sustain; k++) if (vote[y + k] < 0.9) return false
    return true
  }
  let y2 = -1
  for (let y = y1 + 1; y < H - sustain; y++) if (vote[y] >= 0.9 && sustainedFrom(y)) { y2 = y; break }
  let y3 = -1
  for (let y = H - 1 - sustain; y > y2; y--) {
    let ok = true
    for (let k = 0; k < sustain; k++) if (vote[y - k] < 0.9) { ok = false; break }
    if (ok) { y3 = y; break }
  }
  if (y2 < 0 || y3 < 0) throw new Error('成像边界投票失败')
  // 梯度交叉校验：y2 附近 ±1mm 内行均值最大正跳变应落在投票边界 ±0.2mm
  // （扫描软边/JPEG 振铃会让低阈值投票提前几像素触边，0.2mm 容差容纳该偏移）
  const win = Math.round(H / 35)
  let gradY = y2
  let gradMax = -Infinity
  for (let y = Math.max(1, y2 - win); y <= Math.min(H - 2, y2 + Math.round(win * 0.3)); y++) {
    const g = rowMean[y + 1] - rowMean[y]
    if (g > gradMax) { gradMax = g; gradY = y + 1 }
  }

  // y4：片底 = 末行；校验底排白孔存在（外裁样式上下对称）
  const y4 = H - 1
  let bottomHoles = 0
  let start = -1
  for (let x = 0; x < W; x++) {
    const w = isWhite(px(x, H - 3))
    if (w && start < 0) start = x
    if (!w && start >= 0) { bottomHoles++; start = -1 }
  }
  if (start >= 0) bottomHoles++

  // 侧黑边：成像中行首/末非黑列
  const midY = Math.round((y2 + y3) / 2)
  let x0 = -1
  let x1 = -1
  for (let x = 0; x < W; x++) if (nonBlack(px(x, midY))) { x0 = x; break }
  for (let x = W - 1; x >= 0; x--) if (nonBlack(px(x, midY))) { x1 = x; break }

  // 顶排孔中心间距（KS-1866 pitch 交叉校准）
  const centers = runs.map(([a, b]) => (a + b) / 2)
  const pitches = centers.slice(1).map((c, i) => c - centers[i])
  const pitchPx = pitches.reduce((s, v) => s + v, 0) / pitches.length

  return { W, H, holeRow, holeCount: runs.length, y1, y1Median, y2, y3, y4, gradY, bottomHoles, x0, x1, pitchPx }
})()`)

const mm35 = 35 / m.H // 任务约定：片高 = 35mm 换算
const mmPitch = 4.75 / m.pitchPx // 交叉校准：KS-1866 间距 4.75mm 反推
const f = (v) => v.toFixed(2)
console.log(`ex2.jpg 原图 ${m.W}x${m.H}，顶排白孔 ${m.holeCount} 个（孔顶缘行 y=${m.holeRow}），底排白孔 ${m.bottomHoles} 个`)
console.log(`扫描结果（px）：孔底缘 y1=${m.y1}（中位 ${m.y1Median}）、成像顶缘 y2=${m.y2}、成像底缘 y3=${m.y3}、片底 y4=${m.y4}`)
console.log(`梯度交叉校验：行均值最大正跳变 y=${m.gradY}（与投票边界差 ${m.gradY - m.y2}px，扫描软边偏移）`)
console.log(`\n== 片高=35mm 换算（px/mm=${f(1 / mm35)}）`)
console.log(`band = y2 = ${f(m.y2 * mm35)}mm（梯度边界 ${f(m.gradY * mm35)}mm）；gap = y2-y1 = ${f((m.y2 - m.y1) * mm35)}mm（梯度边界 ${f((m.gradY - m.y1) * mm35)}mm）`)
console.log(`成像高 = ${f((m.y3 - m.y2 + 1) * mm35)}mm；外裁孔露出 = ${f((m.y1 + 1) * mm35)}mm；侧黑边 = ${f(m.x0 * mm35)} / ${f((m.W - 1 - m.x1) * mm35)}mm`)
console.log(`\n== KS-1866 pitch=4.75mm 交叉校准（实测 pitch=${f(m.pitchPx)}px → px/mm=${f(1 / mmPitch)}，可见片高=${f(m.H * mmPitch)}mm）`)
console.log(`band = ${f(m.y2 * mmPitch)}mm；gap = ${f((m.y2 - m.y1) * mmPitch)}mm；成像高 = ${f((m.y3 - m.y2 + 1) * mmPitch)}mm；外裁孔露出 = ${f((m.y1 + 1) * mmPitch)}mm`)

const bad = []
if (m.holeCount < 6) bad.push(`顶排孔数 ${m.holeCount} 过少`)
if (m.bottomHoles < 6) bad.push(`底排孔数 ${m.bottomHoles} 过少`)
if (!(m.y1 < m.y2 && m.y2 < m.y3 && m.y3 < m.y4)) bad.push('边界顺序异常')
if (Math.abs(m.gradY - m.y2) > Math.round((0.2 * m.H) / 35)) bad.push(`梯度与投票边界偏差 ${m.gradY - m.y2}px 过大`)
const imgMm = (m.y3 - m.y2 + 1) * mmPitch
if (imgMm < 20 || imgMm > 28) bad.push(`pitch 校准成像高 ${f(imgMm)}mm 不在 135 标准 24mm 量级`)
if (bad.length) fail(`测量自检失败：${bad.join('；')}`)
console.log('\n✓ ex2 参考测量完成（自检通过）')
ws.close()
cleanup()
process.exit(0)
