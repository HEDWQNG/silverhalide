/**
 * 零依赖局域网静态服务器：供同一 Wi-Fi 下的 iPhone / iPad Safari 打开并「添加到主屏幕」安装离线 PWA。
 * 用法：node scripts/serve-pwa.mjs [port]（默认 4173）
 */
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'

const DIST = resolve(import.meta.dirname, '..', 'dist')
const PORT = Number(process.argv[2] || process.env.PORT || 4173)

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('未找到 dist/index.html，请先运行 make build 或 npm run build')
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

function getLanIps() {
  const nets = networkInterfaces()
  const ips = []
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address)
    }
  }
  return ips
}

const server = createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0])
  const rel = urlPath === '/' ? 'index.html' : normalize(urlPath).replace(/^\/+/, '')
  const filePath = resolve(DIST, rel)
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403).end('Forbidden')
    return
  }

  let target = filePath
  if (!existsSync(target) || statSync(target).isDirectory()) {
    target = join(DIST, 'index.html')
  }

  try {
    const data = readFileSync(target)
    const mime = MIME[extname(target).toLowerCase()] ?? 'application/octet-stream'
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': target.endsWith('.html') || target.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
    })
    res.end(data)
  } catch {
    res.writeHead(404).end('Not Found')
  }
})

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIps()
  console.log('\n========================================================')
  console.log('  Silverhalide · iPhone / iPad PWA 服务已启动')
  console.log('========================================================')
  console.log(`  本机访问:   http://localhost:${PORT}/`)
  for (const ip of ips) {
    console.log(`  iPhone访问: http://${ip}:${PORT}/   （请确保手机与 Mac 连同一 Wi-Fi）`)
  }
  console.log('\n  iPhone 安装为独立 App 步骤：')
  console.log('  1. 用 iPhone 自带 Safari 打开上方局域网地址')
  console.log('  2. 点击底部「分享」图标 -> 选择「添加到主屏幕」')
  console.log('  3. 从桌面图标打开即为全屏 App（若部署到 GitHub Pages/HTTPS 支持完全离线缓存与一键存相册）')
  console.log('========================================================\n')
})
