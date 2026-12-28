import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCartoonSkin, createTubeSkin, updateRibbonSkins } from './cartoon.js'
import {
  buildGeometry,
  collectBuffers,
  packRibbons,
  packSurface,
  unpackRibbons
} from './geometryJobs.js'
import { buildOrganicSurface, paintSurface, surfaceSeeds } from './organicSurface.js'
import { createGeometryQueue, createLatestBuild } from './geometryQueue.js'
import { createGeometryStore } from './geometryStore.js'

const color = (atom) => ({ r: (atom.index % 7) / 7, g: 0.4, b: 0.6 })

/** Two chains of a rough helix, with atoms a ribbon does not use. */
function protein() {
  const atoms = []
  const residues = []
  for (const [c, chain] of ['B', 'A'].entries()) {
    for (let i = 0; i < 12; i++) {
      const at = (dx) => ({
        x: 2.3 * Math.cos(i * 1.75) + dx + c * 30,
        y: 2.3 * Math.sin(i * 1.75) - dx * 0.4,
        z: i * 1.5
      })
      const start = atoms.length
      for (const [name, element, dx] of [['N', 'N', -0.9], ['CA', 'C', 0], ['C', 'C', 1], ['O', 'O', 1.7]]) {
        atoms.push({ index: atoms.length, name, element, ...at(dx) })
      }
      residues.push({
        chain,
        number: i + 1,
        ca_index: start + 1,
        sec: i > 2 && i < 9 ? 'H' : '',
        atom_indices: [start, start + 1, start + 2, start + 3]
      })
    }
  }
  // Water: a residue without a Cα.
  atoms.push({ index: atoms.length, name: 'O', element: 'O', x: 5, y: 5, z: 5 })
  residues.push({ chain: 'W', number: 1, atom_indices: [atoms.length - 1] })
  return { atoms, residues }
}

/** What a worker does to a message: a copy, with the buffers handed over. */
const throughWorker = (job) => {
  const result = buildGeometry(structuredClone(job))
  return structuredClone(result, { transfer: [...collectBuffers(result)] })
}

/** @param {any[]} actual @param {any[]} expected */
function assertSameRibbons(actual, expected) {
  assert.equal(actual.length, expected.length)
  for (const [i, skin] of expected.entries()) {
    for (const name of ['position', 'normal']) {
      assert.deepEqual(
        actual[i].geometry.getAttribute(name).array,
        skin.geometry.getAttribute(name).array
      )
    }
    assert.deepEqual(actual[i].geometry.index.array, skin.geometry.index.array)
    assert.deepEqual(actual[i].caIndex, skin.caIndex)
    assert.deepEqual(actual[i].oIndex, skin.oIndex)
  }
}

test('ribbons built in a worker match the ones built directly', () => {
  const { atoms, residues } = protein()
  const wide = { helixWidth: 1.4, sheetWidth: 1.2, coilWidth: 0.2, quality: 2 }
  const normal = { helixWidth: 1, sheetWidth: 0.9, coilWidth: 0.1, quality: 2 }
  const [first, second] = unpackRibbons(
    throughWorker(packRibbons('cartoon', atoms, residues, [normal, wide]))
  )
  assertSameRibbons(first, createCartoonSkin(atoms, residues, color, normal))
  assertSameRibbons(second, createCartoonSkin(atoms, residues, color, wide))

  const tube = { tubeRadius: 0.8, quality: 1 }
  const [built] = unpackRibbons(throughWorker(packRibbons('tube', atoms, residues, [tube])))
  assertSameRibbons(built, createTubeSkin(atoms, residues, color, tube))
})

test('ribbons use the current trajectory coordinates', () => {
  const { atoms, residues } = protein()
  const xyz = new Float32Array(atoms.length * 3)
  for (const a of atoms) xyz.set([a.x + 4, a.y * 1.1, a.z - 2], a.index * 3)
  const shape = { tubeRadius: 0.8, quality: 1 }
  const [built] = unpackRibbons(throughWorker(packRibbons('tube', atoms, residues, [shape], xyz)))
  const direct = createTubeSkin(atoms, residues, color, shape)
  updateRibbonSkins(direct, xyz, atoms)
  assertSameRibbons(built, direct)
})

test('a surface built in a worker and painted here matches the direct one', () => {
  const { atoms, residues } = protein()
  for (const surfaceSource of /** @type {const} */ (['atoms', 'backbone'])) {
    for (const surfaceSubdivision of [0, 6]) {
      const options = { quality: 1, surfaceInflate: 0.3, surfaceSource, surfaceSubdivision }
      const seeds = surfaceSeeds({ ...options, atoms, residues })
      const built = throughWorker(packSurface(seeds, options))
      const colors = new Float32Array(built.positions.length)
      paintSurface(colors, built.owners, seeds, color)
      const direct = buildOrganicSurface({ ...options, atoms, residues, getColor: color })
      assert.deepEqual(built.positions, direct.positions)
      assert.deepEqual(built.normals, direct.normals)
      assert.deepEqual(built.indices, direct.indices)
      assert.deepEqual(colors, direct.colors)
      assert.equal(built.owners.length, (built.positions.length / 3) * 2)
    }
  }
})

