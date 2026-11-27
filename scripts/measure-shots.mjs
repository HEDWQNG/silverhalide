/**
 * 截图像素测量：对 .tmp-shots/ 黑边模板整帧截图做定量核对（独立验证用）。
 * 纯 Node 解码 PNG（zlib + 反滤波），不引入新依赖。
 * 核对项：成像区像素比例、片基纯黑、孔不压成像、外裁齿孔仅黑带且孔数/外裁孔形正确
 * （露出段齐平画布边界、宽:高 ≈ 1.98:0.59）、端留黑 >0 且 < 孔宽 1.98mm（XPan 黑边 14 孔端孔完整、端留黑 1.635mm）、
 * 无边字（黑带内侧/孔行/侧黑边纯黑）。
 * 用法：node scripts/measure-shots.mjs [shotsDir]
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { join, resolve } from 'node:path'

const DIR = resolve(process.argv[2] ?? '.tmp-shots')

/** 解码 8bit 非隔行 PNG（colorType 0/2/6） */
function decodePNG(buf) {
  let pos = 8
  let w = 0
  let h = 0
  let colorType = 6
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      if (data[8] !== 8 || data[12] !== 0) throw new Error('仅支持 8bit 非隔行 PNG')
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : null
  if (!channels) throw new Error(`不支持的 colorType: ${colorType}`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = w * channels
  const out = Buffer.alloc(h * stride)
  const paeth = (a, b, c) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  let rp = 0
  for (let y = 0; y < h; y++) {
    const f = raw[rp++]
    const row = y * stride
    const prev = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const cur = raw[rp + x]
      const a = x >= channels ? out[row + x - channels] : 0
      const b = y > 0 ? out[prev + x] : 0
      const c = x >= channels && y > 0 ? out[prev + x - channels] : 0
      let v
      if (f === 0) v = cur
      else if (f === 1) v = cur + a
      else if (f === 2) v = cur + b
      else if (f === 3) v = cur + ((a + b) >> 1)
      else if (f === 4) v = cur + paeth(a, b, c)
      else throw new Error(`未知滤波类型: ${f}`)
      out[row + x] = v & 255
    }
    rp += stride
  }
  return { w, h, channels, data: out }
}

const px = (img, x, y) => {
  const i = (y * img.w + x) * img.channels
  return [img.data[i], img.data[i + 1], img.data[i + 2]]
}
const isBlack = (p) => Math.max(p[0], p[1], p[2]) < 40
const isWhite = (p) => Math.min(p[0], p[1], p[2]) > 200
const isContent = (p) => !isBlack(p) && !isWhite(p)

/** 成像区 bbox：内容像素占优的行/列交集（黑带/侧边内容像素极少，不会误入） */
function contentBBox(img) {
  const rowCnt = new Array(img.h).fill(0)
  for (let y = 0; y < img.h; y++) {
    let n = 0
    for (let x = 0; x < img.w; x++) if (isContent(px(img, x, y))) n++
    rowCnt[y] = n
  }
  const rows = rowCnt.map((n, y) => [n, y]).filter(([n]) => n > img.w * 0.5).map(([, y]) => y)
  const y0 = rows[0]
  const y1 = rows[rows.length - 1]
  const colCnt = new Array(img.w).fill(0)
  for (let x = 0; x < img.w; x++) {
    let n = 0
    for (let y = y0; y <= y1; y++) if (isContent(px(img, x, y))) n++
    colCnt[x] = n
  }
  const cols = colCnt.map((n, x) => [n, x]).filter(([n]) => n > (y1 - y0 + 1) * 0.5).map(([, x]) => x)
  return { x0: cols[0], x1: cols[cols.length - 1], y0, y1 }
}

