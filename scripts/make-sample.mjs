/**
 * 入口画廊示例图生成：把参考成品图缩到网页用尺寸（长边 1440、JPEG 质量 82）。
 * 复用 measure-ex4 的无头 Edge + CDP 模式：页面内 canvas 缩放 + toBlob，base64 回 Node 写文件。
 * 只经 dev server 读取输入图，不改动 example/ 原图；示例为静态成品直出，不过渲染管线。
 * 用法：node scripts/make-sample.mjs <输入相对路径> <输出路径> [devServerBase]
 * 示例：node scripts/make-sample.mjs example/ex4.jpg src/assets/samples/sample5_square-line.jpg
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const INPUT = process.argv[2]
const OUTPUT = process.argv[3]
const BASE = process.argv[4] ?? 'http://127.0.0.1:5199/'
if (!INPUT || !OUTPUT) {
  console.error('用法：node scripts/make-sample.mjs <输入相对路径> <输出路径> [devServerBase]')
  process.exit(1)
}
const REQUESTED_PORT = 0
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const userDataDir = mkdtempSync(join(tmpdir(), 'filmhub-sample-'))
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

// 页面内缩放编码：长边 1440（小图不放大），JPEG 质量 0.82，base64 回传
const url = '/' + INPUT.replace(/\\/g, '/')
const result = await evalJS(`(async () => {
  const img = new Image()
  img.src = ${JSON.stringify(url)}
  await img.decode()
  const W = img.naturalWidth
  const H = img.naturalHeight
  const scale = Math.min(1, 1440 / Math.max(W, H))
  const w = Math.round(W * scale)
  const h = Math.round(H * scale)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, w, h)
  const blob = await new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('JPEG 编码失败'))), 'image/jpeg', 0.82))
  const dataUrl = await new Promise((res, rej) => {
    const fr = new FileReader()
    fr.onload = () => res(fr.result)
    fr.onerror = () => rej(new Error('base64 读取失败'))
    fr.readAsDataURL(blob)
  })
  return { w, h, size: blob.size, base64: String(dataUrl).split(',')[1] }
})()`)

if (!result || !result.base64) fail('示例图生成失败')
mkdirSync(dirname(OUTPUT), { recursive: true })
writeFileSync(OUTPUT, Buffer.from(result.base64, 'base64'))
console.log(`✓ 示例图已生成：${OUTPUT}（${result.w}x${result.h}，${(result.size / 1024).toFixed(0)}KB，长边 1440 / JPEG 质量 82）`)
ws.close()
cleanup()
process.exit(0)