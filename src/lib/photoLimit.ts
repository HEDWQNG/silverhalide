/** 单次选图最多张数：每种边框（含 135片条）一次最多接受 10 张，拼图不在此限制内 */
export const MAX_PHOTOS_PER_PICK = 10

/**
 * 截断一次选图 / 拖入 / 追加的文件列表：只接受前 10 张图片。
 * 不改变原数组，调用方仍拿到新数组可自由处理。
 */
export function limitPhotoSelection<T>(files: readonly T[]): T[] {
  return files.slice(0, MAX_PHOTOS_PER_PICK)
}