/** 区域内白色连通块（外裁齿孔露出段）：面积/实心度/长宽比过滤噪点；露出段宽:高 ≈ 3.36 */
function whiteBlobs(img, x0, y0, x1, y1, horizontal) {
  const seen = new Uint8Array(img.w * img.h)
  const blobs = []
  for (let sy = y0; sy <= y1; sy++) {
    for (let sx = x0; sx <= x1; sx++) {
      const si = sy * img.w + sx
      if (seen[si] || !isWhite(px(img, sx, sy))) continue
      const stack = [si]
      seen[si] = 1
      let area = 0
      let bx0 = sx
      let bx1 = sx
      let by0 = sy
      let by1 = sy
      while (stack.length) {
        const i = stack.pop()
        const x = i % img.w
        const y = (i / img.w) | 0
        area++
        if (x < bx0) bx0 = x
        if (x > bx1) bx1 = x
        if (y < by0) by0 = y
        if (y > by1) by1 = y
        const nb = [i - 1, i + 1, i - img.w, i + img.w]
        for (const j of nb) {
          if (j < 0 || j >= seen.length || seen[j]) continue
          const nx = j % img.w
          const ny = (j / img.w) | 0
          if (Math.abs(nx - x) > 1 || Math.abs(ny - y) > 1) continue
          if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue
          if (isWhite(px(img, nx, ny))) {
            seen[j] = 1
            stack.push(j)
          }
        }
      }
      const bw = bx1 - bx0 + 1
      const bh = by1 - by0 + 1
      // 外裁露出段：横向孔露出段为扁块（宽:高 ≈ 1.98:0.59 ≈ 3.36），纵向旋转后为竖块（高:宽）
      const aspect = horizontal ? bw / bh : bh / bw
      const solidity = area / (bw * bh)
      // 两黑边模板端孔均完整（135 端留黑 1.385mm / XPan 14 孔端留黑 1.635mm），无端孔裁切特例
      if (area >= 200 && solidity >= 0.65 && aspect >= 2.5 && aspect <= 4.2) {
        blobs.push({ x0: bx0, x1: bx1, y0: by0, y1: by1, w: bw, h: bh, area, aspect, solidity })
      }
    }
  }
  return blobs.sort((a, b) => (horizontal ? a.x0 - b.x0 : a.y0 - b.y0))
}

const failures = []
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) failures.push(msg)
}

const SHOTS = [
  { file: 'black-135-full.png', orient: 'landscape', ratio: 3 / 2, holes: 8, frameW: 38, name: '135 黑边横向' },
  { file: 'black-xpan-full.png', orient: 'landscape', ratio: 65 / 24, holes: 14, frameW: 67, name: 'XPan 黑边横向' },
  { file: 'black-135-portrait-full.png', orient: 'portrait', ratio: 2 / 3, holes: 8, frameW: 26, name: '135 黑边纵向' },
  { file: 'black-xpan-portrait-full.png', orient: 'portrait', ratio: 24 / 65, holes: 14, frameW: 26, name: 'XPan 黑边纵向' },
]

/** 外裁露出段宽:高 = 1.98 : (2.79 - 2.2) ≈ 3.356（ex2.jpg 外裁样式） */
const CUT_ASPECT = 1.98 / (2.79 - 2.2)
/** 露出段厚度（mm）：孔高 - edgeCut */
const CUT_THICK_MM = 2.79 - 2.2

