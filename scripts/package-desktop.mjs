/**
 * 出 Windows 安装包（.NET Framework 4.8 + WebView2 宿主，NSIS）。
 *
 * 流程：npm run build（前端产物）→ 编译宿主 → makensis 打成安装包。
 * 产物：release/Silverhalide-Setup-<版本>.exe（约 2MB）。
 *
 * 用法：node scripts/package-desktop.mjs [--makensis <makensis.exe 路径>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OUT_DIR = join(ROOT, 'desktop', 'out')
const ICON = join(ROOT, 'build', 'icon.ico')
const NSI = join(ROOT, 'desktop', 'setup.nsi')
const RELEASE = join(ROOT, 'release')

// 依次查找命令行参数、标准 NSIS 安装路径、electron-builder 缓存
const argIndex = process.argv.indexOf('--makensis')
const MAKENSIS_CANDIDATES = [
  argIndex > -1 ? resolve(process.argv[argIndex + 1]) : '',
  'C:/Program Files (x86)/NSIS/makensis.exe',
  'C:/Program Files/NSIS/makensis.exe',
  'C:/Users/Administrator/AppData/Local/electron-builder/Cache/nsis-3.0.4.1/nsis-3.0.4.1-w8az6/makensis.exe',
].filter(Boolean)
const MAKENSIS = MAKENSIS_CANDIDATES.find((p) => existsSync(p)) || MAKENSIS_CANDIDATES[0]

if (!existsSync(MAKENSIS)) {
  console.error(`找不到 makensis：${MAKENSIS}\n可用 --makensis 指定，或安装 NSIS 3.x。`)
  process.exit(1)
}
if (!existsSync(join(OUT_DIR, 'Silverhalide.exe'))) {
  console.error('未找到 desktop/out/Silverhalide.exe，请先执行 node scripts/build-desktop.mjs')
  process.exit(1)
}

mkdirSync(RELEASE, { recursive: true })

const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

const args = [
  '/DAPP_VERSION=' + version,
  '/DOUT_DIR=' + OUT_DIR,
  '/DICON_FILE=' + ICON,
  NSI,
]

console.log('makensis', args.join(' '))
execFileSync(MAKENSIS, args, { stdio: 'inherit', cwd: ROOT })

// 只保留当前版本的安装包，旧版本直接清掉
const current = `Silverhalide-Setup-${version}.exe`
for (const name of existsSync(RELEASE) ? readdirSync(RELEASE) : []) {
  if (name.startsWith('Silverhalide-Setup-') && name.endsWith('.exe') && name !== current) {
    rmSync(join(RELEASE, name))
    console.log(`已删除旧版本安装包：${name}`)
  }
}

console.log(`\n安装包已生成：${join(RELEASE, current)}`)
