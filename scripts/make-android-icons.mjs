/**
 * 生成 Android 图标资源，图形与桌面安装包图标（build/icon.png）同源：
 * 暗底圆角方块 + 琥珀色片基 + 3:2 成像窗 + 上下两排齿孔。
 *
 * 两套图标：
 * - 传统 mipmap（Android 7 及以下）：完整图，含暗底圆角
 * - 自适应前景（Android 8+）：只画琥珀片基，成像窗/齿孔透明（透出背景色），
 *   并缩放到 72/108dp 安全区，避免系统遮罩再叠加圆角后偏小、发虚
 * 背景色由 values/ic_launcher_background.xml 提供（#141414）。
 *
 * 纯 Node 绘制：4×4 超采样 + zlib 编码 PNG，无图像依赖。
 * 用法：node scripts/make-android-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RES = 'android/app/src/main/res'
const BG = [0x14, 0x14, 0x14]
const AMBER = [0xe8, 0xb0, 0x4b]
const SS = 4 // 超采样倍数
/** 自适应图标画布 108dp，内容安全区 72dp */
const SAFE_RATIO = 72 / 108

/** 密度 → 缩放倍数（mdpi=48dp 传统图标基准，自适应画布 108dp） */
const DENSITIES = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
]

/** 圆角矩形内部的点判定（坐标已缩放到 512 设计稿） */
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

/** 片基内部的暗色区域：3:2 成像窗（106,156–406,356）+ 上下各 6 个齿孔 */
function inFilmDark(x, y) {
  if (inRoundRect(x, y, 106, 156, 406, 356, 14)) return true
  for (let i = 0; i < 6; i += 1) {
    const hx = 119 + i * 50
    if (
      inRoundRect(x, y, hx, 96, hx + 24, 122, 7) ||
      inRoundRect(x, y, hx, 390, hx + 24, 416, 7)
    ) {
      return true
    }
  }
  return false
}

/** 完整图标（传统 mipmap）：含暗底圆角与片基 */
function sampleFull(x, y) {
  if (!inRoundRect(x, y, 0, 0, 512, 512, 110)) return null
  if (!inRoundRect(x, y, 64, 64, 448, 448, 56)) return [...BG, 255]
  return inFilmDark(x, y) ? [...BG, 255] : [...AMBER, 255]
}

/** 自适应前景：只保留琥珀片基，窗与齿孔留空（透出背景色） */
function sampleFilm(x, y) {
  if (!inRoundRect(x, y, 64, 64, 448, 448, 56)) return null
  return inFilmDark(x, y) ? null : [...AMBER, 255]
}

/**
 * 渲染为 RGBA 缓冲。contentRatio < 1 时把 512 设计稿缩放居中，
 * 用于自适应前景预留安全区；round 为圆形遮罩（传统圆形图标）。
 */
function render(size, sample, contentRatio = 1, round = false) {
  const big = size * SS
  const content = size * contentRatio
  const offset = (size - content) / 2
  const out = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const r = size / 2

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sr = 0
      let sg = 0
      let sb = 0
      let sa = 0
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = x + (sx + 0.5) / SS
          const py = y + (sy + 0.5) / SS
          if (round) {
            const dx = px - cx
            const dy = py - cy
            if (dx * dx + dy * dy > r * r) continue
          }
          const dx = px - offset
          const dy = py - offset
          if (dx < 0 || dy < 0 || dx >= content || dy >= content) continue
          const c = sample((dx / content) * 512, (dy / content) * 512)
          if (c) {
            sr += c[0]
            sg += c[1]
            sb += c[2]
            sa += c[3]
          }
        }
      }
      const i = (y * size + x) * 4
      if (sa === 0) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0
      } else {
        const n = sa / 255
        out[i] = Math.round(sr / n)
        out[i + 1] = Math.round(sg / n)
        out[i + 2] = Math.round(sb / n)
        out[i + 3] = Math.round(sa / (SS * SS))
      }
    }
  }
  return out
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function toPng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // 位深
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0 // filter: None
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function write(dir, name, png) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), png)
}

for (const [density, scale] of DENSITIES) {
  const dir = join(RES, `mipmap-${density}`)
  // 传统图标：48dp 基准；圆形版本用圆形遮罩
  const legacy = Math.round(48 * scale)
  write(dir, 'ic_launcher.png', toPng(legacy, render(legacy, sampleFull)))
  write(dir, 'ic_launcher_round.png', toPng(legacy, render(legacy, sampleFull, 1, true)))
  // 自适应前景：108dp 画布，内容落在 72dp 安全区
  const adaptive = Math.round(108 * scale)
  write(dir, 'ic_launcher_foreground.png', toPng(adaptive, render(adaptive, sampleFilm, SAFE_RATIO)))
}

// 自适应图标：背景用纯色（已 #141414），前景已预缩放，不再加 inset
const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`
for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
  write(join(RES, 'mipmap-anydpi-v26'), name, Buffer.from(adaptiveXml, 'utf8'))
}

console.log('已生成 Android 图标：传统 mipmap + 自适应前景（72/108dp 安全区）')
