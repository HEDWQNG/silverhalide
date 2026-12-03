import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadImage } from '../image'
import { saveOutput } from '../save'
import {
  SHARE_BRAND_HEIGHT_MM,
  SHARE_BRAND_OFFSET_MM,
  SHARE_BOTTOM_BAND_MM,
  SHARE_DIALOG_TITLE,
  SHARE_FILE_NAME,
  SHARE_JPEG_QUALITY,
  SHARE_LONG_SIDE,
  SHARE_SIDE_MARGIN_MM,
  SHARE_TAGLINE_COLOR,
  SHARE_TITLE_COLOR,
  SHARE_TOP_MARGIN_MM,
  SHARE_VIEW_LONG_SIDE,
  canCopyImages,
  canShareFile,
  composeShareCanvas,
  copyCanvasAsPng,
  isInAppBrowser,
  loadBrandIcon,
  makeShareFile,
  saveShareImage,
  shareImage,
  shareLayout,
  shareSupport,
  viewShareScale,
} from './share'

// 浏览器动作的外部依赖：图片加载与保存走桩，便于覆盖失败 / 委托分支
vi.mock('../image', () => ({ loadImage: vi.fn() }))
vi.mock('../save', () => ({ saveOutput: vi.fn() }))

/** 绘制调用记录（写法照 render.test.ts 的 makeCtx） */
interface Call {
  op: string
  args: unknown[]
  fillStyle: string
  font: string
  shadowColor: string
}

function makeCtx() {
  const calls: Call[] = []
  const rec = (op: string, args: unknown[] = []) => {
    calls.push({ op, args, fillStyle: ctx.fillStyle, font: ctx.font, shadowColor: ctx.shadowColor })
  }
  const ctx = {
    calls,
    fillStyle: '',
    font: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    fillRect: (...a: number[]) => rec('fillRect', a),
    drawImage: (...a: unknown[]) => rec('drawImage', a),
    fillText: (...a: unknown[]) => rec('fillText', a),
    save: () => rec('save'),
    restore: () => rec('restore'),
  }
  return ctx
}

/** 接管 document.createElement('canvas')，返回带记录型 ctx 的画布 */
function stubCanvas(): { ctx: ReturnType<typeof makeCtx>; canvas: HTMLCanvasElement } {
  const ctx = makeCtx()
  const canvas = {
    width: 0,
    height: 0,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
  }
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`意外标签: ${tag}`)
      return canvas
    },
  })
  return { ctx, canvas: canvas as unknown as HTMLCanvasElement }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.mocked(loadImage).mockReset()
  vi.mocked(saveOutput).mockReset()
})

const landscape = shareLayout({ width: 297, height: 210 })

