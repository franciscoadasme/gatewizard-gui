/**
 * Instance matrices and colors for spheres, sticks, and pipe bends.
 *
 * What does not change between frames (which atoms a bond joins, which atoms
 * are chain ends or branches) is worked out once per atom and bond list. A
 * frame then only runs over typed arrays.
 */

import { atomColumns } from './atomColumns.js'
import { PIPE_SEAL_FACTOR, pipeBendRadius } from './licoricePipe.js'

/** @typedef {{ x: number, y: number, z: number, index?: number }} Atom */
/** @typedef {{ x: number, y: number, z: number } | null | undefined} CameraPosition */

/** Bends flatter or sharper than this (about 7 degrees) are left as plain sticks. */
const MIN_BEND = Math.cos(0.12)

/**
 * Copy the drawn positions, in atom-list order.
 * @param {ArrayLike<Atom>} atoms
 * @param {Float32Array | null | undefined} xyz packed positions for the whole structure
 * @param {Float32Array | null} [out] reused when it has the right size
 */
export function gatherPositions(atoms, xyz, out = null) {
  const n = atoms.length
  const into = out?.length === n * 3 ? out : new Float32Array(n * 3)
  const { index } = atomColumns(atoms)
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const p = index[i] * 3
    if (xyz && p >= 0 && p + 2 < xyz.length) {
      into[o] = xyz[p]
      into[o + 1] = xyz[p + 1]
      into[o + 2] = xyz[p + 2]
    } else {
      const atom = atoms[i]
      into[o] = atom.x
      into[o + 1] = atom.y
      into[o + 2] = atom.z
    }
  }
  return into
}

/**
 * One value per atom that only depends on its element.
 * @param {ArrayLike<Atom>} atoms
 * @param {(element: string) => number} valueFor
 */
export function perElement(atoms, valueFor) {
  const { codes, values } = atomColumns(atoms).element
  const byCode = values.map(valueFor)
  const out = new Float32Array(atoms.length)
  for (let i = 0; i < out.length; i++) out[i] = byCode[codes[i]]
  return out
}

/**
 * @template {Atom} T
 * @param {ArrayLike<T>} atoms
 * @param {(atom: T) => { r: number, g: number, b: number }} getColor
 * @param {Set<number>} highlighted atom indices drawn in the highlight color
 * @param {{ r: number, g: number, b: number }} highlightColor
 */
export function atomColors(atoms, getColor, highlighted, highlightColor) {
  const out = new Float32Array(atoms.length * 3)
  const anyHighlight = highlighted.size > 0
  for (let i = 0, o = 0; i < atoms.length; i++, o += 3) {
    const atom = atoms[i]
    const marked = anyHighlight && atom.index != null && highlighted.has(atom.index)
    const color = marked ? highlightColor : getColor(atom)
    out[o] = color.r
    out[o + 1] = color.g
    out[o + 2] = color.b
  }
  return out
}

/**
 * Copy the colors of `atomOf[i]` to instance `i * stride + offset`.
 * @param {Float32Array} dest
 * @param {Float32Array} colors
 * @param {Int32Array} atomOf
 * @param {number} [stride]
 * @param {number} [offset]
 */
export function writeColors(dest, colors, atomOf, stride = 1, offset = 0) {
  for (let i = 0; i < atomOf.length; i++) {
    const from = atomOf[i] * 3
    const to = (i * stride + offset) * 3
    dest[to] = colors[from]
    dest[to + 1] = colors[from + 1]
    dest[to + 2] = colors[from + 2]
  }
}

/**
 * @param {Float32Array} dest
 * @param {Float32Array} positions
 * @param {Float32Array} radii
 */
export function writeSpheres(dest, positions, radii) {
  for (let i = 0, o = 0, p = 0; i < radii.length; i++, o += 16, p += 3) {
    writeSphere(dest, o, positions[p], positions[p + 1], positions[p + 2], radii[i])
  }
}

/**
 * The same spheres with other radii, for outlines.
 * @param {Float32Array} dest
 * @param {Float32Array} source
 * @param {(radius: number) => number} radiusFor
 */
export function resizeSpheres(dest, source, radiusFor) {
  for (let o = 0; o < source.length; o += 16) {
    writeSphere(dest, o, source[o + 12], source[o + 13], source[o + 14], radiusFor(source[o]))
  }
}

