import { Vector3 } from 'three'
import { atomColumns } from './atomColumns.js'

/** Approximate van der Waals radii (Å) — matches VdwSpheres representation. */
const VDW = {
  H: 1.2,
  C: 1.7,
  N: 1.55,
  O: 1.52,
  F: 1.47,
  P: 1.8,
  S: 1.8,
  CL: 1.75,
  BR: 1.83,
  I: 1.98,
  FE: 1.94,
  ZN: 1.39,
  NA: 2.27,
  MG: 1.73,
  CA: 1.97,
  K: 2.75,
  SE: 1.9
}
const DEFAULT_VDW = 1.7

/** Protein backbone atom names (MDAnalysis-style). */
const PROTEIN_BACKBONE_NAMES = new Set([
  'N',
  'CA',
  'C',
  'O',
  'OXT',
  'H',
  'H1',
  'H2',
  'H3',
  'HA',
  'HA2',
  'HA3'
])

/** Nucleic-acid backbone atom names. */
const NA_BACKBONE_NAMES = new Set([
  'P',
  'OP1',
  'OP2',
  "O5'",
  "C5'",
  "C4'",
  "C3'",
  "O3'",
  "O4'",
  "C1'",
  "C2'",
  "O2'",
  'O5*',
  'C5*',
  'C4*',
  'C3*',
  'O3*',
  'O4*',
  'C1*',
  'C2*',
  'O2*'
])

export function vdwRadius(el) {
  const k = String(el || 'C').trim().toUpperCase().slice(0, 2)
  if (VDW[k] !== undefined) return VDW[k]
  if (k.length >= 1 && VDW[k[0]] !== undefined) return VDW[k[0]]
  return DEFAULT_VDW
}

/**
 * @param {unknown} name
 * @returns {boolean}
 */
export function isBackboneAtomName(name) {
  const n = String(name ?? '').trim().toUpperCase()
  if (!n) return false
  return PROTEIN_BACKBONE_NAMES.has(n) || NA_BACKBONE_NAMES.has(n)
}

/**
 * @param {unknown} view
 * @returns {string}
 */
export function viewRepresentationType(view) {
  const r = view?.representation
  if (typeof r === 'string') return r
  if (r && typeof r.type === 'string') return r.type
  return 'points'
}

/**
 * Whether a view should participate in picking (drawn / interactive).
 * @param {unknown} view
 */
export function isViewPickable(view) {
  if (!view || view.visible === false) return false
  if (!Array.isArray(view.atoms) || view.atoms.length === 0) return false
  const op = typeof view.opacity === 'number' ? view.opacity : 1
  if (!(op > 0.001)) return false
  return true
}

/**
 * Whether an atom from a given view is a valid pick target for what is drawn.
 * Cartoon/tube only expose backbone (ribbon); sidechains and hetero not in the
 * ribbon must not steal hits from VDW / ball-and-stick layers.
 * @param {unknown} view
 * @param {{ name?: string }} atom
 */
export function isAtomPickableInView(view, atom) {
  if (!atom) return false
  const repr = viewRepresentationType(view)
  if (repr === 'cartoon' || repr === 'tube') {
    return isBackboneAtomName(atom.name)
  }
  if (repr === 'skin') {
    const element = String(/** @type {any} */ (atom).element ?? '').trim().toUpperCase()
    if (element === 'H' || element === 'D' || element === 'T') return false
    if (/** @type {any} */ (view).skinSource === 'backbone') {
      const name = String(atom.name ?? '').trim()
      return name === 'CA' || name === 'P' || name === "C4'" || name === 'C4*'
    }
  }
  return true
}

/**
 * Screen-space pick radius in pixels for an atom under a representation.
 * Atomistic reps use drawn-size-ish radii; ribbons use a modest tube halo.
 * @param {string} repr
 * @param {{ element?: string }} atom
 * @param {number} pxPerUnit
 * @param {number} minThreshold
 */