describe('shareLayout 成图版式', () => {
  it('横向发光面 297×210 → 2400 × 2068（参考站实测 2073，允许 ±6）', () => {
    expect(landscape.width).toBe(2400)
    expect(landscape.height).toBe(2068)
    expect(Math.abs(landscape.height - 2073)).toBeLessThanOrEqual(6)
  })

  it('竖向发光面 210×297 → 1556 × 2400（参考站实测 1568，允许 ±14）', () => {
    const portrait = shareLayout({ width: 210, height: 297 })
    expect(portrait.width).toBe(1556)
    expect(portrait.height).toBe(2400)
    expect(Math.abs(portrait.width - 1568)).toBeLessThanOrEqual(14)
  })

  it('长边恰为 SHARE_LONG_SIDE；比例尺 = 长边像素 / 长边毫米', () => {
    for (const light of [{ width: 297, height: 210 }, { width: 210, height: 297 }]) {
      const layout = shareLayout(light)
      expect(Math.max(layout.width, layout.height)).toBe(SHARE_LONG_SIDE)
      const mmWidth = light.width + 2 * SHARE_SIDE_MARGIN_MM
      const mmHeight = light.height + SHARE_TOP_MARGIN_MM + SHARE_BOTTOM_BAND_MM
      expect(layout.scale).toBeCloseTo(SHARE_LONG_SIDE / Math.max(mmWidth, mmHeight), 6)
      // 世界矩形的像素尺寸与成图尺寸一致（取整差 1 px 以内）
      expect((layout.rect.right - layout.rect.left) * layout.scale).toBeCloseTo(layout.width, 0)
      expect((layout.rect.top - layout.rect.bottom) * layout.scale).toBeCloseTo(layout.height, 0)
    }
  })

  it('世界矩形：左右各留 14 mm、顶留 14 mm、底部整条 56 mm（原点在发光面中心、y 向上）', () => {
    expect(landscape.rect).toEqual({ left: -(148.5 + 14), right: 148.5 + 14, bottom: -(105 + 56), top: 105 + 14 })
  })

  it('品牌条：顶部距发光面下缘 26 mm、高 30 mm，底边贴成图下缘', () => {
    // 发光面下缘在成图里的 y = (210 + 14) × scale；再往下 26 mm
    expect(landscape.brandTop).toBeCloseTo((210 + SHARE_TOP_MARGIN_MM + SHARE_BRAND_OFFSET_MM) * landscape.scale, 6)
    expect(landscape.brandHeight).toBeCloseTo(SHARE_BRAND_HEIGHT_MM * landscape.scale, 6)
    expect(landscape.brandTop + landscape.brandHeight).toBeCloseTo(landscape.height, 0)
    // 品牌条以下没有多余留白：底带 = 留白 14 + 间距 12 + 品牌条 30
    expect(SHARE_BOTTOM_BAND_MM).toBe(SHARE_TOP_MARGIN_MM + 12 + SHARE_BRAND_HEIGHT_MM)
    expect(SHARE_BRAND_OFFSET_MM).toBe(14 + 12)
  })
})

describe('viewShareScale 画布区域导出比例', () => {
  it('成图长边恰为 SHARE_VIEW_LONG_SIDE（世界长边 = CSS 长边 / 当前 px/mm）', () => {
    const scale = viewShareScale(1440, 750, 4)
    // 世界长边 360 mm → 2400 / 360 px/mm
    expect(scale).toBeCloseTo(SHARE_VIEW_LONG_SIDE / 360, 6)
    expect((1440 / 4) * scale).toBeCloseTo(SHARE_VIEW_LONG_SIDE, 6)
    // 竖向视口按高度算
    expect(viewShareScale(750, 1440, 3)).toBeCloseTo(SHARE_VIEW_LONG_SIDE / (1440 / 3), 6)
  })

  it('尺寸 / 比例无效时返回 0（调用方据此跳过渲染）', () => {
    expect(viewShareScale(0, 0, 4)).toBe(0)
    expect(viewShareScale(-1, 320, 4)).toBe(0)
    expect(viewShareScale(1440, 750, 0)).toBe(0)
    expect(viewShareScale(1440, 750, Number.NaN)).toBe(0)
  })
})

describe('shareSupport 分享对话框按钮真值表', () => {
  const table = (canShareFiles: boolean, canCopy: boolean, touch: boolean, inAppBrowser: boolean) =>
    shareSupport({ canShareFiles, canCopy, touch, inAppBrowser })

  it('全功能的桌面浏览器：分享 / 复制 / 保存都可用', () => {
    expect(table(true, true, false, false)).toEqual({ share: true, copy: true, save: true, longPressSave: false })
  })

  it('触控设备不显示「复制」', () => {
    expect(table(true, true, true, false)).toEqual({ share: true, copy: false, save: true, longPressSave: false })
  })

  it('无剪贴板 / 无文件分享时各自隐藏，互不影响', () => {
    expect(table(false, false, false, false)).toEqual({ share: false, copy: false, save: true, longPressSave: false })
    expect(table(false, true, false, false)).toMatchObject({ share: false, copy: true })
  })

  it('内置浏览器隐藏「保存图片」，改显示长按提示；不影响分享与复制', () => {
    expect(table(true, false, true, true)).toEqual({ share: true, copy: false, save: false, longPressSave: true })
  })
})

