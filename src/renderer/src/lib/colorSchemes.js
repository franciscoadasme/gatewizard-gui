import { Color } from 'three'
import { MATERIAL_EFFECTS } from './materialEffects.js'

/**
 * @typedef {{ x: number, y: number, z: number, element: string, name: string, res_name?: string, chain_id?: string }} AtomLike
 */

// ── Chain palette (10 distinct colours, cycled) ──────────────────────────────
export const CHAIN_PALETTE_HEX = [
  '#e6194b',
  '#3cb44b',
  '#ffe119',
  '#0082c8',
  '#f58231',
  '#911eb4',
  '#46f0f0',
  '#f032e6',
  '#d2f53c',
  '#008080'
]

// ── Residue-nature mapping ────────────────────────────────────────────────────
export const RESIDUE_NATURE = /** @type {Record<string, string>} */ ({
  ASP: 'acidic',
  GLU: 'acidic',
  ARG: 'basic',
  LYS: 'basic',
  HIS: 'basic',
  SER: 'polar',
  THR: 'polar',
  ASN: 'polar',
  GLN: 'polar',
  ALA: 'aliphatic',
  VAL: 'aliphatic',
  LEU: 'aliphatic',
  ILE: 'aliphatic',
  MET: 'aliphatic',
  PHE: 'aromatic',
  TRP: 'aromatic',
  TYR: 'aromatic',
  CYS: 'special',
  GLY: 'special',
  PRO: 'special'
})

export const RESIDUE_NATURE_COLORS = /** @type {Record<string, string>} */ ({
  acidic: '#dc3c3c',
  basic: '#4664dc',
  polar: '#3cb44b',
  aliphatic: '#e6c832',
  aromatic: '#f09632',
  special: '#aa50c8',
  other: '#b4b4b4'
})

export const RESIDUE_NATURE_LABELS = /** @type {Record<string, string>} */ ({
  acidic: 'Acidic',
  basic: 'Basic',
  polar: 'Polar',
  aliphatic: 'Aliphatic',
  aromatic: 'Aromatic',
  special: 'Special',
  other: 'Other'
})

// ── Secondary structure colours ──────────────────────────────────────────────
/** Default hex colours per secondary structure code. Mutable per-view. */
export const SS_COLORS_DEFAULT = /** @type {Record<string, string>} */ ({
  H: '#b48dda', // alpha helix  – lavender   RGB(180,141,218)
  G: '#7b3fb5', // 3-10 helix   – medium violet RGB(123,63,181)
  I: '#3d1a6e', // pi helix     – deep indigo  RGB(61,26,110)
  PP: '#f9c74f', // polyproline  – golden yellow
  E: '#2196a6', // beta sheet   – deep teal
  C: '#e8e8e8', // coil         – light gray
  T: '#b5d5c8' // turn         – soft sage green
})

export const SS_LABELS = /** @type {Record<string, string>} */ ({
  H: 'Alpha helix',
  G: '3-10 helix',
  I: 'Pi helix',
  PP: 'Polyproline',
  E: 'Sheet',
  C: 'Coil',
  T: 'Turn'
})

// ── Material presets ─────────────────────────────────────────────────────────
/** [metalness, roughness, emissiveIntensity] */
export const MATERIAL_PRESETS = /** @type {Record<string, [number,number,number]>} */ ({
  Default: [0.08, 0.48, 0.0],
  Shiny: [0.1, 0.1, 0.0],
  Matte: [0.0, 0.9, 0.05],
  Metallic: [0.8, 0.2, 0.0],
  Plastic: [0.05, 0.3, 0.0],
  Glowing: [0.0, 0.15, 2.5],
  Goodsell: [0.0, 1.0, 0.0],
  ...Object.fromEntries(
    Object.entries(MATERIAL_EFFECTS).map(([name, effect]) => [name, effect.values])
  )
})

/** Per-view bulb options when preset is Glowing. */
export const GLOWING_MATERIAL_DEFAULTS = {
  /** Spawn colored point lights at atoms (illuminates the whole scene). */
  glowEmitLight: true,
  /** Point-light intensity (candela in Three.js physical units). */
  glowLightIntensity: 18,
  /** Light falloff radius in Å (same units as structure coordinates). */
  glowLightDistance: 24,
  /** Inverse-square falloff exponent (2 = physical). */
  glowLightDecay: 2,
  /** Cap lights for performance when many atoms are shown. */
  glowMaxLights: 48,
  /** Which atoms become bulbs: all, non_hydrogen, or highlighted selection only. */
  glowAtomFilter: /** @type {'all' | 'non_hydrogen' | 'highlighted'} */ ('non_hydrogen')
}

