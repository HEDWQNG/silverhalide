/**
 * 各图共有的取值：全部相同返回该值，存在多种取值返回 null。
 * 注意「是否一致」只看各图彼此，不与默认值（入口边框/自动方向）比较——
 * 否则把每张图单独改成同一模板也会被误判为「各图不一致」。
 */
export function uniformValue<T>(values: T[]): T | null {
  if (!values.length) return null
  const first = values[0]
  return values.every((v) => v === first) ? first : null
}
