/** Worker entry: builds one cartoon, tube, or surface per message. */

import { buildGeometry, collectBuffers } from './geometryJobs.js'

self.onmessage = (event) => {
  const { id, job } = event.data
  try {
    const result = buildGeometry(job)
    self.postMessage({ id, result }, { transfer: [...collectBuffers(result)] })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
}
