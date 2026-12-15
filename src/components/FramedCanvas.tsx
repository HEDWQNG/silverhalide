import { useEffect, useRef } from 'react'
import type { FilmTemplate } from '../templates/types'
import { effectiveCrop } from '../lib/export'
import { isAnyStyleActive } from '../lib/filmStyle'
import { getPreviewImage } from '../lib/image'
import { loadRenderAssets, renderPreview } from '../lib/render'
import type { ImageItem } from '../store/useStore'

interface FramedCanvasProps {
  item: ImageItem
  template: FilmTemplate
  /** 渲染长边（像素）：内联预览与全屏预览共用同一管线，仅清晰度不同 */
  maxEdge: number
  className?: string
  /** 渲染结果回传：失败给中文原因（如相机素材加载失败），成功传空串以清掉先前的错误 */
  onError?: (message: string) => void
}

function isStyleFailure(e: unknown): e is Error {
  return e instanceof Error && e.message.startsWith('风格化失败')
}

/** 去掉风格化物化结果（只影响像素处理，模板几何与齿孔样式保持） */
function withoutStyle(template: FilmTemplate): FilmTemplate {
  if (!template.styleSettings) return template
  const next = { ...template }
  delete next.styleSettings
  delete next.styleSeed
  return next
}

/** 实时渲染带边框成品到 canvas（与导出共用 renderFramed 管线） */
export function FramedCanvas({ item, template, maxEdge, className, onError }: FramedCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lastIdRef = useRef<string | null>(null)
  const prevRef = useRef<{ item: ImageItem; template: FilmTemplate; maxEdge: number } | null>(null)
  // 回调经 ref 转发：父组件传内联函数也不会让渲染 effect 重跑
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  useEffect(() => {
    const canvas = canvasRef.current
    // 切换图片时先清空画布，避免解码/防抖期间残留上一张成品
    if (canvas && lastIdRef.current !== item.id) {
      lastIdRef.current = item.id
      canvas.width = 0
      canvas.height = 0
    }

    let cancelled = false
    const timers: number[] = []
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (!cancelled) fn()
      }, ms)
      timers.push(id)
    }

    const draw = async (tpl: FilmTemplate) => {
      const img = await getPreviewImage(item.url)
      if (cancelled) return
      // 相机相框素材（其他模板无素材立即返回）：每次 await 之后都检查 cancelled，避免把过期结果画到新图上
      const assets = await loadRenderAssets(tpl)
      if (cancelled) return
      const framed = renderPreview(img, effectiveCrop(item), tpl, maxEdge, assets.cameraImage)
      const el = canvasRef.current
      if (!el || cancelled) return
      el.width = framed.width
      el.height = framed.height
      el.getContext('2d')?.drawImage(framed, 0, 0)
    }

    const drawStyled = async () => {
      try {
        await draw(template)
        if (cancelled) return
        onErrorRef.current?.('')
      } catch (e) {
        if (cancelled) return
        const message = e instanceof Error ? e.message : '预览渲染失败'
        if (isStyleFailure(e)) {
          // 风格化失败：保留未风格化画面并带原因提示，不中断编辑
          try {
            await draw(withoutStyle(template))
            if (cancelled) return
            onErrorRef.current?.(message)
            return
          } catch {
            if (cancelled) return
          }
        }
        // 预览失败清空画布，避免误把上一张成品当成当前图片
        const el = canvasRef.current
        if (el) {
          el.width = 0
          el.height = 0
        }
        onErrorRef.current?.(message)
      }
    }

    const prev = prevRef.current
    // 只有裁剪框变化时走「先无后有」：模板或图片变了直接完整渲染
    const cropOnly =
      !!prev &&
      prev.item.id === item.id &&
      prev.template === template &&
      prev.maxEdge === maxEdge &&
      prev.item.crop !== item.crop
    prevRef.current = { item, template, maxEdge }
    const styleOn = !!template.styleSettings && isAnyStyleActive(template.styleSettings)

    if (cropOnly && styleOn) {
      // 连续拖动中先出未风格化画面（与今天同速）；停稳约 150ms 后补一次完整风格化画面
      later(() => {
        void (async () => {
          try {
            await draw(withoutStyle(template))
            if (cancelled) return
            onErrorRef.current?.('')
          } catch (e) {
            if (cancelled) return
            onErrorRef.current?.(e instanceof Error ? e.message : '预览渲染失败')
          }
        })()
      }, 0)
      later(() => void drawStyled(), 150)
    } else {
      // 轻微防抖：模板、图片或离散设置变化只渲染最后一帧；结果始终是完整风格化画面
      later(() => void drawStyled(), 100)
    }

    return () => {
      cancelled = true
      for (const id of timers) window.clearTimeout(id)
    }
  }, [item, template, maxEdge])

  return <canvas ref={canvasRef} className={className} />
}
