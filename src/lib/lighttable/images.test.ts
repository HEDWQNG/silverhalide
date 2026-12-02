import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STORE_JPEG_QUALITY,
  STORE_ORIGINAL_MAX_BYTES,
  TEXTURE_MAX_PIXELS,
  THUMB_JPEG_QUALITY,
  decodeForTexture,
  makeThumbUrl,
  preparePhoto,
  releaseTextureSource,
  textureFit,
  type ImagePipelineDeps,
} from './images'

/** 记录型画布：记下 toBlob / toDataURL 的入参与 ctx 的 drawImage / getImageData */
interface FakeCanvas {
  width: number
  height: number
  ctx: {
    imageSmoothingQuality: string
    draws: unknown[][]
    drawImage: (...args: unknown[]) => void
    getImageData: (x: number, y: number, w: number, h: number) => ImageData
  }
  toBlobCalls: { type?: string; quality?: number }[]
  toDataURLCalls: { type?: string; quality?: number }[]
}

/** 按创建顺序登记：canvas 是记录，element 是交给管线的那张画布（身份断言用） */
type FakeEntry = { canvas: FakeCanvas; element: HTMLCanvasElement }

interface DepsOptions {
  maxTextureSize?: number
  /** toBlob 回调 null（编码失败） */
  toBlobNull?: boolean
  /** 从第 N 次 toBlob 调用起编码失败（用于「缩略图成功、副本失败」） */
  toBlobNullFrom?: number
  /** 取像素时返回带暗边的图 */
  dark?: boolean
  /** getContext 返回 null */
  noCtx?: boolean
}

/** 合成 RGBA：全白，或四边向内 4 px 的整行 / 列为黑（暗边检测应为 true） */
function rasterOf(width: number, height: number, dark: boolean): ImageData {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  if (dark) {
    for (let x = 0; x < width; x++) for (const y of [4, height - 5]) data.set([0, 0, 0, 255], (y * width + x) * 4)
    for (let y = 0; y < height; y++) for (const x of [4, width - 5]) data.set([0, 0, 0, 255], (y * width + x) * 4)
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}

function makeDeps(opts: DepsOptions = {}) {
  const canvases: FakeEntry[] = []
  /** 跨画布累计的 toBlob 调用序号（缩略图是第 0 次） */
  let blobCalls = 0
  const makeCanvas = (): HTMLCanvasElement => {
    const draws: unknown[][] = []
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      ctx: {
        imageSmoothingQuality: 'low',
        draws,
        drawImage: (...args: unknown[]) => {
          draws.push(args)
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => rasterOf(w, h, Boolean(opts.dark)),
      },
      toBlobCalls: [],
      toDataURLCalls: [],
    }
    const element = {
      get width() {
        return canvas.width
      },
      set width(v: number) {
        canvas.width = v
      },
      get height() {
        return canvas.height
      },
      set height(v: number) {
        canvas.height = v
      },
      getContext: (kind: string) => (kind === '2d' && !opts.noCtx ? canvas.ctx : null),
      toBlob: (cb: (b: Blob | null) => void, type?: string, quality?: number) => {
        canvas.toBlobCalls.push({ type, quality })
        const fail = Boolean(opts.toBlobNull) || (opts.toBlobNullFrom !== undefined && blobCalls >= opts.toBlobNullFrom)
        blobCalls += 1
        queueMicrotask(() => cb(fail ? null : new Blob(['j'], { type })))
      },
      toDataURL: (type?: string, quality?: number) => {
        canvas.toDataURLCalls.push({ type, quality })
        return `data:${type};base64,/9j/`
      },
    }
    const entry: FakeEntry = { canvas, element: element as unknown as HTMLCanvasElement }
    canvases.push(entry)
    return entry.element
  }
  const deps: ImagePipelineDeps = { maxTextureSize: opts.maxTextureSize ?? 4096, makeCanvas }
  return { deps, canvases }
}

const fakeBitmap = (width: number, height: number) =>
  ({ width, height, close: vi.fn() }) as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> }

const jpg = (name: string, content = 'x'): File => new File([content], name, { type: 'image/jpeg' })

