/**
 * Default representation groups for a loaded structure: protein or peptide,
 * water, lipid, ions, and one group per remaining residue name.
 *
 * This gives the same groups as the backend's `/detect-molecules`, from atoms
 * already in memory. The backend reads the file again and assigns secondary
 * structure first, which takes seconds on a large system.
 */

import { PEPTIDE_CLASS_MARKERS } from '../peptideResidues.js'
import { atomColumns } from './atomColumns.js'
import { WHOLE_LIPID_RESNAMES, filterByIndexSet, trySubsetBySelection } from './dynamicSelection.js'
import { rawList } from './rawList.js'

/**
 * @typedef {{
 *   chain: string, resname: string, number: number, atom_indices: number[],
 *   ca_index: number | null, sec: string
 * }} LocalResidue
 */

/**
 * Residues of an atom list in file order, without secondary structure. Enough
 * to draw a cartoon as plain coil until the assignment arrives.
 * @param {any[]} atoms
 * @returns {LocalResidue[]}
 */
export function residuesFromAtoms(atoms) {
  const { codes, count } = atomColumns(atoms).residue
  const residues = /** @type {LocalResidue[]} */ (rawList({ length: count }))
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i]
    let residue = residues[codes[i]]
    if (!residue) {
      residue = {
        chain: String(atom.chain_id ?? ''),
        resname: String(atom.res_name ?? ''),
        number: Number(atom.res_id),
        atom_indices: [],
        ca_index: null,
        sec: ''
      }
      residues[codes[i]] = residue
    }
    residue.atom_indices.push(atom.index)
    if (residue.ca_index == null && String(atom.name).trim() === 'CA') residue.ca_index = atom.index
  }
  return residues
}

/**
 * @typedef {{
 *   selection: string, atoms: any[], bonds: any[], residues: any[] | null,
 *   needsSecondaryStructure: boolean
 * }} AutoGroup
 */

/**
 * @param {{ atoms?: any[], bonds?: any[], residues?: any[] | null }} entry
 * @returns {AutoGroup[]}
 */
export function autoGroupsForStructure(entry) {
  return [...autoGroupSteps(entry)]
}

/**
 * The same groups one at a time, so a caller can let the screen update between
 * them.
 * @param {{ atoms?: any[], bonds?: any[], residues?: any[] | null }} entry
 * @returns {Generator<AutoGroup, void, void>}
 */
export function* autoGroupSteps(entry) {
  const atoms = entry.atoms ?? []
  const bonds = entry.bonds ?? []
  const residues = entry.residues ?? []
  if (!atoms.length) return
  const columns = atomColumns(atoms)
  const claimed = new Uint8Array(columns.resName.values.length)

  /**
   * @param {string} query
   * @param {string} [selection]
   * @returns {Generator<AutoGroup, void, void>}
   */
  function* take(query, selection = query) {
    const subset = trySubsetBySelection(atoms, bonds, residues, query)
    if (!subset.ok || !subset.atoms.length) return
    // Every group here is a set of residue names, so claiming names is enough.
    const { codes, values } = atomColumns(subset.atoms).resName
    const names = new Set(codes.length ? values : [])
    columns.resName.values.forEach((name, v) => {
      if (names.has(name)) claimed[v] = 1
    })
    const polymer = selection === 'protein' || selection === 'peptide'
    const known = polymer && subset.residues.length > 0
    yield {
      selection,
      atoms: subset.atoms,
      bonds: subset.bonds,
      residues: !polymer
        ? null
        : known
          ? subset.residues
          : rawList(residuesFromAtoms(subset.atoms).filter((r) => r.ca_index != null)),
      needsSecondaryStructure: polymer && !known
    }
  }

  const isPeptide =
    !residues.length &&
    columns.resName.values.some((name) => PEPTIDE_CLASS_MARKERS.includes(name))
  yield* take('protein', isPeptide ? 'peptide' : 'protein')
  yield* take('water')
  // Trajectories load with residues and show split Amber lipids (PC, PA, OL) as
  // one group. A plain structure keeps one group per residue name.
  if (residues.length) yield* take('lipid')
  else {
    const present = columns.resName.values.filter((name) => WHOLE_LIPID_RESNAMES.has(name))
    if (present.length) yield* take(`resname ${present.join(' ')}`, 'lipid')
  }
  yield* take('ion')

  /** @type {Map<string, Set<number>>} */
  const leftover = new Map()
  const { codes, values } = columns.resName
  for (let i = 0; i < atoms.length; i++) {
    if (claimed[codes[i]] || !values[codes[i]]) continue
    const name = String(atoms[i].res_name).trim()
    if (!name) continue
    let indices = leftover.get(name)
    if (!indices) leftover.set(name, (indices = new Set()))
    indices.add(atoms[i].index)
  }
  for (const name of [...leftover.keys()].sort()) {
    const subset = filterByIndexSet(atoms, bonds, [], leftover.get(name) ?? new Set())
    yield {
      selection: `resname ${name}`,
      atoms: subset.atoms,
      bonds: subset.bonds,
      residues: null,
      needsSecondaryStructure: false
    }
  }
}
