/**
 * Style presets: each one restyles the auto-generated representations of a
 * structure and sets the scene. Saved views store the resulting settings.
 */
import {
  GOODSELL_CHAIN_PALETTE_HEX,
  buildMaterialFromPreset,
  isGoodsellMaterial
} from '../colorSchemes.js'
import { rebuildColorScheme } from '../animation/colorBlend.js'
import { DEFAULT_VIEWER_SETTINGS } from '../viewerSettings.svelte.js'
import { atomColumns } from './atomColumns.js'
import { residueStyleGroup } from './dynamicSelection.js'
import { normalizeSkinShrink, normalizeSkinSource } from './skinSettings.js'
import { ARTISTIC_STYLES } from './artisticStyles.js'

export const MAX_PRESET_LIGHTS = 8
export const STYLE_BACKGROUNDS = { dark: '#0c0e12', light: '#f4f5f7' }

/** @typedef {'protein' | 'nucleic' | 'water' | 'lipid' | 'ion' | 'ligand'} StyleGroup */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   custom?: boolean,
 *   category?: 'featured' | 'artistic' | 'studio' | 'large',
 *   thumbnail?: string,
 *   thumbnailTransparent?: string,
 *   scene?: Record<string, any>,
 *   groups?: Record<string, Record<string, any>>,
 *   selections?: Record<string, Record<string, any>>
 * }} StylePreset
 */

/** @type {StylePreset[]} */
export const STYLE_PRESETS = [
  {
    id: 'default',
    name: 'Default',
    description: 'Standard representations and lighting.'
  },
  {
    id: 'glowing-ligands',
    name: 'Glowing ligands',
    description: 'Dark scene with a dark tube, glowing VDW ligands, and shiny purple ions.'
  },
  {
    id: 'goodsell',
    name: 'Goodsell',
    description: 'Pastel chains with flat shading and black outlines.'
  },
  {
    id: 'skin',
    name: 'Skin',
    description: 'Chain-colored skin with a shrink factor of 0.3, and bright ligands.'
  },
  {
    id: 'residue-skin',
    name: 'Residue skin',
    description: 'Molecular skin colored by residue charge and chemical nature.'
  },
  {
    id: 'glowing-skin',
    name: 'Glowing skin',
    description: 'Translucent dark skin with glowing ligands inside.'
  },
  {
    id: 'studio',
    name: 'Studio',
    description: 'Protein tubes and space-filling ligands on a light background.'
  },
  {
    id: 'membrane',
    name: 'Membrane',
    description: 'Muted lipids around a bright protein cartoon.'
  },
  ...ARTISTIC_STYLES.map(({ id, name, description, category }) => ({
    id,
    name,
    description,
    category
  }))
]

const ARTISTIC_BY_ID = new Map(ARTISTIC_STYLES.map((s) => [s.id, s]))

const GLOW_COLORS = ['#35e8ff', '#ff5fd2', '#b6ff4a', '#ffb13b', '#9d8cff', '#ff6b5a']
const GLOWING_LIGAND_COLORS = ['#3fff3f', '#ff7ce7', '#3fffff']
const CONTRAST_COLORS = ['#ff8a1f', '#e83e8c', '#e6c229', '#d94b4b', '#2fbf71', '#8e5be8']