/**
 * @param {Float32Array} dest
 * @param {number} o
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} r
 */
function writeSphere(dest, o, x, y, z, r) {
  dest[o] = r
  dest[o + 5] = r
  dest[o + 10] = r
  dest[o + 12] = x
  dest[o + 13] = y
  dest[o + 14] = z
  dest[o + 15] = 1
}

/**
 * A stick from (x, y, z) along the unit vector (dx, dy, dz). The matrix's Y
 * column is the stick, X and Z are its cross section.
 */
function writeStick(dest, index, x, y, z, dx, dy, dz, length, thickness) {
  const o = index * 16
  const flat = Math.sqrt(dx * dx + dz * dz)
  const px = flat > 1e-4 ? dz / flat : 1
  const pz = flat > 1e-4 ? -dx / flat : 0
  const half = length / 2
  dest[o] = px * thickness
  dest[o + 1] = 0
  dest[o + 2] = pz * thickness
  dest[o + 4] = dx * length
  dest[o + 5] = dy * length
  dest[o + 6] = dz * length
  dest[o + 8] = -pz * dy * thickness
  dest[o + 9] = (pz * dx - px * dz) * thickness
  dest[o + 10] = px * dy * thickness
  dest[o + 12] = x + dx * half
  dest[o + 13] = y + dy * half
  dest[o + 14] = z + dz * half
  dest[o + 15] = 1
}

/** Aromatic and unknown bond orders are drawn as a single stick. */
function drawnOrder(raw) {
  const order = Number(raw)
  const whole = Math.round(order)
  return (whole === 2 || whole === 3) && Math.abs(order - whole) < 1e-6 ? whole : 1
}

/**
 * @typedef {{
 *   count: number
 *   a: Int32Array atom-list position of the first atom
 *   b: Int32Array atom-list position of the second atom
 *   order: Uint8Array
 *   slot: Uint8Array which of the parallel sticks this is
 *   multiple: Int32Array sticks that belong to a double or triple bond
 *   pipe: Pipe
 * }} Sticks
 *
 * @typedef {{
 *   ends: Int32Array atoms with one bond, repeated for each parallel stick
 *   endTo: Int32Array the atom each end is bonded to
 *   endOrder: Uint8Array
 *   endSlot: Uint8Array
 *   bends: Int32Array atoms with two bonds
 *   bendTo: Int32Array the two bonded atoms of each bend
 *   branches: Int32Array atoms with three or more bonds
 * }} Pipe
 */

/** @type {WeakMap<object, { bonds: unknown, multiple: boolean, sticks: Sticks }>} */
const recentSticks = new WeakMap()

/**
 * @param {ArrayLike<Atom>} atoms
 * @param {ArrayLike<ArrayLike<number>>} bonds
 * @param {boolean} showMultiple draw double and triple bonds as parallel sticks
 * @returns {Sticks}
 */
export function sticksFor(atoms, bonds, showMultiple) {
  const recent = recentSticks.get(atoms)
  if (recent && recent.bonds === bonds && recent.multiple === showMultiple) return recent.sticks
  const sticks = buildSticks(atoms, bonds, showMultiple)
  recentSticks.set(atoms, { bonds, multiple: showMultiple, sticks })
  return sticks
}

/**
 * @param {ArrayLike<Atom>} atoms
 * @param {ArrayLike<ArrayLike<number>>} bonds
 * @param {boolean} showMultiple
 * @returns {Sticks}
 */
