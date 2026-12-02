/** 确认框「以后不再提示」偏好的本地存储前缀，按业务 key 分开记录 */
const PREFIX = 'silverhalide_skip_confirm:'

/** 读取跳过偏好；无 window（SSR/测试）或存储不可用时按「仍需提示」处理 */
export function shouldSkipConfirm(key: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(PREFIX + key) === '1'
  } catch {
    return false
  }
}

/** 记录跳过偏好；隐私模式等写入失败时静默忽略，下次仍会提示 */
export function markConfirmSkipped(key: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PREFIX + key, '1')
  } catch {
    /* localStorage 不可用时忽略 */
  }
}