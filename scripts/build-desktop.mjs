/**
 * 用 Roslyn 直接编译 net48 WinForms 宿主（不依赖 285MB 的 .NET SDK）。
 *
 * 前置：Roslyn 工具集与 WebView2 SDK 已解压到 toolsDir（见 tools.md）。
 * 产物：desktop/out/Silverhalide.exe + dist/ + WebView2 native loader，可直接运行或用 NSIS 打包。
 *
 * 用法：node scripts/build-desktop.mjs [--tools <解压目录>]
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const argTools = process.argv.indexOf('--tools')
const TOOLS = resolve(argTools > -1 ? process.argv[argTools + 1] : 'C:/Users/Administrator/.local/dotnet-tmp')
const ROSLYN = join(TOOLS, 'roslyn', 'tasks', 'net472', 'csc.exe')
const WV2_MANAGED = join(TOOLS, 'webview2', 'lib', 'net462')
const WV2_NATIVE = join(TOOLS, 'webview2', 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll')

const SRC_FILES = ['desktop/Program.cs', 'desktop/MainForm.cs', 'desktop/Updater.cs'].map((p) =>
  join(ROOT, p),
)
const OUT_DIR = join(ROOT, 'desktop', 'out')
const APP_INFO = join(OUT_DIR, 'AppInfo.g.cs')
const DIST = join(ROOT, 'dist')
const ICON = join(ROOT, 'build', 'icon.ico')

function assertFile(path, hint) {
  if (!existsSync(path)) {
    throw new Error(`缺少 ${path}\n${hint}`)
  }
}

assertFile(ROSLYN, '请先解压 Roslyn 工具集到 <tools>/roslyn（见 desktop/tools.md）')
assertFile(join(WV2_MANAGED, 'Microsoft.Web.WebView2.Core.dll'), '请先解压 WebView2 SDK 到 <tools>/webview2')
assertFile(WV2_NATIVE, '缺少 x64 WebView2Loader.dll')
assertFile(join(DIST, 'index.html'), '请先执行 npm run build')

// 1) 编译可执行文件
rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

// 编译期版本常量：宿主 User-Agent 用（本轮不动 exe 版本资源，草案 §1.2）
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
writeFileSync(
  APP_INFO,
  [
    '// 由 scripts/build-desktop.mjs 从 package.json.version 生成，请勿手工修改。',
    'namespace Silverhalide.Desktop',
    '{',
    '    internal static class AppInfo',
    '    {',
    `        internal const string AppVersion = ${JSON.stringify(version)};`,
    '    }',
    '}',
    '',
  ].join('\r\n'),
  'utf8',
)

const cscArgs = [
  '/nologo',
  '/target:winexe',
  '/platform:x64',
  '/langversion:latest',
  '/optimize+',
  '/debug-',
  `/out:${join(OUT_DIR, 'Silverhalide.exe')}`,
  `/win32icon:${ICON}`,
  `/r:${join(WV2_MANAGED, 'Microsoft.Web.WebView2.Core.dll')}`,
  `/r:${join(WV2_MANAGED, 'Microsoft.Web.WebView2.WinForms.dll')}`,
  '/r:System.dll',
  '/r:System.Core.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  '/r:System.Net.Http.dll',
  '/r:System.Web.Extensions.dll',
  ...SRC_FILES,
  APP_INFO,
]

// csc 是 .NET Framework 程序，用 powershell 调用可正确传含中文的参数
execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `& '${ROSLYN}' @(${cscArgs.map((a) => `'${a.replace(/'/g, "''")}'`).join(',')})`],
  { stdio: 'inherit', cwd: ROOT },
)

assertFile(join(OUT_DIR, 'Silverhalide.exe'), '编译失败：未产出可执行文件')

// 2) 组装运行时目录：exe + WebView2 DLL + 前端产物
// 只复制 WinForms 宿主真正需要的两个托管 DLL，WPF 版用不到
const NEEDED_DLLS = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']
for (const dll of NEEDED_DLLS) {
  cpSync(join(WV2_MANAGED, dll), join(OUT_DIR, dll))
}
cpSync(WV2_NATIVE, join(OUT_DIR, 'WebView2Loader.dll'))
cpSync(ICON, join(OUT_DIR, 'Silverhalide.ico'))
cpSync(DIST, join(OUT_DIR, 'dist'), { recursive: true })

// 3) 报告体积
function dirSize(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    total += entry.isDirectory() ? dirSize(full) : statSync(full).size
  }
  return total
}

const total = dirSize(OUT_DIR)
const exe = statSync(join(OUT_DIR, 'Silverhalide.exe')).size
const mb = (n) => (n / 1024 / 1024).toFixed(2)
console.log(`\n程序体积：${mb(exe)}MB（exe） / ${mb(total)}MB（含前端产物与 WebView2 DLL）`)
console.log(`输出目录：${dirname(join(OUT_DIR, 'x'))}`)
