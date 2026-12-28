/**
 * Typed columns for one atom list.
 *
 * Text fields (residue name, atom name, element, chain) hold few distinct
 * values, so each column stores a small code per atom plus the list of values.
 * A test such as "is this residue water?" then runs once per distinct value
 * instead of once per atom.
 *
 * Columns are built on first use and kept with the atom list. Coordinates are
 * not included: they change during playback and editing.
 */

/** @typedef {{ codes: Uint32Array, values: string[] }} TextColumn */

/**
 * @typedef {{
 *   index?: number, x: number, y: number, z: number, name?: string, element?: string,
 *   res_name?: string, res_id?: number, chain_id?: string
 * }} ColumnAtom
 */

/**
 * @param {ColumnAtom[]} atoms
 * @param {(atom: ColumnAtom) => unknown} read
 * @param {(raw: unknown) => string} normalize
 * @returns {TextColumn}
 */
function buildTextColumn(atoms, read, normalize) {
  const n = atoms.length
  const codes = new Uint32Array(n)
  /** @type {string[]} */
  const values = []
  /** @type {Map<unknown, number>} */
  const byRaw = new Map()
  /** @type {Map<string, number>} */
  const byValue = new Map()
  for (let i = 0; i < n; i++) {
    const raw = read(atoms[i])
    let code = byRaw.get(raw)
    if (code === undefined) {
      const value = normalize(raw)
      code = byValue.get(value)
      if (code === undefined) {
        code = values.length
        values.push(value)
        byValue.set(value, code)
      }
      byRaw.set(raw, code)
    }
    codes[i] = code
  }
  return { codes, values }
}

/** @param {unknown} raw */
const upper = (raw) => String(raw || '').toUpperCase()

export class AtomColumns {
  /** @type {TextColumn | null} */
  #resName = null
  /** @type {TextColumn | null} */
  #name = null
  /** @type {TextColumn | null} */
  #element = null
  /** @type {TextColumn | null} */
  #chain = null
  /** @type {Int32Array | null} */
  #index = null
  /** @type {Float64Array | null} */
  #resId = null
  /** @type {{ codes: Uint32Array, count: number } | null} */
  #residue = null

  /** @param {ColumnAtom[]} atoms */
  constructor(atoms) {
    this.atoms = atoms
    this.length = atoms.length
  }

  /** Upper-case residue names. */
  get resName() {
    return (this.#resName ??= buildTextColumn(this.atoms, (a) => a.res_name, upper))
  }

  /** Upper-case atom names. */
  get name() {
    return (this.#name ??= buildTextColumn(this.atoms, (a) => a.name, upper))
  }

  /** Upper-case element symbols. */
  get element() {
    return (this.#element ??= buildTextColumn(this.atoms, (a) => a.element, upper))
  }

  get chain() {
    return (this.#chain ??= buildTextColumn(
      this.atoms,
      (a) => a.chain_id,
      (raw) => String(raw ?? '')
    ))
  }

  /** `atom.index`, or -1 where it is missing. */
  get index() {
    if (this.#index) return this.#index
    const out = new Int32Array(this.length)
    for (let i = 0; i < this.length; i++) {
      const idx = this.atoms[i].index
      out[i] = typeof idx === 'number' ? idx : -1
    }
    return (this.#index = out)
  }

  /** Residue numbers, or NaN where they are missing. */
  get resId() {
    if (this.#resId) return this.#resId
    const out = new Float64Array(this.length)
    for (let i = 0; i < this.length; i++) out[i] = Number(this.atoms[i].res_id)
    return (this.#resId = out)
  }

  /** One code per residue: same chain, number, and name. */
  get residue() {
    if (this.#residue) return this.#residue
    const { codes: chains } = this.chain
    const { codes: names } = this.resName
    const ids = this.resId
    const codes = new Uint32Array(this.length)
    /** @type {Map<string, number>} */
    const seen = new Map()
    let code = 0
    for (let i = 0; i < this.length; i++) {
      const sameAsPrevious =
        i > 0 &&
        ids[i] === ids[i - 1] &&
        names[i] === names[i - 1] &&
        chains[i] === chains[i - 1]
      if (!sameAsPrevious) {
        const key = `${chains[i]}|${ids[i]}|${names[i]}`
        const known = seen.get(key)
        code = known ?? seen.size
        if (known === undefined) seen.set(key, code)
      }
      codes[i] = code
    }
    return (this.#residue = { codes, count: seen.size })
  }
}

/** @type {WeakMap<object, AtomColumns>} */
const columnsByAtoms = new WeakMap()

/**
 * Columns for an atom list, shared by every caller that holds the same list.
 * @param {ColumnAtom[]} atoms
 * @returns {AtomColumns}
 */
export function atomColumns(atoms) {
  const cached = columnsByAtoms.get(atoms)
  if (cached && cached.length === atoms.length) return cached
  const columns = new AtomColumns(atoms)
  columnsByAtoms.set(atoms, columns)
  return columns
}

/**
 * Evaluate a text test once per distinct value.
 * @param {TextColumn} column
 * @param {(value: string) => boolean} test
 * @returns {(i: number) => boolean}
 */
export function matchColumn(column, test) {
  const { codes, values } = column
  const hit = new Uint8Array(values.length)
  for (let v = 0; v < values.length; v++) hit[v] = test(values[v]) ? 1 : 0
  return (i) => hit[codes[i]] === 1
}