export function pickRadiusPx(repr, atom, pxPerUnit, minThreshold) {
  if (repr === 'cartoon' || repr === 'tube') {
    // Ribbon is wider than a CA sphere; keep a usable halo without claiming sidechains.
    return Math.max(minThreshold, 1.8 * pxPerUnit)
  }
  if (repr === 'ball-stick' || repr === 'licorice') {
    // Matches BallStick / Licorice draw scale (~0.5 × covalent ≈ half VdW for C).
    return Math.max(minThreshold * 0.65, vdwRadius(atom.element) * 0.45 * pxPerUnit)
  }
  if (repr === 'points') {
    return Math.max(8, minThreshold * 0.55)
  }
  if (repr === 'skin') {
    return Math.max(minThreshold, vdwRadius(atom.element) * 1.15 * pxPerUnit)
  }
  // vdw (and unknown): full sphere
  return Math.max(minThreshold, vdwRadius(atom.element) * pxPerUnit)
}

/**
 * Tie-break within one drawing style. Points, VdW, ball-and-stick, and licorice
 * beat cartoon and tube even when the ribbon is closer to the camera.
 * @param {string} repr
 */
function representationPickPriority(repr) {
  if (repr === 'vdw' || repr === 'ball-stick' || repr === 'licorice') return 0
  if (repr === 'points') return 1
  if (repr === 'cartoon' || repr === 'tube' || repr === 'skin') return 2
  return 3
}

/** @param {string} repr */
function isAtomGlyph(repr) {
  return repr === 'vdw' || repr === 'ball-stick' || repr === 'licorice' || repr === 'points'
}

/** @param {string} repr */
function isRibbon(repr) {
  return repr === 'cartoon' || repr === 'tube'
}

/**
 * Project a world-space position to canvas-local pixel coordinates.
 * @param {{ x: number, y: number, z: number }} pos
 * @param {import('three').Camera} camera
 * @param {number} w - canvas width in pixels
 * @param {number} h - canvas height in pixels
 * @returns {{ x: number, y: number }}
 */
export function worldToScreen(pos, camera, w, h) {
  const v = new Vector3(pos.x, pos.y, pos.z).project(camera)
  return {
    x: (v.x * 0.5 + 0.5) * w,
    y: (1 - (v.y * 0.5 + 0.5)) * h
  }
}

/** Same-plane tie-break in Å (view-space). */
const DEPTH_EPS = 0.35
const _origin = new Vector3()
const _dir = new Vector3()
const _ndc = new Vector3()
const _world = new Vector3()
const _view = new Vector3()
const _clip = new Vector3()

/**
 * Pointer ray in world space. An orthographic ray starts on the near plane.
 * @param {import('three').Camera} camera
 * @param {number} w
 * @param {number} h
 * @param {number} cx
 * @param {number} cy
 */
function pointerRay(camera, w, h, cx, cy) {
  const ndcX = (cx / Math.max(1, w)) * 2 - 1
  const ndcY = -((cy / Math.max(1, h)) * 2 - 1)
  if (camera.isOrthographicCamera) {
    _ndc.set(ndcX, ndcY, -1).unproject(camera)
    _origin.copy(_ndc)
    camera.getWorldDirection(_dir)
  } else {
    _origin.setFromMatrixPosition(camera.matrixWorld)
    _ndc.set(ndcX, ndcY, 0.5).unproject(camera)
    _dir.copy(_ndc).sub(_origin)
  }
  if (_dir.lengthSq() < 1e-12) _dir.set(0, 0, -1)
  else _dir.normalize()
}

/**
 * Find the nearest drawn atom to a canvas-local pointer position.
 *
 * - Skips hidden / fully transparent views (e.g. toggled-off water).
 * - Cartoon / tube only hit backbone atoms (what the ribbon shows).
 * - Pick radius follows representation size (VdW / ball-stick / ribbon / points).
 * - Among hits, prefer closest-to-camera (view-space Z, not NDC). The viewer
 *   far plane is huge, so NDC z collapses and a 0.002 epsilon treated the
 *   front and back of a protein as the same depth — the first screen hit
 *   (often the far residue) won.
 * - A points, VdW, ball-and-stick, or licorice atom under the cursor wins over
 *   cartoon or tube even when the ribbon is closer. Depth still ranks atoms of
 *   the same kind.
 *
 * Residue / chain expansion after the pick is handled by the caller (edit mode).
 *
 * @param {Array<{
 *   visible?: boolean,
 *   opacity?: number,
 *   representation?: { type?: string } | string,
 *   xyz?: Float32Array | null,
 *   atoms?: Array<{ x:number, y:number, z:number, element?:string, name?:string, index?: number }>
 * }>} views
 * @param {import('three').Camera} camera
 * @param {number} w
 * @param {number} h
 * @param {number} cx - canvas-local x of pointer
 * @param {number} cy - canvas-local y of pointer
 * @param {number} [minThreshold=20] - baseline pixel pick radius
 * @returns {object | null}
 */
