/** Additional artistic styles and lightweight styles for large systems. */
import { buildMaterialFromPreset } from '../colorSchemes.js'

/**
 * @typedef {{
 *   type: string,
 *   color?: string | { name: string, color?: string },
 *   ss?: Record<string, string>,
 *   material?: Record<string, any>,
 *   opacity?: number,
 *   visible?: boolean,
 *   props?: Record<string, any>
 * }} GroupStyle
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   category: 'featured' | 'artistic' | 'studio' | 'large',
 *   protein: GroupStyle,
 *   nucleic?: GroupStyle,
 *   ligands: string[],
 *   ligandStyle?: Partial<GroupStyle>,
 *   lipid: GroupStyle,
 *   ion: GroupStyle,
 *   water?: GroupStyle,
 *   scene: Record<string, any>
 * }} ArtisticStyle
 */

/** @param {string} preset @param {Record<string, any>} [extra] */
const mat = (preset, extra = {}) => ({
  ...buildMaterialFromPreset(preset),
  emissiveIntensity: 0,
  ...extra
})

/** @param {string} helix @param {string} sheet @param {string} coil */
const ss = (helix, sheet, coil) => ({
  H: helix,
  G: helix,
  I: helix,
  PP: coil,
  E: sheet,
  C: coil,
  T: coil
})

/** @param {[number, number, number]} position @param {number} intensity @param {string} [color] */
const light = (position, intensity, color = '#ffffff') => ({
  enabled: true,
  position,
  intensity,
  color
})

/**
 * @param {string} bg
 * @param {string} key
 * @param {string} rim
 * @param {Record<string, any>} [extra]
 */
function scene(bg, key, rim, extra = {}) {
  return {
    backgroundMode: 'custom',
    customBackgroundHex: bg,
    ambientIntensity: 0.65,
    ambientColor: '#ffffff',
    hemisphereIntensity: 0.75,
    hemisphereSky: '#e8eeff',
    hemisphereGround: '#303044',
    directionalLights: [
      light([-6, 10, 12], 1.9, key),
      light([10, 3, 5], 0.8, rim),
      light([2, 5, -10], 1.0, rim)
    ],
    ...extra
  }
}

/** @param {string} color @param {number} [opacity] @returns {GroupStyle} */
const lipid = (color, opacity = 0.55) => ({
  type: 'licorice',
  color,
  material: mat('Matte'),
  opacity,
  props: { bondColorMode: 'atoms' }
})

/** @param {string} color @param {string} [finish] @returns {GroupStyle} */
const ion = (color, finish = 'Plastic') => ({
  type: 'vdw',
  color,
  material: mat(finish),
  props: { atomScale: 1 }
})

/** @param {string} color @param {number} size @returns {GroupStyle} */
const points = (color, size) => ({
  type: 'points',
  color,
  material: mat('Matte'),
  props: { pointSize: size }
})

/** @type {GroupStyle} */
const hidden = { type: 'points', visible: false }

