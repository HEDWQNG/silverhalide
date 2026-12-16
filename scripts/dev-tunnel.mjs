/**
 * 手机远程预览：Vite 开发服务 (127.0.0.1:5177) + Cloudflare Quick Tunnel。
 *
 * 用法：npm run phone:dev
 * cloudflared 查找顺序：CLOUDFLARED_BIN 环境变量 → .tmp-tools/cloudflared.exe → PATH。
 * 可以设置 CLOUDFLARE_TUNNEL_PROTOCOL=quic 覆盖默认的 http2（UDP 可用时更高效）。
 * 关闭本终端（Ctrl+C）后 Vite 与隧道都会停止，公网地址立即失效。
 * Cloudflare Quick Tunnel 偶发 429 限流时会自动等待后重试（最多 10 次）。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const PORT = 5177
const LOCAL_URL = `http://127.0.0.1:${PORT}/`
const VITE_BIN = resolve(ROOT, 'node_modules/vite/bin/vite.js')
const TUNNEL_PROTOCOL = process.env.CLOUDFLARE_TUNNEL_PROTOCOL || 'http2'
const MAX_TUNNEL_ATTEMPTS = 10
const RETRY_DELAYS_MS = [10_000, 15_000, 20_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000]

function findCloudflared() {
  if (process.env.CLOUDFLARED_BIN) return process.env.CLOUDFLARED_BIN
  for (const name of ['cloudflared.exe', 'cloudflared']) {
    const local = resolve(ROOT, '.tmp-tools', name)
    if (existsSync(local)) return local
  }
  return 'cloudflared'
}

let stopping = false
const children = []

function log(message) {
  console.log(`[phone] ${message}`)
}

function cleanup(code) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    try {
      child.kill()
    } catch {
      // 子进程可能已退出
    }
  }
  setTimeout(() => process.exit(code), 300)
}

function start(name, command, args) {
  // 使用 inherit 而不是管道：既保留原始彩色输出，也避免 Windows 沙箱禁止匿名管道的限制。
  const child = spawn(command, args, {
    cwd: ROOT,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  })
  children.push(child)
  child.on('error', (error) => {
    if (error.code === 'ENOENT') {
      console.error(
        `[${name}] 找不到可执行文件，请确认已安装 cloudflared（或放在 .tmp-tools/cloudflared.exe）。`,
      )
    } else {
      console.error(`[${name}] 启动失败: ${error.message}`)
    }
    cleanup(1)
  })
  return child
}

async function waitForVite() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(LOCAL_URL)
      if (response.ok) return true
    } catch {
      // 还没开始监听，继续等
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  return false
}

process.on('SIGINT', () => cleanup(0))
process.on('SIGTERM', () => cleanup(0))

log(`启动 Vite 开发服务: ${LOCAL_URL}`)
const vite = start('vite', process.execPath, [VITE_BIN, '--config', 'vite.tunnel.config.ts'])
vite.on('exit', (code, signal) => {
  if (!stopping) {
    console.error(`[vite] 进程已退出 (code=${code ?? signal})`)
    cleanup(code ?? 1)
  }
})

const ready = await waitForVite()
if (stopping) {
  // Vite 启动失败时 start() 已触发 cleanup
} else if (!ready) {
  console.error('[phone] Vite 未能在 20 秒内就绪，已退出')
  cleanup(1)
} else {
  const cloudflared = findCloudflared()
  log('从下面 cloudflared 输出中复制 https://*.trycloudflare.com 地址，在手机上打开即可')

  let tunnelAttempts = 0
  const launchTunnel = () => {
    tunnelAttempts += 1
    log(`启动 Cloudflare Quick Tunnel (${TUNNEL_PROTOCOL})，第 ${tunnelAttempts}/${MAX_TUNNEL_ATTEMPTS} 次尝试...`)
    const tunnel = start('cloudflared', cloudflared, [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      TUNNEL_PROTOCOL,
      '--url',
      LOCAL_URL,
    ])
    tunnel.on('exit', (code, signal) => {
      const index = children.indexOf(tunnel)
      if (index >= 0) children.splice(index, 1)
      if (stopping) return
      if (tunnelAttempts >= MAX_TUNNEL_ATTEMPTS) {
        console.error(
          '[phone] Cloudflare 隧道多次启动失败（常见原因是 Quick Tunnel 临时限流 429），' +
            '请稍后重试，或改用 Tailscale / 部署测试环境等方案。',
        )
        cleanup(1)
        return
      }
      const delay = RETRY_DELAYS_MS[Math.min(tunnelAttempts - 1, RETRY_DELAYS_MS.length - 1)]
      console.error(
        `[cloudflared] 隧道未启动成功 (code=${code ?? signal})，${Math.round(delay / 1000)} 秒后重试...`,
      )
      setTimeout(() => {
        if (!stopping) launchTunnel()
      }, delay)
    })
  }

  launchTunnel()
}