/** Glowing preset slider ranges in ViewItem (extended for extreme looks). */
export const GLOWING_UI_SLIDERS = [
  { label: 'Surface glow', key: 'emissiveIntensity', min: 0, max: 20, step: 0.25, decimals: 1 },
  { label: 'Light power', key: 'glowLightIntensity', min: 0, max: 300, step: 1, decimals: 0 },
  { label: 'Light reach', key: 'glowLightDistance', min: 1, max: 500, step: 1, decimals: 0 },
  { label: 'Max bulbs', key: 'glowMaxLights', min: 1, max: 48, step: 1, decimals: 0 }
]

/** Pastel chain palette for the Goodsell material (Mol* / David Goodsell style). */
export const GOODSELL_CHAIN_PALETTE_HEX = [
  '#f4a3a8',
  '#a8d4a0',
  '#9ec5e8',
  '#f7d08a',
  '#c5a3d9',
  '#7ec8c8',
  '#f5b87a',
  '#b8c4e8',
  '#e8a0c8',
  '#98d4b0'
]

/** Per-view Goodsell options (stored on view.material when preset is Goodsell). */
export const GOODSELL_MATERIAL_DEFAULTS = {
  outlinesEnabled: true,
  outlineColor: '#000000',
  outlineWidth: 0.12,
  useGoodsellLighting: true
}

/**
 * @param {{ preset?: string, metalness?: number, roughness?: number, emissiveIntensity?: number, outlinesEnabled?: boolean, outlineColor?: string, outlineWidth?: number, useGoodsellLighting?: boolean }} material
 */
export function isGoodsellMaterial(material) {
  return material?.preset === 'Goodsell'
}

/**
 * @param {Record<string, unknown> | null | undefined} material
 */
export function isGlowingMaterial(material) {
  return material?.preset === 'Glowing'
}

/**
 * Merge stored Glowing options with defaults (handles older saved views).
 * @param {Record<string, unknown> | null | undefined} material
 */
export function resolveGlowingMaterial(material) {
  if (!isGlowingMaterial(material)) return material
  return { ...GLOWING_MATERIAL_DEFAULTS, ...material }
}

/**
 * @param {string} preset
 */
export function buildMaterialFromPreset(preset) {
  const values = MATERIAL_PRESETS[preset] ?? MATERIAL_PRESETS.Default
  const [metalness, roughness, emissiveIntensity] = values
  if (preset === 'Goodsell') {
    return { preset, metalness, roughness, emissiveIntensity, ...GOODSELL_MATERIAL_DEFAULTS }
  }
  if (preset === 'Glowing') {
    return { preset, metalness, roughness, emissiveIntensity, ...GLOWING_MATERIAL_DEFAULTS }
  }
  if (Object.prototype.hasOwnProperty.call(MATERIAL_EFFECTS, preset)) {
    return { preset, metalness, roughness, emissiveIntensity, effectStrength: 1 }
  }
  return { preset, metalness, roughness, emissiveIntensity }
}

export const DEFAULT_VIEW_MATERIAL = buildMaterialFromPreset('Default')

export const COLOR_PALETTE = [
  // intense colors
  new Color().setRGB(1.0, 0.05, 0.05), // red
  new Color().setRGB(1.0, 1.0, 0.05), // yellow
  new Color().setRGB(1.0, 0.2, 0.8), // magenta
  new Color().setRGB(0.05, 1.0, 0.05), // green
  new Color().setRGB(0.05, 0.05, 1.0), // blue
  new Color().setRGB(0.05, 1.0, 1.0), // cyan
  new Color().setRGB(1.0, 0.5, 0.05), // orange
  new Color().setRGB(0.6, 0.6, 0.6), // light gray
  // lighter colors
  new Color().setRGB(1.0, 0.6, 0.6), // salmon
  new Color().setRGB(1.0, 0.87, 0.37), // yellow orange
  new Color().setRGB(1.0, 0.65, 0.85), // pink
  new Color().setRGB(0.75, 1.0, 0.25), // limon
  new Color().setRGB(0.75, 0.75, 1.0), // light blue
  new Color().setRGB(0.5, 1.0, 1.0), // aquamarine
  new Color().setRGB(1.0, 0.7, 0.2), // bright orange
  new Color().setRGB(0.9, 0.9, 0.9), // light gray
  // darker colors
  new Color().setRGB(0.698, 0.13, 0.13), // firebrick
  new Color().setRGB(0.65, 0.32, 0.17), // brown
  new Color().setRGB(0.55, 0.25, 0.6), // violet purple
  new Color().setRGB(0.2, 0.6, 0.2), // forest
  new Color().setRGB(0.25, 0.25, 0.65), // deep blue
  new Color().setRGB(0.1, 0.6, 0.6), // deep teal
  new Color().setRGB(1.0, 0.55, 0.15), // tv orange
  new Color().setRGB(0.3, 0.3, 0.3) // dark gray
]

