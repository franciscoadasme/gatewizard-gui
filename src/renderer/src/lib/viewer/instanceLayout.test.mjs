import assert from 'node:assert/strict'
import test from 'node:test'
import { gatherPositions, sticksFor, writeBallSticks, writeLicorice } from './instanceLayout.js'
import {
  buildAdjacency,
  classifyAtoms,
  computeElbows,
  computeEndAdjustments
} from './licoricePipe.js'
import { rawList } from './rawList.js'

const at = (index, x, y, z) => ({ index, x, y, z, element: 'C', name: 'C' })
const near = (actual, expected, label) =>
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-4, `${label}: ${actual}`))
const column = (m, i, c) => [...m.slice(i * 16 + c * 4, i * 16 + c * 4 + 3)]

test('gatherPositions prefers packed positions and falls back to the atom', () => {
  const atoms = rawList([at(1, 9, 9, 9), at(5, 7, 8, 9)])
  const packed = Float32Array.from([0, 0, 0, 1, 2, 3])
  assert.deepEqual([...gatherPositions(atoms, packed)], [1, 2, 3, 7, 8, 9])
})

test('sticksFor resolves atom indices, repeats multiple bonds, and drops missing atoms', () => {
  const atoms = rawList([at(10, 0, 0, 0), at(11, 1, 0, 0), at(12, 2, 0, 0)])
  const bonds = rawList([
    [10, 11, 2],
    [11, 12, 1.5],
    [12, 99]
  ])
  const sticks = sticksFor(atoms, bonds, true)
  assert.deepEqual([...sticks.a], [0, 0, 1])
  assert.deepEqual([...sticks.b], [1, 1, 2])
  assert.deepEqual([...sticks.multiple], [0, 1])
  // The double-bonded end needs one cap per parallel stick.
  assert.deepEqual([...sticks.pipe.ends], [0, 0, 2])
  assert.deepEqual([...sticks.pipe.bends], [1])
  assert.equal(sticksFor(atoms, bonds, true), sticks)
  assert.equal(sticksFor(atoms, bonds, false).count, 2)
})

test('ball-and-stick halves meet in the middle and start inside each atom', () => {
  const atoms = rawList([at(0, 0, 0, 0), at(1, 0, 0, 2)])
  const sticks = sticksFor(atoms, rawList([[0, 1]]), true)
  const m = new Float32Array(32)
  writeBallSticks(m, sticks, gatherPositions(atoms, null), Float32Array.from([0.2, 0.4]), {
    split: true,
    spacing: 0.22,
    camera: null
  })
  near(column(m, 0, 1), [0, 0, 0.7], 'half length')
  near(column(m, 0, 3), [0, 0, 0.55], 'first half')
  near(column(m, 1, 3), [0, 0, 1.25], 'second half')
})

test('licorice bends match the reference pipe geometry', () => {
  const atoms = rawList([at(0, 1.4, 0.2, 0), at(1, 0, 0, 0.3), at(2, -0.5, 1.3, -0.4)])
  const bonds = rawList([
    [0, 1],
    [1, 2]
  ])
  const sticks = sticksFor(atoms, bonds, true)
  const dest = {
    sticks: new Float32Array(32),
    bends: { matrices: new Float32Array(16), sweeps: new Float32Array(1) }
  }
  writeLicorice(dest, sticks, gatherPositions(atoms, null), {
    radius: 0.1,
    branchRadius: 0.112,
    camera: null
  })

  const places = new Map(atoms.map((a) => [a.index, [a.x, a.y, a.z]]))
  const classified = classifyAtoms(
    buildAdjacency([
      { i: 0, j: 1 },
      { i: 1, j: 2 }
    ])
  )
  const [elbow] = computeElbows(classified, places, 0.1)
  const m = dest.bends.matrices
  near(column(m, 0, 0), elbow.xAxis, 'x axis')
  near(column(m, 0, 1), elbow.yAxis, 'y axis')
  near(column(m, 0, 2), elbow.zAxis, 'z axis')
  near(column(m, 0, 3), elbow.center, 'center')
  near([dest.bends.sweeps[0]], [elbow.sweep], 'sweep')

  const cut = computeEndAdjustments(classified, places, 0.1).get(1).get(0)
  const full = Math.hypot(1.4, 0.2, 0.3)
  near([Math.hypot(...column(dest.sticks, 0, 1))], [full - cut], 'shortened stick')
})
