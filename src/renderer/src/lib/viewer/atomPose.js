/**
 * Coordinates that animation keyframes put on a structure.
 *
 * Every representation of the structure draws from one packed buffer
 * (`atom.index` × 3), the same way trajectory frames are drawn, so moving atoms
 * copies no atoms and rebuilds no representation. The atoms receive the same
 * positions, so picking, labels, and captures read them as usual.
 *
 * A pose belongs to one atom list. Editing atoms makes a new list, which starts
 * without a pose.
 */

import { atomColumns } from './atomColumns.js'

/** @typedef {{ index?: number, x: number, y: number, z: number }} PoseAtom */
/** @typedef {{ indices: number[], xyz: number[] }} CoordPatch */

/**
 * @typedef {{
 *   exact: Float64Array, xyz: Float32Array, rest: Float32Array, atRest: boolean,
 *   moved: ArrayLike<number> | null, rows: Int32Array, changed: number[], version: number
 * }} Pose
 * `exact`: current positions at full precision. `rest`: positions the list came
 * with. `moved`: indices of the last patch, or null before the first one.
 * `rows`: where each atom index sits in the list. `changed`: atom indices that
 * the last pose moved.
 */

/** Distance (Å) below which an atom counts as unmoved, as in `diffFromBase`. */
const SAME_POSITION = 1e-4

/** @type {WeakMap<object, Pose>} */
const poses = new WeakMap()

/** @type {WeakMap<object, { of: object, shared: boolean, rows: Int32Array, version: number }>} */
const followers = new WeakMap()

/** @param {PoseAtom[]} atoms @returns {Int32Array} list position by atom index, or -1 */
function rowsByIndex(atoms) {
  const { index } = atomColumns(atoms)
  let max = -1
  for (let i = 0; i < index.length; i++) if (index[i] > max) max = index[i]
  const rows = new Int32Array(max + 1).fill(-1)
  for (let i = 0; i < index.length; i++) if (index[i] >= 0) rows[index[i]] = i
  return rows
}

/** @param {PoseAtom[]} atoms @returns {Pose} */
function createPose(atoms) {
  const { index } = atomColumns(atoms)
  const rows = rowsByIndex(atoms)
  const exact = new Float64Array(rows.length * 3)
  for (let i = 0; i < index.length; i++) {
    const o = index[i] * 3
    if (o < 0) continue
    exact[o] = atoms[i].x
    exact[o + 1] = atoms[i].y
    exact[o + 2] = atoms[i].z
  }
  const xyz = Float32Array.from(exact)
  return { exact, xyz, rest: xyz.slice(), atRest: true, moved: null, rows, changed: [], version: 0 }
}

/**
 * Put atoms at their base positions, then apply a patch of absolute positions.
 * @param {PoseAtom[]} atoms
 * @param {Map<number, [number, number, number]>} base
 * @param {CoordPatch | null | undefined} patch
 * @returns {{ moved: boolean, offBase: boolean }}
 *   `moved`: something changed position. `offBase`: some atom is away from base.
 */
export function applyPose(atoms, base, patch) {
  let pose = poses.get(atoms)
  if (!pose) poses.set(atoms, (pose = createPose(atoms)))
  const { exact, xyz, rest } = pose
  const indices = patch?.indices ?? []
  const target = patch?.xyz ?? []
  /** @type {number[]} */
  const changed = []

  /** @param {number} o @param {number} x @param {number} y @param {number} z */
  const put = (o, x, y, z) => {
    if (exact[o] === x && exact[o + 1] === y && exact[o + 2] === z) return
    exact[o] = xyz[o] = x
    exact[o + 1] = xyz[o + 1] = y
    exact[o + 2] = xyz[o + 2] = z
    changed.push(o / 3)
  }

  // Blending between two keys moves the same atoms every frame.
  if (pose.moved !== indices) {
    const patched = new Uint8Array(exact.length / 3)
    for (let i = 0; i < indices.length; i++) patched[indices[i]] = 1
    /** @param {number} idx */
    const restore = (idx) => {
      const b = patched[idx] ? undefined : base.get(idx)
      if (b && idx * 3 + 2 < exact.length) put(idx * 3, b[0], b[1], b[2])
    }
    if (pose.moved) for (let i = 0; i < pose.moved.length; i++) restore(pose.moved[i])
    else for (const idx of base.keys()) restore(idx)
    pose.moved = indices
  }

  let offBase = false
  for (let i = 0, p = 0; i < indices.length; i++, p += 3) {
    const o = indices[i] * 3
    if (o < 0 || o + 2 >= exact.length) continue
    put(o, target[p], target[p + 1], target[p + 2])
    if (offBase) continue
    const b = base.get(indices[i])
    offBase =
      !b ||
      Math.hypot(target[p] - b[0], target[p + 1] - b[1], target[p + 2] - b[2]) > SAME_POSITION
  }

  if (changed.length) {
    pose.changed = changed
    pose.version += 1
    pose.atRest = sameValues(xyz, rest)
    writeAtoms(atoms, pose.rows, exact, changed)
  }
  return { moved: changed.length > 0, offBase }
}

/** @param {Float32Array} a @param {Float32Array} b */
function sameValues(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * @param {PoseAtom[]} atoms
 * @param {Int32Array} rows
 * @param {Float64Array} exact
 * @param {ArrayLike<number>} indices
 */
function writeAtoms(atoms, rows, exact, indices) {
  for (let i = 0; i < indices.length; i++) {
    const row = rows[indices[i]] ?? -1
    if (row < 0) continue
    const atom = atoms[row]
    const o = indices[i] * 3
    atom.x = exact[o]
    atom.y = exact[o + 1]
    atom.z = exact[o + 2]
  }
}

/**
 * Give a representation's atoms the structure's pose. Most representations hold
 * the structure's own atoms and need nothing.
 * @param {PoseAtom[]} atoms structure atoms
 * @param {PoseAtom[] | null | undefined} viewAtoms
 */
export function followPose(atoms, viewAtoms) {
  const pose = poses.get(atoms)
  if (!pose || !viewAtoms?.length || viewAtoms === atoms) return
  let link = followers.get(viewAtoms)
  if (link?.of !== atoms) {
    const shared = viewAtoms.every((atom) => atoms[pose.rows[atom.index ?? -1]] === atom)
    link = {
      of: atoms,
      shared,
      rows: shared ? new Int32Array(0) : rowsByIndex(viewAtoms),
      version: -1
    }
    followers.set(viewAtoms, link)
  }
  if (link.shared || link.version === pose.version) return
  // Atoms that missed a pose need every position, not only the last changes.
  const missed = link.version !== pose.version - 1
  writeAtoms(viewAtoms, link.rows, pose.exact, missed ? atomColumns(atoms).index : pose.changed)
  link.version = pose.version
}

/**
 * Packed positions to draw, or null while the atoms are where the list had them.
 * The buffer is reused: its contents change with every pose.
 * @param {PoseAtom[] | null | undefined} atoms
 * @returns {Float32Array | null}
 */
export function posedXyz(atoms) {
  const pose = atoms ? poses.get(atoms) : undefined
  return pose && !pose.atRest ? pose.xyz : null
}
