interface LoadingOverlayProps {
  /** 文案（如「正在生成预览…」「正在导出拼接长图 第 2 / 6 张」） */
  label: string
  /**
   * 整页遮罩（导出中）：固定定位盖住整个视口并拦截全部操作。
   * 默认只盖最近的定位父元素，且不拦截指针（预览首帧期间相关控件另有禁用）。
   */
  page?: boolean
  /**
   * 用 span 渲染（默认 div）：遮罩要放进 <button> 里时用——按钮内只允许短语内容。
   * 类名、样式与默认模式完全相同。
   */
  inline?: boolean
}

/**
 * 通用加载遮罩：半透明遮罩 + 转圈 + 文案。
 * 接入：入口各卡片的导入、胶片条两个预览的首帧与导出、拼图 / 长拼图 / 逐张边框 / ColorWalk 的
 * 导入、预览首帧、取色与导出。
 * 只负责显示，何时撤掉由调用方决定（任何耗时操作成功、失败还是被取代，结束都必须撤）。
 */
export function LoadingOverlay({ label, page = false, inline = false }: LoadingOverlayProps) {
  const Overlay = inline ? 'span' : 'div'
  return (
    <Overlay className={`loading-overlay${page ? ' loading-overlay--page' : ''}`} role="status" aria-live="polite">
      <span className="loading-overlay__spinner" aria-hidden="true" />
      <span className="loading-overlay__text">{label}</span>
    </Overlay>
  )
}
