import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { rebuildColorScheme } from '../animation/colorBlend.js'
import assert from 'node:assert/strict'
import { enableSvelteModules } from './svelteTestLoader.mjs'
import { autoGroupsForStructure } from './autoGroups.js'

enableSvelteModules()
// Svelte rune modules need the loader above, which runs after static imports.
const presets = await import('./stylePresets.js')
const serialize = await import('../animation/serialize.js')
const settings = await import('../viewerSettings.svelte.js')

/** @param {boolean} withLigands */
function system(withLigands = true) {
  /** @type {any[]} */
  const atoms = []
  /** @param {string} res @param {number} id @param {string[]} elements */
  const add = (res, id, elements) => {
    elements.forEach((element, i) => {
      atoms.push({
        index: atoms.length,
        name: res === 'ALA' && i === 0 ? 'CA' : `${element}${i}`,
        element,
        res_name: res,
        res_id: id,
        chain_id: 'A',
        x: atoms.length * 1.5,
        y: 0,
        z: 0
      })
    })
  }
  add('ALA', 1, ['C', 'N', 'O'])
  add('ALA', 2, ['C', 'N', 'O'])
  add('HOH', 3, ['O', 'H', 'H'])
  add('POPC', 4, ['C', 'C', 'P'])
  add('NA', 5, ['NA'])
  add('DA', 6, ['P', 'C', 'N'])
  if (withLigands) {
    for (let i = 0; i < 12; i++) add('LIG', 10 + i, ['C', 'C', 'O'])
    add('ATP', 30, ['C', 'N', 'O', 'P'])
  }
  const views = autoGroupsForStructure({ atoms, bonds: [], residues: [] }).map((g, i) => ({
    id: String(i),
    structureId: 's',
    selection: g.selection,
    baseSelection: g.selection,
    representation: { type: g.selection === 'protein' ? 'cartoon' : 'vdw' },
    atoms: g.atoms,
    bonds: g.bonds,
    residues: g.residues,
    visible: g.selection !== 'water',
    opacity: 1,
    colorScheme: { name: 'cpk' },
    material: { preset: 'Default', metalness: 0.08, roughness: 0.48, emissiveIntensity: 0 }
  }))
  return views
}

/** @param {string} id */
const preset = (id) =>
  /** @type {import('./stylePresets.js').StylePreset} */ (
    presets.STYLE_PRESETS.find((p) => p.id === id)
  )

test('default style keeps the auto-generated representations', () => {
  const views = system()
  const before = views.map((v) => serialize.serializeView(v))
  presets.styleGeneratedViews(views, preset('default'))
  assert.deepEqual(
    views.map((v) => serialize.serializeView(v)),
    before
  )
  const scene = presets.sceneForPreset(preset('default'))
  assert.equal(scene.ambientIntensity, settings.DEFAULT_VIEWER_SETTINGS.ambientIntensity)
  assert.equal(scene.backgroundMode, 'theme')
})

test('glowing styles light only small ligands', () => {
  for (const id of ['glowing-ligands', 'glowing-skin']) {
    const views = system()
    const { ligands } = presets.styleGeneratedViews(views, preset(id))
    assert.equal(ligands, 2)
    for (const v of views) {
      const glowing = v.material.preset === 'Glowing'
      assert.equal(
        glowing,
        v.selection === 'resname LIG' || v.selection === 'resname ATP',
        v.selection
      )
    }
    const glowingViews = views.filter((v) => v.material.preset === 'Glowing')
    for (const v of glowingViews) {
      assert.equal(v.representation.type, id === 'glowing-ligands' ? 'vdw' : 'ball-stick')
    }
    const lights = presets.distributePresetLights(glowingViews)
    assert.equal(lights.length, 8)
    assert.equal(new Set(lights.map((l) => l.view)).size, 2)
    assert.equal(presets.sceneForPreset(preset(id)).customBackgroundHex, '#000000')
  }
  const none = system(false)
  assert.equal(presets.styleGeneratedViews(none, preset('glowing-ligands')).ligands, 0)
  assert.ok(none.every((v) => v.material.preset !== 'Glowing'))

  const styled = /** @type {any[]} */ (system())
  presets.styleGeneratedViews(styled, preset('glowing-ligands'))
  const protein = styled.find((v) => v.selection === 'protein')
  assert.equal(protein.representation.type, 'tube')
  const ligands = styled.filter((v) => presets.isSmallLigandView(v))
  assert.deepEqual(
    ligands.map((v) => v.colorScheme.color),
    ['#3fff3f', '#ff7ce7']
  )
  const ions = styled.find((v) => presets.styleGroupOf(v) === 'ion')
  assert.equal(ions.material.preset, 'Shiny')
  assert.equal(ions.colorScheme.color, '#b24cff')
})