/** @type {ArtisticStyle[]} */
export const ARTISTIC_STYLES = [
  {
    id: 'shiny-backbone-skin',
    name: 'Shiny backbone skin',
    description: 'Glossy skin around the backbone, with a shrink factor of 0.55.',
    category: 'featured',
    protein: {
      type: 'skin',
      color: '#3d8bfd',
      material: mat('Shiny', { metalness: 0.1, roughness: 0.1, emissiveIntensity: 0 }),
      props: { skinShrink: 0.55, skinSource: 'backbone' }
    },
    nucleic: {
      type: 'skin',
      color: '#f28c5a',
      material: mat('Shiny', { metalness: 0.1, roughness: 0.1, emissiveIntensity: 0 }),
      props: { skinShrink: 0.55, skinSource: 'backbone' }
    },
    ligands: ['#ffb347', '#ff6f91', '#f4e04d'],
    scene: scene('#111827', '#ffffff', '#cfe3ff', {
      ambientIntensity: 0.35,
      hemisphereIntensity: 0.45,
      directionalLights: [
        light([-6, 10, 12], 2.8),
        light([10, 3, 8], 1.2, '#cfe3ff'),
        light([2, 5, -10], 1.4)
      ],
      shadows: { enabled: true, strength: 0.5, softness: 0.5 }
    }),
    lipid: lipid('#64748b'),
    ion: ion('#cbd5e1')
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Northern lights in emerald, turquoise and violet.',
    category: 'artistic',
    protein: {
      type: 'skin',
      color: { name: 'style-aurora' },
      material: mat('Shiny', { metalness: 0.2, roughness: 0.2 }),
      props: { skinShrink: 0.4, skinSource: 'atoms' }
    },
    nucleic: {
      type: 'skin',
      color: '#e879f9',
      material: mat('Plastic'),
      props: { skinShrink: 0.4, skinSource: 'atoms' }
    },
    ligands: ['#fde047', '#fb7185', '#ffffff'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.8 } },
    lipid: lipid('#1e4d5c', 0.45),
    ion: ion('#a7f3d0'),
    scene: scene('#030b14', '#d9fff4', '#a78bfa', {
      hemisphereSky: '#67e8f9',
      hemisphereGround: '#1e1040'
    })
  },
  {
    id: 'royal-gold',
    name: 'Royal gold',
    description: 'Polished gold ribbons on deep burgundy.',
    category: 'artistic',
    protein: {
      type: 'cartoon',
      color: { name: 'ss' },
      ss: ss('#f5c451', '#e39a32', '#ffe29a'),
      material: mat('Metallic', { metalness: 0.55, roughness: 0.22 }),
      props: { helixWidth: 1.2, sheetWidth: 1.05, coilWidth: 0.22 }
    },
    nucleic: {
      type: 'tube',
      color: '#f0b85a',
      material: mat('Metallic', { metalness: 0.55, roughness: 0.22 })
    },
    ligands: ['#f8fafc', '#5eead4', '#93c5fd'],
    ligandStyle: {
      type: 'vdw',
      material: mat('Chrome', { metalness: 0.65 }),
      props: { atomScale: 0.85 }
    },
    lipid: lipid('#6b4a3a', 0.5),
    ion: ion('#e7c77b'),
    scene: scene('#210a12', '#fff1c1', '#ff9e7a', {
      ambientIntensity: 0.85,
      hemisphereIntensity: 1.0,
      hemisphereSky: '#fff4d6',
      hemisphereGround: '#8a4b12',
      shadows: { enabled: true, strength: 0.5, softness: 0.6 }
    })
  },
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Warm coral, orange and magenta ribbons.',
    category: 'artistic',
    protein: {
      type: 'cartoon',
      color: { name: 'style-sunset' },
      material: mat('Plastic', { roughness: 0.32 }),
      props: { helixWidth: 1.15, coilWidth: 0.2 }
    },
    nucleic: { type: 'tube', color: '#ffd166', material: mat('Plastic') },
    ligands: ['#2dd4bf', '#67e8f9', '#ffffff'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.8 } },
    lipid: lipid('#7c4a5a', 0.5),
    ion: ion('#fdba74'),
    scene: scene('#1c1024', '#fff0dc', '#ff7eb6', {
      hemisphereSky: '#ffd6a5',
      hemisphereGround: '#4a1942'
    })
  },
  {
    id: 'ice-crystal',
    name: 'Ice crystal',
    description: 'Frosted blue skin with bright crystal ligands.',
    category: 'artistic',
    protein: {
      type: 'skin',
      color: { name: 'style-ice' },
      material: mat('Shiny', { metalness: 0.05, roughness: 0.16 }),
      props: { skinShrink: 0.75, skinSource: 'atoms' }
    },
    nucleic: {
      type: 'skin',
      color: '#a5b4fc',
      material: mat('Shiny'),
      props: { skinShrink: 0.75, skinSource: 'atoms' }
    },
    ligands: ['#2563eb', '#7c3aed', '#db2777'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.65 } },
    lipid: lipid('#7d9db5', 0.45),
    ion: ion('#3b82f6'),
    scene: scene('#16324f', '#ffffff', '#bae6fd', {
      ambientIntensity: 0.8,
      hemisphereSky: '#ffffff',
      hemisphereGround: '#315b80'
    })
  },
  {
    id: 'neon',
    name: 'Neon night',
    description: 'Luminous pink and cyan tubes on black.',
    category: 'artistic',
    protein: {
      type: 'tube',
      color: { name: 'style-neon' },
      material: mat('Glowing', { emissiveIntensity: 0.65, glowEmitLight: false }),
      props: { tubeRadius: 0.75 }
    },
    nucleic: {
      type: 'tube',
      color: '#b6ff3b',
      material: mat('Glowing', { emissiveIntensity: 0.65, glowEmitLight: false }),
      props: { tubeRadius: 0.75 }
    },
    ligands: ['#ffe600', '#39ff88', '#ff8a00'],
    lipid: lipid('#3b2a55', 0.6),
    ion: ion('#00e5ff'),
    scene: scene('#000000', '#ffffff', '#c084fc', { ambientIntensity: 0.8 })
  },
  {
    id: 'candy',
    name: 'Candy clay',
    description: 'Soft pastel atoms on a warm cream background.',
    category: 'artistic',
    protein: {
      type: 'vdw',
      color: { name: 'style-candy' },
      material: mat('Matte', { roughness: 0.75 })
    },
    nucleic: { type: 'vdw', color: '#cbb2fe', material: mat('Matte') },
    ligands: ['#8e7dbe', '#ff8fab', '#4d96ff'],
    ligandStyle: { type: 'vdw', props: { atomScale: 1 } },
    lipid: lipid('#d8cfc4', 0.65),
    ion: ion('#b8a1e3'),
    scene: scene('#fff8ee', '#ffffff', '#ffe8f0', {
      ambientIntensity: 0.5,
      hemisphereIntensity: 0.6,
      hemisphereSky: '#ffffff',
      hemisphereGround: '#c9b8b0',
      shadows: { enabled: true, strength: 0.4, softness: 0.8 }
    })
  },
  {
    id: 'blueprint',
    name: 'Blueprint',
    description: 'Technical drawing with pale ribbons and dark outlines.',
    category: 'artistic',
    protein: {
      type: 'cartoon',
      color: { name: 'ss' },
      ss: ss('#e6f4ff', '#a9d6ff', '#78b9f2'),
      material: mat('Goodsell', {
        outlinesEnabled: true,
        outlineColor: '#082f63',
        outlineWidth: 0.1,
        useGoodsellLighting: false
      }),
      props: { coilWidth: 0.2 }
    },
    nucleic: {
      type: 'tube',
      color: '#cce8ff',
      material: mat('Goodsell', {
        outlinesEnabled: true,
        outlineColor: '#082f63',
        outlineWidth: 0.1,
        useGoodsellLighting: false
      })
    },
    ligands: ['#ffffff', '#ffe08a'],
    lipid: lipid('#4f83b8', 0.6),
    ion: ion('#cce8ff'),
    scene: scene('#0b3d78', '#ffffff', '#ffffff', {
      ambientIntensity: 1.1,
      hemisphereIntensity: 0.9
    })
  },
  {
    id: 'large-overview',
    name: 'Large system overview',
    description: 'Fast, simple tubes with lipids as small points and ions as spheres.',
    category: 'large',
    protein: {
      type: 'tube',
      color: { name: 'style-ocean' },
      material: mat('Matte'),
      props: { tubeRadius: 0.55, quality: 1 }
    },
    nucleic: {
      type: 'tube',
      color: '#f7d08a',
      material: mat('Matte'),
      props: { tubeRadius: 0.7, quality: 1 }
    },
    ligands: ['#ff4d6d', '#ffb703', '#00f5d4'],
    lipid: points('#52677a', 2),
    ion: ion('#cbd5e1'),
    water: hidden,
    scene: scene('#12161d', '#ffffff', '#dbeafe', { ambientIntensity: 0.9 })
  },
  {
    id: 'large-backbone-skin',
    name: 'Large backbone skin',
    description: 'Quick backbone skin with a sparse point membrane.',
    category: 'large',
    protein: {
      type: 'skin',
      color: { name: 'style-large' },
      material: mat('Plastic'),
      props: { skinShrink: 0.5, skinSource: 'backbone', quality: 1 }
    },
    nucleic: {
      type: 'skin',
      color: '#4cc9f0',
      material: mat('Plastic'),
      props: { skinShrink: 0.5, skinSource: 'backbone', quality: 1 }
    },
    ligands: ['#7bf1a8', '#ffffff', '#00f5d4'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.75 } },
    lipid: points('#3f5368', 1.5),
    ion: ion('#c4b5fd'),
    water: hidden,
    scene: scene('#0d111b', '#ffffff', '#c4b5fd')
  },
  {
    id: 'large-assembly',
    name: 'Large assembly',
    description: 'Each chain in its own color, with simplified surroundings.',
    category: 'large',
    protein: {
      type: 'cartoon',
      color: { name: 'chain' },
      material: mat('Plastic'),
      props: { quality: 1, coilWidth: 0.18 }
    },
    nucleic: {
      type: 'tube',
      color: '#f8fafc',
      material: mat('Plastic'),
      props: { quality: 1 }
    },
    ligands: ['#ffffff', '#fde047'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.85 } },
    lipid: points('#a8b3bf', 1.5),
    ion: ion('#64748b'),
    water: hidden,
    scene: scene('#f3f4f6', '#ffffff', '#e0e7ff', {
      ambientIntensity: 0.8,
      hemisphereGround: '#777788'
    })
  },
  {
    id: 'large-constellation',
    name: 'Constellation',
    description: 'A fast field of colored points, with bright ligands.',
    category: 'large',
    protein: {
      type: 'points',
      color: { name: 'style-constellation' },
      material: mat('Matte'),
      props: { pointSize: 4, quality: 1 }
    },
    nucleic: points('#ffd166', 4),
    ligands: ['#ffffff', '#d9ff66', '#ff9e00'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.8 } },
    lipid: points('#34466b', 1.5),
    ion: ion('#fff3b0'),
    water: hidden,
    scene: scene('#02040c', '#ffffff', '#818cf8', { ambientIntensity: 1.1 })
  },
  {
    id: 'prism',
    name: 'Prism',
    description: 'A flowing rainbow of glossy ribbons.',
    category: 'artistic',
    protein: {
      type: 'cartoon',
      color: { name: 'style-prism' },
      material: mat('Shiny', { metalness: 0.15, roughness: 0.2 }),
      props: { helixWidth: 1.25, sheetWidth: 1.1, coilWidth: 0.24 }
    },
    nucleic: { type: 'tube', color: { name: 'style-prism' }, material: mat('Shiny') },
    ligands: ['#ffffff', '#f8fafc'],
    lipid: lipid('#4b5563', 0.45),
    ion: ion('#e5e7eb'),
    scene: scene('#0b0b14', '#ffffff', '#e0e7ff', {
      shadows: { enabled: true, strength: 0.45, softness: 0.6 }
    })
  },
  {
    id: 'deep-ocean',
    name: 'Deep ocean',
    description: 'Translucent turquoise skin with glowing coral ligands.',
    category: 'artistic',
    protein: {
      type: 'skin',
      color: { name: 'style-ocean' },
      material: mat('Shiny', { metalness: 0.1, roughness: 0.25 }),
      opacity: 0.55,
      props: { skinShrink: 0.35, skinSource: 'backbone' }
    },
    ligands: ['#ff7b54', '#ff4f81', '#ffd166'],
    ligandStyle: {
      type: 'ball-stick',
      material: mat('Glowing', {
        emissiveIntensity: 1.2,
        glowEmitLight: true,
        glowLightIntensity: 120,
        glowLightDistance: 28,
        glowLightDecay: 1.6,
        glowMaxLights: 8,
        glowAtomFilter: 'non_hydrogen',
        glowPreset: true
      }),
      props: { atomScale: 1.4, bondScale: 1.4 }
    },
    lipid: points('#164e63', 2),
    ion: ion('#67e8f9'),
    water: hidden,
    scene: scene('#021526', '#bff7ff', '#38bdf8', {
      ambientIntensity: 0.6,
      hemisphereSky: '#67e8f9',
      hemisphereGround: '#031b36'
    })
  },
  {
    id: 'molten-lava',
    name: 'Molten lava',
    description: 'Fiery red, orange and yellow skin on charcoal.',
    category: 'artistic',
    protein: {
      type: 'skin',
      color: { name: 'style-lava' },
      material: mat('Plastic', { roughness: 0.38, emissiveIntensity: 0.25 }),
      props: { skinShrink: 0.6, skinSource: 'backbone' }
    },
    ligands: ['#e2e8f0', '#67e8f9'],
    lipid: lipid('#44403c', 0.5),
    ion: ion('#fbbf24'),
    scene: scene('#120c0a', '#fff1d6', '#ff6b35', {
      ambientIntensity: 0.4,
      hemisphereIntensity: 0.5,
      hemisphereSky: '#ffcf99',
      hemisphereGround: '#3b0a0a',
      shadows: { enabled: true, strength: 0.7, softness: 0.4 }
    })
  },
  {
    id: 'pop-art',
    name: 'Pop art',
    description: 'Bold primary colors with thick comic outlines.',
    category: 'artistic',
    protein: {
      type: 'cartoon',
      color: { name: 'style-comic' },
      material: mat('Goodsell', {
        outlinesEnabled: true,
        outlineColor: '#111111',
        outlineWidth: 0.2,
        useGoodsellLighting: false
      }),
      props: { helixWidth: 1.3, sheetWidth: 1.15, coilWidth: 0.28 }
    },
    nucleic: {
      type: 'tube',
      color: '#af52de',
      material: mat('Goodsell', {
        outlinesEnabled: true,
        outlineColor: '#111111',
        outlineWidth: 0.2,
        useGoodsellLighting: false
      })
    },
    ligands: ['#ffffff', '#00e5a8'],
    ligandStyle: {
      type: 'ball-stick',
      material: mat('Goodsell', {
        outlinesEnabled: true,
        outlineColor: '#111111',
        outlineWidth: 0.14,
        useGoodsellLighting: false
      })
    },
    lipid: lipid('#a3a3a3', 0.5),
    ion: ion('#ffffff'),
    scene: scene('#fff1b8', '#ffffff', '#ffffff', {
      ambientIntensity: 1.1,
      hemisphereIntensity: 0.9
    })
  },
  {
    id: 'pearl',
    name: 'Iridescent pearl',
    description: 'Luminous pearly skin with soft pink and blue light.',
    category: 'artistic',
    protein: {
      type: 'skin',
      color: { name: 'style-pearl' },
      material: mat('Shiny', { metalness: 0.35, roughness: 0.18 }),
      props: { skinShrink: 0.45, skinSource: 'backbone' }
    },
    ligands: ['#7c3aed', '#0d9488', '#e11d48'],
    ligandStyle: { type: 'vdw', material: mat('Shiny'), props: { atomScale: 0.85 } },
    lipid: lipid('#b8aeb8', 0.45),
    ion: ion('#8b5cf6'),
    scene: scene('#3b3150', '#ffd6ec', '#a5f3fc', {
      ambientIntensity: 0.55,
      hemisphereSky: '#ffffff',
      hemisphereGround: '#8b5cf6',
      directionalLights: [
        light([-6, 10, 12], 2.0, '#fff0f6'),
        light([10, 2, 7], 1.5, '#67e8f9'),
        light([-8, -4, -6], 1.3, '#f0abfc')
      ]
    })
  },
  {
    id: 'patina',
    name: 'Copper patina',
    description: 'Metallic copper and verdigris tubes on dark green.',
    category: 'artistic',
    protein: {
      type: 'tube',
      color: { name: 'style-copper' },
      material: mat('Metallic', { metalness: 0.5, roughness: 0.28 }),
      props: { tubeRadius: 0.95 }
    },
    ligands: ['#fef3c7', '#ffffff'],
    ligandStyle: { type: 'vdw', props: { atomScale: 0.8 } },
    lipid: lipid('#36534d', 0.5),
    ion: ion('#d97745'),
    scene: scene('#0b1f1c', '#fff4e6', '#99f6e4', {
      ambientIntensity: 0.85,
      hemisphereIntensity: 0.9,
      hemisphereSky: '#e6fff8',
      hemisphereGround: '#6b3f2a'
    })
  },
  {
    id: 'large-neon',
    name: 'Large system neon',
    description: 'Bright, lightweight tubes for big assemblies on black.',
    category: 'large',
    protein: {
      type: 'tube',
      color: { name: 'style-neon' },
      material: mat('Glowing', { emissiveIntensity: 0.55, glowEmitLight: false }),
      props: { tubeRadius: 0.65, quality: 1 }
    },
    ligands: ['#ffffff', '#ffe600'],
    lipid: points('#3b3054', 1.5),
    ion: ion('#ffffff'),
    water: hidden,
    scene: scene('#000000', '#ffffff', '#ffffff', { ambientIntensity: 0.8 })
  },
  {
    id: 'large-electron-microscopy',
    name: 'Large electron microscopy',
    description: 'Fast grayscale density built around the backbone.',
    category: 'large',
    protein: {
      type: 'surface',
      color: '#bdbdbd',
      material: mat('Matte', { roughness: 0.85 }),
      props: { surfaceInflate: 0.5, surfaceSource: 'backbone', surfaceSubdivision: 2, quality: 1 }
    },
    ligands: ['#e0e0e0'],
    ligandStyle: {
      type: 'vdw',
      color: '#e0e0e0',
      material: mat('Matte'),
      props: { atomScale: 0.8 }
    },
    lipid: hidden,
    ion: ion('#b0b0b0'),
    water: hidden,
    scene: scene('#101010', '#ffffff', '#d0d0d0', {
      ambientIntensity: 0.4,
      hemisphereIntensity: 0.65,
      hemisphereSky: '#ffffff',
      hemisphereGround: '#202020',
      directionalLights: [light([-7, 10, 11], 2.1), light([8, -2, 6], 0.45)]
    })
  }
]