function buildSticks(atoms, bonds, showMultiple) {
  const n = atoms.length
  const { index } = atomColumns(atoms)
  /** @type {Map<number, number>} */
  const at = new Map()
  for (let i = 0; i < n; i++) if (index[i] >= 0) at.set(index[i], i)

  const a = []
  const b = []
  const order = []
  const slot = []
  const multiple = []
  /** Highest order per joined pair, so a repeated bond counts once. */
  /** @type {Map<number, number>} */
  const pairs = new Map()
  for (let k = 0; k < bonds.length; k++) {
    const bond = bonds[k]
    const i = at.get(Number(bond?.[0]))
    const j = at.get(Number(bond?.[1]))
    if (i === undefined || j === undefined || i === j) continue
    const drawn = showMultiple ? drawnOrder(bond[2]) : 1
    const pair = Math.min(i, j) * n + Math.max(i, j)
    pairs.set(pair, Math.max(pairs.get(pair) ?? 1, drawn))
    for (let s = 0; s < drawn; s++) {
      if (drawn > 1) multiple.push(a.length)
      a.push(i)
      b.push(j)
      order.push(drawn)
      slot.push(s)
    }
  }
  return {
    count: a.length,
    a: Int32Array.from(a),
    b: Int32Array.from(b),
    order: Uint8Array.from(order),
    slot: Uint8Array.from(slot),
    multiple: Int32Array.from(multiple),
    pipe: buildPipe(n, pairs)
  }
}

/**
 * @param {number} n
 * @param {Map<number, number>} pairs
 * @returns {Pipe}
 */
function buildPipe(n, pairs) {
  const degree = new Uint32Array(n)
  const near = new Int32Array(n * 2)
  const nearOrder = new Uint8Array(n)
  /** @param {number} from @param {number} to @param {number} order */
  const join = (from, to, order) => {
    if (degree[from] < 2) near[from * 2 + degree[from]] = to
    if (degree[from] === 0) nearOrder[from] = order
    degree[from]++
  }
  for (const [pair, order] of pairs) {
    const i = Math.floor(pair / n)
    const j = pair - i * n
    join(i, j, order)
    join(j, i, order)
  }

  const ends = []
  const endTo = []
  const endOrder = []
  const endSlot = []
  const bends = []
  const bendTo = []
  const branches = []
  for (let i = 0; i < n; i++) {
    if (degree[i] === 1) {
      for (let s = 0; s < nearOrder[i]; s++) {
        ends.push(i)
        endTo.push(near[i * 2])
        endOrder.push(nearOrder[i])
        endSlot.push(s)
      }
    } else if (degree[i] === 2) {
      bends.push(i)
      bendTo.push(near[i * 2], near[i * 2 + 1])
    } else if (degree[i] > 2) {
      branches.push(i)
    }
  }
  return {
    ends: Int32Array.from(ends),
    endTo: Int32Array.from(endTo),
    endOrder: Uint8Array.from(endOrder),
    endSlot: Uint8Array.from(endSlot),
    bends: Int32Array.from(bends),
    bendTo: Int32Array.from(bendTo),
    branches: Int32Array.from(branches)
  }
}

const side = { x: 0, y: 0, z: 0 }

/**
 * Direction that separates parallel sticks so they stay visible: across the
 * bond and across the line of sight. Result in `side`.
 */
function findSide(dx, dy, dz, mx, my, mz, /** @type {CameraPosition} */ camera) {
  if (camera) {
    const vx = camera.x - mx
    const vy = camera.y - my
    const vz = camera.z - mz
    const v = Math.sqrt(vx * vx + vy * vy + vz * vz)
    if (v > 1e-6 && setSide(dx, dy, dz, vx / v, vy / v, vz / v)) return
  }
  // The bond points at the camera, so any fixed direction will do.
  if (Math.abs(dy) > 0.9) setSide(dx, dy, dz, 1, 0, 0)
  else setSide(dx, dy, dz, 0, 1, 0)
}

function setSide(dx, dy, dz, vx, vy, vz) {
  const x = dy * vz - dz * vy
  const y = dz * vx - dx * vz
  const z = dx * vy - dy * vx
  const length = Math.sqrt(x * x + y * y + z * z)
  if (length < 1e-5) return false
  side.x = x / length
  side.y = y / length
  side.z = z / length
  return true
}

/**
 * Sticks between ball-and-stick spheres.
 * @param {Float32Array} dest
 * @param {Sticks} sticks
 * @param {Float32Array} positions
 * @param {Float32Array} insets how far from each atom's center its sticks start
 * @param {{ split: boolean, spacing: number, camera: CameraPosition, only?: Int32Array | null }} options
 *   `split` draws two halves per stick, `only` limits the update to some sticks
 */
