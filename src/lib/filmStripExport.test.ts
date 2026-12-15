import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILM_135_STRIP } from '../templates/presets'
import { DEFAULT_TRANSFORM } from './collage'
import { DEFAULT_STYLE_SETTINGS } from './filmStyle'
import { clearFrameEdgeMasks, exportSteps, stripWindow, type StripSurface } from './filmStrip'
import {
  exportFilmStrip,
  exportFilmStripCrop,
  exportFilmStripCrops,
  isOpaqueBlack,
  renderStripExport,
  verifyStripSurface,
  type StripExportImage,
} from './filmStripExport'
import { getPreviewImage } from './image'
import { saveOutput } from './save'
import type { FilmStripItem } from '../store/filmStrip'

vi.mock('./save', () => ({
  saveOutput: vi.fn(async () => 'download'),
  tryShareBatchOnIosWeb: vi.fn(async () => false),
}))
// 批量导出截取图按平台分支：单测走「浏览器逐张落盘」路径，并跳过逐张下载间隔
vi.mock('./platform', () => ({ isIosWeb: () => false, isNativeApp: () => true }))
vi.mock('./image', () => ({
  getPreviewImage: vi.fn(async () => ({ naturalWidth: 6000, naturalHeight: 4000 })),
}))

const T = FILM_135_STRIP

/** 画布行为可配置：模拟拿不到 2D 上下文、宽高被浏览器钳制、回读为透明（iOS 式静默空白）、回读抛错 */
interface StubOptions {
  maxContextWidth?: number
  clampWidth?: number
  blankAboveWidth?: number
  readThrows?: boolean
}

interface MockCanvas {
  width: number
  height: number
  contextOptions: unknown
  /** 成品画布上的调用序列（op 名） */
  ops: string[]
  /** getImageData 回读的点 */
  reads: Array<[number, number]>
}

/** 最小 Canvas 2D mock：只记录调用与回读点，不做真实光栅化（与 filmStrip.test.ts 同一套写法） */
function stubDocument(opts: StubOptions = {}): MockCanvas[] {
  const canvases: MockCanvas[] = []
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      let width = 0
      let height = 0
      let contextOptions: unknown
      const ops: string[] = []
      const reads: Array<[number, number]> = []
      const rec = (op: string) => ops.push(op)
      const ctx = {
        fillStyle: '',
        globalAlpha: 1,
        shadowColor: '',
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        imageSmoothingQuality: '',
        getImageData: (x: number, y: number) => {
          reads.push([x, y])
          if (opts.readThrows) throw new Error('readback failed')
          const blank = opts.blankAboveWidth !== undefined && width > opts.blankAboveWidth
          return { data: blank ? [0, 0, 0, 0] : [0, 0, 0, 255] }
        },
        fillRect: () => rec('fillRect'),
        drawImage: () => rec('drawImage'),
        fillText: () => rec('fillText'),
        save: () => rec('save'),
        restore: () => rec('restore'),
        translate: () => rec('translate'),
        rotate: () => rec('rotate'),
        beginPath: () => rec('beginPath'),
        closePath: () => rec('closePath'),
        moveTo: () => rec('moveTo'),
        lineTo: () => rec('lineTo'),
        quadraticCurveTo: () => rec('quadraticCurveTo'),
        arc: () => rec('arc'),
        arcTo: () => rec('arcTo'),
        rect: () => rec('rect'),
        clip: () => rec('clip'),
        fill: () => rec('fill'),
      }
      const canvas: MockCanvas & { getContext: (kind: string, options?: unknown) => unknown; toBlob: (cb: (b: Blob | null) => void, type: string) => void } = {
        get width() {
          return width
        },
        set width(value: number) {
          width = opts.clampWidth ? Math.min(value, opts.clampWidth) : value
        },
        get height() {
          return height
        },
        set height(value: number) {
          height = value
        },
        get contextOptions() {
          return contextOptions
        },
        getContext: (kind: string, options?: unknown) => {
          if (kind !== '2d') return null
          if (opts.maxContextWidth !== undefined && width > opts.maxContextWidth) return null
          contextOptions = options
          return ctx
        },
        toBlob: (cb, type) => cb(new Blob(['x'], { type })),
        ops,
        reads,
      }
      canvases.push(canvas)
      return canvas
    },
  })
  return canvases
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  clearFrameEdgeMasks()
})

