/**
 * Molecular skin surfaces, calculated by Geogram (BSD 3-Clause).
 * Geogram is loaded only when a Skin representation is first built.
 *
 * Each cell is six vec4 values: equation 1, equation 2 (w = cell type),
 * imposter 1, imposter 2, owning atoms, and the range of clipping planes.
 * Types: 0 atom sphere, 1 edge hyperboloid, 2 triangle hyperboloid,
 * 3 tetrahedron sphere.
 */
import createSkinModule from './geogram/skin.mjs'
import { vdwRadius } from './picking.js'
import { normalizeSkinShrink } from './skinSettings.js'

export { DEFAULT_SKIN_SHRINK, normalizeSkinShrink, normalizeSkinSource } from './skinSettings.js'

export const SKIN_STRIDE = 24

/**
 * @typedef {{
 *   atoms: any[], indices: Int32Array, radii: Float32Array
 * }} SkinSeeds
 */

/** @type {WeakMap<object, Map<string, { residues: any, seeds: SkinSeeds }>>} */
const seedCache = new WeakMap()

/** @param {any} atom */
export function isHydrogenAtom(atom) {
  const el = String(atom?.element || '')
    .trim()
    .toUpperCase()
  return el === 'H' || el === 'D' || el === 'T'
}

/**
 * Heavy atoms, or one atom per residue for a lighter backbone skin.
 * @param {any[]} atoms
 * @param {any[] | null | undefined} residues
 * @param {'atoms' | 'backbone'} source
 * @returns {SkinSeeds}
 */
export function skinSeeds(atoms, residues, source) {
  if (!atoms?.length) return { atoms: [], indices: new Int32Array(), radii: new Float32Array() }
  let bySource = seedCache.get(atoms)
  const known = bySource?.get(source)
  if (known && (source !== 'backbone' || known.residues === residues)) return known.seeds

  /** @type {any[]} */
  let chosen = []
  let backbone = false
  if (source === 'backbone') {
    /** @type {Map<number, any>} */
    const byIndex = new Map()
    for (const atom of atoms) {
      if (typeof atom.index === 'number') byIndex.set(atom.index, atom)
    }
    for (const residue of residues ?? []) {
      let atom = typeof residue.ca_index === 'number' ? byIndex.get(residue.ca_index) : null
      if (!atom) {
        let rank = 99
        for (const index of residue.atom_indices ?? []) {
          const candidate = byIndex.get(index)
          if (!candidate) continue
          const name = String(candidate.name ?? '').trim()
          const r = name === 'CA' ? 0 : name === 'P' ? 1 : name === "C4'" || name === 'C4*' ? 2 : 99
          if (r < rank) {
            rank = r
            atom = candidate
          }
        }
      }
      if (atom) chosen.push(atom)
    }
    if (!chosen.length) {
      // Nucleic acids and selections without residue data.
      for (const atom of atoms) {
        const name = String(atom.name ?? '').trim()
        if (name === 'CA' || name === 'P') chosen.push(atom)
      }
    }
    backbone = chosen.length > 0
  }
  if (!backbone) {
    for (const atom of atoms) if (!isHydrogenAtom(atom)) chosen.push(atom)
  }

  const indices = new Int32Array(chosen.length)
  const radii = new Float32Array(chosen.length)
  /** @type {Map<string, number>} */
  const radiusOf = new Map()
  for (let i = 0; i < chosen.length; i++) {
    const atom = chosen[i]
    indices[i] = typeof atom.index === 'number' ? atom.index : -1
    if (backbone) {
      radii[i] = 2.3
    } else {
      const el = String(atom.element || 'C')
      let r = radiusOf.get(el)
      if (r === undefined) {
        r = vdwRadius(el)
        radiusOf.set(el, r)
      }
      radii[i] = r
    }
  }
  const seeds = { atoms: chosen, indices, radii }
  if (!bySource) {
    bySource = new Map()
    seedCache.set(atoms, bySource)
  }
  bySource.set(source, { residues, seeds })
  return seeds
}

/**
 * @param {SkinSeeds} seeds
 * @param {Float32Array | null} xyz
 * @param {Float64Array} [out]
 */
export function skinSpheres(seeds, xyz, out = new Float64Array(seeds.atoms.length * 4)) {
  const { atoms, indices, radii } = seeds
  for (let i = 0; i < atoms.length; i++) {
    const o = indices[i] * 3
    if (xyz && indices[i] >= 0 && o + 2 < xyz.length) {
      out[i * 4] = xyz[o]
      out[i * 4 + 1] = xyz[o + 1]
      out[i * 4 + 2] = xyz[o + 2]
    } else {
      const atom = atoms[i]
      out[i * 4] = atom.x
      out[i * 4 + 1] = atom.y
      out[i * 4 + 2] = atom.z
    }
    out[i * 4 + 3] = radii[i]
  }
  return out
}

/**
 * @param {SkinSeeds} seeds
 * @param {Float32Array | null} xyz
 * @param {number} shrink
 */
