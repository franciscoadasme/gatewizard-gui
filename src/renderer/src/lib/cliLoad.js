/** Queue CLI load requests until Visualize registers its handler. */

/** @type {((request: object) => unknown) | null} */
let handler = null
/** @type {object[]} */
const pending = []

/**
 * @param {((request: object) => unknown) | null} next
 */
export function setCliLoadHandler(next) {
  handler = next
  if (!handler) return
  while (pending.length) {
    const request = pending.shift()
    void handler(request)
  }
}

/**
 * @param {object} request
 */
export function deliverCliLoad(request) {
  if (handler) {
    void handler(request)
    return
  }
  pending.push(request)
}