/** 3 张 6000×4000 的拼接长图：16384 → 8192 → 4096 三档 */
const threeSteps = () => exportSteps(stripWindow(3, T), 16384 / 116, T)

/** 解码替身：按调用顺序记录，release 时也记录（断言串行：第 i 张释放后才解码第 i+1 张） */
function makeDecode(log: string[] = []) {
  return vi.fn(async (index: number): Promise<StripExportImage> => {
    log.push(`decode ${index}`)
    return {
      source: {} as CanvasImageSource,
      srcW: 6000,
      srcH: 4000,
      transform: DEFAULT_TRANSFORM,
      release: () => log.push(`release ${index}`),
    }
  })
}

const okEncode = () => vi.fn(async () => new Blob(['x']))

describe('renderStripExport：自检 + 降档 + 逐张串行解码', () => {
  it('首档成功：自检回读四角与中心 → 串行解码逐张绘制、画完即释放 → 齿孔 → 编码一次', async () => {
    const canvases = stubDocument()
    const log: string[] = []
    const decode = makeDecode(log)
    const encode = okEncode()
    const frames: Array<[number, number]> = []
    const attempts: Array<[number, number, number]> = []
    const result = await renderStripExport(stripWindow(3, T), exportSteps(stripWindow(3, T), 10, T), T, decode, encode, {
      onAttempt: (attempt, step) => attempts.push([attempt, step.width, step.height]),
      onFrame: (done, total) => frames.push([done, total]),
    })
    expect(log).toEqual(['decode 0', 'release 0', 'decode 1', 'release 1', 'decode 2', 'release 2'])
    expect(frames).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ])
    expect(attempts).toEqual([[0, 1160, 350]])
    expect(encode).toHaveBeenCalledTimes(1)
    expect(result.attempt).toBe(0)
    expect(result.width).toBe(1160)
    expect(result.height).toBe(350)
    expect(result.blob.size).toBeGreaterThan(0)
    // 自检回读：四角与中心 5 个点
    expect(canvases[0].reads).toEqual([
      [0, 0],
      [1159, 0],
      [0, 349],
      [1159, 349],
      [580, 175],
    ])
    // 导出画布按 willReadFrequently 创建
    expect(canvases[0].contextOptions).toEqual({ willReadFrequently: true })
    // 调用序列：黑片基 → 3 次「画幅 drawImage + 边缘遮罩一圈 4 条带子」（不做硬边裁剪）→ 3 × 16 次齿孔贴图
    const ops = canvases[0].ops
    expect(ops[0]).toBe('fillRect')
    expect(ops).not.toContain('clip')
    expect(ops.filter((op) => op === 'drawImage')).toHaveLength(3 * 5 + 48)
  })

  it('首档回读是透明（iOS 式静默空白）→ 一张图都不解码就换第二档，第二档成功', async () => {
    stubDocument({ blankAboveWidth: 10000 })
    const decode = makeDecode()
    const encode = okEncode()
    const attempts: number[] = []
    const result = await renderStripExport(stripWindow(3, T), threeSteps(), T, decode, encode, {
      onAttempt: (attempt) => attempts.push(attempt),
    })
    expect(attempts).toEqual([0, 1])
    expect(result).toMatchObject({ attempt: 1, width: 8192, height: 2472 })
    expect(decode).toHaveBeenCalledTimes(3)
    expect(encode).toHaveBeenCalledTimes(1)
  })

  it('拿不到 2D 上下文 → 换下一档', async () => {
    stubDocument({ maxContextWidth: 8192 })
    const decode = makeDecode()
    const result = await renderStripExport(stripWindow(3, T), threeSteps(), T, decode, okEncode())
    expect(result).toMatchObject({ attempt: 1, width: 8192, height: 2472 })
    expect(decode).toHaveBeenCalledTimes(3)
  })

  it('画布宽高回读与期望不符（被浏览器钳制）→ 换下一档', async () => {
    stubDocument({ clampWidth: 8192 })
    const result = await renderStripExport(stripWindow(3, T), threeSteps(), T, makeDecode(), okEncode())
    expect(result).toMatchObject({ attempt: 1, width: 8192, height: 2472 })
  })

  it('编码为空或抛错 → 换下一档；第三档成功', async () => {
    stubDocument()
    const encode = vi
      .fn<() => Promise<Blob>>()
      .mockResolvedValueOnce(new Blob([]))
      .mockRejectedValueOnce(new Error('图片编码失败'))
      .mockResolvedValueOnce(new Blob(['x']))
    const result = await renderStripExport(stripWindow(3, T), threeSteps(), T, makeDecode(), encode)
    expect(encode).toHaveBeenCalledTimes(3)
    expect(result.attempt).toBe(2)
    expect(result.width).toBe(4096)
  })

  it('三档都失败：抛中文错误并带上最后一次尝试的尺寸，不编码', async () => {
    stubDocument({ blankAboveWidth: 100 })
    const encode = okEncode()
    await expect(renderStripExport(stripWindow(3, T), threeSteps(), T, makeDecode(), encode)).rejects.toThrow(
      /导出失败.*4096×1236/,
    )
    expect(encode).not.toHaveBeenCalled()
  })

  it('解码失败也判该档失败：每档在第 1 张就失败，三档后报中文错误并带原因', async () => {
    stubDocument()
    const decode = vi.fn(async () => {
      throw new Error('The source image could not be decoded')
    })
    await expect(renderStripExport(stripWindow(3, T), threeSteps(), T, decode, okEncode())).rejects.toThrow(
      /导出失败.*第 1 张图片解码失败.*could not be decoded/,
    )
    expect(decode).toHaveBeenCalledTimes(3)
  })

  it('解码失败的报错带图片序号：第 2 张坏 → 报「第 2 张图片解码失败」，用户能定位是哪一张', async () => {
    stubDocument()
    const ok = makeDecode()
    const decode = vi.fn(async (index: number): Promise<StripExportImage> => {
      if (index === 1) throw new Error('图片加载失败')
      return ok(index)
    })
    await expect(renderStripExport(stripWindow(3, T), threeSteps(), T, decode, okEncode())).rejects.toThrow(
      /导出失败.*第 2 张图片解码失败（图片加载失败）/,
    )
    // 每档都先解第 1 张、再在第 2 张失败：3 档共 6 次解码，不落盘
    expect(decode).toHaveBeenCalledTimes(6)
  })

  it('降档时把上一档的失败原因带给进度：界面据此如实显示为什么降档，不一律说「尺寸过大」', async () => {
    stubDocument({ blankAboveWidth: 10000 })
    const attempts: Array<[number, string | undefined]> = []
    const result = await renderStripExport(stripWindow(3, T), threeSteps(), T, makeDecode(), okEncode(), {
      onAttempt: (attempt, _step, previousReason) => attempts.push([attempt, previousReason]),
    })
    expect(result.attempt).toBe(1)
    expect(attempts).toHaveLength(2)
    expect(attempts[0]).toEqual([0, undefined])
    expect(attempts[1][0]).toBe(1)
    expect(attempts[1][1]).toContain('画布自检未通过')
  })

  it('失败那一档的画布在换下一档前被释放（宽高置 0），不等 GC', async () => {
    clearFrameEdgeMasks()
    const canvases = stubDocument({ blankAboveWidth: 10000 })
    await renderStripExport(stripWindow(3, T), threeSteps(), T, makeDecode(), okEncode())
    // 首档画布（自检失败，没画到画幅）+ 第二档画布（成功）+ 3 张画幅边缘遮罩 + 齿孔 sprite
    expect(canvases).toHaveLength(6)
    expect(canvases[0].width).toBe(0)
    expect(canvases[0].height).toBe(0)
    expect(canvases[1].width).toBe(8192)
    expect(canvases[1].height).toBe(2472)
  })

  it('没有可用尺寸时抛中文错误', async () => {
    stubDocument()
    await expect(renderStripExport(stripWindow(3, T), [], T, makeDecode(), okEncode())).rejects.toThrow('没有可用的导出尺寸')
  })
})