describe('isInAppBrowser 内置浏览器判定', () => {
  it('微信 / 微博 / QQ / 钉钉 / 支付宝', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.44')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Weibo (iPhone12,1__weibo__8.5.2)')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/116.0 Mobile Safari/537.36 QQ/8.9.58')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 DingTalk/7.0.20')).toBe(true)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; U; Android 13) AppleWebKit/537.36 Chrome/116.0 Mobile Safari/537.36 AlipayClient/10.5.0')).toBe(true)
  })

  it('常规浏览器与 QQ 浏览器（MQQBrowser）不算', () => {
    expect(isInAppBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe(false)
    expect(isInAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')).toBe(false)
    expect(isInAppBrowser('Mozilla/5.0 (Linux; U; Android 13; zh-cn) AppleWebKit/537.36 MQQBrowser/13.1 Mobile Safari/537.36')).toBe(false)
    expect(isInAppBrowser('')).toBe(false)
  })
})

describe('composeShareCanvas 版式绘制序列', () => {
  const scene = { tag: 'scene' } as unknown as HTMLCanvasElement
  const icon = { width: 192, height: 192 } as unknown as HTMLImageElement

  it('画布尺寸 = 版式尺寸；先画底、再画台面图、再画图标、最后标题与标语两次 fillText', () => {
    const { ctx, canvas } = stubCanvas()
    const out = composeShareCanvas(scene, landscape, { title: 'Silverhalide', tagline: '创意胶片边框与拼图', icon })
    expect(out).toBe(canvas)
    expect(canvas.width).toBe(2400)
    expect(canvas.height).toBe(2068)
    const ops = ctx.calls.map((c) => c.op)
    expect(ops[0]).toBe('fillRect')
    expect(ctx.calls[0].args).toEqual([0, 0, 2400, 2068])
    expect(ctx.calls[0].fillStyle).toBe('#eaeaec')
    expect(ops[1]).toBe('drawImage')
    // 显式按版式尺寸绘制（渲染器向上取整可能多 1 px，不能溢出被裁）
    expect(ctx.calls[1].args).toEqual([scene, 0, 0, 2400, 2068])
    // 图标夹在 save / restore 之间（投影只作用于图标）
    expect(ops.slice(2, 5)).toEqual(['save', 'drawImage', 'restore'])
    expect(ctx.calls[3].args[0]).toBe(icon)
    expect(ops.slice(5)).toEqual(['fillText', 'fillText'])
    expect(ctx.calls.slice(5).map((c) => c.args[0])).toEqual(['Silverhalide', '创意胶片边框与拼图'])
  })

  it('品牌条版式：图标高约条高 60% 带投影；标题 600 字重 #1d1d1f、标语 400 字重 #6e6e73；文字在图标右侧', () => {
    const { ctx } = stubCanvas()
    composeShareCanvas(scene, landscape, { title: 'Silverhalide', tagline: '创意胶片边框与拼图', icon })
    const iconCall = ctx.calls.find((c) => c.op === 'drawImage' && c.args[0] === icon)
    if (!iconCall) throw new Error('未绘制图标')
    const [, dx, dy, dw, dh] = iconCall.args as [unknown, number, number, number, number]
    expect(dh).toBeCloseTo(landscape.brandHeight * 0.6, 6)
    expect(dw).toBe(dh)
    expect(dx).toBeCloseTo(SHARE_SIDE_MARGIN_MM * landscape.scale, 6)
    // 垂直居中于品牌条
    expect(dy + dh / 2).toBeCloseTo(landscape.brandTop + landscape.brandHeight / 2, 6)
    // 投影只作用于图标：图标调用带 shadowColor，且夹在 save / restore 之间
    expect(iconCall.shadowColor).not.toBe('')
    const iconIndex = ctx.calls.indexOf(iconCall)
    expect(ctx.calls[iconIndex - 1].op).toBe('save')
    expect(ctx.calls[iconIndex + 1].op).toBe('restore')
    const [title, tagline] = ctx.calls.filter((c) => c.op === 'fillText')
    expect(title.fillStyle).toBe(SHARE_TITLE_COLOR)
    expect(title.font).toMatch(/^600 /)
    expect(tagline.fillStyle).toBe(SHARE_TAGLINE_COLOR)
    expect(tagline.font).toMatch(/^400 /)
    // 文字起点在图标右侧
    const textX = title.args[1] as number
    expect(textX).toBeGreaterThan(dx + dw)
    // 标题在标语上方，两者都在品牌条内
    const titleY = title.args[2] as number
    const taglineY = tagline.args[2] as number
    expect(titleY).toBeLessThan(taglineY)
    expect(titleY).toBeGreaterThan(landscape.brandTop)
    expect(taglineY).toBeLessThan(landscape.brandTop + landscape.brandHeight)
  })

  it('场景图按版式尺寸绘制：竖向时渲染器是 1557×2400、版式 1556×2400，也不裁右缘', () => {
    const { ctx } = stubCanvas()
    const portrait = shareLayout({ width: 210, height: 297 })
    const bigger = { width: 1557, height: 2400 } as unknown as HTMLCanvasElement
    composeShareCanvas(bigger, portrait, { title: 'Silverhalide', tagline: '创意胶片边框与拼图', icon: null })
    const sceneCall = ctx.calls.find((c) => c.op === 'drawImage')
    if (!sceneCall) throw new Error('未绘制场景图')
    expect(sceneCall.args).toEqual([bigger, 0, 0, 1556, 2400])
  })

  it('图标为 null 时不画图标，文字从左侧留白起', () => {
    const { ctx } = stubCanvas()
    composeShareCanvas(scene, landscape, { title: 'Silverhalide', tagline: '创意胶片边框与拼图', icon: null })
    expect(ctx.calls.filter((c) => c.op === 'drawImage')).toHaveLength(1)
    const title = ctx.calls.find((c) => c.op === 'fillText')
    if (!title) throw new Error('未绘制标题')
    expect(title.args[1]).toBeCloseTo(SHARE_SIDE_MARGIN_MM * landscape.scale, 6)
  })
})