/** 指定 size 的 JPEG：File.size 是只读原型属性，展开会丢掉 type，所以这里直接覆盖自身属性 */
function jpgOfSize(name: string, size: number): File {
  const file = new File(['x'], name, { type: 'image/jpeg' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

/** 桩掉 <img>：loadImage 用 new Image()；可配置加载失败 */
function stubImage(opts: { fail?: boolean; width?: number; height?: number }): string[] {
  const urls: string[] = []
  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 0
    naturalHeight = 0
    private url = ''
    set src(url: string) {
      this.url = url
      urls.push(url)
      queueMicrotask(() => {
        if (opts.fail) {
          this.onerror?.()
          return
        }
        this.naturalWidth = opts.width ?? 0
        this.naturalHeight = opts.height ?? 0
        this.onload?.()
      })
    }
    get src(): string {
      return this.url
    }
  }
  vi.stubGlobal('Image', FakeImage)
  return urls
}

/** 缩略图 objectURL 在 node 下可用但不可读：桩成固定串便于断言 */
beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('textureFit 纹理尺寸', () => {
  it('不需要缩小时返回 null（最长边与总像素都在上限内）', () => {
    expect(textureFit(3000, 2000, 4096)).toBeNull()
    // 4094×1954 = 7,999,676 ≤ 800 万、长边 4094 ≤ 4096
    expect(textureFit(4094, 1954, 4096)).toBeNull()
    expect(textureFit(4000, 2000, 4096)).toBeNull()
  })

  it('最长边与总像素同时约束：按更严格的缩小比例，保持宽高比并取整', () => {
    // 8000×6000 的像素比 sqrt(8e6 / 48e6) = 0.408 比长边比 0.512 更严格
    expect(textureFit(8000, 6000, 4096)).toEqual({ width: 3266, height: 2449 })
    expect(textureFit(6000, 8000, 4096)).toEqual({ width: 2449, height: 3266 })
    // 两个约束要同时满足：长边 ≤ 4096 且总像素 ≤ 800 万
    const fit = textureFit(8000, 6000, 4096)
    if (!fit) throw new Error('应需要缩小')
    expect(Math.max(fit.width, fit.height)).toBeLessThanOrEqual(4096)
    expect(fit.width * fit.height).toBeLessThanOrEqual(TEXTURE_MAX_PIXELS)
    expect(fit.width / fit.height).toBeCloseTo(4 / 3, 2)
  })

  it('总像素超过 8,000,000：按 sqrt(8e6 / 像素数) 缩小', () => {
    const fit = textureFit(6000, 4000, 4096)
    if (!fit) throw new Error('应需要缩小')
    // s = sqrt(8e6 / 24e6) = 0.577 → 3464 × 2309，总像素 ≈ 8.0e6
    expect(fit.width).toBe(3464)
    expect(fit.height).toBe(2309)
    expect(fit.width * fit.height).toBeLessThanOrEqual(TEXTURE_MAX_PIXELS)
    expect(fit.width / fit.height).toBeCloseTo(1.5, 2)
  })

  it('取整后不会越过 8,000,000 像素硬上限（近边界尺寸）', () => {
    // 3000×2667 = 8,001,000，缩放比 0.99994 四舍五入会原样返回，必须收敛
    const near = textureFit(3000, 2667, 4096)
    if (!near) throw new Error('应需要缩小')
    expect(near.width * near.height).toBeLessThanOrEqual(TEXTURE_MAX_PIXELS)
    expect(Math.max(near.width, near.height)).toBeLessThanOrEqual(4096)
    // 4650×6348 的取整结果同样要收敛
    const tall = textureFit(4650, 6348, 4096)
    if (!tall) throw new Error('应需要缩小')
    expect(tall.width * tall.height).toBeLessThanOrEqual(TEXTURE_MAX_PIXELS)
    // 近边界宽度抽样：所有需要缩小的结果都必须满足硬上限
    for (let w = 2000; w <= 4100; w += 1) {
      for (const h of [w - 1, w, w + 1]) {
        const fit = textureFit(w, h, 4096)
        if (!fit) continue
        expect(fit.width * fit.height).toBeLessThanOrEqual(TEXTURE_MAX_PIXELS)
        expect(Math.max(fit.width, fit.height)).toBeLessThanOrEqual(4096)
      }
    }
  })

  it('两个上限同时超时取更小者；极端比例至少 1 px；非法尺寸返回 null', () => {
    // 8000 × 8000：长边比 0.512，像素比 sqrt(8e6/64e6) = 0.354 → 2828 × 2828
    expect(textureFit(8000, 8000, 4096)).toEqual({ width: 2828, height: 2828 })
    expect(textureFit(100000, 10, 4096)).toEqual({ width: 4096, height: 1 })
    expect(textureFit(0, 100, 4096)).toBeNull()
    expect(textureFit(-1, 100, 4096)).toBeNull()
    expect(textureFit(Number.NaN, 100, 4096)).toBeNull()
    expect(textureFit(Number.POSITIVE_INFINITY, 100, 4096)).toBeNull()
  })
})

describe('preparePhoto 导入', () => {
  it('非图片文件 → null，不解码', async () => {
    const createImageBitmap = vi.fn()
    const { deps } = makeDeps()
    await expect(preparePhoto(new File(['x'], 'notes.txt', { type: 'text/plain' }), { ...deps, createImageBitmap })).resolves.toBeNull()
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('无需降采样：source 就是位图（不 close）、缩略图 240 px JPEG 0.86 objectURL、副本用原文件', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const createImageBitmap = vi.fn(async () => bitmap)
    const { deps, canvases } = makeDeps()
    const file = jpg('scan.jpg')
    const prepared = await preparePhoto(file, { ...deps, createImageBitmap })
    if (!prepared) throw new Error('应解码成功')
    // 解码选项：应用 EXIF 方向、高质量缩放
    expect(createImageBitmap).toHaveBeenCalledWith(file, { imageOrientation: 'from-image', resizeQuality: 'high' })
    expect(prepared.source).toBe(bitmap)
    expect(bitmap.close).not.toHaveBeenCalled()
    expect(prepared.item).toEqual({
      name: 'scan',
      file,
      thumbUrl: 'blob:mock',
      pxWidth: 3000,
      pxHeight: 2000,
      border: false,
      format: null,
      kinds: null,
      free: false,
      scale: 1,
      rotation: 0,
      onTable: false,
      x: 0,
      y: 0,
    })
    // 两张画布：缩略图 240 × 160、检测 192 × 128；都是 high 平滑
    expect(canvases.map((c) => [c.canvas.width, c.canvas.height])).toEqual([
      [240, 160],
      [192, 128],
    ])
    expect(canvases[0].canvas.ctx.imageSmoothingQuality).toBe('high')
    expect(canvases[0].canvas.ctx.draws).toEqual([[bitmap, 0, 0, 240, 160]])
    expect(canvases[0].canvas.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: THUMB_JPEG_QUALITY }])
    expect(canvases[0].canvas.toDataURLCalls).toEqual([])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('暗边检测结果进入 item.border（带黑边的样例为 true）', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const { deps } = makeDeps({ dark: true })
    const prepared = await preparePhoto(jpg('bordered.jpg'), { ...deps, createImageBitmap: async () => bitmap })
    expect(prepared?.item.border).toBe(true)
  })

  it('需要降采样：source 是降采样画布、原位图被 close、px 记原始尺寸；副本用该画布重编码 JPEG 0.92', async () => {
    const bitmap = fakeBitmap(6000, 4000)
    const { deps, canvases } = makeDeps()
    const file = jpg('big.jpg', 'x'.repeat(20))
    const prepared = await preparePhoto(file, { ...deps, createImageBitmap: async () => bitmap })
    if (!prepared) throw new Error('应解码成功')
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    expect(prepared.source).toBe(canvases[0].element)
    expect(canvases[0].canvas).toMatchObject({ width: 3464, height: 2309 })
    expect(canvases[0].canvas.ctx.draws).toEqual([[bitmap, 0, 0, 3464, 2309]])
    expect(prepared.item.pxWidth).toBe(6000)
    expect(prepared.item.pxHeight).toBe(4000)
    // 文件只有 20 字节，但降采样了 → 仍用降采样画布重编码
    expect(prepared.item.file).not.toBe(file)
    expect(canvases[0].canvas.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: STORE_JPEG_QUALITY }])
    expect(await prepared.item.file.text()).toBe('j')
  })

  it('无需降采样但文件超过 12 MB → 原尺寸画布重编码副本；恰好 12 MB 原样', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const { deps, canvases } = makeDeps()
    const bigFile = jpgOfSize('huge.jpg', STORE_ORIGINAL_MAX_BYTES + 1)
    const prepared = await preparePhoto(bigFile, { ...deps, createImageBitmap: async () => bitmap })
    if (!prepared) throw new Error('应解码成功')
    // 第 3 张画布：原尺寸 3000 × 2000
    expect(canvases.map((c) => [c.canvas.width, c.canvas.height])).toEqual([
      [240, 160],
      [192, 128],
      [3000, 2000],
    ])
    expect(canvases[2].canvas.ctx.draws).toEqual([[bitmap, 0, 0, 3000, 2000]])
    expect(canvases[2].canvas.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: STORE_JPEG_QUALITY }])
    expect(prepared.item.file).not.toBe(bigFile)
    expect(bitmap.close).not.toHaveBeenCalled()
    const edgeFile = jpgOfSize('edge.jpg', STORE_ORIGINAL_MAX_BYTES)
    const again = await preparePhoto(edgeFile, { ...deps, createImageBitmap: async () => bitmap })
    expect(again?.item.file).toBe(edgeFile)
  })

  it('位图解码失败回退 <img>：source 是图片元素、objectURL 用完即 revoke', async () => {
    const urls = stubImage({ width: 1800, height: 1200 })
    const { deps, canvases } = makeDeps()
    const file = jpg('fallback.png', 'pngdata')
    const prepared = await preparePhoto(file, {
      ...deps,
      createImageBitmap: async () => {
        throw new Error('unsupported')
      },
    })
    if (!prepared) throw new Error('回退应成功')
    expect(URL.createObjectURL).toHaveBeenCalledWith(file)
    expect(urls).toEqual(['blob:mock'])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
    expect(prepared.source).toHaveProperty('naturalWidth', 1800)
    expect(prepared.item).toMatchObject({ name: 'fallback', pxWidth: 1800, pxHeight: 1200, thumbUrl: 'blob:mock' })
    expect(canvases[0].canvas.ctx.draws[0]?.[0]).toBe(prepared.source)
  })

  it('两路都失败 → null', async () => {
    stubImage({ fail: true })
    const { deps } = makeDeps()
    const prepared = await preparePhoto(jpg('broken.jpg'), {
      ...deps,
      createImageBitmap: async () => {
        throw new Error('unsupported')
      },
    })
    expect(prepared).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
  })

  it('环境没有 createImageBitmap 时直接走 <img>', async () => {
    stubImage({ width: 800, height: 600 })
    const { deps } = makeDeps()
    const prepared = await preparePhoto(jpg('a.jpg'), deps)
    expect(prepared?.item).toMatchObject({ pxWidth: 800, pxHeight: 600 })
  })

  it('缩略图 toBlob 失败回退 dataURL', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const { deps, canvases } = makeDeps({ toBlobNull: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prepared = await preparePhoto(jpg('thumb.jpg'), { ...deps, createImageBitmap: async () => bitmap })
    expect(prepared?.item.thumbUrl).toBe('data:image/jpeg;base64,/9j/')
    expect(canvases[0].canvas.toDataURLCalls).toEqual([{ type: 'image/jpeg', quality: THUMB_JPEG_QUALITY }])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('其它步骤抛错不吞：带文件名向上抛，且不泄漏解码位图', async () => {
    const bitmap = fakeBitmap(6000, 4000)
    const { deps } = makeDeps({ toBlobNull: true })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // 缩略图回退 dataURL 成功；但降采样画布的副本编码返回 null → 抛错
    await expect(preparePhoto(jpg('oops.jpg'), { ...deps, createImageBitmap: async () => bitmap })).rejects.toThrow('无法解码 oops.jpg（图片编码失败）')
    // 降采样时原位图已经 close；source 是画布，不会再 close
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('无需降采样时出错：source 位图被 close 后再抛', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const bigFile = jpgOfSize('leak.jpg', STORE_ORIGINAL_MAX_BYTES + 1)
    const { deps } = makeDeps({ toBlobNull: true })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(preparePhoto(bigFile, { ...deps, createImageBitmap: async () => bitmap })).rejects.toThrow('无法解码 leak.jpg（图片编码失败）')
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('画布没有 2D 上下文 → 抛带文件名的错误', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const { deps } = makeDeps({ noCtx: true })
    await expect(preparePhoto(jpg('noctx.jpg'), { ...deps, createImageBitmap: async () => bitmap })).rejects.toThrow(
      '无法解码 noctx.jpg（无法创建 Canvas 2D 上下文）',
    )
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('需要降采样但画布不可用：先释放整张解码位图再抛', async () => {
    const bitmap = fakeBitmap(6000, 4000)
    const { deps } = makeDeps({ noCtx: true })
    await expect(preparePhoto(jpg('big-noctx.jpg'), { ...deps, createImageBitmap: async () => bitmap })).rejects.toThrow(
      '无法解码 big-noctx.jpg（无法创建 Canvas 2D 上下文）',
    )
    // 此时 source 尚未赋值，泄漏只能由 fitToTexture 自己兜住
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('缩略图 objectURL 已生成后副本编码失败：撤销该 URL 再抛', async () => {
    const bitmap = fakeBitmap(3000, 2000)
    const bigFile = jpgOfSize('leak-url.jpg', STORE_ORIGINAL_MAX_BYTES + 1)
    // 第 0 次 toBlob（缩略图）成功，第 1 次（持久化副本）返回 null
    const { deps } = makeDeps({ toBlobNullFrom: 1 })
    await expect(preparePhoto(bigFile, { ...deps, createImageBitmap: async () => bitmap })).rejects.toThrow('无法解码 leak-url.jpg（图片编码失败）')
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
  })
})

describe('decodeForTexture 恢复 / 上台前解码', () => {
  it('只做解码与降采样：无需缩小时 source 是位图、px 为原始尺寸、不建画布', async () => {
    const bitmap = fakeBitmap(2000, 1000)
    const { deps, canvases } = makeDeps()
    const decoded = await decodeForTexture(new Blob(['x']), { ...deps, createImageBitmap: async () => bitmap })
    expect(decoded).toEqual({ source: bitmap, pxWidth: 2000, pxHeight: 1000 })
    expect(bitmap.close).not.toHaveBeenCalled()
    expect(canvases).toHaveLength(0)
  })

  it('需要缩小时 source 是画布、原位图 close、px 仍记原始尺寸', async () => {
    const bitmap = fakeBitmap(5000, 5000)
    const { deps, canvases } = makeDeps()
    const decoded = await decodeForTexture(new Blob(['x']), { ...deps, createImageBitmap: async () => bitmap })
    expect(decoded?.pxWidth).toBe(5000)
    expect(decoded?.pxHeight).toBe(5000)
    expect(decoded?.source).toBe(canvases[0].element)
    expect(canvases[0].canvas).toMatchObject({ width: 2828, height: 2828 })
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('无法解码 → null', async () => {
    stubImage({ fail: true })
    const { deps } = makeDeps()
    await expect(
      decodeForTexture(new Blob(['x']), {
        ...deps,
        createImageBitmap: async () => {
          throw new Error('unsupported')
        },
      }),
    ).resolves.toBeNull()
  })
})

describe('makeThumbUrl 缩略图', () => {
  it('长边 240 px、JPEG 0.86 objectURL；小图不放大', async () => {
    const { deps, canvases } = makeDeps()
    expect(await makeThumbUrl(fakeBitmap(4800, 1200), deps)).toBe('blob:mock')
    expect(canvases[0].canvas).toMatchObject({ width: 240, height: 60 })
    expect(canvases[0].canvas.toBlobCalls).toEqual([{ type: 'image/jpeg', quality: THUMB_JPEG_QUALITY }])
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    await makeThumbUrl(fakeBitmap(100, 50), deps)
    expect(canvases[1].canvas).toMatchObject({ width: 100, height: 50 })
  })

  it('toBlob 返回 null → 回退 toDataURL 并留痕', async () => {
    const { deps, canvases } = makeDeps({ toBlobNull: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await makeThumbUrl(fakeBitmap(100, 50), deps)).toBe('data:image/jpeg;base64,/9j/')
    expect(canvases[0].canvas.toDataURLCalls).toEqual([{ type: 'image/jpeg', quality: THUMB_JPEG_QUALITY }])
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('releaseTextureSource', () => {
  it('ImageBitmap 调 close；画布 / 图片元素什么都不做', () => {
    const bitmap = fakeBitmap(10, 10)
    releaseTextureSource(bitmap)
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    const canvas = makeDeps().deps.makeCanvas?.()
    if (!canvas) throw new Error('应有画布')
    expect(() => releaseTextureSource(canvas)).not.toThrow()
    expect(() => releaseTextureSource({ naturalWidth: 1 } as unknown as HTMLImageElement)).not.toThrow()
  })
})
