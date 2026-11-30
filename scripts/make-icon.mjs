/**
 * 生成应用图标 build/icon.png（512×512，RGBA）与 build/icon.ico。
 * 不引入图像依赖：4×4 超采样后手画几何图形，zlib 直接编码 PNG；ICO 内嵌多尺寸 PNG（Vista+ 支持）。
 * 图形语义：暗底圆角方块 + 琥珀色片基 + 3:2 成像窗 + 上下两排齿孔。
 * 用法：node scripts/make-icon.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const OUT_PNG = 'build/icon.png'
const OUT_ICO = 'build/icon.ico'
const OUT_ICNS = 'build/AppIcon.icns'
const OUT_APPLE_TOUCH = 'public/apple-touch-icon.png'
const OUT_PWA_192 = 'public/pwa-192.png'
const OUT_PWA_512 = 'public/pwa-512.png'
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const ICNS_ENTRIES = [
  { type: 'icp4', size: 16 },
  { type: 'icp5', size: 32 },
  { type: 'icp6', size: 64 },
  { type: 'ic07', size: 128 },
  { type: 'ic08', size: 256 },
  { type: 'ic09', size: 512 },
]

const BG = [0x14, 0x14, 0x14]
const AMBER = [0xe8, 0xb0, 0x4b]
const SS = 4 // 超采样倍数

/** 圆角矩形内部的点判定（坐标已缩放到 512 设计稿） */
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

/** 设计稿坐标下的图层，返回 [r,g,b,a] 或 null（opaque=true 时整幅铺满深色底供 iOS 主屏图标使用） */
function sample(x, y, opaque = false) {
  // 底板：圆角方块（圆角外透明；iOS touch-icon 需不透明矩形由系统自行裁圆角）
  if (!opaque && !inRoundRect(x, y, 0, 0, 512, 512, 110)) return null

  let color = BG

  // 片基：琥珀圆角矩形
  if (inRoundRect(x, y, 64, 64, 448, 448, 56)) {
    color = AMBER

    // 成像窗 3:2（300×200），深色
    if (inRoundRect(x, y, 106, 156, 406, 356, 14)) {
      color = BG
    } else {
      // 齿孔：上下各 6 个深色圆角槽
      for (let i = 0; i < 6; i += 1) {
        const hx = 119 + i * 50
        if (
          inRoundRect(x, y, hx, 96, hx + 24, 122, 7) ||
          inRoundRect(x, y, hx, 390, hx + 24, 416, 7)
        ) {
          color = BG
        }
      }
    }
  }

  return [color[0], color[1], color[2], 255]
}

/** 按目标尺寸超采样渲染为 RGBA 缓冲 */
function render(size, opaque = false) {
  const big = size * SS
  const scale = 512 / big
  const out = Buffer.alloc(size * size * 4)

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = (x * SS + sx + 0.5) * scale
          const py = (y * SS + sy + 0.5) * scale
          const c = sample(px, py, opaque)
          if (c) {
            // 预乘 alpha 累加，避免边缘黑边
            r += c[0] * c[3]
            g += c[1] * c[3]
            b += c[2] * c[3]
            a += c[3]
          }
        }
      }
      const i = (y * size + x) * 4
      if (a === 0) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0
      } else {
        out[i] = Math.round(r / a)
        out[i + 1] = Math.round(g / a)
        out[i + 2] = Math.round(b / a)
        out[i + 3] = Math.round(a / (SS * SS))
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
  // 10..12 压缩/过滤/隔行留 0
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

/** ICO 容器：目录项 + 多张 PNG 负载 */
function toIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(images.length, 4)

  const entries = []
  let offset = 6 + images.length * 16
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16)
    entry[0] = size >= 256 ? 0 : size // 0 表示 256
    entry[1] = size >= 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4) // planes
    entry.writeUInt16LE(32, 6) // bpp
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)])
}

/** macOS ICNS 容器：'icns' 魔数 + PNG 子块（OS X 10.7+ 原生支持 PNG 负载） */
function toIcns(entries) {
  const chunks = entries.map(({ type, png }) => {
    const hdr = Buffer.alloc(8)
    hdr.write(type, 0, 4, 'ascii')
    hdr.writeUInt32BE(8 + png.length, 4)
    return Buffer.concat([hdr, png])
  })
  const body = Buffer.concat(chunks)
  const fileHdr = Buffer.alloc(8)
  fileHdr.write('icns', 0, 4, 'ascii')
  fileHdr.writeUInt32BE(8 + body.length, 4)
  return Buffer.concat([fileHdr, body])
}

const pngCache = new Map()
const getPng = (size, opaque = false) => {
  const key = `${size}:${opaque}`
  if (!pngCache.has(key)) pngCache.set(key, toPng(size, render(size, opaque)))
  return pngCache.get(key)
}

const png512 = getPng(512, false)
mkdirSync(dirname(OUT_PNG), { recursive: true })
mkdirSync(dirname(OUT_APPLE_TOUCH), { recursive: true })
writeFileSync(OUT_PNG, png512)

const icoImages = ICO_SIZES.map((size) => ({ size, png: getPng(size, false) }))
const icoBuf = toIco(icoImages)
writeFileSync(OUT_ICO, icoBuf)

const icnsBuf = toIcns(ICNS_ENTRIES.map(({ type, size }) => ({ type, png: getPng(size, false) })))
writeFileSync(OUT_ICNS, icnsBuf)

// iPhone 主屏幕图标与 PWA 图标（不透明深色底，由系统统一裁切超椭圆圆角）
const appleTouch = getPng(180, true)
writeFileSync(OUT_APPLE_TOUCH, appleTouch)
writeFileSync(OUT_PWA_192, getPng(192, true))
writeFileSync(OUT_PWA_512, getPng(512, true))

console.log(`已生成 ${OUT_PNG}（512×512，${(png512.length / 1024).toFixed(1)}KB）`)
console.log(`已生成 ${OUT_ICO}（${ICO_SIZES.join('/')}，${(icoBuf.length / 1024).toFixed(1)}KB）`)
console.log(`已生成 ${OUT_ICNS}（macOS .icns，${(icnsBuf.length / 1024).toFixed(1)}KB）`)
console.log(`已生成 PWA 与 iPhone 主屏图标：${OUT_APPLE_TOUCH} / ${OUT_PWA_192} / ${OUT_PWA_512}`)