test('built-in styles set representations and leave live settings alone', () => {
  const before = JSON.stringify(settings.viewerSettings)
  for (const p of presets.STYLE_PRESETS) {
    const views = system()
    presets.styleGeneratedViews(views, p)
    presets.sceneForPreset(p)
    const protein = /** @type {any} */ (views.find((v) => v.selection === 'protein'))
    const nucleic = /** @type {any} */ (views.find((v) => v.selection === 'resname DA'))
    if (p.id === 'skin' || p.id === 'glowing-skin') {
      assert.equal(protein.representation.type, 'skin')
      assert.equal(nucleic.representation.type, 'skin')
      assert.equal(protein.skinShrink, p.id === 'skin' ? 0.3 : 0.5)
    }
    if (p.id === 'skin') {
      assert.equal(protein.colorScheme.name, 'chain')
    }
    if (p.id === 'residue-skin') {
      assert.equal(protein.representation.type, 'skin')
      assert.equal(nucleic.representation.type, 'skin')
      assert.equal(protein.colorScheme.name, 'residue_nature')
      assert.equal(protein.skinShrink, 0.35)
      assert.equal(protein.skinSource, 'atoms')
    }
    if (p.id === 'goodsell') {
      assert.equal(protein.material.preset, 'Goodsell')
      assert.equal(protein.colorScheme.name, 'goodsell')
    }
    if (p.id === 'studio') {
      const scene = presets.sceneForPreset(p)
      assert.equal(scene.directionalLights.length, 3)
      assert.equal(scene.customBackgroundHex, '#e8eaef')
      assert.equal(protein.representation.type, 'tube')
      assert.equal(protein.material.preset, 'Default')
      const ligand = /** @type {any} */ (views.find((v) => v.selection === 'resname ATP'))
      assert.equal(ligand.representation.type, 'vdw')
      assert.equal(ligand.material.preset, 'Default')
    }
    const ion = /** @type {any} */ (views.find((v) => presets.styleGroupOf(v) === 'ion'))
    if (ion?.visible !== false) {
      assert.equal(ion.representation.type, 'vdw', p.id)
      assert.equal(ion.atomScale ?? 1, 1, p.id)
    }
    if (p.id === 'membrane') {
      const lipid = /** @type {any} */ (views.find((v) => presets.styleGroupOf(v) === 'lipid'))
      assert.ok(lipid.opacity < 1)
    }
  }
  assert.equal(JSON.stringify(settings.viewerSettings), before)
})

test('custom styles restore saved groups on another structure', () => {
  const source = system()
  presets.styleGeneratedViews(source, preset('skin'))
  const protein = /** @type {any} */ (source.find((v) => v.selection === 'protein'))
  protein.skinShrink = 0.75
  protein.skinSource = 'backbone'
  const scene = presets.sceneForPreset(preset('skin'))
  const captured = presets.captureCustomStyle(
    source.map((v) => serialize.serializeView(v)),
    source,
    scene
  )
  const custom = JSON.parse(
    JSON.stringify({ id: 'custom-1', name: 'Mine', description: '', custom: true, ...captured })
  )
  const target = system(false)
  presets.styleGeneratedViews(target, custom)
  const restored = /** @type {any} */ (target.find((v) => v.selection === 'protein'))
  assert.equal(restored.representation.type, 'skin')
  assert.equal(restored.skinShrink, 0.75)
  assert.equal(restored.skinSource, 'backbone')
  assert.equal(restored.atoms, target[0].atoms)
  assert.deepEqual(presets.sceneForPreset(custom), scene)
})

test('requested microscopy and shiny backbone styles use the expected settings', () => {
  const em = system()
  presets.styleGeneratedViews(em, preset('electron-microscopy'))
  const emProtein = /** @type {any} */ (em.find((v) => v.selection === 'protein'))
  assert.equal(emProtein.representation.type, 'skin')
  assert.equal(emProtein.material.preset, 'Contour')
  assert.equal(emProtein.material.emissiveIntensity, 0)
  const emLigand = /** @type {any} */ (em.find((v) => v.selection === 'resname ATP'))
  assert.equal(emLigand.representation.type, 'vdw')
  assert.equal(emLigand.material.preset, 'Velvet')
  assert.equal(emLigand.colorScheme.name, 'cpk-resid')
  const carbon = emLigand.atoms.find((a) => a.element === 'C')
  const other = em.find((v) => v.selection === 'resname LIG').atoms.find((a) => a.element === 'C')
  const scheme = rebuildColorScheme(emLigand.colorScheme, emLigand)
  assert.notEqual(scheme.resolver(carbon).getHex(), scheme.resolver(other).getHex())

  const shiny = system()
  presets.styleGeneratedViews(shiny, preset('shiny-backbone-skin'))
  for (const v of /** @type {any[]} */ (shiny).filter((v) =>
    ['protein', 'nucleic'].includes(presets.styleGroupOf(v))
  )) {
    assert.equal(v.representation.type, 'skin')
    assert.equal(v.skinShrink, 0.55)
    assert.equal(v.skinSource, 'backbone')
    assert.equal(v.material.preset, 'Shiny')
    assert.equal(v.material.metalness, 0.1)
    assert.equal(v.material.roughness, 0.1)
    assert.equal(v.material.emissiveIntensity, 0)
  }
})

