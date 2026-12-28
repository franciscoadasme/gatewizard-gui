import assert from 'node:assert/strict'
import test from 'node:test'
import { atomColumns } from './atomColumns.js'
import { autoGroupsForStructure } from './autoGroups.js'
import { trySubsetBySelection } from './dynamicSelection.js'
import { RawList, rawList } from './rawList.js'

const atom = (index, res_name, res_id, name = 'CA', chain_id = 'A') => ({
  index,
  name,
  res_name,
  res_id,
  chain_id,
  element: name[0],
  x: index,
  y: 0,
  z: 0
})

const system = () =>
  rawList([
    atom(0, 'ALA', 1, 'N'),
    atom(1, 'ALA', 1),
    atom(2, 'GLY', 2),
    atom(3, 'LIG', 3, 'C1'),
    atom(4, 'WAT', 4, 'O'),
    atom(5, 'PA', 5, 'C1'),
    atom(6, 'PC', 6, 'P')
  ])

test('raw lists keep their class through filter, map, and slice', () => {
  const list = rawList([1, 2, 3])
  assert.ok(list.filter((n) => n > 1) instanceof RawList)
  assert.ok(list.map((n) => n) instanceof RawList)
  assert.ok(list.slice(1) instanceof RawList)
  assert.equal(rawList(list), list)
})

test('auto groups cover every atom once and ask for secondary structure', () => {
  const groups = autoGroupsForStructure({ atoms: system(), bonds: rawList([]), residues: null })
  assert.deepEqual(
    groups.map((g) => [g.selection, g.atoms.length]),
    [
      ['protein', 3],
      ['water', 1],
      ['resname LIG', 1],
      ['resname PA', 1],
      ['resname PC', 1]
    ]
  )
  const [protein] = groups
  assert.equal(protein.needsSecondaryStructure, true)
  assert.deepEqual([...protein.residues.map((r) => r.ca_index)], [1, 2])
})

test('a trajectory keeps its own residues and one lipid group', () => {
  const residues = rawList([
    { atom_indices: [0, 1], ca_index: 1, sec: 'H' },
    { atom_indices: [2], ca_index: 2, sec: 'H' }
  ])
  const groups = autoGroupsForStructure({ atoms: system(), bonds: rawList([]), residues })
  assert.equal(groups[0].needsSecondaryStructure, false)
  assert.equal(groups[0].residues[0].sec, 'H')
  assert.equal(groups.find((g) => g.selection === 'lipid')?.atoms.length, 2)
})

test('selections reuse columns and results until the atom list is replaced', () => {
  const atoms = system()
  assert.equal(atomColumns(atoms), atomColumns(atoms))
  const bonds = rawList([])
  const residues = rawList([])
  const first = trySubsetBySelection(atoms, bonds, residues, 'protein')
  assert.equal(trySubsetBySelection(atoms, bonds, residues, 'protein').atoms, first.atoms)
  const next = trySubsetBySelection(atoms.slice(0, 2), [], [], 'protein')
  assert.equal(next.atoms.length, 2)
})
