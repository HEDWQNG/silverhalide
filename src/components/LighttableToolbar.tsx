/** 观片台工具条：移动方式（拖动 / 点击）、观片镜与倍率、台面灯光、缩放三段、全屏与分享 */

import type { MutableRefObject } from 'react'
import { LOUPE_MAGNIFICATIONS } from '../lib/lighttable/gl/layout'
import type { LighttableController } from '../lib/lighttable/controller'
import type { LighttableLoupeZoom, LighttableTool } from '../store/lighttable'

interface LighttableToolbarProps {
  controllerRef: MutableRefObject<LighttableController | null>
  tool: LighttableTool
  loupe: boolean
  loupeZoom: LighttableLoupeZoom
  lampOn: boolean
  zoomLabel: string
  zoomed: boolean
  fullscreen: boolean
  onToggleFullscreen: () => void
  /** 打开分享对话框（导出当前观片台画布区域） */
  onOpenShare: () => void
  /** 分享对话框是否已打开（aria-expanded） */
  shareOpen: boolean
}

export function LighttableToolbar({
  controllerRef,
  tool,
  loupe,
  loupeZoom,
  lampOn,
  zoomLabel,
  zoomed,
  fullscreen,
  onToggleFullscreen,
  onOpenShare,
  shareOpen,
}: LighttableToolbarProps) {
  return (
    <div className="lighttable__tools" role="toolbar" aria-label="观片台工具">
      <div className="lt-tools__group">
        <button
          type="button"
          className={`btn btn--small lt-tool${tool === 'drag' ? ' is-active' : ''}`}
          aria-pressed={tool === 'drag'}
          aria-keyshortcuts="D"
          title="按住照片拖动来移动，拖动角来缩放 (D)"
          onClick={() => controllerRef.current?.setTool('drag')}
        >
          拖动
        </button>
        <button
          type="button"
          className={`btn btn--small lt-tool${tool === 'click' ? ' is-active' : ''}`}
          aria-pressed={tool === 'click'}
          aria-keyshortcuts="C"
          title="点一下照片拿起，再点一下放下 (C)"
          onClick={() => controllerRef.current?.setTool('click')}
        >
          点击
        </button>
      </div>
      <span className="lt-tools__sep" aria-hidden="true" />
      <div className="lt-tools__group">
        <button
          type="button"
          className={`btn btn--small lt-tool${loupe ? ' is-active' : ''}`}
          aria-pressed={loupe}
          aria-keyshortcuts="L"
          title="观片时看清照片细节，倍率可选 (L)"
          onClick={() => controllerRef.current?.toggleLoupe()}
        >
          观片镜
        </button>
        <div className="lt-tools__mags" role="group" aria-label="观片镜倍率">
          {LOUPE_MAGNIFICATIONS.map((zoom) => (
            <button
              key={zoom}
              type="button"
              className={`btn btn--small lt-tool lt-tool--mag${loupeZoom === zoom ? ' is-active' : ''}`}
              aria-pressed={loupeZoom === zoom}
              aria-label={`观片镜 ${zoom} 倍`}
              title={`观片镜 ${zoom} 倍`}
              onClick={() => controllerRef.current?.setLoupeZoom(zoom as LighttableLoupeZoom)}
            >
              {zoom}×
            </button>
          ))}
        </div>
      </div>
      <span className="lt-tools__sep" aria-hidden="true" />
      <button
        type="button"
        className={`btn btn--small lt-tool${lampOn ? ' is-active' : ''}`}
        aria-pressed={lampOn}
        aria-keyshortcuts="P"
        title={lampOn ? '关掉台面灯光 (P)' : '点亮台面灯光 (P)'}
        onClick={() => controllerRef.current?.toggleLamp()}
      >
        {lampOn ? '关灯' : '开灯'}
      </button>
      <span className="lt-tools__sep" aria-hidden="true" />
      <div className="lt-tools__group">
        <button
          type="button"
          className="btn btn--small lt-tool lt-tool--icon"
          aria-label="缩小"
          aria-keyshortcuts="-"
          title="缩小 (−)"
          onClick={() => controllerRef.current?.zoomOut()}
        >
          −
        </button>
        <button
          type="button"
          className={`btn btn--small lt-tool lt-tool--fit${zoomed ? ' is-zoomed' : ''}`}
          aria-label="缩放到适合窗口"
          aria-keyshortcuts="0"
          title="缩放到适合窗口 (0)"
          onClick={() => controllerRef.current?.fit(true)}
        >
          {zoomLabel}
        </button>
        <button
          type="button"
          className="btn btn--small lt-tool lt-tool--icon"
          aria-label="放大"
          aria-keyshortcuts="+"
          title="放大 (+)"
          onClick={() => controllerRef.current?.zoomIn()}
        >
          +
        </button>
      </div>
      <span className="lt-tools__sep" aria-hidden="true" />
      <button
        type="button"
        className="btn btn--small lt-tool lt-tool--icon"
        aria-pressed={fullscreen}
        aria-label={fullscreen ? '退出全屏' : '全屏观看'}
        title={fullscreen ? '退出全屏（Esc）' : '全屏观看，隐藏工具条与托盘'}
        onClick={onToggleFullscreen}
      >
        ⛶
      </button>
      <span className="lt-tools__sep" aria-hidden="true" />
      <button
        type="button"
        className="btn btn--small lt-tool"
        aria-haspopup="dialog"
        aria-expanded={shareOpen}
        title="把观片台当前画面导出为图片"
        onClick={onOpenShare}
      >
        分享
      </button>
    </div>
  )
}