export function pickAtomFromViews(views, camera, w, h, cx, cy, minThreshold = 20) {
  let best = null
  let bestDepth = Infinity
  let bestPriority = Infinity
  let bestRepr = ''

  if (typeof camera.updateMatrixWorld === 'function') {
    camera.updateMatrixWorld(true)
  }

  if (typeof camera.updateProjectionMatrix === 'function') camera.updateProjectionMatrix()
  const zoom = typeof camera.zoom === 'number' && camera.zoom > 0 ? camera.zoom : 1
  const worldW = ((camera.right ?? 1) - (camera.left ?? -1)) / zoom
  const pxPerUnit = worldW > 0 ? w / worldW : 1
  pointerRay(camera, w, h, cx, cy)
  const ox = _origin.x
  const oy = _origin.y
  const oz = _origin.z
  const dx = _dir.x
  const dy = _dir.y
  const dz = _dir.z

  for (const view of views) {
    if (!isViewPickable(view)) continue
    const repr = viewRepresentationType(view)
    const priority = representationPickPriority(repr)
    const xyz = view.xyz

    // Names and elements decide what can be picked and how close the pointer
    // must be, so both are worked out once per distinct value.
    const { atoms } = view
    const columns = atomColumns(atoms)
    const { codes: nameCodes, values: names } = columns.name
    const { codes: elementCodes, values: elements } = columns.element
    const pickable =
      repr === 'skin'
        ? null
        : names.map((name) => isAtomPickableInView(view, { name }))
    const radiusPx = elements.map((element) =>
      pickRadiusPx(repr, { element }, pxPerUnit, minThreshold)
    )
    const { index } = columns
    // A backbone skin without backbone atoms draws the heavy atoms instead.
    const skinPickView =
      repr === 'skin' &&
      /** @type {any} */ (view).skinSource === 'backbone' &&
      !names.some((name) => isAtomPickableInView(view, { name }))
        ? { ...view, skinSource: 'atoms' }
        : view

    for (let i = 0; i < atoms.length; i++) {
      if (pickable && !pickable[nameCodes[i]]) continue

      const atom = atoms[i]
      if (!pickable && !isAtomPickableInView(skinPickView, atom)) continue
      const o = index[i] * 3
      const packed = xyz && o >= 0 && o + 2 < xyz.length
      const px = packed ? xyz[o] : atom.x
      const py = packed ? xyz[o + 1] : atom.y
      const pz = packed ? xyz[o + 2] : atom.z
      const vx = px - ox
      const vy = py - oy
      const vz = pz - oz
      const along = vx * dx + vy * dy + vz * dz
      if (along < -0.5) continue
      const qx = vx - along * dx
      const qy = vy - along * dy
      const qz = vz - along * dz
      const pickR = radiusPx[elementCodes[i]]
      const worldR = pickR / pxPerUnit
      if (qx * qx + qy * qy + qz * qz > worldR * worldR) continue

      _world.set(px, py, pz)
      _view.copy(_world).applyMatrix4(camera.matrixWorldInverse)
      // Three.js cameras look down local -Z; behind the camera is +viewZ.
      if (_view.z > 0) continue
      const depth = -_view.z

      _clip.copy(_world).project(camera)
      if (_clip.z < -1 || _clip.z > 1) continue
      const sx = (_clip.x * 0.5 + 0.5) * w
      const sy = (1 - (_clip.y * 0.5 + 0.5)) * h
      const d2 = (sx - cx) ** 2 + (sy - cy) ** 2

      if (d2 > pickR * pickR) continue

      const glyphOverRibbon = isAtomGlyph(repr) && isRibbon(bestRepr)
      const ribbonUnderGlyph = isRibbon(repr) && isAtomGlyph(bestRepr)
      const closer = best == null || depth < bestDepth - DEPTH_EPS
      const sameDepthBetter =
        best != null && Math.abs(depth - bestDepth) <= DEPTH_EPS && priority < bestPriority
      if (ribbonUnderGlyph || (!glyphOverRibbon && !closer && !sameDepthBetter)) continue

      bestDepth = depth
      bestPriority = priority
      bestRepr = repr
      best =
        typeof view.structureId === 'string'
          ? { ...atom, structureId: view.structureId }
          : atom
    }
  }

  return best
}
