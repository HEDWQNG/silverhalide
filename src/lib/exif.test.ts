import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'exifr'
import {
  combineDevice,
  exifNumber,
  formatAperture,
  formatFocal,
  formatIso,
  formatShutter,
  normalizeExifDate,
  readPhotoExif,
} from './exif'

/**
 * readPhotoExif 必须整模块 mock exifr：exifr 见到 navigator 就把 Node 判成浏览器、对 File 走 BlobReader → FileReader，
 * 而 vitest 的 node 环境没有 FileReader，传 File 会在 exifr 内部直接 reject。
 * 不 mock 的话每个用例都会被 catch 吞成「全空串」，看起来通过但其实什么都没测。
 * 各用例注入的返回形态（RATIONAL 已除成 number、日期 revive 成 Date、缺键 / 只有 errors / undefined / reject）
 * 均按 exifr 7.1.3 的真实输出写；真实 exifr 的端到端衔接由 scripts/smoke.mjs 的「相机相框」段在浏览器里验证
 * （页面内拼出带 EXIF 的 JPEG 导入，断言相机名与四项参数被 EXIF 默认值填好）。
 */
vi.mock('exifr', () => ({ parse: vi.fn() }))

describe('normalizeExifDate', () => {
  it('EXIF 原始字符串 YYYY:MM:DD HH:mm:ss → YYYY-MM-DD', () => {
    expect(normalizeExifDate('2026:05:20 10:30:00')).toBe('2026-05-20')
    expect(normalizeExifDate('2026-01-02 08:00:00')).toBe('2026-01-02')
    // 个别相机不补零
    expect(normalizeExifDate('2023:7:4 09:08:07')).toBe('2023-07-04')
  })

  it('Date 使用本地年月日', () => {
    expect(normalizeExifDate(new Date(2026, 4, 20, 10, 30))).toBe('2026-05-20')
  })

  it('非法/缺失值返回空串', () => {
    expect(normalizeExifDate('')).toBe('')
    expect(normalizeExifDate('not-a-date')).toBe('')
    expect(normalizeExifDate('2026:13:01 00:00:00')).toBe('')
    expect(normalizeExifDate(undefined)).toBe('')
  })
})

describe('combineDevice', () => {
  it('型号已含厂商时不重复', () => {
    expect(combineDevice('Canon', 'Canon EOS R5')).toBe('Canon EOS R5')
    expect(combineDevice('NIKON CORPORATION', 'NIKON D850')).toBe('NIKON D850')
  })

  it('型号不含厂商时拼接', () => {
    expect(combineDevice('Apple', 'iPhone 15 Pro')).toBe('Apple iPhone 15 Pro')
    expect(combineDevice('Sony', 'ILCE-7M3')).toBe('Sony ILCE-7M3')
  })

  it('单侧缺失时取另一侧，空白/引号清理', () => {
    expect(combineDevice('', '  iPhone  ')).toBe('iPhone')
    expect(combineDevice('FUJIFILM', '')).toBe('FUJIFILM')
    expect(combineDevice(undefined, undefined)).toBe('')
    expect(combineDevice('"Canon"', ' EOS   R6 ')).toBe('Canon EOS R6')
  })
})

describe('exifNumber', () => {
  it('有限正数原样返回（含 RATIONAL 除出来的值）', () => {
    expect(exifNumber(56)).toBe(56)
    expect(exifNumber(2.2)).toBe(2.2)
    expect(exifNumber(1 / 900)).toBe(1 / 900)
    expect(exifNumber(0.3)).toBe(0.3)
  })

  it('数组与 TypedArray 取首元素（count>1 的标签，如老相机 ISOSpeedRatings 写 count=2）', () => {
    expect(exifNumber([18, 55, 2.8, 4])).toBe(18)
    expect(exifNumber(new Uint16Array([320, 0]))).toBe(320)
    expect(exifNumber(new Uint32Array([640]))).toBe(640)
    expect(exifNumber([0.004, 0.008])).toBe(0.004)
  })

  it('字符串防御性解析：数字串有效，空串与非数字算缺失', () => {
    expect(exifNumber('400')).toBe(400)
    expect(exifNumber(' 2.8 ')).toBe(2.8)
    expect(exifNumber('')).toBeNaN()
    expect(exifNumber('   ')).toBeNaN()
    expect(exifNumber('abc')).toBeNaN()
    expect(exifNumber('0')).toBeNaN()
  })

  it('0、负数、NaN（0/0）、Infinity（n/0）、null、undefined 都算缺失', () => {
    const missing = [0, -0, -1, NaN, Infinity, -Infinity, null, undefined, {}, new Date(0), true]
    for (const value of missing) {
      expect(exifNumber(value), `输入 ${String(value)}`).toBeNaN()
    }
  })

  it('空容器与首元素非法的容器也算缺失', () => {
    expect(exifNumber([])).toBeNaN()
    expect(exifNumber(new Uint16Array(0))).toBeNaN()
    expect(exifNumber([0, 320])).toBeNaN()
    expect(exifNumber([NaN])).toBeNaN()
    expect(exifNumber(new Uint16Array([0, 0]))).toBeNaN()
  })
})