describe('makeShareFile 产物', () => {
  it('canvasToBlob jpeg 0.92 → File(silverhalide-light-table.jpg, image/jpeg)', async () => {
    const capture: { type?: string; quality?: number } = {}
    const canvas = {
      toBlob: (cb: (b: Blob | null) => void, type?: string, quality?: number) => {
        capture.type = type
        capture.quality = quality
        cb(new Blob(['x'], { type }))
      },
    } as unknown as HTMLCanvasElement
    const file = await makeShareFile(canvas)
    expect(capture).toEqual({ type: 'image/jpeg', quality: SHARE_JPEG_QUALITY })
    expect(file.name).toBe(SHARE_FILE_NAME)
    expect(file.type).toBe('image/jpeg')
    expect(await file.text()).toBe('x')
  })

  it('编码失败（toBlob 返回 null）向上抛', async () => {
    const canvas = { toBlob: (cb: (b: Blob | null) => void) => cb(null) } as unknown as HTMLCanvasElement
    await expect(makeShareFile(canvas)).rejects.toThrow('图片编码失败')
  })
})

describe('浏览器动作：分享 / 复制 / 保存', () => {
  const file = new File(['x'], SHARE_FILE_NAME, { type: 'image/jpeg' })

  describe('canShareFile', () => {
    it('没有 navigator.canShare → false', () => {
      vi.stubGlobal('navigator', {})
      expect(canShareFile(file)).toBe(false)
    })

    it('仅当 navigator.canShare({ files: [file] }) 返回 true 才算支持', () => {
      const canShare = vi.fn(() => true)
      vi.stubGlobal('navigator', { canShare })
      expect(canShareFile(file)).toBe(true)
      expect(canShare).toHaveBeenCalledWith({ files: [file] })
      canShare.mockReturnValue(false)
      expect(canShareFile(file)).toBe(false)
      // 非布尔真值不算支持（实现用 === true）
      canShare.mockReturnValue(1 as unknown as boolean)
      expect(canShareFile(file)).toBe(false)
    })
  })

  describe('canCopyImages', () => {
    it('需要 clipboard.write 与 ClipboardItem 同时可用', () => {
      vi.stubGlobal('navigator', {})
      expect(canCopyImages()).toBe(false)
      vi.stubGlobal('navigator', { clipboard: { write: vi.fn() } })
      vi.stubGlobal('ClipboardItem', undefined)
      expect(canCopyImages()).toBe(false)
      vi.stubGlobal('ClipboardItem', class {})
      expect(canCopyImages()).toBe(true)
    })
  })

  describe('loadBrandIcon', () => {
    it('加载成功返回图片；失败返回 null 并留痕', async () => {
      const img = { naturalWidth: 192 } as unknown as HTMLImageElement
      vi.mocked(loadImage).mockResolvedValueOnce(img)
      await expect(loadBrandIcon()).resolves.toBe(img)
      expect(loadImage).toHaveBeenCalledWith('./pwa-192.png')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.mocked(loadImage).mockRejectedValueOnce(new Error('404'))
      await expect(loadBrandIcon('/x.png')).resolves.toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })

  describe('shareImage', () => {
    it('调用系统分享面板并返回 shared', async () => {
      const share = vi.fn(async () => {})
      vi.stubGlobal('navigator', { share })
      await expect(shareImage(file)).resolves.toBe('shared')
      expect(share).toHaveBeenCalledWith({ files: [file], title: SHARE_DIALOG_TITLE })
    })

    it('用户取消（AbortError / cancel 文案）不算失败', async () => {
      const abort = Object.assign(new Error('用户取消'), { name: 'AbortError' })
      vi.stubGlobal('navigator', { share: vi.fn(async () => { throw abort }) })
      await expect(shareImage(file)).resolves.toBe('cancelled')
      vi.stubGlobal('navigator', { share: vi.fn(async () => { throw new Error('share canceled') }) })
      await expect(shareImage(file)).resolves.toBe('cancelled')
    })

    it('其它错误带上下文向上抛', async () => {
      vi.stubGlobal('navigator', { share: vi.fn(async () => { throw new Error('boom') }) })
      await expect(shareImage(file)).rejects.toThrow('分享失败：boom')
    })
  })

  describe('copyCanvasAsPng', () => {
    class FakeClipboardItem {
      readonly data: Record<string, Promise<Blob>>
      constructor(data: Record<string, Promise<Blob>>) {
        this.data = data
      }
    }
    const pngCanvas = () =>
      ({ toBlob: (cb: (b: Blob | null) => void, type?: string) => cb(new Blob(['p'], { type })) }) as unknown as HTMLCanvasElement

    it('不可用（无 ClipboardItem）→ false，不写剪贴板', async () => {
      const write = vi.fn(async (_items: FakeClipboardItem[]) => {})
      vi.stubGlobal('navigator', { clipboard: { write } })
      vi.stubGlobal('ClipboardItem', undefined)
      await expect(copyCanvasAsPng(pngCanvas())).resolves.toBe(false)
      expect(write).not.toHaveBeenCalled()
    })

    it('用 Promise<Blob> 形式的 ClipboardItem 写入 PNG（Safari 兼容）', async () => {
      const write = vi.fn(async (_items: FakeClipboardItem[]) => {})
      vi.stubGlobal('navigator', { clipboard: { write } })
      vi.stubGlobal('ClipboardItem', FakeClipboardItem)
      await expect(copyCanvasAsPng(pngCanvas())).resolves.toBe(true)
      expect(write).toHaveBeenCalledTimes(1)
      const items = write.mock.calls[0][0]
      expect(items).toHaveLength(1)
      expect(items[0]).toBeInstanceOf(FakeClipboardItem)
      const payload = items[0].data['image/png']
      expect(payload).toBeInstanceOf(Promise)
      expect(await payload).toBeInstanceOf(Blob)
    })

    it('写入失败 → false 并留痕', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.stubGlobal('navigator', { clipboard: { write: vi.fn(async () => { throw new Error('denied') }) } })
      vi.stubGlobal('ClipboardItem', FakeClipboardItem)
      await expect(copyCanvasAsPng(pngCanvas())).resolves.toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })

  describe('saveShareImage', () => {
    it('委托 saveOutput 并沿用分享文件名', async () => {
      const blob = new Blob(['x'], { type: 'image/jpeg' })
      vi.mocked(saveOutput).mockResolvedValue('download')
      await expect(saveShareImage(blob)).resolves.toBe('download')
      expect(saveOutput).toHaveBeenCalledWith(blob, SHARE_FILE_NAME)
    })
  })
})
