/** GitHub 最新发布页（macOS 点击版本号直接打开，其他端作为兜底入口） */
export const RELEASE_PAGE_URL = 'https://github.com/HEDWQNG/silverhalide/releases/latest'

/**
 * 打开发布页：用导航触发壳的外链拦截（macOS 的 decidePolicyFor 与
 * Windows 的 NavigationStarting 都会交给系统浏览器），不要用 window.open。
 */
export function openReleasePage(): void {
  window.location.href = RELEASE_PAGE_URL
}
