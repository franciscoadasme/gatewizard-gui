/**
 * Procedural finishes inspired by Blender materials. The preset name is stored
 * with the view, so saved sessions, custom styles and animations keep it.
 * @type {Record<string, { values: [number, number, number], description: string, transparent?: boolean }>}
 */
export const MATERIAL_EFFECTS = {
  Contour: {
    values: [0, 0.8, 0],
    description: 'Light edges around every atom or shape, with darker centers.'
  },
  Glass: {
    values: [0, 0.08, 0],
    description: 'Clear tinted glass with bright reflections and stronger edges.',
    transparent: true
  },
  'Frosted glass': {
    values: [0, 0.55, 0],
    description: 'Soft, cloudy glass that lets inner structures show through.',
    transparent: true
  },
  Iridescent: {
    values: [0.35, 0.18, 0],
    description: 'Thin-film colors that shift as the view changes.'
  },
  Hologram: {
    values: [0, 0.3, 0],
    description: 'Translucent projection with glowing edges and fine scan lines.',
    transparent: true
  },
  Chrome: {
    values: [1, 0.12, 0],
    description: 'Polished metal reflecting a studio environment.'
  },
  Velvet: {
    values: [0, 0.9, 0],
    description: 'Soft fabric with a bright, fuzzy sheen along the edges.'
  },
  Jelly: {
    values: [0, 0.22, 0],
    description: 'Soft, waxy surface with light scattering beneath a glossy coat.'
  },
  Marble: {
    values: [0, 0.25, 0],
    description: 'Polished stone with flowing veins and fine mineral texture.'
  }
}

/** @param {unknown} preset @returns {boolean} */
export function isMaterialEffect(preset) {
  return (
    typeof preset === 'string' && Object.prototype.hasOwnProperty.call(MATERIAL_EFFECTS, preset)
  )
}