export function packSkin(seeds, xyz, shrink) {
  return {
    kind: /** @type {const} */ ('skin'),
    spheres: skinSpheres(seeds, xyz),
    shrink: normalizeSkinShrink(shrink)
  }
}

/** @type {Promise<any> | null} */
let modulePromise = null

async function loadModule() {
  const url = new URL('./geogram/skin.wasm', import.meta.url)
  /** @type {Uint8Array} */
  let wasmBinary
  if (import.meta.env) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load the skin calculation (${response.status})`)
    wasmBinary = new Uint8Array(await response.arrayBuffer())
  } else {
    // Unit tests run directly in Node.
    const fs = globalThis.process.getBuiltinModule('node:fs')
    wasmBinary = fs.readFileSync(url)
  }
  return createSkinModule({
    wasmBinary,
    print: () => {},
    printErr: (/** @type {string} */ text) => console.warn('[skin]', text)
  })
}

/** @returns {Promise<any>} */
function getModule() {
  if (!modulePromise) {
    modulePromise = loadModule().catch((error) => {
      modulePromise = null
      throw error
    })
  }
  return modulePromise
}

/** WebAssembly memory never shrinks; start over after a very large build. */
const RESET_MEMORY = 384 * 1024 * 1024

/**
 * @param {{ spheres: Float64Array, shrink: number }} job
 * @returns {Promise<{ cells: Float32Array, planes: Float32Array, shrink: number }>}
 */
export async function buildSkin(job) {
  const { spheres } = job
  const shrink = normalizeSkinShrink(job.shrink)
  const n = spheres.length / 4
  if (!n) return { cells: new Float32Array(), planes: new Float32Array(), shrink }

  // Atoms at the same position: keep the largest one.
  /** @type {Float64Array} */
  let input = spheres
  /** @type {Int32Array | null} */
  let mapping = null
  {
    // A numeric hash avoids creating a string key for every atom.
    const size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2)))
    const table = new Int32Array(size).fill(-1)
    const kept = new Int32Array(n)
    let count = 0
    let changed = false
    for (let i = 0; i < n; i++) {
      const x = spheres[i * 4]
      const y = spheres[i * 4 + 1]
      const z = spheres[i * 4 + 2]
      const r = spheres[i * 4 + 3]
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !(r > 0)) {
        changed = true
        continue
      }
      let h =
        (Math.imul(Math.round(x * 1000), 73856093) ^
          Math.imul(Math.round(y * 1000), 19349663) ^
          Math.imul(Math.round(z * 1000), 83492791)) >>>
        0
      h &= size - 1
      let duplicate = -1
      while (table[h] >= 0) {
        const j = kept[table[h]]
        if (
          Math.abs(spheres[j * 4] - x) < 1e-4 &&
          Math.abs(spheres[j * 4 + 1] - y) < 1e-4 &&
          Math.abs(spheres[j * 4 + 2] - z) < 1e-4
        ) {
          duplicate = table[h]
          break
        }
        h = (h + 1) & (size - 1)
      }
      if (duplicate >= 0) {
        changed = true
        const j = kept[duplicate]
        if (r > spheres[j * 4 + 3]) kept[duplicate] = i
        continue
      }
      table[h] = count
      kept[count++] = i
    }
    if (changed) {
      input = new Float64Array(count * 4)
      mapping = kept.subarray(0, count)
      for (let i = 0; i < count; i++) {
        const j = kept[i]
        input[i * 4] = spheres[j * 4]
        input[i * 4 + 1] = spheres[j * 4 + 1]
        input[i * 4 + 2] = spheres[j * 4 + 2]
        input[i * 4 + 3] = spheres[j * 4 + 3]
      }
    }
  }
  const count = input.length / 4
  if (!count) return { cells: new Float32Array(), planes: new Float32Array(), shrink }

  const m = await getModule()
  let pointer = 0
  try {
    pointer = m._malloc(input.byteLength)
    if (!pointer) throw new Error('Not enough memory to build the skin')
    m.HEAPF64.set(input, pointer / 8)
    const cells = m._skin_build(pointer, count, shrink)
    const cellStart = m._skin_cells() / 4
    const planeStart = m._skin_planes() / 4
    const outCells = m.HEAPF32.slice(cellStart, cellStart + cells * SKIN_STRIDE)
    const outPlanes = m.HEAPF32.slice(planeStart, planeStart + m._skin_plane_count() * 4)
    if (mapping) {
      for (let c = 0; c < cells; c++) {
        for (let k = 16; k < 20; k++) {
          const owner = outCells[c * SKIN_STRIDE + k]
          if (owner >= 0) outCells[c * SKIN_STRIDE + k] = mapping[owner]
        }
      }
    }
    m._skin_release()
    if (m.HEAPU8.length > RESET_MEMORY) modulePromise = null
    return { cells: outCells, planes: outPlanes, shrink }
  } catch (error) {
    // A trapped WebAssembly instance cannot be trusted with another build.
    modulePromise = null
    pointer = 0
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    if (pointer) m._free(pointer)
  }
}