/** Workers that answer only when told to. */
function fakeWorkers() {
  const workers = []
  const createWorker = () => {
    const worker = {
      jobs: [],
      stopped: false,
      onmessage: null,
      onerror: null,
      postMessage(message) {
        this.jobs.push(message)
      },
      terminate() {
        this.stopped = true
      },
      answer(result) {
        const { id } = this.jobs.at(-1)
        this.onmessage({ data: { id, result } })
      }
    }
    workers.push(worker)
    return worker
  }
  return { workers, createWorker }
}

const ribbonJob = (name) => ({ kind: 'cartoon', name })
const surfaceJob = (name) => ({ kind: 'surface', name })

test('a canceled job never starts, and a running one gives up its worker', async () => {
  const { workers, createWorker } = fakeWorkers()
  const queue = createGeometryQueue({ createWorker, size: 1 })
  const running = queue.request(ribbonJob('old'))
  const skipped = queue.request(ribbonJob('skipped'))
  skipped.cancel()
  assert.equal(await skipped.done, null)
  running.cancel()
  assert.equal(await running.done, null)
  assert.equal(workers[0].stopped, false, 'nothing else needs the worker yet')

  const wanted = queue.request(ribbonJob('new'))
  assert.equal(workers[0].stopped, true)
  assert.deepEqual(workers[1].jobs.map((m) => m.job.name), ['new'])
  workers[1].answer('done')
  assert.equal(await wanted.done, 'done')
})

test('ribbons go ahead of waiting surfaces', async () => {
  const { workers, createWorker } = fakeWorkers()
  const queue = createGeometryQueue({ createWorker, size: 1 })
  queue.request(surfaceJob('s1'))
  queue.request(surfaceJob('s2'))
  queue.request(ribbonJob('r1'))
  workers[0].answer(1)
  assert.equal(workers[0].jobs.at(-1).job.name, 'r1')
})

test('jobs run on the page when workers fail', async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const { workers, createWorker } = fakeWorkers()
    const build = (job) => `${job.name} here`
    const queue = createGeometryQueue({ createWorker, size: 1, build })
    const first = queue.request(ribbonJob('a'))
    const second = queue.request(ribbonJob('b'))
    workers[0].onerror({ message: 'no worker' })
    assert.deepEqual(await Promise.all([first.done, second.done]), ['a here', 'b here'])
    assert.equal(await queue.request(ribbonJob('c')).done, 'c here')
  } finally {
    console.warn = warn
  }
})

test('the running build finishes, then only the newest request runs', async () => {
  const { workers, createWorker } = fakeWorkers()
  const queue = createGeometryQueue({ createWorker, size: 1 })
  const tracked = []
  const build = createLatestBuild(queue, (work) => tracked.push(work))
  const shown = []
  const want = (name, options) =>
    build.want({ pack: () => ribbonJob(name), show: (result) => shown.push(result) }, options)
  want('frame 1')
  want('frame 2')
  want('frame 3')
  workers[0].answer('frame 1')
  await tracked[0]
  assert.deepEqual(workers[0].jobs.map((m) => m.job.name), ['frame 1', 'frame 3'])
  workers[0].answer('frame 3')
  await tracked[1]
  assert.deepEqual(shown, ['frame 1', 'frame 3'])

  want('old shape')
  want('new shape', { replace: true })
  const latest = workers.at(-1)
  assert.equal(latest.jobs.at(-1).job.name, 'new shape')
  latest.answer('new shape')
  await tracked.at(-1)
  assert.deepEqual(shown, ['frame 1', 'frame 3', 'new shape'])
})

test('stored geometry is handed out once and the oldest goes first', () => {
  const store = createGeometryStore({ limit: 100 })
  const atoms = [{}]
  const residues = [{}]
  const disposed = []
  const put = (key, bytes) =>
    store.put(atoms, residues, key, key, { bytes, dispose: () => disposed.push(key) })
  put('a', 40)
  put('b', 40)
  assert.equal(store.take(atoms, residues, 'a'), 'a')
  assert.equal(store.take(atoms, residues, 'a'), null)
  assert.equal(store.take([{}], residues, 'b'), null, 'another structure')
  put('c', 40)
  put('d', 40)
  assert.deepEqual(disposed, ['b'])
  store.clear()
  assert.deepEqual(disposed, ['b', 'c', 'd'])
  assert.equal(store.size, 0)
})
