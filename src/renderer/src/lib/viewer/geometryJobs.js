/**
 * Cartoon, tube, and surface builds as plain data, so a worker can run them.
 *
 * `pack…` runs on the page and collects only the numbers a build needs.
 * `buildGeometry` runs in the worker (or on the page if workers are missing).
 * `unpackRibbons` turns the answer back into three.js geometry. Colors are not
 * part of a job: the page paints them, so a color change needs no rebuild.
 */

import { BufferAttribute, BufferGeometry } from 'three'
import { createCartoonSkin, createTubeSkin, updateRibbonSkins } from './cartoon.js'
import { buildSurfaceMesh, surfaceAtomRadius } from './organicSurface.js'

/** @typedef {import('./cartoon.js').RibbonSkin} RibbonSkin */
/** @typedef {{ index?: number, name?: string, x: number, y: number, z: number }} JobAtom */

/**
 * @typedef {{
 *   caIndex: Int32Array, oIndex: Int32Array, caAt: Int32Array, oAt: Int32Array,
 *   number: Float64Array, chain: string[], insertion: string[], sec: string[]
 * }} Backbone
 * `…At` are positions in the atom list, `…Index` are atom indices.
 */

/** @type {WeakMap<object, { atoms: object, backbone: Backbone }>} */
const backboneByResidues = new WeakMap()

/**
 * The residues a ribbon can use, with their Cα and O atoms.
 * @param {JobAtom[]} atoms
 * @param {any[]} residues
 * @returns {Backbone}
 */
function backboneOf(atoms, residues) {
  const known = backboneByResidues.get(residues)
  if (known?.atoms === atoms) return known.backbone
  /** @type {Map<number, number>} */
  const at = new Map()
  for (let i = 0; i < atoms.length; i++) {
    const index = atoms[i].index
    if (typeof index === 'number') at.set(index, i)
  }
  const used = residues.filter((r) => typeof r.ca_index === 'number' && at.has(r.ca_index))
  const n = used.length
  /** @type {Backbone} */
  const backbone = {
    caIndex: new Int32Array(n),
    oIndex: new Int32Array(n).fill(-1),
    caAt: new Int32Array(n),
    oAt: new Int32Array(n).fill(-1),
    number: new Float64Array(n),
    chain: new Array(n),
    insertion: new Array(n),
    sec: new Array(n)
  }
  for (let i = 0; i < n; i++) {
    const residue = used[i]
    backbone.caIndex[i] = residue.ca_index
    backbone.caAt[i] = /** @type {number} */ (at.get(residue.ca_index))
    for (const index of residue.atom_indices ?? []) {
      const position = at.get(index)
      if (position === undefined || atoms[position].name !== 'O') continue
      backbone.oIndex[i] = index
      backbone.oAt[i] = position
      break
    }
    backbone.number[i] = residue.number ?? 0
    backbone.chain[i] = residue.chain || ''
    backbone.insertion[i] = residue.insertion || ''
    backbone.sec[i] = residue.sec || ''
  }
  backboneByResidues.set(residues, { atoms, backbone })
  return backbone
}

/**
 * @param {JobAtom[]} atoms
 * @param {Backbone} backbone
 * @param {Float32Array | null} xyz packed by atom index, or null for the atoms' own coordinates
 */
function backboneXyz(atoms, backbone, xyz) {
  const { caAt, oAt } = backbone
  const n = caAt.length
  const out = new Float64Array(n * 6)
  /** @param {number} position @param {number} o */
  const write = (position, o) => {
    const atom = atoms[position]
    const at = xyz ? /** @type {number} */ (atom.index) * 3 : -1
    const moved = xyz !== null && at + 2 < xyz.length
    out[o] = moved ? xyz[at] : atom.x
    out[o + 1] = moved ? xyz[at + 1] : atom.y
    out[o + 2] = moved ? xyz[at + 2] : atom.z
  }
  for (let i = 0; i < n; i++) {
    write(caAt[i], i * 6)
    if (oAt[i] >= 0) write(oAt[i], i * 6 + 3)
  }
  return out
}

/**
 * @param {'cartoon' | 'tube'} kind
 * @param {JobAtom[]} atoms
 * @param {any[]} residues
 * @param {Array<Record<string, number>>} shapes one set of widths per ribbon to build
 * @param {Float32Array | null} [xyz]
 */
export function packRibbons(kind, atoms, residues, shapes, xyz = null) {
  const backbone = backboneOf(atoms, residues)
  const { caIndex, oIndex, number, chain, insertion, sec } = backbone
  return {
    kind,
    shapes,
    residueCount: residues.length,
    caIndex,
    oIndex,
    number,
    chain,
    insertion,
    sec,
    xyz: backboneXyz(atoms, backbone, null),
    moved: xyz ? backboneXyz(atoms, backbone, xyz) : null
  }
}