test('built-in styles split ligand bonds by atom and have a preview image', () => {
  const ids = new Set()
  for (const p of presets.STYLE_PRESETS) {
    assert.ok(!ids.has(p.id), p.id)
    ids.add(p.id)
    assert.ok(existsSync(new URL(`../../assets/styles/${p.id}.webp`, import.meta.url)), p.id)
    const views = /** @type {any[]} */ (system())
    presets.styleGeneratedViews(views, p)
    for (const v of views) {
      if (presets.styleGroupOf(v) === 'ligand' && v.representation.type === 'ball-stick') {
        assert.equal(v.bondColorMode, 'atoms', `${p.id}: ${v.selection}`)
      }
      const saved = serialize.serializeView(v)
      const restored = rebuildColorScheme(saved.colorScheme, v)
      assert.equal(
        restored.name,
        v.colorScheme.name,
        `${p.id}: ${v.selection} color scheme persists`
      )
    }
  }
})

test('large-structure styles hide water and use low quality', () => {
  const large = presets.STYLE_PRESETS.filter((p) => p.category === 'large')
  assert.ok(large.length >= 3)
  for (const p of large) {
    const views = /** @type {any[]} */ (system())
    presets.styleGeneratedViews(views, p)
    const water = views.find((v) => v.selection === 'water')
    const protein = views.find((v) => v.selection === 'protein')
    assert.equal(water.visible, false, p.id)
    assert.equal(protein.quality, 1, p.id)
  }
})

test('microscopy styles and studio materials keep VDW ligands', () => {
  for (const [id, type] of [
    ['electron-microscopy', 'skin'],
    ['large-contour', 'skin']
  ]) {
    const views = /** @type {any[]} */ (system())
    presets.styleGeneratedViews(views, preset(id))
    assert.equal(views.find((v) => v.selection === 'protein').representation.type, type)
    assert.equal(views.find((v) => v.selection === 'protein').material.preset, 'Contour')
  }
  const velvet = /** @type {any[]} */ (system())
  presets.styleGeneratedViews(velvet, preset('velvet'))
  assert.equal(velvet.find((v) => v.selection === 'resname ATP').material.preset, 'Velvet')
  assert.equal(velvet.find((v) => presets.styleGroupOf(v) === 'ion').material.preset, 'Velvet')
  const marble = /** @type {any[]} */ (system())
  presets.styleGeneratedViews(marble, preset('marble'))
  assert.equal(marble.find((v) => v.selection === 'resname ATP').material.preset, 'Marble')
  assert.equal(marble.find((v) => presets.styleGroupOf(v) === 'ion').material.preset, 'Marble')
  const chrome = /** @type {any[]} */ (system())
  presets.styleGeneratedViews(chrome, preset('liquid-chrome'))
  assert.equal(chrome.find((v) => v.selection === 'protein').material.roughness, 0.12)
  assert.equal(chrome.find((v) => v.selection === 'resname ATP').material.roughness, 1)
  assert.equal(chrome.find((v) => presets.styleGroupOf(v) === 'ion').material.roughness, 1)
  const glass = /** @type {any[]} */ (system())
  presets.styleGeneratedViews(glass, preset('soft-glass'))
  const glassProtein = glass.find((v) => v.selection === 'protein')
  assert.equal(glassProtein.representation.type, 'tube')
  assert.equal(glassProtein.material.preset, 'Glass')
  assert.equal(glassProtein.material.roughness, 0.88)
  assert.equal(glassProtein.quality, 5)
  assert.equal(glass.find((v) => presets.styleGroupOf(v) === 'ion').colorScheme.color, '#a855f7')
  assert.equal(presets.sceneForPreset(preset('soft-glass')).customBackgroundHex, '#0c0e12')
  for (const p of presets.STYLE_PRESETS.filter((p) => p.category === 'studio')) {
    const views = /** @type {any[]} */ (system())
    presets.styleGeneratedViews(views, p)
    const ligands = views.filter((v) => presets.isSmallLigandView(v))
    assert.ok(ligands.length > 0, p.id)
    for (const ligand of ligands) assert.equal(ligand.representation.type, 'vdw', p.id)
    const captured = presets.captureCustomStyle(
      views.map((v) => serialize.serializeView(v)),
      views,
      presets.sceneForPreset(p)
    )
    const target = /** @type {any[]} */ (system())
    presets.styleGeneratedViews(target, { ...p, custom: true, ...captured })
    assert.deepEqual(
      target.find((v) => v.selection === 'protein').material,
      views.find((v) => v.selection === 'protein').material,
      p.id
    )
  }
})
