/** Skin builds run in their own worker, which starts with the first Skin. */
import { createGeometryQueue } from './geometryQueue.js'
import { buildSkin } from './skinGeometry.js'

export const skinQueue = createGeometryQueue({
  createWorker:
    typeof Worker === 'undefined'
      ? null
      : () => new Worker(new URL('./skinWorker.js', import.meta.url), { type: 'module' }),
  size: 1,
  build: (job) => {
    if (job.kind !== 'skin') throw new Error('Expected a skin build')
    return buildSkin(job)
  }
})
