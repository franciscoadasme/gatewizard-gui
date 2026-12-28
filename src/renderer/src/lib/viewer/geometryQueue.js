/**
 * Runs geometry jobs in a few workers.
 *
 * A canceled job that has not started is dropped. One that is already running
 * is stopped only when another job needs its worker. If workers cannot start,
 * jobs run on the page instead.
 */

import { buildGeometry } from './geometryJobs.js'

/** @typedef {import('./geometryJobs.js').GeometryJob} GeometryJob */

/**
 * @typedef {{
 *   id: number, job: GeometryJob, canceled: boolean,
 *   resolve: (result: any) => void, reject: (error: Error) => void
 * }} Task
 */

/** @typedef {{ worker: Worker, task: Task | null }} Slot */

/**
 * @param {{ createWorker: (() => Worker) | null, size: number, build?: (job: GeometryJob) => any }} options
 */
export function createGeometryQueue({ createWorker, size, build = buildGeometry }) {
  /** @type {Slot[]} */
  const slots = []
  /** @type {Task[]} */
  const waiting = []
  let nextId = 1
  let workersWork = createWorker !== null

  /** @param {Task} task */
  function runHere(task) {
    setTimeout(() => {
      if (task.canceled) return
      try {
        task.resolve(build(task.job))
      } catch (error) {
        task.reject(error instanceof Error ? error : new Error(String(error)))
      }
    }, 0)
  }

  /** @returns {Slot | null} */
  function addSlot() {
    try {
      const worker = /** @type {() => Worker} */ (createWorker)()
      /** @type {Slot} */
      const slot = { worker, task: null }
      worker.onmessage = (event) => {
        const task = slot.task
        if (!task || event.data.id !== task.id) return
        slot.task = null
        if (event.data.error) task.reject(new Error(event.data.error))
        else task.resolve(event.data.result)
        pump()
      }
      worker.onerror = (event) => {
        event.preventDefault?.()
        console.warn('[viewer] geometry worker failed, building on the page instead', event.message)
        stopWorkers()
      }
      slots.push(slot)
      return slot
    } catch (error) {
      console.warn('[viewer] geometry worker could not start, building on the page instead', error)
      stopWorkers()
      return null
    }
  }

  /** Give up on workers and run what they still had on the page. */
  function stopWorkers() {
    workersWork = false
    const left = slots.flatMap((slot) => (slot.task ? [slot.task] : [])).concat(waiting)
    for (const slot of slots) slot.worker.terminate()
    slots.length = 0
    waiting.length = 0
    for (const task of left) runHere(task)
  }

  /** @returns {Slot | null} */
  function freeSlot() {
    const idle = slots.find((slot) => !slot.task)
    if (idle) return idle
    if (slots.length < size) return addSlot()
    const outdated = slots.findIndex((slot) => slot.task?.canceled)
    if (outdated < 0) return null
    slots[outdated].worker.terminate()
    slots.splice(outdated, 1)
    return addSlot()
  }

  function pump() {
    while (waiting.length) {
      const slot = freeSlot()
      if (!slot) return
      const task = /** @type {Task} */ (waiting.shift())
      slot.task = task
      slot.worker.postMessage({ id: task.id, job: task.job })
    }
  }

  return {
    /** Start the workers ahead of the first job. */
    warm() {
      while (workersWork && slots.length < size) addSlot()
    },

    /**
     * @param {GeometryJob} job
     * @returns {{ done: Promise<any>, cancel: () => void }} `done` gives `null` when canceled
     */
    request(job) {
      /** @type {Task} */
      const task = { id: nextId++, job, canceled: false, resolve: () => {}, reject: () => {} }
      const done = new Promise((resolve, reject) => {
        task.resolve = resolve
        task.reject = reject
      })
      if (workersWork) {
        // Ribbons are quick, so they do not wait behind surfaces.
        const firstSurface = waiting.findIndex((other) => other.job.kind === 'surface')
        if (job.kind === 'surface' || firstSurface < 0) waiting.push(task)
        else waiting.splice(firstSurface, 0, task)
        pump()
      } else {
        runHere(task)
      }
      return {
        done,
        cancel() {
          if (task.canceled) return
          task.canceled = true
          const i = waiting.indexOf(task)
          if (i >= 0) waiting.splice(i, 1)
          task.resolve(null)
        }
      }
    }
  }
}

/**
 * Builds for one representation: the running one finishes, then only the newest
 * request runs. Requests in between are skipped, so a drawing that changes every
 * frame still updates instead of canceling itself.
 *
 * @param {{ request: (job: GeometryJob) => { done: Promise<any>, cancel: () => void } }} queue
 * @param {(work: Promise<unknown>) => Promise<unknown>} track called with each build, so exports can wait for it
 */
export function createLatestBuild(queue, track) {
  /** @typedef {{ pack: () => GeometryJob, show: (result: any) => void }} Request */
  /** @type {{ cancel: () => void } | null} */
  let running = null
  /** @type {Request | null} */
  let next = null

  function cancel() {
    next = null
    running?.cancel()
    running = null
  }

  /** @param {Request} request */
  function start(request) {
    const current = queue.request(request.pack())
    running = current
    const finish = () => {
      if (running !== current) return
      running = null
      const following = next
      next = null
      if (following) start(following)
    }
    const work = current.done.then(
      (result) => {
        if (running === current && result) request.show(result)
        finish()
      },
      (error) => {
        console.error('[viewer] geometry build failed:', error)
        finish()
      }
    )
    void track(work)
  }

  return {
    /**
     * @param {Request} request
     * @param {{ replace?: boolean }} [options] `replace` also drops the running build
     */
    want(request, { replace = false } = {}) {
      if (replace) cancel()
      if (running) next = request
      else start(request)
    },
    cancel
  }
}

const cores = globalThis.navigator?.hardwareConcurrency ?? 4

export const geometryQueue = createGeometryQueue({
  createWorker:
    typeof Worker === 'undefined'
      ? null
      : () => new Worker(new URL('./geometryWorker.js', import.meta.url), { type: 'module' }),
  size: Math.max(1, Math.min(3, cores - 2))
})