/** @param {any} value */
function copy(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** @param {any} view @returns {string} */
export function styleSelection(view) {
  return String(view?.baseSelection || view?.selection || 'all')
}

/**
 * @param {any} view
 * @returns {StyleGroup}
 */
export function styleGroupOf(view) {
  const sel = styleSelection(view).trim()
  if (sel === 'protein' || sel === 'peptide') return 'protein'
  if (sel === 'nucleic' || sel === 'water' || sel === 'lipid' || sel === 'ion') return sel
  if (sel.startsWith('resname ')) {
    const names = sel.slice(8).trim().split(/\s+/)
    let group = residueStyleGroup(names[0])
    for (let i = 1; i < names.length; i++) {
      if (residueStyleGroup(names[i]) !== group) {
        group = /** @type {StyleGroup} */ ('ligand')
        break
      }
    }
    if (group !== 'ligand' || names.length === 1) return group
  }
  const atoms = view?.atoms ?? []
  if (!atoms.length) return 'ligand'
  const column = atomColumns(atoms).resName
  const first = residueStyleGroup(column.values[column.codes[0]])
  for (const value of column.values) {
    if (residueStyleGroup(value) !== first) return 'ligand'
  }
  return first
}

/** @param {any} atom */
function isHydrogen(atom) {
  const el = String(atom?.element || '')
    .trim()
    .toUpperCase()
  return el === 'H' || el === 'D'
}

/**
 * Small hetero molecules: several heavy atoms in each residue, and not a
 * polymer, solvent, lipid or ion.
 * @param {any} view
 */
export function isSmallLigandView(view) {
  if (styleGroupOf(view) !== 'ligand') return false
  const atoms = view?.atoms ?? []
  if (!atoms.length) return false
  const columns = atomColumns(atoms)
  const { codes, count } = columns.residue
  const heavy = new Uint32Array(count)
  for (let i = 0; i < atoms.length; i++) {
    if (!isHydrogen(atoms[i])) heavy[codes[i]]++
  }
  let small = 0
  for (let i = 0; i < count; i++) {
    if (heavy[i] >= 2 && heavy[i] <= 150) small++
    else if (heavy[i] > 150) return false
  }
  return small > 0
}

/** @param {string} hex */
const constant = (hex) => ({ name: 'constant', color: hex })

/** @param {string} preset @param {Record<string, any>} [extra] */
function material(preset, extra = {}) {
  return { ...buildMaterialFromPreset(preset), ...extra }
}

/** Dark matte material with no emission. */
const darkMatte = () => material('Matte', { emissiveIntensity: 0 })

function glowMaterial() {
  return material('Glowing', {
    emissiveIntensity: 1.6,
    glowEmitLight: true,
    glowLightIntensity: 160,
    glowLightDistance: 32,
    glowLightDecay: 1.6,
    glowMaxLights: MAX_PRESET_LIGHTS,
    glowAtomFilter: 'non_hydrogen',
    glowPreset: true
  })
}

/**
 * @param {any} view
 * @param {{ type?: string, color?: { name: string, color?: string }, material?: Record<string, any>, opacity?: number, visible?: boolean }} style
 */
function applyStyle(view, style) {
  if (style.type) view.representation = { type: style.type }
  if (style.color) {
    view.colorScheme = rebuildColorScheme(style.color, {
      residues: view.residues,
      ssColors: view.ssColors
    })
    view._colorSchemeSig = JSON.stringify([
      style.color.name,
      style.color.color ?? null,
      view.ssColors ?? null,
      view.residues?.length ?? 0
    ])
  }
  if (style.material) view.material = copy(style.material)
  if (style.opacity !== undefined) view.opacity = style.opacity
  if (style.visible !== undefined) view.visible = style.visible
  if (style.type === 'skin') {
    view.skinShrink = normalizeSkinShrink(view.skinShrink)
    view.skinSource = normalizeSkinSource(view.skinSource)
  }
}

/** Visual fields a custom preset remembers. */
const CUSTOM_FIELDS = [
  'representation',
  'visible',
  'colorScheme',
  'ssColors',
  'material',
  'helixWidth',
  'sheetWidth',
  'coilWidth',
  'tubeRadius',
  'atomScale',
  'bondScale',
  'pointSize',
  'quality',
  'showMultipleBonds',
  'stickRoundness',
  'meshSegments',
  'bondColorMode',
  'bondColor',
  'surfaceInflate',
  'surfaceSource',
  'surfaceSubdivision',
  'skinShrink',
  'skinSource',
  'opacity'
]

/**
 * Remember the current look of one structure's views.
 * @param {any[]} views serialized views
 * @param {any[]} liveViews the same views in the viewer, for their atoms
 * @param {Record<string, any>} scene
 */
export function captureCustomStyle(views, liveViews, scene) {
  /** @type {Record<string, Record<string, any>>} */
  const groups = {}
  /** @type {Record<string, Record<string, any>>} */
  const selections = {}
  const liveById = new Map(liveViews.map((v) => [String(v.id), v]))
  for (const saved of views) {
    const live = liveById.get(String(saved.id))
    const group = styleGroupOf(live ?? saved)
    /** @type {Record<string, any>} */
    const style = {}
    for (const field of CUSTOM_FIELDS) {
      if (saved[field] !== undefined) style[field] = copy(saved[field])
    }
    const sel = styleSelection(saved)
    // Prefer a visible representation when a group is drawn more than once.
    if (!selections[sel] || (selections[sel].visible === false && style.visible !== false)) {
      selections[sel] = style
    }
    if (!groups[group] || (groups[group].visible === false && style.visible !== false)) {
      groups[group] = style
    }
  }
  return { scene: copy(scene), groups, selections }
}

/**
 * Style newly generated views in place, before they are drawn.
 * @param {any[]} views
 * @param {StylePreset} preset
 * @returns {{ ligands: number }}
 */
export function styleGeneratedViews(views, preset) {
  let ligands = 0
  for (const view of views) {
    const group = styleGroupOf(view)
    const ligand = group === 'ligand' && isSmallLigandView(view)
    const li = ligand ? ligands++ : 0
    const polymer = group === 'protein' || group === 'nucleic'
    const environment = group === 'water' || group === 'lipid' || group === 'ion'

    if (preset.custom) {
      const sel = styleSelection(view)
      let saved = preset.selections?.[sel]
      if (
        saved &&
        styleGroupOf({ selection: sel, baseSelection: sel, atoms: view.atoms }) !== group
      ) {
        saved = undefined
      }
      saved ??= preset.groups?.[group]
      if (!saved && group === 'nucleic') saved = preset.groups?.protein
      if (!saved) continue
      for (const field of CUSTOM_FIELDS) {
        if (saved[field] === undefined) continue
        if (field === 'colorScheme') continue
        view[field] = copy(saved[field])
      }
      if (saved.colorScheme) applyStyle(view, { color: saved.colorScheme })
      continue
    }

    switch (preset.id) {
      case 'default':
        break
      case 'glowing-ligands': {
        if (ligand) {
          applyStyle(view, {
            type: 'vdw',
            color: constant(GLOWING_LIGAND_COLORS[li % GLOWING_LIGAND_COLORS.length]),
            material: {
              ...glowMaterial(),
              glowLightDistance: 64,
              glowLightIntensity: 240,
              glowLightDecay: 1.3
            }
          })
          view.atomScale = 1
        } else if (polymer) {
          applyStyle(view, {
            type: 'tube',
            color: constant(group === 'nucleic' ? '#4a4f5c' : '#3a3d46'),
            material: darkMatte()
          })
        } else if (group === 'ion') {
          applyStyle(view, {
            type: 'vdw',
            color: constant('#b24cff'),
            material: material('Shiny')
          })
        } else {
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            color: constant(group === 'lipid' ? '#2c2f36' : '#30343c'),
            material: darkMatte()
          })
          if (group === 'lipid') view.bondColorMode = 'atoms'
        }
        break
      }
      case 'glowing-skin': {
        if (ligand) {
          applyStyle(view, {
            type: 'ball-stick',
            color: constant(GLOW_COLORS[li % GLOW_COLORS.length]),
            material: glowMaterial()
          })
          view.atomScale = 1.25
          view.bondScale = 1.25
        } else if (polymer) {
          applyStyle(view, {
            type: 'skin',
            color: constant(group === 'nucleic' ? '#8fa6d8' : '#7d93c4'),
            material: material('Matte', { emissiveIntensity: 0 }),
            opacity: 0.4
          })
        } else {
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            color: constant(
              group === 'ion' ? '#4b4e57' : group === 'lipid' ? '#2c2f36' : '#30343c'
            ),
            material: darkMatte()
          })
          if (group === 'lipid') view.bondColorMode = 'atoms'
        }
        break
      }
      case 'goodsell': {
        const goodsell = material('Goodsell', {
          outlinesEnabled: true,
          outlineColor: '#000000',
          useGoodsellLighting: true
        })
        if (polymer) {
          applyStyle(view, { type: 'vdw', color: { name: 'goodsell' }, material: goodsell })
        } else {
          const color =
            group === 'water'
              ? '#d6e8f5'
              : group === 'lipid'
                ? '#e8dfc4'
                : group === 'ion'
                  ? '#d8d8d8'
                  : GOODSELL_CHAIN_PALETTE_HEX[(li + 3) % GOODSELL_CHAIN_PALETTE_HEX.length]
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            color: constant(color),
            material: goodsell
          })
        }
        break
      }
      case 'skin': {
        if (polymer) {
          applyStyle(view, {
            type: 'skin',
            color: { name: 'chain' },
            material: material('Plastic', { roughness: 0.45 })
          })
          view.skinShrink = 0.3
        } else if (group === 'ligand') {
          applyStyle(view, {
            type: 'ball-stick',
            color: { name: 'cpk-carbon', color: CONTRAST_COLORS[li % CONTRAST_COLORS.length] },
            material: material('Plastic')
          })
          view.atomScale = 1.3
          view.bondScale = 1.3
        } else if (environment) {
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            color: constant(group === 'ion' ? '#7d8590' : '#8f8a80'),
            material: material('Matte', { emissiveIntensity: 0 })
          })
          if (group === 'lipid') view.bondColorMode = 'atoms'
        }
        break
      }
      case 'residue-skin': {
        if (polymer) {
          applyStyle(view, {
            type: 'skin',
            color: { name: 'residue_nature' },
            material: material('Plastic', { roughness: 0.38 })
          })
          view.skinShrink = 0.35
          view.skinSource = 'atoms'
        } else if (group === 'ligand') {
          applyStyle(view, {
            type: 'ball-stick',
            color: { name: 'cpk' },
            material: material('Plastic')
          })
          view.atomScale = 1.15
          view.bondScale = 1.15
        } else if (group === 'ion') {
          applyStyle(view, {
            type: 'vdw',
            color: { name: 'cpk' },
            material: material('Shiny')
          })
          view.atomScale = 1
        } else if (environment) {
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            color: constant(group === 'lipid' ? '#c5c0b4' : '#d5dde6'),
            material: material('Matte', { emissiveIntensity: 0 }),
            visible: group !== 'water'
          })
          if (group === 'lipid') view.bondColorMode = 'atoms'
        }
        break
      }
      case 'studio': {
        if (polymer) {
          applyStyle(view, {
            type: 'tube',
            material: material('Default')
          })
        } else if (group === 'ligand') {
          applyStyle(view, {
            type: 'vdw',
            color: { name: 'cpk' },
            material: material('Default')
          })
          view.atomScale = 1
        } else {
          applyStyle(view, {
            type: group === 'lipid' ? 'licorice' : 'vdw',
            material: material('Default')
          })
        }
        break
      }
      case 'membrane': {
        if (polymer) {
          applyStyle(view, {
            type: group === 'protein' ? 'cartoon' : 'tube',
            color: constant(group === 'protein' ? '#ffb703' : '#fb6f92'),
            material: material('Plastic')
          })
        } else if (group === 'lipid') {
          applyStyle(view, {
            type: 'licorice',
            color: constant('#6f7f86'),
            material: material('Matte', { emissiveIntensity: 0 }),
            opacity: 0.55,
            visible: true
          })
          view.bondColorMode = 'atoms'
        } else if (group === 'ligand') {
          applyStyle(view, {
            type: 'ball-stick',
            color: { name: 'cpk-carbon', color: ['#00d4c8', '#ff5d8f', '#ffffff'][li % 3] },
            material: material('Plastic')
          })
        } else if (group === 'ion') {
          applyStyle(view, {
            type: 'vdw',
            color: constant('#5d636c'),
            material: material('Matte', { emissiveIntensity: 0 })
          })
          view.atomScale = 1
        }
        break
      }
      default:
        break
    }
  }
  if (!preset.custom) {
    const artistic = ARTISTIC_BY_ID.get(preset.id)
    let ligandIndex = 0
    for (const view of views) {
      const group = styleGroupOf(view)
      if (artistic) {
        /** @type {Partial<import('./artisticStyles.js').GroupStyle> | undefined} */
        let style
        if (group === 'protein') style = artistic.protein
        else if (group === 'nucleic') style = artistic.nucleic ?? artistic.protein
        else if (group === 'lipid') style = artistic.lipid
        else if (group === 'ion') style = artistic.ion
        else if (group === 'water') style = artistic.water
        else {
          const color = artistic.ligands[ligandIndex++ % artistic.ligands.length]
          style = {
            type: 'ball-stick',
            color: { name: 'cpk-carbon', color },
            material: material('Plastic'),
            props: { atomScale: 1.25, bondScale: 1.25 },
            ...artistic.ligandStyle
          }
        }
        if (style) {
          if (style.ss) view.ssColors = { ...style.ss }
          applyStyle(view, {
            ...style,
            color: typeof style.color === 'string' ? constant(style.color) : style.color
          })
          for (const [key, value] of Object.entries(style.props ?? {})) view[key] = value
          // Full atomic surfaces are slow on very large systems.
          if (view.representation?.type === 'surface' && (view.atoms?.length ?? 0) > 20000) {
            view.surfaceSource = 'backbone'
            view.surfaceSubdivision = 0
          }
          if (artistic.category === 'large') view.quality = 1
        }
      }
      if (group === 'ligand' && view.representation?.type === 'ball-stick') {
        view.bondColorMode = 'atoms'
      }
      if (group === 'ion' && view.visible !== false && preset.id !== 'default') {
        view.representation = { type: 'vdw' }
        view.atomScale = 1
      }
    }
  }
  return { ligands }
}