describe('formatFocal', () => {
  it('整数不带小数，一位小数保留', () => {
    expect(formatFocal(56)).toBe('56 mm')
    expect(formatFocal(23.5)).toBe('23.5 mm')
    expect(formatFocal(600)).toBe('600 mm')
  })

  it('浮点噪声先 toFixed(1) 再去尾零', () => {
    expect(formatFocal(18.299999999999997)).toBe('18.3 mm')
    expect(formatFocal(24.000000000000004)).toBe('24 mm')
    expect(formatFocal(2.3)).toBe('2.3 mm')
  })

  it('接受数组与 TypedArray 形态', () => {
    expect(formatFocal([35, 50])).toBe('35 mm')
    expect(formatFocal(new Uint16Array([56, 0]))).toBe('56 mm')
  })

  it('缺失与非法值（0、负数、NaN、Infinity、空串、undefined）返回空串', () => {
    const missing = [0, -50, NaN, Infinity, '', undefined, null, 'abc', [], new Uint16Array(0)]
    for (const value of missing) {
      expect(formatFocal(value), `输入 ${String(value)}`).toBe('')
    }
  })
})

describe('formatAperture', () => {
  it('f/ 前缀，整数不带小数', () => {
    expect(formatAperture(2.2)).toBe('f/2.2')
    expect(formatAperture(8)).toBe('f/8')
    expect(formatAperture(1)).toBe('f/1')
  })

  it('浮点噪声收敛到一位小数', () => {
    expect(formatAperture(6.300000190736682)).toBe('f/6.3')
    expect(formatAperture(1.79999995)).toBe('f/1.8')
  })

  it('接受数组与 TypedArray 形态', () => {
    expect(formatAperture(new Uint16Array([8, 0]))).toBe('f/8')
    expect(formatAperture([2.8, 4])).toBe('f/2.8')
  })

  it('缺失与非法值（0、负数、NaN、Infinity、空串、undefined）返回空串', () => {
    const missing = [0, -2.8, NaN, Infinity, '', undefined, null, 'f/2', [], new Uint16Array(0)]
    for (const value of missing) {
      expect(formatAperture(value), `输入 ${String(value)}`).toBe('')
    }
  })
})

describe('formatShutter', () => {
  it('≥ 1 秒写成小数秒，至多一位小数', () => {
    expect(formatShutter(2)).toBe('2 s')
    expect(formatShutter(1.3)).toBe('1.3 s')
    expect(formatShutter(1.3333333333333333)).toBe('1.3 s')
    expect(formatShutter(30)).toBe('30 s')
    expect(formatShutter(1)).toBe('1 s')
  })

  it('< 1 秒且分母接近整数时写 1/N s', () => {
    expect(formatShutter(1 / 900)).toBe('1/900 s')
    expect(formatShutter(1 / 250)).toBe('1/250 s')
    expect(formatShutter(1 / 320)).toBe('1/320 s')
    expect(formatShutter(1 / 60)).toBe('1/60 s')
    expect(formatShutter(1 / 8000)).toBe('1/8000 s')
    expect(formatShutter(0.5)).toBe('1/2 s')
    expect(formatShutter(1 / 3)).toBe('1/3 s')
    expect(formatShutter(0.1)).toBe('1/10 s')
  })

  it('< 1 秒但分母偏离整数超过 2% 时退回小数秒', () => {
    expect(formatShutter(0.3)).toBe('0.3 s')
    expect(formatShutter(0.4)).toBe('0.4 s')
    expect(formatShutter(0.6)).toBe('0.6 s')
    expect(formatShutter(0.7)).toBe('0.7 s')
    expect(formatShutter(0.8)).toBe('0.8 s')
  })

  it('接受数组与 TypedArray 形态', () => {
    expect(formatShutter(new Uint32Array([2, 0]))).toBe('2 s')
    expect(formatShutter([0.004, 0.008])).toBe('1/250 s')
  })

  it('缺失与非法值（0、负数、NaN、Infinity、空串、undefined）返回空串', () => {
    const missing = [0, -0.001, NaN, Infinity, '', undefined, null, '1/250', [], new Uint16Array(0)]
    for (const value of missing) {
      expect(formatShutter(value), `输入 ${String(value)}`).toBe('')
    }
  })
})