/** @param {string} type @param {string | { name: string }} color @param {string} finish @param {Record<string, any>} [props] @returns {GroupStyle} */
const finished = (type, color, finish, props = {}) => ({
  type,
  color,
  material: mat(finish),
  props
})

/** @param {number} [scale] @param {string} [finish] @returns {Partial<GroupStyle>} */
const spheres = (scale = 0.85, finish = 'Shiny') => ({
  type: 'vdw',
  material: mat(finish),
  props: { atomScale: scale }
})

const contourScene = () =>
  scene('#050505', '#ffffff', '#ffffff', {
    ambientIntensity: 0.5,
    hemisphereSky: '#ffffff',
    hemisphereGround: '#202020',
    shadows: { enabled: false, strength: 0, softness: 0.5 }
  })

/** @type {GroupStyle} */
const contourLigands = {
  type: 'vdw',
  color: '#f2f2f2',
  material: mat('Contour'),
  props: { atomScale: 1 }
}

ARTISTIC_STYLES.push(
  {
    id: 'electron-microscopy',
    name: 'Electron microscopy',
    description: 'Bright contours around the skin, with velvet ligands colored by residue.',
    category: 'featured',
    protein: finished('skin', '#e5e5e5', 'Contour', { skinShrink: 0.65, skinSource: 'atoms' }),
    ligands: ['#f2f2f2'],
    ligandStyle: {
      type: 'vdw',
      color: { name: 'cpk-resid' },
      material: mat('Velvet'),
      props: { atomScale: 1 }
    },
    lipid: { ...lipid('#a3a3a3', 0.8), material: mat('Contour') },
    ion: { ...ion('#d4d4d4'), material: mat('Contour') },
    water: hidden,
    scene: contourScene()
  },
  {
    id: 'clear-glass',
    name: 'Clear glass',
    description: 'Transparent blue glass revealing colorful space-filling ligands.',
    category: 'studio',
    protein: finished('surface', '#38bdf8', 'Glass', {
      surfaceInflate: 0.3,
      surfaceSource: 'atoms',
      surfaceSubdivision: 3
    }),
    nucleic: finished('surface', '#c4b5fd', 'Glass', {
      surfaceInflate: 0.3,
      surfaceSource: 'atoms',
      surfaceSubdivision: 3
    }),
    ligands: ['#fb923c', '#f43f5e', '#a3e635'],
    ligandStyle: spheres(0.9),
    lipid: lipid('#64748b', 0.35),
    ion: ion('#fde68a'),
    water: hidden,
    scene: scene('#08111f', '#ffffff', '#bae6fd', {
      shadows: { enabled: false, strength: 0, softness: 0.5 }
    })
  },
  {
    id: 'frosted-glass',
    name: 'Frosted glass',
    description: 'Milky frosted surface with warm jelly-like ligands.',
    category: 'studio',
    protein: finished('surface', '#dbeafe', 'Frosted glass', {
      surfaceInflate: 0.3,
      surfaceSource: 'atoms',
      surfaceSubdivision: 3
    }),
    ligands: ['#f97316', '#ec4899', '#8b5cf6'],
    ligandStyle: spheres(0.9, 'Jelly'),
    lipid: points('#94a3b8', 2),
    ion: ion('#f59e0b'),
    water: hidden,
    scene: scene('#263449', '#ffffff', '#e0f2fe', {
      shadows: { enabled: false, strength: 0, softness: 0.5 }
    })
  },
  {
    id: 'soap-bubble',
    name: 'Soap bubble',
    description: 'Rainbow thin-film colors that change as the molecule turns.',
    category: 'studio',
    protein: finished('skin', '#d8e8ff', 'Iridescent', {
      skinShrink: 0.55,
      skinSource: 'backbone'
    }),
    ligands: ['#ffffff', '#fef3c7'],
    ligandStyle: spheres(0.85, 'Chrome'),
    lipid: lipid('#64748b', 0.4),
    ion: ion('#f5d0fe'),
    water: hidden,
    scene: scene('#100c1d', '#ffffff', '#f0abfc')
  },
  {
    id: 'hologram',
    name: 'Hologram',
    description: 'Cyan projection with glowing edges and fine scan lines.',
    category: 'studio',
    protein: finished('skin', '#22d3ee', 'Hologram', { skinShrink: 0.5, skinSource: 'atoms' }),
    nucleic: finished('skin', '#e879f9', 'Hologram', { skinShrink: 0.5, skinSource: 'atoms' }),
    ligands: ['#ff4fd8', '#ffe14d', '#a3ff6b'],
    ligandStyle: spheres(0.8, 'Jelly'),
    lipid: points('#155e75', 2),
    ion: ion('#67e8f9'),
    water: hidden,
    scene: scene('#01070d', '#ffffff', '#22d3ee', {
      shadows: { enabled: false, strength: 0, softness: 0.5 }
    })
  },
  {
    id: 'liquid-chrome',
    name: 'Liquid chrome',
    description: 'Mirror-polished silver ribbons reflecting a studio.',
    category: 'studio',
    protein: finished('cartoon', '#e2e8f0', 'Chrome', {
      helixWidth: 1.25,
      sheetWidth: 1.1,
      coilWidth: 0.25
    }),
    nucleic: finished('tube', '#dbeafe', 'Chrome', { tubeRadius: 0.9 }),
    ligands: ['#ef4444', '#f59e0b', '#3b82f6'],
    ligandStyle: {
      type: 'vdw',
      material: mat('Chrome', { roughness: 1 }),
      props: { atomScale: 0.85 }
    },
    lipid: lipid('#52525b', 0.5),
    ion: { ...ion('#e5e7eb'), material: mat('Chrome', { roughness: 1 }) },
    scene: scene('#18181b', '#ffffff', '#dbeafe', {
      shadows: { enabled: true, strength: 0.45, softness: 0.6 }
    })
  },
  {
    id: 'velvet',
    name: 'Royal velvet',
    description: 'Soft wine and violet fabric with a delicate sheen.',
    category: 'studio',
    protein: finished('skin', { name: 'style-velvet' }, 'Velvet', {
      skinShrink: 0.45,
      skinSource: 'backbone'
    }),
    ligands: ['#f6d58e', '#fde68a', '#ffffff'],
    ligandStyle: spheres(0.9, 'Velvet'),
    lipid: lipid('#4c1d3d', 0.45),
    ion: ion('#f6d58e', 'Velvet'),
    scene: scene('#120a12', '#fff1f2', '#f9a8d4')
  },
  {
    id: 'gummy',
    name: 'Gummy jelly',
    description: 'Soft, translucent-looking candy with a glossy coat.',
    category: 'studio',
    protein: finished('skin', { name: 'style-gummy' }, 'Jelly', {
      skinShrink: 0.4,
      skinSource: 'backbone'
    }),
    ligands: ['#7c3aed', '#0284c7', '#16a34a'],
    ligandStyle: spheres(1, 'Jelly'),
    lipid: lipid('#d6a77a', 0.5),
    ion: ion('#ffffff'),
    scene: scene('#fff4e6', '#ffffff', '#ffe4e6', {
      shadows: { enabled: true, strength: 0.35, softness: 0.9 }
    })
  },
  {
    id: 'marble',
    name: 'Sculpted marble',
    description: 'Polished green and ivory marble with natural veins.',
    category: 'studio',
    protein: finished('skin', { name: 'style-marble' }, 'Marble', {
      skinShrink: 0.4,
      skinSource: 'backbone'
    }),
    ligands: ['#d4a017', '#b45309'],
    ligandStyle: spheres(0.9, 'Marble'),
    lipid: lipid('#78716c', 0.45),
    ion: ion('#d4a017', 'Marble'),
    scene: scene('#1c1917', '#fffbeb', '#d6d3d1', {
      shadows: { enabled: true, strength: 0.5, softness: 0.7 }
    })
  },
  {
    id: 'soft-glass',
    name: 'Soft glass',
    description: 'Rough glass tubes at the highest quality, with space-filling ligands.',
    category: 'studio',
    protein: {
      ...finished('tube', '#7dd3fc', 'Glass', { tubeRadius: 1, quality: 5 }),
      material: mat('Glass', { roughness: 0.88 })
    },
    nucleic: {
      ...finished('tube', '#c4b5fd', 'Glass', { tubeRadius: 1, quality: 5 }),
      material: mat('Glass', { roughness: 0.88 })
    },
    ligands: ['#fb923c', '#f43f5e', '#a3e635'],
    ligandStyle: spheres(1),
    lipid: lipid('#64748b', 0.35),
    ion: ion('#a855f7'),
    water: hidden,
    scene: scene('#0c0e12', '#ffffff', '#bae6fd', {
      ambientIntensity: 0.42,
      hemisphereIntensity: 0.5,
      hemisphereSky: '#dbeafe',
      hemisphereGround: '#111827',
      shadows: { enabled: false, strength: 0, softness: 0.5 }
    })
  },
  {
    id: 'large-contour',
    name: 'Large electron microscopy contours',
    description: 'Fast backbone contours for large systems, with VDW ligands.',
    category: 'large',
    protein: finished('skin', '#e5e5e5', 'Contour', {
      skinShrink: 0.5,
      skinSource: 'backbone',
      quality: 1
    }),
    ligands: ['#f2f2f2'],
    ligandStyle: contourLigands,
    lipid: hidden,
    ion: { ...ion('#d4d4d4'), material: mat('Contour') },
    water: hidden,
    scene: contourScene()
  },
  {
    id: 'large-glass',
    name: 'Large system glass',
    description: 'Lightweight glass tubes around space-filling ligands.',
    category: 'large',
    protein: finished('tube', { name: 'style-ice' }, 'Glass', { tubeRadius: 1.1, quality: 1 }),
    ligands: ['#fb7185', '#fbbf24', '#34d399'],
    ligandStyle: spheres(0.8),
    lipid: points('#334155', 1.5),
    ion: ion('#c4b5fd'),
    water: hidden,
    scene: scene('#0b1020', '#ffffff', '#c4b5fd', {
      shadows: { enabled: false, strength: 0, softness: 0.5 }
    })
  }
)