/** @param {ReturnType<typeof packRibbons>} job */
function buildRibbons(job) {
  const n = job.caIndex.length
  /** @param {Float64Array} xyz */
  const atomsAt = (xyz) => {
    /** @type {JobAtom[]} */
    const atoms = []
    for (let i = 0; i < n; i++) {
      const o = i * 6
      atoms.push({ index: job.caIndex[i], name: 'CA', x: xyz[o], y: xyz[o + 1], z: xyz[o + 2] })
      if (job.oIndex[i] < 0) continue
      atoms.push({ index: job.oIndex[i], name: 'O', x: xyz[o + 3], y: xyz[o + 4], z: xyz[o + 5] })
    }
    return atoms
  }
  const residues = Array.from({ length: n }, (_, i) => ({
    ca_index: job.caIndex[i],
    atom_indices: job.oIndex[i] < 0 ? [] : [job.oIndex[i]],
    number: job.number[i],
    chain: job.chain[i],
    insertion: job.insertion[i],
    sec: job.sec[i]
  }))
  const grey = { r: 0.75, g: 0.75, b: 0.75 }
  const create = job.kind === 'tube' ? createTubeSkin : createCartoonSkin
  const atoms = atomsAt(job.xyz)
  const moved = job.moved ? atomsAt(job.moved) : null
  return job.shapes.map((shape) => {
    const skins = create(atoms, residues, () => /** @type {any} */ (grey), {
      ...shape,
      residueCount: job.residueCount
    })
    if (moved) updateRibbonSkins(skins, null, moved)
    return skins.map(({ geometry, ...tables }) => ({
      ...tables,
      position: geometry.getAttribute('position').array,
      normal: geometry.getAttribute('normal').array,
      color: geometry.getAttribute('color').array,
      indices: /** @type {BufferAttribute} */ (geometry.index).array
    }))
  })
}

/**
 * @param {ReturnType<typeof buildRibbons>} built
 * @returns {RibbonSkin[][]} one list of ribbons per requested shape
 */
export function unpackRibbons(built) {
  return built.map((skins) =>
    skins.map(({ position, normal, color, indices, ...tables }) => {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(position, 3))
      geometry.setAttribute('normal', new BufferAttribute(normal, 3))
      geometry.setAttribute('color', new BufferAttribute(color, 3))
      geometry.setIndex(new BufferAttribute(indices, 1))
      return /** @type {RibbonSkin} */ ({ ...tables, geometry })
    })
  )
}

/**
 * @param {import('./organicSurface.js').SurfaceAtom[]} seeds from `surfaceSeeds`
 * @param {{ quality?: number, surfaceInflate?: number, surfaceSubdivision?: number }} options
 */
export function packSurface(seeds, options) {
  const spheres = new Float64Array(seeds.length * 4)
  for (let i = 0; i < seeds.length; i++) {
    const seed = seeds[i]
    spheres[i * 4] = seed.x
    spheres[i * 4 + 1] = seed.y
    spheres[i * 4 + 2] = seed.z
    spheres[i * 4 + 3] = surfaceAtomRadius(seed)
  }
  return { kind: /** @type {const} */ ('surface'), spheres, options }
}

/** @param {ReturnType<typeof packSurface>} job */
function buildSurface(job) {
  const { spheres } = job
  const seeds = Array.from({ length: spheres.length / 4 }, (_, i) => ({
    x: spheres[i * 4],
    y: spheres[i * 4 + 1],
    z: spheres[i * 4 + 2],
    radius: spheres[i * 4 + 3]
  }))
  return buildSurfaceMesh(seeds, job.options)
}

/** @typedef {ReturnType<typeof packRibbons> | ReturnType<typeof packSurface> | { kind: 'skin', spheres: Float64Array, shrink: number }} GeometryJob */

/** @param {GeometryJob} job */
export function buildGeometry(job) {
  return job.kind === 'surface' ? buildSurface(job) : buildRibbons(job)
}

/**
 * Buffers a worker can hand over instead of copying.
 * @param {unknown} value
 * @param {Set<ArrayBuffer>} [found]
 * @returns {Set<ArrayBuffer>}
 */
export function collectBuffers(value, found = new Set()) {
  if (ArrayBuffer.isView(value)) found.add(/** @type {ArrayBuffer} */ (value.buffer))
  else if (Array.isArray(value)) {
    if (typeof value[0] === 'object') for (const item of value) collectBuffers(item, found)
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectBuffers(item, found)
  }
  return found
}
