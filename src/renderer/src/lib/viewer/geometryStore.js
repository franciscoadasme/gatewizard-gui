/**
 * Keeps the geometry of representations that are hidden or were just changed,
 * so showing them again needs no rebuild.
 *
 * An entry belongs to one representation at a time: `take` removes it. The
 * oldest entries go first once the total passes the memory limit.
 */

const DEFAULT_LIMIT = 256 * 1024 * 1024

/**
 * @template T
 * @typedef {{ atoms: WeakRef<object>, residues: WeakRef<object>, key: string, value: T, bytes: number, dispose: () => void }} StoredGeometry
 */

/**
 * @template T
 * @param {{ limit?: number }} [options]
 */
export function createGeometryStore({ limit = DEFAULT_LIMIT } = {}) {
  /** @type {StoredGeometry<T>[]} oldest first */
  let entries = []

  /** Drop entries whose structure is gone, then the oldest above the limit. */
  function trim() {
    const live = entries.filter((e) => e.atoms.deref() && e.residues.deref())
    for (const entry of entries) if (!live.includes(entry)) entry.dispose()
    let total = live.reduce((sum, e) => sum + e.bytes, 0)
    while (total > limit) {
      const oldest = /** @type {StoredGeometry<T>} */ (live.shift())
      total -= oldest.bytes
      oldest.dispose()
    }
    entries = live
  }

  return {
    /**
     * @param {object} atoms
     * @param {object} residues
     * @param {string} key everything else the shape depends on
     * @param {T} value
     * @param {{ bytes: number, dispose: () => void }} details
     */
    put(atoms, residues, key, value, { bytes, dispose }) {
      entries.push({
        atoms: new WeakRef(atoms),
        residues: new WeakRef(residues),
        key,
        value,
        bytes,
        dispose
      })
      trim()
    },

    /**
     * @param {object} atoms
     * @param {object} residues
     * @param {string} key
     * @returns {T | null}
     */
    take(atoms, residues, key) {
      const i = entries.findIndex(
        (e) => e.key === key && e.atoms.deref() === atoms && e.residues.deref() === residues
      )
      return i < 0 ? null : entries.splice(i, 1)[0].value
    },

    clear() {
      for (const entry of entries) entry.dispose()
      entries = []
    },

    get size() {
      return entries.length
    }
  }
}

/**
 * @param {import('three').BufferGeometry} geometry
 * @returns {number}
 */
export function geometryBytes(geometry) {
  let bytes = geometry.index?.array.byteLength ?? 0
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength
  return bytes
}

/** Shared by cartoons, tubes, and surfaces. */
export const geometryStore = createGeometryStore()