/**
 * @param {{carbonColor?: string | number |Color}} options
 * @returns {(atom: AtomLike) => Color}
 */
export function cpkScheme({ carbonColor = undefined } = {}) {
  if (carbonColor) {
    carbonColor = parseColor(carbonColor)
  }
  /** CPK-style colors (hex sRGB). Keys are title-case element symbols (H, Cl, Na, …). */
  const colors = /** @type {Record<string, Color>} */ ({
    H: new Color(0xffffff),
    C: carbonColor ?? new Color(0x8f8f8f),
    N: new Color(0x304ff7),
    O: new Color(0xff0d0d),
    S: new Color(0xfafa33),
    P: new Color(0xff8000),
    F: new Color(0x8fe04f),
    Cl: new Color(0x48b85c),
    Br: new Color(0xa62929),
    I: new Color(0x940094),
    Fe: new Color(0xe06633),
    Zn: new Color(0x7d80b0),
    Cu: new Color(0xc78033),
    Mn: new Color(0x9c78c7),
    Na: new Color(0xff8c00),
    Mg: new Color(0x8a99c7),
    Ca: new Color(0xab5cf0),
    K: new Color(0x8f40d4),
    Se: new Color(0xcc9933),
    Si: new Color(0xde7dc9),
    B: new Color(0xffb5b5),
    Li: new Color(0x8a47c7),
    He: new Color(0xd9ffff),
    Ne: new Color(0xb3e3f5),
    Ar: new Color(0x8fd1fa),
    Co: new Color(0xf08fa1),
    Mo: new Color(0x54b5b5),
    W: new Color(0x2194b0)
  })
  const fallback = new Color(0xcccccc) // gray

  return (atom) => {
    const raw = String(atom.element ?? '').trim()
    if (!raw) return fallback
    // Exact match first (H, Cl, …), then title-case so MDA's "CL"/"NA" resolve
    if (colors[raw]) return colors[raw]
    const key =
      raw.length === 1 ? raw.toUpperCase() : raw[0].toUpperCase() + raw.slice(1).toLowerCase()
    return colors[key] ?? fallback
  }
}

/**
 * CPK colors, with each residue's carbon given its own palette color.
 * @returns {(atom: AtomLike & { res_id?: number, chainId?: string }) => Color}
 */
export function cpkResidueScheme() {
  const base = cpkScheme()
  /** @type {Map<string, Color>} */
  const cache = new Map()
  return (atom) => {
    const raw = String(atom.element ?? '').trim()
    const element =
      raw.length === 1 ? raw.toUpperCase() : raw[0]?.toUpperCase() + raw.slice(1).toLowerCase()
    if (element !== 'C') return base(atom)
    const key = `${atom.chain_id ?? atom.chainId ?? ''}:${atom.res_id ?? ''}:${atom.res_name ?? ''}`
    let color = cache.get(key)
    if (!color) {
      let hash = 0
      for (let i = 0; i < key.length; i++) hash = (hash * 33 + key.charCodeAt(i)) >>> 0
      color = COLOR_PALETTE[hash % COLOR_PALETTE.length].clone()
      cache.set(key, color)
    }
    return color
  }
}

/**
 * Uniform color resolver. Mutate via ``resolver.update(hex)`` during animation
 * so instance meshes can refresh without replacing the function identity.
 * @param {string | number} hexColor — e.g. `'#4488ff'` or `0x4488ff`
 * @returns {((atom: AtomLike) => Color) & { update?: (hex: string | number) => void }}
 */
export function constantScheme(hexColor) {
  const color = parseColor(hexColor)
  /** @type {((atom?: AtomLike) => Color) & { update: (hex: string | number) => void }} */
  const resolve = () => color
  resolve.update = (hex) => {
    color.copy(parseColor(hex))
  }
  return resolve
}

/**
 * Per-atom blend between two scheme resolvers. ``setBlendT`` keeps the function
 * identity so instance meshes can refresh from ``colorRevision`` alone.
 * @param {(atom: AtomLike) => Color} fromResolver
 * @param {(atom: AtomLike) => Color} toResolver
 * @param {number} t0
 */