for (const s of SHOTS) {
  const img = decodePNG(readFileSync(join(DIR, s.file)))
  const bb = contentBBox(img)
  const iw = bb.x1 - bb.x0 + 1
  const ih = bb.y1 - bb.y0 + 1
  const measured = iw / ih
  console.log(`\n== ${s.name} ${s.file}（${img.w}x${img.h}）成像 bbox x[${bb.x0},${bb.x1}] y[${bb.y0},${bb.y1}] = ${iw}x${ih}`)
  check(Math.abs(measured / s.ratio - 1) <= 0.015, `成像像素比例 ${measured.toFixed(4)} ≈ 期望 ${s.ratio.toFixed(4)}（偏差 ${(Math.abs(measured / s.ratio - 1) * 100).toFixed(2)}%）`)
  const ppm = img.w / s.frameW
  const horizontal = s.orient === 'landscape'
  // 片基四角纯黑：沿黑带轴向内 0.5mm 采样（1.0mm 黑带内的安全点；原 1mm 内缩在 1mm 带下会落到成像缘）。
  // 端留黑 >0（135 为 1.385mm / XPan 为 1.635mm）保证角落采样列不落入孔体
  const inset = Math.round(0.5 * ppm)
  const corners = horizontal
    ? [px(img, 1, inset), px(img, img.w - 2, inset), px(img, 1, img.h - 1 - inset), px(img, img.w - 2, img.h - 1 - inset)]
    : [px(img, inset, 1), px(img, img.w - 1 - inset, 1), px(img, inset, img.h - 2), px(img, img.w - 1 - inset, img.h - 2)]
  check(corners.every(isBlack), `片基四角纯黑（内缩 0.5mm 采样）：${corners.map((c) => c.join(',')).join(' | ')}`)

  // 孔不得侵入成像区
  let intrude = 0
  for (let y = bb.y0; y <= bb.y1; y++) {
    for (let x = bb.x0; x <= bb.x1; x++) {
      const p = px(img, x, y)
      if (isWhite(p)) intrude++
    }
  }
  check(intrude === 0, `成像区内无白孔像素（侵入像素 ${intrude}）`)
  // 成像区四角 0.5mm 圆角属片基（黑），非内容缺失：采样跳过四角圆角方块
  const cornerR = Math.ceil(0.5 * (img.w / s.frameW)) + 2
  let interiorBad = 0
  for (let y = bb.y0 + 3; y <= bb.y1 - 3; y += 2) {
    for (let x = bb.x0 + 3; x <= bb.x1 - 3; x += 2) {
      const nearXEdge = x - bb.x0 < cornerR || bb.x1 - x < cornerR
      const nearYEdge = y - bb.y0 < cornerR || bb.y1 - y < cornerR
      if (nearXEdge && nearYEdge) continue
      if (!isContent(px(img, x, y))) interiorBad++
    }
  }
  check(interiorBad === 0, `成像区内部全为照片内容（异常采样 ${interiorBad}）`)

  const bands = horizontal
    ? [
        ['上带', 0, 0, img.w - 1, bb.y0 - 1],
        ['下带', 0, bb.y1 + 1, img.w - 1, img.h - 1],
      ]
    : [
        ['左带', 0, 0, bb.x0 - 1, img.h - 1],
        ['右带', bb.x1 + 1, 0, img.w - 1, img.h - 1],
      ]
  const bandBlobs = []
  for (const [label, x0, y0, x1, y1] of bands) {
    const blobs = whiteBlobs(img, x0, y0, x1, y1, horizontal)
    bandBlobs.push(blobs)
    check(blobs.length === s.holes, `${label}齿孔数 ${blobs.length} = 期望 ${s.holes}`)
    if (!blobs.length) continue
    const b = blobs[0]
    // 外裁孔缘齐平画布边界：顶带 y0=0 / 底带 y1=末行 / 左带 x0=0 / 右带 x1=末列
    const flush = horizontal
      ? (label === '上带' ? b.y0 === 0 : b.y1 === img.h - 1)
      : (label === '左带' ? b.x0 === 0 : b.x1 === img.w - 1)
    check(flush, `${label}外裁孔缘齐平画布边界（bbox x[${b.x0},${b.x1}] y[${b.y0},${b.y1}]）`)
    const thick = horizontal ? b.h : b.w
    const expectThick = CUT_THICK_MM * (img.w / s.frameW)
    check(Math.abs(thick - expectThick) <= 4, `${label}露出段厚 ${thick}px ≈ 0.59mm×缩放 ${expectThick.toFixed(1)}px`)
    // 长宽比核对取首孔：两模板端孔均完整无外裁，全部孔形一致
    const fb = blobs[0]
    const shape = horizontal ? `扁块 ${fb.w}x${fb.h}（宽/高 ${fb.aspect.toFixed(3)}）` : `竖块 ${fb.w}x${fb.h}（高/宽 ${fb.aspect.toFixed(3)}）`
    check(Math.abs(fb.aspect - CUT_ASPECT) <= 0.35, `${label}首个完整孔外裁长宽比：${shape}，期望 ≈${CUT_ASPECT.toFixed(3)}，实心度 ${fb.solidity.toFixed(2)}`)
    // 孔行/孔列无边字：非黑像素只允许落在孔体（含柔边余量）内
    const mid = horizontal ? Math.round((b.y0 + b.y1) / 2) : Math.round((b.x0 + b.x1) / 2)
    let rowInk = 0
    for (let v = horizontal ? x0 : y0; v <= (horizontal ? x1 : y1); v++) {
      const p = horizontal ? px(img, v, mid) : px(img, mid, v)
      if (isBlack(p)) continue
      const inHole = blobs.some((bb) =>
        horizontal ? v >= bb.x0 - 4 && v <= bb.x1 + 4 : v >= bb.y0 - 4 && v <= bb.y1 + 4,
      )
      if (!inHole) rowInk++
    }
    check(rowInk === 0, `${label}孔行无边字（孔体外非黑像素 ${rowInk}）`)
    // 端留黑（孔排两端到画布边缘）须 >0 且 < 孔宽 1.98mm（用户要求；端孔完整不外裁）
    const firstB = blobs[0]
    const lastB = blobs[blobs.length - 1]
    const gapStart = horizontal ? firstB.x0 - x0 : firstB.y0 - y0
    const gapEnd = horizontal ? x1 - lastB.x1 : y1 - lastB.y1
    check(gapStart / ppm > 0 && gapStart / ppm < 1.98, `${label}起端留黑 ${(gapStart / ppm).toFixed(2)}mm >0 且 < 孔宽 1.98mm（端孔完整）`)
    check(gapEnd / ppm > 0 && gapEnd / ppm < 1.98, `${label}末端留黑 ${(gapEnd / ppm).toFixed(2)}mm >0 且 < 孔宽 1.98mm（端孔完整）`)
  }
  // 黑带厚度与孔→成像留黑（mm）：用户第七轮等厚校准后的核心量化项
  // 整框上下（纵向为左右）黑带 1.0mm = 侧黑边 1.0mm（四边等厚），外裁孔露 0.59mm，故孔底→成像留黑 ≈0.41mm
  // 验收硬指标（用户指定）：黑带 1.0±0.2mm、留黑 0.41±0.15mm
  const bandNear = horizontal ? bb.y0 : bb.x0
  const bandFar = horizontal ? img.h - 1 - bb.y1 : img.w - 1 - bb.x1
  check(Math.abs(bandNear / ppm - 1.0) <= 0.2, `近侧黑带 ${(bandNear / ppm).toFixed(2)}mm ≈ 1.0mm`)
  check(Math.abs(bandFar / ppm - 1.0) <= 0.2, `远侧黑带 ${(bandFar / ppm).toFixed(2)}mm ≈ 1.0mm（对称）`)
  if (bandBlobs.every((b) => b.length > 0)) {
    const nearEnd = horizontal
      ? Math.max(...bandBlobs[0].map((b) => b.y1)) + 1
      : Math.max(...bandBlobs[0].map((b) => b.x1)) + 1
    const farStart = horizontal
      ? Math.min(...bandBlobs[1].map((b) => b.y0))
      : Math.min(...bandBlobs[1].map((b) => b.x0))
    const gapNear = horizontal ? bb.y0 - nearEnd : bb.x0 - nearEnd
    const gapFar = horizontal ? farStart - bb.y1 - 1 : farStart - bb.x1 - 1
    check(Math.abs(gapNear / ppm - 0.41) <= 0.15, `近侧孔底→成像留黑 ${(gapNear / ppm).toFixed(2)}mm ≈ 0.41mm`)
    check(Math.abs(gapFar / ppm - 0.41) <= 0.15, `远侧孔底→成像留黑 ${(gapFar / ppm).toFixed(2)}mm ≈ 0.41mm（对称）`)
  }
  // 黑带内侧（露出孔段与成像之间）纯黑：无品牌文案/帧号簇
  const haveBlobs = bandBlobs.every((b) => b.length > 0)
  let innerInk = haveBlobs ? 0 : -1
  if (haveBlobs) {
    if (horizontal) {
      const topEnd = Math.max(...bandBlobs[0].map((b) => b.y1))
      const botStart = Math.min(...bandBlobs[1].map((b) => b.y0))
      for (let y = topEnd + 4; y <= bb.y0 - 4; y += 2) for (let x = 0; x < img.w; x += 2) if (!isBlack(px(img, x, y))) innerInk++
      for (let y = bb.y1 + 4; y <= botStart - 4; y += 2) for (let x = 0; x < img.w; x += 2) if (!isBlack(px(img, x, y))) innerInk++
    } else {
      const leftEnd = Math.max(...bandBlobs[0].map((b) => b.x1))
      const rightStart = Math.min(...bandBlobs[1].map((b) => b.x0))
      for (let x = leftEnd + 4; x <= bb.x0 - 4; x += 2) for (let y = 0; y < img.h; y += 2) if (!isBlack(px(img, x, y))) innerInk++
      for (let x = bb.x1 + 4; x <= rightStart - 4; x += 2) for (let y = 0; y < img.h; y += 2) if (!isBlack(px(img, x, y))) innerInk++
    }
  }
  check(innerInk === 0, `黑带内侧纯黑无边字（异常像素 ${innerInk}）`)
  // 侧黑边（横向左右 / 纵向上下）纯黑：无条码/小代码
  let sideInk = 0
  if (horizontal) {
    for (let y = bb.y0; y <= bb.y1; y += 2) {
      for (let x = 0; x <= bb.x0 - 2; x += 2) if (!isBlack(px(img, x, y))) sideInk++
      for (let x = bb.x1 + 2; x < img.w; x += 2) if (!isBlack(px(img, x, y))) sideInk++
    }
  } else {
    for (let x = bb.x0; x <= bb.x1; x += 2) {
      for (let y = 0; y <= bb.y0 - 2; y += 2) if (!isBlack(px(img, x, y))) sideInk++
      for (let y = bb.y1 + 2; y < img.h; y += 2) if (!isBlack(px(img, x, y))) sideInk++
    }
  }
  check(sideInk === 0, `侧黑边纯黑无条码（异常像素 ${sideInk}）`)
}

console.log(failures.length ? `\n✗ 测量失败 ${failures.length} 项` : '\n✓ 截图像素测量全部通过')
process.exit(failures.length ? 1 : 0)