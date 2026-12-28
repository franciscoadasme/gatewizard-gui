import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SKIN_STRIDE,
  buildSkin,
  normalizeSkinShrink,
  normalizeSkinSource,
  packSkin,
  skinSeeds
} from './skinGeometry.js'
import { collectBuffers } from './geometryJobs.js'

/** @param {number[][]} points @param {number} [shrink] */
async function skin(points, shrink = 0.5) {
  const spheres = new Float64Array(points.flatMap((p) => [p[0], p[1], p[2], p[3] ?? 1.7]))
  const result = await buildSkin({ spheres, shrink })
  assert.equal(result.cells.length % SKIN_STRIDE, 0)
  for (const v of result.cells) assert.ok(Number.isFinite(v))
  for (const v of result.planes) assert.ok(Number.isFinite(v))
  for (let c = 0; c < result.cells.length; c += SKIN_STRIDE) {
    for (let k = 16; k < 20; k++) {
      const owner = result.cells[c + k]
      assert.ok(owner === -1 || (owner >= 0 && owner < points.length), `owner ${owner}`)
    }
    const start = result.cells[c + 20]
    const end = result.cells[c + 21]
    assert.ok(start >= 0 && end >= start && end <= result.planes.length / 4)
  }
  return result
}

/** @param {{ cells: Float32Array }} result */
function types(result) {
  const out = [0, 0, 0, 0]
  for (let c = 0; c < result.cells.length; c += SKIN_STRIDE) out[result.cells[c + 7]]++
  return out
}

test('empty skin input gives no cells', async () => {
  const result = await skin([])
  assert.equal(result.cells.length, 0)
  assert.equal(result.planes.length, 0)
})

test('a single atom is one sphere matching an isolated atom', async () => {
  const result = await skin([[1, 2, 3, 2]], 0.5)
  assert.deepEqual(types(result), [1, 0, 0, 0])
  assert.deepEqual([...result.cells.slice(0, 3)], [1, 2, 3])
  assert.equal(result.cells[16], 0)
  const separate = await skin(
    [
      [1, 2, 3, 2],
      [101, 2, 3, 2]
    ],
    0.5
  )
  assert.ok(Math.abs(result.cells[3] - separate.cells[3]) < 1e-4)
})

test('clipping planes stay with a translated molecule', async () => {
  const points = [
    [0, 0, 0],
    [1.6, 0.2, 0.1],
    [0.3, 1.7, 0.2],
    [0.2, 0.4, 1.8],
    [1.5, 1.4, 1.3]
  ]
  const shift = [40, -25, 80]
  const local = await skin(points, 0.35)
  const moved = await skin(
    points.map((p) => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2], p[3]]),
    0.35
  )
  assert.equal(local.cells.length, moved.cells.length)
  const distance = (built, cell, point) => {
    const start = Math.round(built.cells[cell + 20])
    const end = Math.round(built.cells[cell + 21])
    let worst = -Infinity
    for (let k = start; k < end; k++) {
      const o = k * 4
      const len = Math.hypot(built.planes[o], built.planes[o + 1], built.planes[o + 2]) || 1
      const d =
        (built.planes[o] * point[0] +
          built.planes[o + 1] * point[1] +
          built.planes[o + 2] * point[2] +
          built.planes[o + 3]) /
        len
      worst = Math.max(worst, d)
    }
    return worst
  }
  for (let cell = 0; cell < local.cells.length; cell += SKIN_STRIDE) {
    if (local.cells[cell + 7] === 0) continue
    const here = [local.cells[cell], local.cells[cell + 1], local.cells[cell + 2]]
    const there = [here[0] + shift[0], here[1] + shift[1], here[2] + shift[2]]
    assert.ok(Math.abs(distance(local, cell, here) - distance(moved, cell, there)) < 1e-3)
  }
})

test('overlapping atoms are joined by curved patches', async () => {
  const result = await skin([
    [0, 0, 0],
    [1.5, 0, 0],
    [0, 1.5, 0],
    [0, 0, 1.5],
    [1.5, 1.5, 1.5]
  ])
  const t = types(result)
  assert.equal(t[0], 5)
  assert.ok(t[1] > 0)
  assert.ok(t[2] > 0)
})

test('duplicate, invalid and degenerate atoms still build', async () => {
  const duplicate = await skin([
    [0, 0, 0, 1],
    [0, 0, 0, 2],
    [NaN, 0, 0, 1],
    [3, 0, 0, 1.5]
  ])
  assert.equal(types(duplicate)[0], 2)
  const owners = new Set()
  for (let c = 0; c < duplicate.cells.length; c += SKIN_STRIDE) {
    for (let k = 16; k < 20; k++) {
      if (duplicate.cells[c + k] >= 0) owners.add(duplicate.cells[c + k])
    }
  }
  assert.deepEqual([...owners].sort(), [1, 3])

  for (const points of [
    [
      [0, 0, 0],
      [1.5, 0, 0]
    ],
    [
      [0, 0, 0],
      [1.5, 0, 0],
      [3, 0, 0]
    ],
    [
      [0, 0, 0],
      [1.5, 0, 0],
      [1.5, 1.5, 0],
      [0, 1.5, 0]
    ]
  ]) {
    const result = await skin(points)
    assert.equal(types(result)[0], points.length)
  }
  const invalid = await skin([[0, 0, 0, 0]])
  assert.equal(invalid.cells.length, 0)
})

test('skin settings use defaults and stay within range', () => {
  assert.equal(normalizeSkinShrink(undefined), 0.5)
  assert.equal(normalizeSkinShrink(NaN), 0.5)
  assert.equal(normalizeSkinShrink(0), 0.1)
  assert.equal(normalizeSkinShrink(2), 0.9)
  assert.equal(normalizeSkinShrink(0.7), 0.7)
  assert.equal(normalizeSkinSource(undefined), 'atoms')
  assert.equal(normalizeSkinSource('backbone'), 'backbone')
})

test('skin seeds choose heavy atoms or backbone and pack trajectory positions', async () => {
  const atoms = [
    { index: 0, name: 'CA', element: 'C', x: 0, y: 0, z: 0 },
    { index: 1, name: 'H', element: 'H', x: 1, y: 0, z: 0 },
    { index: 2, name: 'CB', element: 'C', x: 0, y: 1.5, z: 0 },
    { index: 3, name: 'CA', element: 'C', x: 3.8, y: 0, z: 0 }
  ]
  const residues = [
    { ca_index: 0, atom_indices: [0, 1, 2] },
    { ca_index: 3, atom_indices: [3] }
  ]
  const heavy = skinSeeds(atoms, residues, 'atoms')
  assert.deepEqual([...heavy.indices], [0, 2, 3])
  assert.equal(skinSeeds(atoms, residues, 'atoms'), heavy)
  const backbone = skinSeeds(atoms, residues, 'backbone')
  assert.deepEqual([...backbone.indices], [0, 3])

  const xyz = new Float32Array(12).fill(2)
  const job = packSkin(backbone, xyz, 0.6)
  assert.equal(job.kind, 'skin')
  assert.equal(job.shrink, 0.6)
  assert.deepEqual([...job.spheres.slice(0, 3)], [2, 2, 2])
  const built = await buildSkin(job)
  assert.ok(built.cells.length > 0)
  assert.equal(collectBuffers(built).size, 2)
})