describe('formatIso', () => {
  it('ISO 前缀 + 整数', () => {
    expect(formatIso(320)).toBe('ISO 320')
    expect(formatIso(51200)).toBe('ISO 51200')
    expect(formatIso(100)).toBe('ISO 100')
  })

  it('非整数四舍五入', () => {
    expect(formatIso(100.4)).toBe('ISO 100')
    expect(formatIso(639.6)).toBe('ISO 640')
  })

  it('老相机 ISOSpeedRatings 写 count=2 时为 TypedArray，取首元素', () => {
    expect(formatIso(new Uint16Array([320, 0]))).toBe('ISO 320')
    expect(formatIso([200, 0])).toBe('ISO 200')
  })

  it('0 表示未知，其他非法值同样为空串', () => {
    expect(formatIso(0)).toBe('')
    const missing = [-100, NaN, Infinity, '', undefined, null, 'auto', [], new Uint16Array(0)]
    for (const value of missing) {
      expect(formatIso(value), `输入 ${String(value)}`).toBe('')
    }
  })
})

describe('readPhotoExif', () => {
  /** readPhotoExif 只把 File 透传给 exifr，测试里 exifr 已 mock，文件内容无关 */
  const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' })
  /** 全部缺失的预期结果 */
  const EMPTY = { date: '', device: '', focal: '', aperture: '', shutter: '', iso: '' }

  beforeEach(() => {
    vi.mocked(parse).mockReset()
  })

  it('正常 EXIF：日期、设备与四项拍摄参数（焦段取 35mm 等效）', async () => {
    // 形态照真实 exifr 输出：RATIONAL 已除成 number，日期在 reviveValues 下是 Date
    vi.mocked(parse).mockResolvedValueOnce({
      Make: 'FUJIFILM',
      Model: 'X-T5',
      DateTimeOriginal: new Date(2024, 4, 20, 10, 30),
      CreateDate: new Date(2024, 4, 20, 10, 30),
      ModifyDate: new Date(2024, 4, 21, 8),
      ExposureTime: 1 / 900,
      FNumber: 2.2,
      ISO: 320,
      FocalLength: 23.5,
      FocalLengthIn35mmFormat: 56,
    })
    await expect(readPhotoExif(file)).resolves.toEqual({
      date: '2024-05-20',
      device: 'FUJIFILM X-T5',
      focal: '56 mm',
      aperture: 'f/2.2',
      shutter: '1/900 s',
      iso: 'ISO 320',
    })
  })

  it('日期与设备行为不变：原始日期串、缺 DateTimeOriginal 时回退 CreateDate / ModifyDate', async () => {
    vi.mocked(parse).mockResolvedValueOnce({
      DateTimeOriginal: '2023:7:4 09:08:07',
      CreateDate: new Date(2023, 6, 5),
      ModifyDate: new Date(2023, 6, 6),
      Make: 'Canon',
      Model: 'EOS R5',
    })
    const first = await readPhotoExif(file)
    expect(first.date).toBe('2023-07-04')
    expect(first.device).toBe('Canon EOS R5')

    vi.mocked(parse).mockResolvedValueOnce({
      CreateDate: new Date(2023, 6, 5, 23, 59),
      Make: 'Apple',
      Model: 'iPhone 15 Pro',
    })
    const second = await readPhotoExif(file)
    expect(second.date).toBe('2023-07-05')
    expect(second.device).toBe('Apple iPhone 15 Pro')

    vi.mocked(parse).mockResolvedValueOnce({ ModifyDate: new Date(2023, 6, 6) })
    expect((await readPhotoExif(file)).date).toBe('2023-07-06')
  })

  it('一次 parse 读取全部所需标签，并保持 translateValues:false', async () => {
    // pick 漏掉任何一个键，真实 exifr 就读不到该项；mock 用例无法暴露这种遗漏，所以单独核对
    vi.mocked(parse).mockResolvedValueOnce({})
    await readPhotoExif(file)
    expect(parse).toHaveBeenCalledTimes(1)
    expect(parse).toHaveBeenCalledWith(
      file,
      expect.objectContaining({
        pick: expect.arrayContaining([
          'DateTimeOriginal',
          'CreateDate',
          'ModifyDate',
          'Make',
          'Model',
          'FocalLength',
          'FocalLengthIn35mmFormat',
          'FNumber',
          'ExposureTime',
          'ISO',
          'ISOSpeed',
          'RecommendedExposureIndex',
        ]),
        translateValues: false,
      }),
    )
  })

  it('35mm 等效焦段缺失、为 0 或非法时回退实际焦段', async () => {
    vi.mocked(parse).mockResolvedValueOnce({ FocalLengthIn35mmFormat: 0, FocalLength: 18.299999999999997 })
    expect((await readPhotoExif(file)).focal).toBe('18.3 mm')

    vi.mocked(parse).mockResolvedValueOnce({ FocalLengthIn35mmFormat: NaN, FocalLength: 23.5 })
    expect((await readPhotoExif(file)).focal).toBe('23.5 mm')

    vi.mocked(parse).mockResolvedValueOnce({ FocalLengthIn35mmFormat: Infinity, FocalLength: 35 })
    expect((await readPhotoExif(file)).focal).toBe('35 mm')

    vi.mocked(parse).mockResolvedValueOnce({ FocalLength: 35 })
    expect((await readPhotoExif(file)).focal).toBe('35 mm')

    vi.mocked(parse).mockResolvedValueOnce({ FocalLengthIn35mmFormat: 24 })
    expect((await readPhotoExif(file)).focal).toBe('24 mm')
  })

  it('ISO 依次取 ISO → ISOSpeed → RecommendedExposureIndex 中第一个有效值，0 视为未知', async () => {
    vi.mocked(parse).mockResolvedValueOnce({ ISO: 0, ISOSpeed: new Uint16Array([320, 0]) })
    expect((await readPhotoExif(file)).iso).toBe('ISO 320')

    vi.mocked(parse).mockResolvedValueOnce({ ISO: 0, ISOSpeed: 0, RecommendedExposureIndex: 100 })
    expect((await readPhotoExif(file)).iso).toBe('ISO 100')

    // 空 ASCII 值：键存在但值为 undefined
    vi.mocked(parse).mockResolvedValueOnce({ ISO: undefined, ISOSpeed: undefined })
    expect((await readPhotoExif(file)).iso).toBe('')

    vi.mocked(parse).mockResolvedValueOnce({ ISO: 6400 })
    expect((await readPhotoExif(file)).iso).toBe('ISO 6400')
  })

  it('缺键：只有实际焦段时其余三项为空串', async () => {
    // 型号已含厂商首词（大小写不敏感），combineDevice 去重后只剩型号
    vi.mocked(parse).mockResolvedValueOnce({ Make: 'MISSING', Model: 'MissingCam', FocalLength: 35 })
    await expect(readPhotoExif(file)).resolves.toEqual({
      ...EMPTY,
      device: 'MissingCam',
      focal: '35 mm',
    })
  })

  it('边界值：0/0 → NaN、n/0 → Infinity、ISO 0、非法日期串都格式化为空串', async () => {
    vi.mocked(parse).mockResolvedValueOnce({
      Make: 'EDGE',
      Model: 'EdgeCam',
      DateTimeOriginal: 'not a date',
      ExposureTime: NaN,
      FNumber: NaN,
      ISO: 0,
      FocalLength: Infinity,
      FocalLengthIn35mmFormat: 0,
    })
    await expect(readPhotoExif(file)).resolves.toEqual({
      ...EMPTY,
      device: 'EdgeCam',
    })
  })

  it('类型变体：ISO 写 LONG、35mm 写 RATIONAL、2 秒快门', async () => {
    vi.mocked(parse).mockResolvedValueOnce({
      Make: 'ALT',
      Model: 'AltCam',
      DateTimeOriginal: new Date(2023, 6, 4, 9, 8),
      ExposureTime: 2,
      FNumber: 8,
      ISO: 640,
      FocalLength: 2.3,
      FocalLengthIn35mmFormat: 35,
    })
    await expect(readPhotoExif(file)).resolves.toEqual({
      date: '2023-07-04',
      device: 'AltCam',
      focal: '35 mm',
      aperture: 'f/8',
      shutter: '2 s',
      iso: 'ISO 640',
    })
  })

  it('损坏数据 resolve 只含 errors 的对象 → 全空串，且 errors 不混入结果', async () => {
    vi.mocked(parse).mockResolvedValueOnce({ errors: [new Error('IFD0 offset points to outside of file')] })
    const exif = await readPhotoExif(file)
    expect(exif).toEqual(EMPTY)
    expect(exif).not.toHaveProperty('errors')
  })

  it('无 EXIF 的文件（如 PNG）resolve undefined → 全空串', async () => {
    vi.mocked(parse).mockResolvedValueOnce(undefined)
    await expect(readPhotoExif(file)).resolves.toEqual(EMPTY)
  })

  it('未知格式（随机字节）reject → 全空串，不抛错', async () => {
    vi.mocked(parse).mockRejectedValueOnce(new Error('Unknown file format'))
    await expect(readPhotoExif(file)).resolves.toEqual(EMPTY)
  })
})