export function blendSchemeResolvers(fromResolver, toResolver, t0 = 0) {
  let t = t0
  /** @type {((atom: AtomLike) => Color) & { setBlendT?: (next: number) => void, isBlend?: boolean }} */
  const resolve = (atom) => {
    const a = fromResolver(atom)
    const b = toResolver(atom)
    return a.clone().lerp(b, t)
  }
  resolve.setBlendT = (next) => {
    t = next
  }
  resolve.isBlend = true
  return resolve
}

/**
 * @param {Color | string | number} color
 * @returns {Color}
 */
function parseColor(color) {
  if (typeof color === 'string') {
    if (!color.startsWith('#')) {
      color = `#${color}`
    }
    return new Color(color)
  } else if (typeof color === 'number') {
    return new Color().setHex(color)
  }
  return color
}

/** Shared resolver for the default CPK scheme (one cache for the whole app). */
export const defaultColorScheme = cpkScheme()

// ── Chain colour scheme ───────────────────────────────────────────────────────
/**
 * Returns a resolver that colours atoms by chain_id, cycling through the
 * CHAIN_PALETTE_HEX.  Call once per view so each call gets its own cache.
 * @returns {(atom: AtomLike) => Color}
 */
export function chainScheme() {
  /** @type {Map<string, Color>} */
  const cache = new Map()
  let chainIndex = 0
  return (atom) => {
    const key = atom.chain_id ?? atom.chainId ?? ''
    if (!cache.has(key)) {
      const hex = CHAIN_PALETTE_HEX[chainIndex % CHAIN_PALETTE_HEX.length]
      cache.set(key, new Color(hex))
      chainIndex++
    }
    return cache.get(key)
  }
}

/**
 * Soft pastel chain colours for Goodsell / Molecule of the Month style cartoon.
 * @returns {(atom: AtomLike) => Color}
 */
export function goodsellChainScheme() {
  /** @type {Map<string, Color>} */
  const cache = new Map()
  let chainIndex = 0
  return (atom) => {
    const key = atom.chain_id ?? atom.chainId ?? ''
    if (!cache.has(key)) {
      const hex = GOODSELL_CHAIN_PALETTE_HEX[chainIndex % GOODSELL_CHAIN_PALETTE_HEX.length]
      cache.set(key, new Color(hex))
      chainIndex++
    }
    return cache.get(key)
  }
}

// ── Residue-nature colour scheme ──────────────────────────────────────────────
/**
 * Returns a resolver that colours atoms by residue chemical nature.
 * @returns {(atom: AtomLike) => Color}
 */
export function residueNatureScheme() {
  /** @type {Map<string, Color>} */
  const cache = new Map()
  return (atom) => {
    const resName = (atom.res_name ?? atom.resName ?? '').toUpperCase()
    if (!cache.has(resName)) {
      const nature = RESIDUE_NATURE[resName] ?? 'other'
      cache.set(resName, new Color(RESIDUE_NATURE_COLORS[nature]))
    }
    return cache.get(resName)
  }
}

// ── Secondary-structure colour scheme ────────────────────────────────────────
/**
 * Build a per-atom lookup from the view's residues array, then return a
 * resolver.  Pass optional `ssColorsHex` to override default colours.
 * @param {Array<{ atom_indices: number[], sec?: string }>} residues
 * @param {Record<string, string>} [ssColorsHex]  – e.g. { H: '#ff0000', ... }
 * @returns {(atom: AtomLike & { index?: number }) => Color}
 */
export function ssScheme(residues, ssColorsHex = {}) {
  const colors = { ...SS_COLORS_DEFAULT, ...ssColorsHex }
  // Build atom-index → ss code map
  /** @type {Map<number, string>} */
  const atomSs = new Map()
  for (const res of residues ?? []) {
    const code = res.sec ?? 'C'
    for (const ai of res.atom_indices ?? []) {
      atomSs.set(ai, code)
    }
  }
  /** @type {Map<string, Color>} */
  const colorCache = new Map()
  for (const [code, hex] of Object.entries(colors)) {
    colorCache.set(code, new Color(hex))
  }
  const fallback = new Color(colors.C ?? '#e8e8e8')
  return (atom) => {
    const code = atomSs.get(atom.index) ?? 'C'
    return colorCache.get(code) ?? fallback
  }
}