/**
 * @param {[number, number, number]} position
 * @param {number} intensity
 * @param {string} [color]
 */
function light(position, intensity, color = '#ffffff') {
  return { enabled: true, position, intensity, color }
}

/**
 * Scene settings for a preset. Depth of field is kept as the user set it,
 * except for custom presets, which restore their saved scene.
 * @param {StylePreset} preset
 * @param {Record<string, any>} [current]
 * @returns {Record<string, any>}
 */
export function sceneForPreset(preset, current = {}) {
  if (preset.custom && preset.scene) return copy(preset.scene)
  /** @type {Record<string, any>} */
  const scene = copy(DEFAULT_VIEWER_SETTINGS)
  if (current.dof) scene.dof = copy(current.dof)

  const artistic = ARTISTIC_BY_ID.get(preset.id)
  if (artistic) {
    Object.assign(scene, copy(artistic.scene))
    return scene
  }

  switch (preset.id) {
    case 'glowing-ligands':
    case 'glowing-skin':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#000000',
        ambientIntensity: 0.35,
        ambientColor: '#ffffff',
        hemisphereIntensity: 0.3,
        hemisphereSky: '#8a94b0',
        hemisphereGround: '#08080c',
        directionalLights: [light([7, 11, 9], 0.18), light([-9, 6, -7], 0.1, '#aab8ff')]
      })
      if (preset.id === 'glowing-skin') {
        Object.assign(scene, {
          ambientIntensity: 0.8,
          hemisphereIntensity: 0.7,
          directionalLights: [light([-6, 9, 12], 1.4), light([9, -3, 6], 0.5, '#aab8ff')]
        })
      }
      break
    case 'goodsell':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#f7f4ea',
        ambientIntensity: 0.88,
        ambientColor: '#ffffff',
        hemisphereIntensity: 0.42,
        hemisphereSky: '#ffffff',
        hemisphereGround: '#d8dce8',
        directionalLights: [light([7, 11, 9], 0.12), light([-9, 6, -7], 0.12)]
      })
      break
    case 'skin':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#151923',
        ambientIntensity: 0.55,
        hemisphereIntensity: 0.65,
        directionalLights: [
          light([-6, 9, 12], 2.0),
          light([9, -3, 6], 0.65, '#dce8ff'),
          light([0, 6, -10], 0.6)
        ]
      })
      break
    case 'residue-skin':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#f7f8fa',
        ambientIntensity: 0.62,
        ambientColor: '#ffffff',
        hemisphereIntensity: 0.55,
        hemisphereSky: '#ffffff',
        hemisphereGround: '#d5dbe6',
        directionalLights: [
          light([-6, 10, 12], 1.7),
          light([9, 2, 6], 0.55, '#eef3ff'),
          light([1, 5, -10], 0.45)
        ]
      })
      break
    case 'studio':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#e8eaef',
        ambientIntensity: 0.65,
        hemisphereIntensity: 0.85,
        hemisphereSky: '#ffffff',
        hemisphereGround: '#6d7280',
        directionalLights: [
          light([7, 10, 10], 1.5, '#fff4e6'),
          light([-10, 3, 7], 0.65, '#dce8ff'),
          light([0, 8, -12], 1.1, '#ffffff')
        ]
      })
      break
    case 'membrane':
      Object.assign(scene, {
        backgroundMode: 'custom',
        customBackgroundHex: '#10151c',
        ambientIntensity: 1.1,
        hemisphereIntensity: 1.1
      })
      break
    default:
      break
  }
  return scene
}

