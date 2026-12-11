/** 三段版本号：[主, 次, 修订] */
export type VersionTuple = readonly [number, number, number]

/**
 * 解析版本号：只接受 `x.y.z` 三段数字，忽略一个前导 v（Release tag 形如 v0.3.3）。
 * 解析失败返回 null，由调用方决定「不判有新版」。
 */
export function parseVersion(raw: string | null | undefined): VersionTuple | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replace(/^[vV]/, '')
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 比较两个版本号：a > b 返回正数，a < b 返回负数，相等返回 0；任一解析失败返回 null */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return null
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return 0
}
