/** Worker entry for Skin builds. Started only when a Skin is first built. */
import { collectBuffers } from './geometryJobs.js'
import { buildSkin } from './skinGeometry.js'

self.onmessage = async (event) => {
  const { id, job } = event.data
  try {
    const result = await buildSkin(job)
    self.postMessage({ id, result }, { transfer: [...collectBuffers(result)] })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