/**
 * Override the background of a scene with the light or dark choice from the Styles menu.
 * @param {Record<string, any>} scene
 * @param {'original' | 'dark' | 'light'} [background]
 * @returns {Record<string, any>}
 */
export function sceneWithBackground(scene, background = 'original') {
  switch (background) {
    case 'original':
      return scene
    case 'dark':
      return { ...scene, backgroundMode: 'custom', customBackgroundHex: STYLE_BACKGROUNDS.dark }
    case 'light':
      return { ...scene, backgroundMode: 'custom', customBackgroundHex: STYLE_BACKGROUNDS.light }
    default: {
      const unknown = /** @type {never} */ (background)
      return unknown
    }
  }
}

/** @param {any[]} views */
export function viewsNeedGoodsellLighting(views) {
  return views.some(
    (v) => v.visible && isGoodsellMaterial(v.material) && v.material.useGoodsellLighting !== false
  )
}

/**
 * One representative atom per ligand residue, spread over all residues.
 * @param {Array<{ atoms?: any[] }>} views
 * @param {number} [max]
 * @returns {Array<{ view: number, atom: any }>}
 */
export function distributePresetLights(views, max = MAX_PRESET_LIGHTS) {
  /** @type {Array<Array<{ view: number, atom: any }>>} */
  const perView = []
  views.forEach((view, vi) => {
    /** @type {Array<{ view: number, atom: any }>} */
    const found = []
    const atoms = view.atoms ?? []
    if (atoms.length) {
      const { codes, count } = atomColumns(atoms).residue
      const seen = new Uint8Array(count)
      for (let i = 0; i < atoms.length; i++) {
        const c = codes[i]
        if (seen[c] || isHydrogen(atoms[i])) continue
        seen[c] = 1
        found.push({ view: vi, atom: atoms[i] })
      }
    }
    if (found.length) perView.push(found)
  })

  // Take turns between residue names so every kind of ligand gets light.
  /** @type {Array<{ view: number, atom: any }>} */
  const out = []
  const total = perView.reduce((n, list) => n + list.length, 0)
  if (total <= max) {
    for (const list of perView) out.push(...list)
    return out
  }
  const counts = new Array(perView.length).fill(0)
  let left = max
  while (left > 0) {
    let progressed = false
    for (let i = 0; i < perView.length && left > 0; i++) {
      if (counts[i] < perView[i].length) {
        counts[i]++
        left--
        progressed = true
      }
    }
    if (!progressed) break
  }
  perView.forEach((list, i) => {
    const n = counts[i]
    for (let k = 0; k < n; k++) {
      out.push(list[Math.floor(((k + 0.5) * list.length) / n)])
    }
  })
  return out
}