describe('自检：isOpaqueBlack 与 verifyStripSurface', () => {
  it('不透明黑 = alpha 255 且 RGB 都不超过 8；透明与白色都不算', () => {
    expect(isOpaqueBlack([0, 0, 0, 255])).toBe(true)
    expect(isOpaqueBlack([8, 8, 8, 255])).toBe(true)
    expect(isOpaqueBlack([9, 0, 0, 255])).toBe(false)
    expect(isOpaqueBlack([0, 0, 0, 0])).toBe(false)
    expect(isOpaqueBlack([255, 255, 255, 255])).toBe(false)
  })

  it('画布宽高回读不符或回读抛错都判失败，正常黑片基通过', async () => {
    stubDocument({ readThrows: true })
    const { createStripSurface } = await import('./filmStrip')
    const throwing: StripSurface = createStripSurface(stripWindow(3, T), 10, T)
    expect(verifyStripSurface(throwing)).toBe(false)

    stubDocument()
    const ok: StripSurface = createStripSurface(stripWindow(3, T), 10, T)
    expect(verifyStripSurface(ok)).toBe(true)
    ok.canvas.width = 5
    expect(verifyStripSurface(ok)).toBe(false)
  })
})

describe('exportFilmStrip / exportFilmStripCrop：解码方式、进度与文件名', () => {
  const makeItems = (count: number): FilmStripItem[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `c${i}`,
      file: new File(['x'], `${i + 1}.jpg`, { type: 'image/jpeg' }),
      url: `blob:${i}`,
      name: `${i + 1}.jpg`,
      width: 6000,
      height: 4000,
      transform: { ...DEFAULT_TRANSFORM },
      view: 'horizontal' as const,
      styleSettings: { ...DEFAULT_STYLE_SETTINGS },
    }))

  /** 接管 createImageBitmap：按调用顺序发位图，close 记录调用 */
  const stubBitmap = (count: number) => {
    const bitmaps = Array.from({ length: count }, () => ({ width: 6000, height: 4000, close: vi.fn() }))
    let call = 0
    const createImageBitmap = vi.fn(async (_file: Blob) => {
      const bmp = bitmaps[call % count]
      call += 1
      return bmp
    })
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    vi.stubGlobal('window', { createImageBitmap })
    return { createImageBitmap, bitmaps }
  }

  it('拼接长图：逐张 createImageBitmap、画完即 close；进度 第 i / N 张；文件名 silverhalide_strip_<宽>x<高>_<时间戳>', async () => {
    stubDocument()
    const { createImageBitmap, bitmaps } = stubBitmap(3)
    const items = makeItems(3)
    const progress: string[] = []
    const result = await exportFilmStrip(items, T, {
      format: 'jpeg',
      quality: 0.9,
      onProgress: (p) => progress.push(`${p.done}/${p.total}@${p.width}x${p.height}`),
    })
    expect(createImageBitmap).toHaveBeenCalledTimes(3)
    expect(vi.mocked(createImageBitmap).mock.calls[0][0]).toBe(items[0].file)
    for (const bmp of bitmaps) expect(bmp.close).toHaveBeenCalledTimes(1)
    // 每档开始先汇报一次（done 0），之后每张一次
    expect(progress).toEqual(['0/3@16384x4943', '1/3@16384x4943', '2/3@16384x4943', '3/3@16384x4943'])
    expect(saveOutput).toHaveBeenCalledTimes(1)
    const [blob, name] = vi.mocked(saveOutput).mock.calls[0]
    expect(blob).toBeInstanceOf(Blob)
    expect(name).toMatch(/^silverhalide_strip_16384x4943_\d+\.jpg$/)
    expect(result).toEqual({ target: 'download', name, width: 16384, height: 4943, attempt: 0 })
  })

  it('截取图：只解码窗口里的画幅（选中第 2 张 → 第 1、2、3 张），8347×5833，文件名 <源文件名>_film-135-strip', async () => {
    stubDocument()
    const { createImageBitmap } = stubBitmap(3)
    const items = makeItems(3)
    const result = await exportFilmStripCrop(
      items,
      1,
      { retainPct: 14, loop: false, perfStyle: 1 },
      T,
      { format: 'png', quality: 0.9 },
    )
    expect(createImageBitmap).toHaveBeenCalledTimes(3)
    expect(saveOutput).toHaveBeenCalledWith(expect.any(Blob), '2_film-135-strip.png')
    expect(result).toEqual({ target: 'download', name: '2_film-135-strip.png', width: 8347, height: 5833, attempt: 0 })
  })

  it('首张未勾选首尾相连：左槽留空，只解码 2 张', async () => {
    stubDocument()
    const { createImageBitmap } = stubBitmap(2)
    const result = await exportFilmStripCrop(
      makeItems(3),
      0,
      { retainPct: 14, loop: false, perfStyle: 1 },
      T,
      { format: 'jpeg', quality: 0.9 },
    )
    expect(createImageBitmap).toHaveBeenCalledTimes(2)
    expect(result.name).toBe('1_film-135-strip.jpg')
  })

  it('降档时通过进度汇报：首档自检不过 → 进度里先出现 16384 档、再切到 8192 档', async () => {
    stubDocument({ blankAboveWidth: 10000 })
    stubBitmap(3)
    const sizes: string[] = []
    const result = await exportFilmStrip(makeItems(3), T, {
      format: 'jpeg',
      quality: 0.9,
      onProgress: (p) => sizes.push(`${p.attempt}:${p.width}x${p.height}:${p.done}/${p.total}`),
    })
    expect(result.attempt).toBe(1)
    expect(sizes).toEqual([
      '0:16384x4943:0/3',
      '1:8192x2472:0/3',
      '1:8192x2472:1/3',
      '1:8192x2472:2/3',
      '1:8192x2472:3/3',
    ])
  })

  it('createImageBitmap 解码不了时回退预览 <img>（无需 close）', async () => {
    stubDocument()
    const createImageBitmap = vi.fn(async (_file: Blob) => {
      throw new Error('The source image could not be decoded')
    })
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    vi.stubGlobal('window', { createImageBitmap })
    const result = await exportFilmStrip(makeItems(2), T, { format: 'jpeg', quality: 0.9 })
    expect(getPreviewImage).toHaveBeenCalledTimes(2)
    expect(result.attempt).toBe(0)
  })

  it('没有选中图时导出截取图抛中文错误，不落盘', async () => {
    stubDocument()
    stubBitmap(1)
    await expect(
      exportFilmStripCrop(
        makeItems(3),
        -1,
        { retainPct: 14, loop: false, perfStyle: 1 },
        T,
        { format: 'jpeg', quality: 0.9 },
      ),
    ).rejects.toThrow('没有选中的图片')
    expect(saveOutput).not.toHaveBeenCalled()
  })
})