export function writeBallSticks(dest, sticks, positions, insets, { split, spacing, camera, only }) {
  const total = only ? only.length : sticks.count
  for (let k = 0; k < total; k++) {
    const i = only ? only[k] : k
    const a = sticks.a[i]
    const b = sticks.b[i]
    let ax = positions[a * 3]
    let ay = positions[a * 3 + 1]
    let az = positions[a * 3 + 2]
    let bx = positions[b * 3]
    let by = positions[b * 3 + 1]
    let bz = positions[b * 3 + 2]
    let dx = bx - ax
    let dy = by - ay
    let dz = bz - az
    const span = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const inverse = span > 1e-9 ? 1 / span : 0
    dx *= inverse
    dy *= inverse
    dz *= inverse
    const order = sticks.order[i]
    if (order > 1) {
      const shift = (sticks.slot[i] - (order - 1) / 2) * spacing
      findSide(dx, dy, dz, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, camera)
      ax += side.x * shift
      ay += side.y * shift
      az += side.z * shift
      bx += side.x * shift
      by += side.y * shift
      bz += side.z * shift
    }
    const full = Math.max(span, 0.02)
    const from = insets[a]
    const to = insets[b]
    const sx = ax + dx * from
    const sy = ay + dy * from
    const sz = az + dz * from
    if (!split) {
      writeStick(dest, i, sx, sy, sz, dx, dy, dz, Math.max(full - from - to, 0.02), 1)
      continue
    }
    const half = Math.max((full - from - to) / 2, 0.02)
    writeStick(dest, i * 2, sx, sy, sz, dx, dy, dz, half, 1)
    const back = to + half
    writeStick(dest, i * 2 + 1, bx - dx * back, by - dy * back, bz - dz * back, dx, dy, dz, half, 1)
  }
}

/**
 * Parallel licorice sticks are thinner, so together they fill a single stick's width.
 * @param {number} order
 * @param {number} radius
 */
function parallelLayout(order, radius) {
  if (order <= 1) return { thickness: 1, spacing: 0 }
  const thickness = order === 2 ? 0.36 : 0.28
  return { thickness, spacing: ((radius * (1 - thickness)) / ((order - 1) / 2)) * 0.92 }
}

/**
 * Licorice sticks, joined into one continuous pipe: a stick stops where a bend
 * begins, chain ends get a round cap, and branch points get a sphere.
 *
 * @param {{
 *   sticks: Float32Array
 *   bends?: { matrices: Float32Array, sweeps: Float32Array } | null
 *   ends?: Float32Array | null
 *   branches?: Float32Array | null
 * }} dest
 * @param {Sticks} sticks
 * @param {Float32Array} positions
 * @param {{ radius: number, branchRadius: number, camera: CameraPosition }} options
 */
export function writeLicorice(dest, sticks, positions, { radius, branchRadius, camera }) {
  const { pipe } = sticks
  const layouts = [1, 1, 2, 3].map((order) => parallelLayout(order, radius))
  const cut = new Float32Array(positions.length / 3)
  writeBends(dest.bends, pipe, positions, radius, cut)

  for (let i = 0; i < sticks.count; i++) {
    const a = sticks.a[i]
    const b = sticks.b[i]
    let ax = positions[a * 3]
    let ay = positions[a * 3 + 1]
    let az = positions[a * 3 + 2]
    const bx = positions[b * 3]
    const by = positions[b * 3 + 1]
    const bz = positions[b * 3 + 2]
    let dx = bx - ax
    let dy = by - ay
    let dz = bz - az
    const span = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (span < 1e-6) {
      dest.sticks.fill(0, i * 16, i * 16 + 16)
      continue
    }
    dx /= span
    dy /= span
    dz /= span
    const order = sticks.order[i]
    const { thickness, spacing } = layouts[order]
    if (order > 1) {
      const shift = (sticks.slot[i] - (order - 1) / 2) * spacing
      findSide(dx, dy, dz, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, camera)
      ax += side.x * shift
      ay += side.y * shift
      az += side.z * shift
    }
    const from = cut[a]
    writeStick(
      dest.sticks,
      i,
      ax + dx * from,
      ay + dy * from,
      az + dz * from,
      dx,
      dy,
      dz,
      span - from - cut[b],
      thickness
    )
  }

  if (dest.ends) {
    for (let i = 0; i < pipe.ends.length; i++) {
      const p = pipe.ends[i] * 3
      const order = pipe.endOrder[i]
      const { thickness, spacing } = layouts[order]
      let x = positions[p]
      let y = positions[p + 1]
      let z = positions[p + 2]
      if (order > 1) {
        // Same midpoint and direction as the stick, so the cap sits on its end.
        const q = pipe.endTo[i] * 3
        let dx = positions[q] - x
        let dy = positions[q + 1] - y
        let dz = positions[q + 2] - z
        const span = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
        dx /= span
        dy /= span
        dz /= span
        findSide(
          dx,
          dy,
          dz,
          (x + positions[q]) / 2,
          (y + positions[q + 1]) / 2,
          (z + positions[q + 2]) / 2,
          camera
        )
        const shift = (pipe.endSlot[i] - (order - 1) / 2) * spacing
        x += side.x * shift
        y += side.y * shift
        z += side.z * shift
      }
      writeSphere(dest.ends, i * 16, x, y, z, radius * thickness)
    }
  }
  if (dest.branches) {
    for (let i = 0; i < pipe.branches.length; i++) {
      const p = pipe.branches[i] * 3
      writeSphere(
        dest.branches,
        i * 16,
        positions[p],
        positions[p + 1],
        positions[p + 2],
        branchRadius
      )
    }
  }
}

