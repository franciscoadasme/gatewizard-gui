/**
 * Client-side MDAnalysis subset used to re-evaluate Visualize selections each
 * trajectory frame (clip planes, byres, topology keywords).
 *
 * Supported: and/or/not, parentheses, byres / same residue as, prop [abs] x|y|z,
 * resname, resid, index, name, element, segid/chainID, and named keywords
 * (protein, lipid, water, ion, backbone, all, none, …).
 */

import { atomColumns, matchColumn } from './atomColumns.js'
import { rawList } from './rawList.js'
import { PEPTIDE_EXTRA_RESNAMES } from '../peptideResidues.js'

const BACKBONE_NAMES = new Set([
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

function isBackboneName(name) {
  return BACKBONE_NAMES.has(String(name ?? '').trim().toUpperCase())
}

const PROTEIN_RESNAMES = new Set(
  [
    'ALA',
    'ARG',
    'ASN',
    'ASP',
    'CYS',
    'GLN',
    'GLU',
    'GLY',
    'HIS',
    'ILE',
    'LEU',
    'LYS',
    'MET',
    'PHE',
    'PRO',
    'SER',
    'THR',
    'TRP',
    'TYR',
    'VAL',
    'HID',
    'HIE',
    'HIP',
    'HSD',
    'HSE',
    'HSP',
    'CYX',
    'CYM',
    'ASH',
    'GLH',
    'LYN',
    // Remaining names behind MDAnalysis's `protein` keyword and the backend's peptide list.
    ...(
      'ALAD ARGN ARN ASF ASN1 ASPH CALA CARG CASF CASN CASP CCYS CCYX CGLN CGLU CGLY CHID CHIE ' +
      'CHIP CILE CLEU CLYS CME CMET CPHE CPRO CSER CTHR CTRP CTYR CVAL CYS1 CYS2 CYSH DAB GLUH ' +
      'HIS1 HIS2 HISA HISB HISD HISE HISH HYP LYSH MED MSE NALA NARG NASN NASP NCYS NCYX NGLN ' +
      'NGLU NGLY NHID NHIE NHIP NILE NLEU NLYS NMET NPHE NPRO NSER NTHR NTRP NTYR NVAL ORN PGLU ' +
      'PYL QLN SEC SEP T2P TYM COO'
    ).split(' '),
    ...PEPTIDE_EXTRA_RESNAMES
  ].map((n) => n.toUpperCase())
)

const WATER_RESNAMES = new Set([
  'H2O',
  'HHO',
  'OH2',
  'OHH',
  'TIP2',
  'HOH',
  'WAT',
  'SOL',
  'TIP',
  'TIP3',
  'TIP4',
  'TIP5',
  'T3P',
  'T4P',
  'T5P',
  'OPC',
  'SPC',
  'SPCE'
])

/** Amber and PDB names for a single ion, including K+ and Cl-. */
export function isIonResname(name) {
  const token = String(name || '').toUpperCase().trim()
  if (!token) return false
  if (ION_RESNAMES.has(token)) return true
  const stem = token.replace(/[+-]+$/g, '').replace(/\d+$/g, '')
  return stem !== token && ION_RESNAMES.has(stem)
}

const ION_RESNAMES = new Set([
  'NA',
  'NA+',
  'SOD',
  'K',
  'K+',
  'POT',
  'CL',
  'CL-',
  'CLA',
  'MG',
  'MG2',
  'CA',
  'CA2',
  'ZN',
  'LI',
  'RB',
  'CS',
  'F',
  'BR',
  'I',
  'BA',
  'BAR',
  'CAL',
  'CD',
  'CES',
  'CU',
  'CU1',
  'FE',
  'HG',
  'LIT',
  'MN',
  'NH4',
  'NI',
  'RUB',
  'SR'
])

/** Whole-lipid residue names, as in the backend's `LIPID_NAMES`. */
export const WHOLE_LIPID_RESNAMES = new Set(
  (
    'DPPC DMPC DLPC DOPC POPC DSPC PLPC PLPE PLPA DOPE POPE PIPE DLPE DPPE DOPS POPS POPG DOPG ' +
    'POPA DOPA POPI PIPC PSPC PGPC PGPE LPC LPE LPG CDL2 CARD CLP1 CHL1 CHOL CLOL ERG SAPI SM ' +
    'BSM SPM CHLM'
  ).split(' ')
)

const LIPID_RESNAMES = new Set([
  ...WHOLE_LIPID_RESNAMES,
  'POPC',
  'POPE',
  'POPS',
  'POPG',
  'DOPC',
  'DOPE',
  'DPPC',
  'DMPC',
  'DSPC',
  'CHL',
  'CHOL',
  'CHL1',
  'SM',
  'PA',
  'PC',
  'OL',
  'PE',
  'PS',
  'PG',
  'PI'
])

const NUCLEIC_RESNAMES = new Set([
  'A',
  'C',
  'G',
  'U',
  'DA',
  'DC',
  'DG',
  'DT',
  'ADE',
  'CYT',
  'GUA',
  'THY',
  'URA'
])

/**
 * Molecular group of a residue name, for style presets.
 * @param {unknown} name
 * @returns {'protein' | 'nucleic' | 'water' | 'lipid' | 'ion' | 'ligand'}
 */
export function residueStyleGroup(name) {
  const rn = String(name || '').toUpperCase().trim()
  if (PROTEIN_RESNAMES.has(rn)) return 'protein'
  if (NUCLEIC_RESNAMES.has(rn)) return 'nucleic'
  if (WATER_RESNAMES.has(rn)) return 'water'
  if (isIonResname(rn)) return 'ion'
  if (LIPID_RESNAMES.has(rn)) return 'lipid'
  return 'ligand'
}

/**
 * @param {unknown} sel
 */
export function selectionUsesCoordinates(sel) {
  const s = String(sel || '')
  return (
    /\bprop\s+(abs\s+)?[xyz]\b/i.test(s) ||
    /\bprop\s+[xyz]\s*[<>!=]/i.test(s) ||
    /\b(around|point|sphzone|cylayer|cyzone)\b/i.test(s)
  )
}

/**
 * @param {unknown} sel
 */
export function selectionUsesByres(sel) {
  return /\bbyres\b/i.test(String(sel || '')) || /\bsame\s+residue\s+as\b/i.test(String(sel || ''))
}

/**
 * True when Each-frame evaluation can change membership as coords move.
 * @param {unknown} sel
 */
export function selectionNeedsEachFrame(sel) {
  return selectionUsesCoordinates(sel)
}

/**
 * @param {{ res_name?: string, res_id?: number, chain_id?: string, resid?: number }} atom
 */
export function residueKey(atom) {
  const chain = String(atom?.chain_id ?? '')
  const resid = atom?.res_id ?? atom?.resid ?? ''
  const resn = String(atom?.res_name ?? '').toUpperCase()
  return `${chain}|${resid}|${resn}`
}

/**
 * @param {string} raw
 * @returns {string[]}
 */
function tokenize(raw) {
  const s = String(raw || '').replace(/\bsame\s+residue\s+as\b/gi, 'byres')
  const out = []
  const re =
    /\s+|([()])|([<>]=|==|!=|<|>)|(:)|(-?\d+\.?\d*(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_']*[+-]?)/g
  let m
  while ((m = re.exec(s))) {
    if (m[0].trim() === '') continue
    out.push(m[0])
  }
  return out
}

/**
 * @param {string} sel
 * @returns {object | null}
 */
export function parseDynamicSelection(sel) {
  const tokens = tokenize(sel)
  if (!tokens.length) return { type: 'all' }
  let i = 0

  const peek = () => tokens[i] ?? ''
  const take = () => tokens[i++] ?? ''
  const atEnd = () => i >= tokens.length

  function parseOr() {
    let left = parseAnd()
    while (!atEnd() && peek().toLowerCase() === 'or') {
      take()
      left = { type: 'or', left, right: parseAnd() }
    }
    return left
  }

  function parseAnd() {
    let left = parseNot()
    while (!atEnd() && peek().toLowerCase() === 'and') {
      take()
      left = { type: 'and', left, right: parseNot() }
    }
    return left
  }

  function parseNot() {
    if (peek().toLowerCase() === 'not') {
      take()
      return { type: 'not', inner: parseNot() }
    }
    return parsePrimary()
  }

  function parsePrimary() {
    const t = peek()
    if (t === '(') {
      take()
      const inner = parseOr()
      if (peek() !== ')') throw new Error('Missing )')
      take()
      return inner
    }
    if (t.toLowerCase() === 'byres') {
      take()
      return { type: 'byres', inner: parsePrimary() }
    }
    return parsePredicate()
  }

  function takeNames() {
    /** @type {string[]} */
    const names = []
    while (!atEnd() && isNameToken(peek())) {
      const n = take()
      if (isKeyword(n)) {
        i -= 1
        break
      }
      names.push(n)
    }
    return names
  }

  function parseResidList(label = 'resid') {
    /** @type {Array<[number, number]>} */
    const ranges = []
    while (!atEnd() && (isNumberToken(peek()) || peek() === ':')) {
      if (!isNumberToken(peek())) break
      const lo = Number(take())
      let hi = lo
      if (peek().toLowerCase() === 'to' || peek() === ':') {
        take()
        if (!isNumberToken(peek())) throw new Error(`Expected ${label} number`)
        hi = Number(take())
      }
      ranges.push([Math.min(lo, hi), Math.max(lo, hi)])
    }
    if (!ranges.length) throw new Error(`${label} needs numbers`)
    return ranges
  }

  function parsePredicate() {
    const t = take()
    const key = t.toLowerCase()
    if (key === 'prop') {
      let abs = false
      if (peek().toLowerCase() === 'abs') {
        take()
        abs = true
      }
      const axisTok = take().toLowerCase()
      if (axisTok !== 'x' && axisTok !== 'y' && axisTok !== 'z') {
        throw new Error('prop needs x, y, or z')
      }
      const op = take()
      if (!['<', '>', '<=', '>=', '==', '!='].includes(op)) {
        throw new Error('prop needs a comparison')
      }
      if (!isNumberToken(peek())) throw new Error('prop needs a number')
      return { type: 'prop', axis: axisTok, op, value: Number(take()), abs }
    }
    if (key === 'resname') {
      const ids = takeNames()
      if (!ids.length) throw new Error('resname needs a name')
      return { type: 'resname', ids }
    }
    if (key === 'name') {
      const ids = takeNames()
      if (!ids.length) throw new Error('name needs a name')
      return { type: 'name', ids }
    }
    if (key === 'element') {
      const ids = takeNames()
      if (!ids.length) throw new Error('element needs a name')
      return { type: 'element', ids }
    }
    if (key === 'segid' || key === 'chainid') {
      const ids = takeNames()
      if (!ids.length) throw new Error('chain needs a name')
      return { type: 'chain', ids }
    }
    if (key === 'resid') {
      return { type: 'resid', ranges: parseResidList('resid') }
    }
    if (key === 'index') {
      return { type: 'index', ranges: parseResidList('index') }
    }
    if (
      key === 'protein' ||
      key === 'peptide' ||
      key === 'backbone' ||
      key === 'sidechain' ||
      key === 'nucleic' ||
      key === 'water' ||
      key === 'lipid' ||
      key === 'ion' ||
      key === 'ligand' ||
      key === 'all' ||
      key === 'none'
    ) {
      return { type: 'keyword', name: key }
    }
    throw new Error(`Unsupported selection token: ${t}`)
  }

  const ast = parseOr()
  if (!atEnd()) throw new Error(`Unexpected token: ${peek()}`)
  return ast
}

function isNumberToken(t) {
  return /^-?\d/.test(t)
}

function isNameToken(t) {
  return /^[A-Za-z_]/.test(t)
}

function isKeyword(t) {
  return /^(and|or|not|byres|prop|abs|same|residue|as)$/i.test(t)
}

/** @param {string[]} ids */
function upperSet(ids) {
  return new Set(ids.map((n) => String(n).toUpperCase()))
}

/**
 * @param {ArrayLike<number>} values
 * @param {Array<[number, number]>} ranges
 * @returns {(i: number) => boolean}
 */
function inRanges(values, ranges) {
  return (i) => {
    const v = values[i]
    for (const [lo, hi] of ranges) if (v >= lo && v <= hi) return true
    return false
  }
}

/**
 * @param {object} ast
 * @param {import('./atomColumns.js').AtomColumns} columns
 * @param {Float32Array | null | undefined} xyz
 * @returns {(i: number) => boolean}
 */
function compile(ast, columns, xyz) {
  switch (ast.type) {
    case 'and': {
      const a = compile(ast.left, columns, xyz)
      const b = compile(ast.right, columns, xyz)
      return (i) => a(i) && b(i)
    }
    case 'or': {
      const a = compile(ast.left, columns, xyz)
      const b = compile(ast.right, columns, xyz)
      return (i) => a(i) || b(i)
    }
    case 'not': {
      const inner = compile(ast.inner, columns, xyz)
      return (i) => !inner(i)
    }
    case 'byres': {
      const inner = compile(ast.inner, columns, xyz)
      const { codes, count } = columns.residue
      const hit = new Uint8Array(count)
      for (let i = 0; i < codes.length; i++) if (inner(i)) hit[codes[i]] = 1
      return (i) => hit[codes[i]] === 1
    }
    case 'prop': {
      const axis = ast.axis
      const offset = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
      const { atoms, index } = columns
      return (i) => {
        const o = index[i] * 3
        let v = xyz && o >= 0 && o + 2 < xyz.length ? xyz[o + offset] : atoms[i][axis]
        if (ast.abs) v = Math.abs(v)
        return compare(v, ast.op, ast.value)
      }
    }
    case 'resname': {
      const ids = upperSet(ast.ids)
      return matchColumn(columns.resName, (v) => ids.has(v))
    }
    case 'name': {
      const ids = upperSet(ast.ids)
      return matchColumn(columns.name, (v) => ids.has(v))
    }
    case 'element': {
      const ids = upperSet(ast.ids)
      return matchColumn(columns.element, (v) => ids.has(v))
    }
    case 'chain': {
      const ids = new Set(ast.ids.map((n) => String(n)))
      return matchColumn(columns.chain, (v) => ids.has(v))
    }
    case 'resid':
      return inRanges(columns.resId, ast.ranges)
    case 'index':
      return inRanges(columns.index, ast.ranges)
    case 'keyword':
      return compileKeyword(ast.name, columns)
    case 'all':
      return () => true
    default: {
      const _x = /** @type {never} */ (ast)
      void _x
      return () => false
    }
  }
}

/**
 * @param {string} name
 * @param {import('./atomColumns.js').AtomColumns} columns
 * @returns {(i: number) => boolean}
 */
function compileKeyword(name, columns) {
  const isProtein = (rn) => PROTEIN_RESNAMES.has(rn)
  switch (name) {
    case 'all':
      return () => true
    case 'none':
      return () => false
    case 'protein':
    case 'peptide':
      return matchColumn(columns.resName, isProtein)
    case 'nucleic':
      return matchColumn(columns.resName, (rn) => NUCLEIC_RESNAMES.has(rn))
    case 'water':
      return matchColumn(columns.resName, (rn) => WATER_RESNAMES.has(rn))
    case 'ion':
      return matchColumn(columns.resName, isIonResname)
    case 'lipid':
      return matchColumn(columns.resName, (rn) => LIPID_RESNAMES.has(rn))
    case 'backbone': {
      const protein = matchColumn(columns.resName, isProtein)
      const backbone = matchColumn(columns.name, isBackboneName)
      return (i) => protein(i) && backbone(i)
    }
    case 'sidechain': {
      const protein = matchColumn(columns.resName, isProtein)
      const backbone = matchColumn(columns.name, isBackboneName)
      return (i) => protein(i) && !backbone(i)
    }
    case 'ligand':
      return matchColumn(
        columns.resName,
        (rn) =>
          !PROTEIN_RESNAMES.has(rn) &&
          !WATER_RESNAMES.has(rn) &&
          !isIonResname(rn) &&
          !LIPID_RESNAMES.has(rn) &&
          !NUCLEIC_RESNAMES.has(rn)
      )
    default:
      return () => false
  }
}

function compare(value, op, rhs) {
  switch (op) {
    case '<':
      return value < rhs
    case '>':
      return value > rhs
    case '<=':
      return value <= rhs
    case '>=':
      return value >= rhs
    case '==':
      return Math.abs(value - rhs) < 1e-4
    case '!=':
      return Math.abs(value - rhs) >= 1e-4
    default:
      return false
  }
}

/**
 * Atom indices matching ``selection`` on current xyz, or null if unsupported.
 * @param {Array<{ index?: number, x: number, y: number, z: number, name?: string, element?: string, res_name?: string, res_id?: number, chain_id?: string }>} atoms
 * @param {string} selection
 * @param {Float32Array | null | undefined} xyz
 * @returns {Set<number> | null}
 */
export function evaluateSelectionIndices(atoms, selection, xyz = null) {
  if (!atoms?.length) return new Set()
  const result = trySubsetBySelection(atoms, [], [], selection, xyz)
  if (!result.ok) return null
  /** @type {Set<number>} */
  const indices = new Set()
  for (const atom of result.atoms) {
    if (typeof atom.index === 'number') indices.add(atom.index)
  }
  return indices
}

/**
 * Recent results per atom list. Every representation asks for its selection
 * several times (panel, canvas, saved views), always with the same lists.
 * @type {WeakMap<object, Array<{ query: string, bonds: unknown, residues: unknown, subset: { atoms: object[], bonds: unknown[], residues: object[] } }>>}
 */
const recentSubsets = new WeakMap()
const MAX_RECENT_SUBSETS = 24

/**
 * Filter an already-loaded structure by an MDAnalysis-like string.
 * Use this instead of ``/get-structure`` when atoms are in memory (trajectories).
 *
 * ``fallback: true`` means the client parser cannot handle the string (around,
 * bonded, …) and the backend should run it. Incomplete typing is ``invalid``.
 *
 * @param {object[]} atoms
 * @param {unknown[]} [bonds]
 * @param {Array<{ atom_indices?: number[] }>} [residues]
 * @param {string} selection
 * @param {Float32Array | null | undefined} [xyz]
 * @returns {{
 *   ok: true,
 *   atoms: object[],
 *   bonds: unknown[],
 *   residues: object[]
 * } | {
 *   ok: false,
 *   fallback: boolean,
 *   invalid?: boolean
 * }}
 */
export function trySubsetBySelection(atoms, bonds, residues, selection, xyz = null) {
  const query = String(selection || '').trim() || 'all'
  if (!atoms?.length) return { ok: false, fallback: true }
  if (query.toLowerCase() === 'all') {
    return {
      ok: true,
      atoms,
      bonds: bonds || [],
      residues: residues || []
    }
  }
  try {
    // Coordinates move, so only selections that ignore them can be reused.
    const reusable = !selectionUsesCoordinates(query)
    const recent = reusable ? (recentSubsets.get(atoms) ?? []) : []
    const known = recent.find(
      (r) => r.query === query && r.bonds === bonds && r.residues === residues
    )
    if (known) return { ok: true, ...known.subset }

    const columns = atomColumns(atoms)
    const pred = compile(parseDynamicSelection(query), columns, xyz)
    const { index } = columns
    const mask = new Uint8Array(maskLength(index))
    for (let i = 0; i < atoms.length; i++) if (index[i] >= 0 && pred(i)) mask[index[i]] = 1
    const subset = filterByMask(atoms, bonds, residues, mask)
    if (reusable) {
      recent.push({ query, bonds, residues, subset })
      if (recent.length > MAX_RECENT_SUBSETS) recent.shift()
      recentSubsets.set(atoms, recent)
    }
    return { ok: true, ...subset }
  } catch (err) {
    const msg = String(err && err.message ? err.message : err)
    if (/Unsupported selection token/i.test(msg)) {
      return { ok: false, fallback: true }
    }
    return { ok: false, fallback: false, invalid: true }
  }
}

/**
 * True when a free-text selection is still being typed (unbalanced parens or
 * trailing keyword). Used to avoid /get-structure 422 storms mid-edit.
 * @param {string} selection
 */
export function selectionLooksIncomplete(selection) {
  const s = String(selection || '').trim()
  if (!s) return true
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '(') depth += 1
    else if (ch === ')') depth -= 1
    if (depth < 0) return true
  }
  if (depth !== 0) return true
  if (/\b(and|or|not|bonded|element|resname|name|resid|index|segid|chainid|around|byres|prop|same|as|to)\s*$/i.test(s)) {
    return true
  }
  return false
}

/**
 * @param {object[]} atoms
 * @param {unknown[]} [bonds]
 * @param {Array<{ atom_indices?: number[] }>} [residues]
 * @param {Set<number>} indexSet
 */
export function filterByIndexSet(atoms, bonds, residues, indexSet) {
  let max = -1
  for (const idx of indexSet) if (idx > max) max = idx
  const mask = new Uint8Array(max + 1)
  for (const idx of indexSet) if (idx >= 0) mask[idx] = 1
  return filterByMask(atoms, bonds, residues, mask)
}

/** @param {Int32Array} index */
function maskLength(index) {
  let max = -1
  for (let i = 0; i < index.length; i++) if (index[i] > max) max = index[i]
  return max + 1
}

/**
 * @param {object[] | null | undefined} atoms
 * @param {unknown[] | null | undefined} bonds
 * @param {Array<{ atom_indices?: number[] }> | null | undefined} residues
 * @param {Uint8Array} mask 1 for every kept `atom.index`
 */
export function filterByMask(atoms, bonds, residues, mask) {
  // Plain loops: `filter` on a list class is several times slower.
  const nextAtoms = []
  for (let i = 0; i < (atoms?.length ?? 0); i++) {
    const atom = /** @type {{ index: number }} */ (atoms[i])
    if (mask[atom.index] === 1) nextAtoms.push(atom)
  }
  const nextBonds = []
  for (let i = 0; i < (bonds?.length ?? 0); i++) {
    const bond = bonds[i]
    if (!Array.isArray(bond) || bond.length < 2) continue
    if (mask[Number(bond[0])] === 1 && mask[Number(bond[1])] === 1) nextBonds.push(bond)
  }
  const nextResidues = []
  for (let i = 0; i < (residues?.length ?? 0); i++) {
    const residue = residues[i]
    if (residue.atom_indices?.some((idx) => mask[idx] === 1)) nextResidues.push(residue)
  }
  return {
    atoms: rawList(nextAtoms),
    bonds: rawList(nextBonds),
    residues: rawList(nextResidues)
  }
}
