/**
 * Viewer timings. Only recorded in development builds; every call is a no-op in
 * the packaged app. Read them from DevTools with `__gwPerf.summary()`.
 */

const DEV = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV)
const MAX_SAMPLES = 2000

/** @typedef {{ name: string, ms: number, at: number }} PerfSample */

/** @type {PerfSample[]} */
const samples = []

/**
 * @param {string} name
 * @param {number} ms
 */
function record(name, ms) {
  samples.push({ name, ms, at: performance.now() })
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES)
}

/**
 * @template T
 * @param {string} name
 * @param {() => T} fn
 * @returns {T}
 */
export function perfTime(name, fn) {
  if (!DEV) return fn()
  const start = performance.now()
  try {
    return fn()
  } finally {
    record(name, performance.now() - start)
  }
}

/**
 * Timer for work that spans awaits. Call the returned function when it is done.
 * @param {string} name
 * @returns {() => void}
 */
export function perfStart(name) {
  if (!DEV) return () => {}
  const start = performance.now()
  return () => record(name, performance.now() - start)
}

/**
 * @param {PerfSample[]} list
 * @returns {Record<string, { count: number, median: number, max: number, total: number }>}
 */
export function summarizeSamples(list) {
  /** @type {Map<string, number[]>} */
  const byName = new Map()
  for (const s of list) {
    const bucket = byName.get(s.name)
    if (bucket) bucket.push(s.ms)
    else byName.set(s.name, [s.ms])
  }
  /** @type {Record<string, { count: number, median: number, max: number, total: number }>} */
  const out = {}
  for (const [name, values] of byName) {
    values.sort((a, b) => a - b)
    out[name] = {
      count: values.length,
      median: Math.round(values[values.length >> 1] * 10) / 10,
      max: Math.round(values[values.length - 1] * 10) / 10,
      total: Math.round(values.reduce((sum, ms) => sum + ms, 0))
    }
  }
  return out
}

/**
 * Hooks for a local test script (open a file, change a representation, …).
 * @param {string} scope
 * @param {Record<string, unknown>} hooks
 */
export function exposePerfHooks(scope, hooks) {
  if (!DEV || typeof window === 'undefined') return
  const target = /** @type {any} */ (window).__gwPerf
  if (target) target[scope] = hooks
}

if (DEV && typeof window !== 'undefined') {
  Object.assign(window, {
    __gwPerf: {
      samples,
      clear: () => {
        samples.length = 0
      },
      summary: () => summarizeSamples(samples)
    }
  })
  try {
    // Any main-thread block over 50 ms, whatever caused it.
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) record('longtask', entry.duration)
    }).observe({ entryTypes: ['longtask'] })
  } catch {
    /* longtask is not available everywhere */
  }
}