/**
 * A bend is part of a ring that touches both sticks. Its X axis points from the
 * ring's center to the first stick and its Y axis runs back along that stick,
 * so sweeping from X toward Y ends at the second stick.
 *
 * @param {{ matrices: Float32Array, sweeps: Float32Array } | null | undefined} dest
 * @param {Pipe} pipe
 * @param {Float32Array} positions
 * @param {number} radius
 * @param {Float32Array} cut filled with how much shorter sticks are at each atom
 */
function writeBends(dest, pipe, positions, radius, cut) {
  const ring = pipeBendRadius(radius)
  const seal = radius * PIPE_SEAL_FACTOR
  for (let i = 0; i < pipe.bends.length; i++) {
    const atom = pipe.bends[i]
    const p = atom * 3
    const q = pipe.bendTo[i * 2] * 3
    const r = pipe.bendTo[i * 2 + 1] * 3
    const x = positions[p]
    const y = positions[p + 1]
    const z = positions[p + 2]
    let ax = positions[q] - x
    let ay = positions[q + 1] - y
    let az = positions[q + 2] - z
    let bx = positions[r] - x
    let by = positions[r + 1] - y
    let bz = positions[r + 2] - z
    const a = Math.sqrt(ax * ax + ay * ay + az * az)
    const b = Math.sqrt(bx * bx + by * by + bz * bz)
    const cos = a > 1e-6 && b > 1e-6 ? (ax * bx + ay * by + az * bz) / (a * b) : 1
    if (Math.abs(cos) >= MIN_BEND) {
      if (dest) {
        dest.matrices.fill(0, i * 16, i * 16 + 16)
        dest.sweeps[i] = 0
      }
      continue
    }
    ax /= a
    ay /= a
    az /= a
    bx /= b
    by /= b
    bz /= b
    const touch = ring * Math.sqrt((1 + cos) / (1 - cos))
    cut[atom] = Math.max(0, touch - seal)
    if (!dest) continue

    const mx = ax + bx
    const my = ay + by
    const mz = az + bz
    // Distance to the ring's center over |a + b|, from the half-angle formulas.
    const reach = ring / Math.sqrt(1 - cos * cos)
    const xx = (ax * touch - mx * reach) / ring
    const xy = (ay * touch - my * reach) / ring
    const xz = (az * touch - mz * reach) / ring
    const o = i * 16
    const m = dest.matrices
    m[o] = xx
    m[o + 1] = xy
    m[o + 2] = xz
    m[o + 4] = -ax
    m[o + 5] = -ay
    m[o + 6] = -az
    m[o + 8] = xz * ay - xy * az
    m[o + 9] = xx * az - xz * ax
    m[o + 10] = xy * ax - xx * ay
    m[o + 12] = x + mx * reach
    m[o + 13] = y + my * reach
    m[o + 14] = z + mz * reach
    m[o + 15] = 1
    dest.sweeps[i] = Math.PI - Math.acos(cos)
  }
}