describe('exportFilmStripCrops：按当前顺序批量导出全部截取图', () => {
  const makeItems = (names: string[]): FilmStripItem[] =>
    names.map((name, i) => ({
      id: `c${i}`,
      file: new File(['x'], name, { type: 'image/jpeg' }),
      url: `blob:${i}`,
      name,
      width: 6000,
      height: 4000,
      transform: { ...DEFAULT_TRANSFORM },
      view: 'horizontal' as const,
      styleSettings: { ...DEFAULT_STYLE_SETTINGS },
    }))

  /** 接管 createImageBitmap：按调用顺序循环发位图，close 记录调用 */
  const stubBitmap = (count: number) => {
    const bitmaps = Array.from({ length: count }, () => ({ width: 6000, height: 4000, close: vi.fn() }))
    let call = 0
    const createImageBitmap = vi.fn(async (_file: Blob) => {
      const bmp = bitmaps[call % count]
      call += 1
      return bmp
    })
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    vi.stubGlobal('window', { createImageBitmap })
    return { createImageBitmap, bitmaps }
  }

  it('按当前顺序逐张导出，每张用该图自己的取景与当前设置；同名源文件追加 _2；进度逐张 1..N', async () => {
    stubDocument()
    stubBitmap(5)
    const items = makeItems(['1.jpg', '2.jpg', '1.jpg'])
    const progress: string[] = []
    const outcome = await exportFilmStripCrops(items, { retainPct: 20, loop: true, perfStyle: 1 }, T, {
      format: 'jpeg',
      quality: 0.9,
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    })
    expect(progress).toEqual(['1/3', '2/3', '3/3'])
    expect(saveOutput).toHaveBeenCalledTimes(3)
    expect(vi.mocked(saveOutput).mock.calls.map((c) => c[1])).toEqual([
      '1_film-135-strip.jpg',
      '2_film-135-strip.jpg',
      '1_film-135-strip_2.jpg',
    ])
    expect(outcome).toMatchObject({ saved: 3, total: 3, failures: [] })
    expect(outcome.targets).toEqual(['download', 'download', 'download'])
  })

  it('单张失败记录序号后继续其余张，结束时返回失败清单（不抛错）', async () => {
    stubDocument()
    const createImageBitmap = vi.fn(async () => {
      throw new Error('The source image could not be decoded')
    })
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    vi.stubGlobal('window', { createImageBitmap })
    const items = makeItems(['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'])
    // 第 3 张（下标 2）坏图：它自己与相邻两张的截取图都会失败，首尾两张成功
    vi.mocked(getPreviewImage).mockImplementation(async (url: string) => {
      if (url === 'blob:2') throw new Error('图片加载失败')
      return { naturalWidth: 6000, naturalHeight: 4000 } as unknown as HTMLImageElement
    })
    const outcome = await exportFilmStripCrops(items, { retainPct: 14, loop: false, perfStyle: 1 }, T, {
      format: 'jpeg',
      quality: 0.9,
    })
    expect(outcome.saved).toBe(2)
    expect(outcome.failures.map((f) => f.index)).toEqual([1, 2, 3])
    expect(saveOutput).toHaveBeenCalledTimes(2)
  })

  it('全部张都失败才抛中文错误，不落盘', async () => {
    stubDocument()
    const createImageBitmap = vi.fn(async () => {
      throw new Error('decode failed')
    })
    vi.stubGlobal('createImageBitmap', createImageBitmap)
    vi.stubGlobal('window', { createImageBitmap })
    vi.mocked(getPreviewImage).mockRejectedValue(new Error('图片加载失败'))
    await expect(
      exportFilmStripCrops(makeItems(['1.jpg', '2.jpg', '3.jpg']), { retainPct: 14, loop: false, perfStyle: 1 }, T, {
        format: 'jpeg',
        quality: 0.9,
      }),
    ).rejects.toThrow(/批量导出截取图失败.*3 张全部失败.*第 1 张/)
    expect(saveOutput).not.toHaveBeenCalled()
  })
})
