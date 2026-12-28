import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPose, followPose, posedXyz } from './atomPose.js'
import { diffFromBase, lerpPatches, snapshotAtomCoords } from './workingCoords.js'

const makeAtoms = () => [
  { index: 0, name: 'N', x: 0.1, y: 0, z: 0 },
  { index: 1, name: 'CA', x: 1.1, y: 0, z: 0 },
  { index: 2, name: 'C', x: 2.1, y: 0, z: 0 }
]

test('a pose moves the same atoms and fills one packed buffer', () => {
  const atoms = makeAtoms()
  const [first] = atoms
  const base = snapshotAtomCoords(atoms)
  assert.equal(posedXyz(atoms), null)
  const result = applyPose(atoms, base, { indices: [0, 2], xyz: [5.3, 1, 2, 7, 8, 9] })
  assert.deepEqual(result, { moved: true, offBase: true })
  assert.equal(atoms[0], first)
  assert.deepEqual([first.x, first.y, first.z], [5.3, 1, 2])
  const xyz = posedXyz(atoms)
  assert.deepEqual([...xyz], [...Float32Array.from([5.3, 1, 2, 1.1, 0, 0, 7, 8, 9])])
  applyPose(atoms, base, { indices: [0], xyz: [6, 1, 2] })
  assert.equal(posedXyz(atoms), xyz)
  assert.equal(atoms[2].x, 2.1)
})

test('going back to base draws from the atoms again', () => {
  const atoms = makeAtoms()
  const base = snapshotAtomCoords(atoms)
  applyPose(atoms, base, { indices: [1], xyz: [4, 4, 4] })
  assert.deepEqual(applyPose(atoms, base, null), { moved: true, offBase: false })
  assert.equal(posedXyz(atoms), null)
  assert.deepEqual(atoms, makeAtoms())
  assert.deepEqual(applyPose(atoms, base, null), { moved: false, offBase: false })
})

test('the first pose discards moves that no key recorded', () => {
  const base = snapshotAtomCoords(makeAtoms())
  const atoms = makeAtoms().map((a) => ({ ...a, z: 3 }))
  applyPose(atoms, base, null)
  assert.deepEqual(atoms, makeAtoms())
  // The list was created somewhere else, so anything built from it is out of place.
  assert.ok(posedXyz(atoms))
})

test('representations with their own atoms follow the structure', () => {
  const atoms = makeAtoms()
  const base = snapshotAtomCoords(atoms)
  const shared = [atoms[2]]
  const copied = [{ ...atoms[2] }]
  applyPose(atoms, base, { indices: [2], xyz: [9, 8, 7] })
  followPose(atoms, shared)
  followPose(atoms, copied)
  assert.equal(shared[0].x, 9)
  assert.deepEqual([copied[0].x, copied[0].y, copied[0].z], [9, 8, 7])
})

test('a blended pose reads back as the patch a capture would store', () => {
  const atoms = makeAtoms()
  const base = snapshotAtomCoords(atoms)
  const to = { indices: [1, 2], xyz: [1.1, 0, 10, 2.1, 0, 20] }
  for (const t of [0.25, 0.5, 1]) applyPose(atoms, base, lerpPatches(null, to, t, base))
  assert.deepEqual(diffFromBase(base, atoms), to)
})
