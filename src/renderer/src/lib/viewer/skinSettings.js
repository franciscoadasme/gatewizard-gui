export const DEFAULT_SKIN_SHRINK = 0.5

/** @param {unknown} value */
export function normalizeSkinShrink(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0.1, Math.min(0.9, value))
    : DEFAULT_SKIN_SHRINK
}

/** @param {unknown} value @returns {'atoms' | 'backbone'} */
export function normalizeSkinSource(value) {
  return value === 'backbone' ? 'backbone' : 'atoms'
}