/** Coordinated chain colors used by the artistic style presets. */
export const STYLE_PALETTES = /** @type {Record<string, string[]>} */ ({
  'style-aurora': ['#16e0b0', '#8b5cf6', '#0ea5e9', '#d946ef', '#34d399', '#6366f1'],
  'style-gold': ['#f5c451', '#d98b2b', '#ffe08a', '#c87533', '#f2b84b', '#e8a94a'],
  'style-sunset': ['#ff5e3a', '#d946a8', '#ffb703', '#8b3fd9', '#ff8c42', '#f43f5e'],
  'style-ice': ['#a5e8ff', '#8f9cff', '#d8f6ff', '#67c7e8', '#c4b5fd', '#7dd3fc'],
  'style-neon': ['#ff2bd6', '#00e5ff', '#b6ff3b', '#ff8a00', '#8b5cf6', '#ffe600'],
  'style-candy': ['#ff6f91', '#3ec9b8', '#ffb84d', '#9b7bea', '#5aa9f0', '#f78c5a'],
  'style-large': ['#ff6b9a', '#4cc9f0', '#ffc857', '#a78bfa', '#4ade80', '#fb923c'],
  'style-constellation': ['#4cc9f0', '#f72585', '#b8f34a', '#ffd166', '#9d8df1', '#ff8c42'],
  'style-prism': ['#4361ee', '#00b4d8', '#2ec4b6', '#a3e635', '#ff8c42', '#f72585', '#b5179e'],
  'style-ocean': ['#00a6a6', '#0077b6', '#48cae4', '#3a0ca3', '#06d6a0'],
  'style-lava': ['#ff2a00', '#ff7b00', '#ffc300', '#e6005c'],
  'style-comic': ['#ff3b30', '#2f80ed', '#ffcc00', '#34c759', '#af52de', '#ff9500'],
  'style-pearl': ['#f7d6e0', '#c9dcf5', '#d8ccf1', '#c7e9e4', '#f6e7c1'],
  'style-velvet': ['#a21caf', '#be185d', '#6d28d9', '#9f1239', '#4338ca'],
  'style-gummy': ['#ff3d71', '#ff9f1c', '#ff4f9a', '#ffb000'],
  'style-marble': ['#3f8f7f', '#d6d3c5', '#4b7f8c', '#a8a29e'],
  'style-copper': ['#d97745', '#2aa198', '#e8a87c', '#4f7cac', '#c96f53']
})

/** Palettes that flow through all their colors along each chain. */
const STYLE_GRADIENTS = new Set(['style-prism', 'style-ocean', 'style-lava', 'style-constellation'])

/**
 * @param {string} name
 * @returns {boolean}
 */
export function isStylePalette(name) {
  return Object.prototype.hasOwnProperty.call(STYLE_PALETTES, name)
}

/** @param {string} name */
export function stylePaletteScheme(name) {
  const palette = STYLE_PALETTES[name] ?? CHAIN_PALETTE_HEX
  const colors = palette.map((hex) => new Color(hex))
  /** @type {Map<string, number>} */
  const chains = new Map()
  /** @type {Map<string, Color>} */
  const cache = new Map()
  return (/** @type {AtomLike & { res_id?: number, chainId?: string }} */ atom) => {
    const chain = String(atom.chain_id ?? atom.chainId ?? '')
    let ci = chains.get(chain)
    if (ci === undefined) {
      ci = chains.size
      chains.set(chain, ci)
    }
    if (STYLE_GRADIENTS.has(name)) {
      const raw = Number(atom.res_id ?? 0)
      const residue = Number.isFinite(raw) ? raw : 0
      const last = colors.length - 1
      const period = 2 * last
      const pos = (((residue / 28 + ci * 2) % period) + period) % period
      const folded = pos <= last ? pos : period - pos
      const step = Math.round(folded * 8)
      const key = `gradient:${step}`
      let color = cache.get(key)
      if (!color) {
        const i = Math.min(last - 1, Math.floor(step / 8))
        color = colors[i].clone().lerp(colors[i + 1], step / 8 - i)
        cache.set(key, color)
      }
      return color
    }
    // A gentle gradient along each chain also gives single-chain proteins depth.
    const residue = Number(atom.res_id ?? 0)
    const step = Number.isFinite(residue) ? Math.round(((Math.sin(residue / 45) + 1) / 2) * 4) : 0
    const key = `${ci}:${step}`
    let color = cache.get(key)
    if (!color) {
      color = colors[ci % colors.length].clone()
      const next = colors[(ci + 2) % colors.length]
      color.lerp(next, step * 0.07)
      cache.set(key, color)
    }
    return color
  }
}
