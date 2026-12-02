import { useEffect, useState } from 'react'

/** 观片台入口门控：视口宽与高都不小于阈值才算「大于普通手机尺寸」 */

export const LIGHTTABLE_MIN_WIDTH = 600
export const LIGHTTABLE_MIN_HEIGHT = 600

export function isLargeScreen(width: number, height: number): boolean {
  return width >= LIGHTTABLE_MIN_WIDTH && height >= LIGHTTABLE_MIN_HEIGHT
}

/** 当前视口是否够大；无 window（node 单测 / SSR）时为 false */
function readLarge(): boolean {
  if (typeof window === 'undefined') return false
  return isLargeScreen(window.innerWidth, window.innerHeight)
}

/** 订阅视口尺寸变化的 hook；无 window 时恒为 false */
export function useLargeScreen(): boolean {
  const [large, setLarge] = useState(readLarge)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setLarge(isLargeScreen(window.innerWidth, window.innerHeight))
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return large
}
