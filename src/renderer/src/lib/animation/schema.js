/** @typedef {import('./easing.js').AnimationEasingKind} AnimationEasingKind */

import { reconcileViewTracks } from './tracks.js'
import { DEFAULT_EASING_KIND, normalizeBezier, normalizeEasingKind } from './easing.js'
import { normalizeFadeSettings } from './fade.js'
import { normalizeSkinShrink, normalizeSkinSource } from '../viewer/skinSettings.js'
import { DEFAULT_ANIMATION_EXPORT_FORMAT, coerceExportFormat } from './exportFormats.js'
import { normalizeStructuresMeta } from '../visualizeStructures.js'
import { normalizeVisibilityGroups } from '../visualizeGroups.js'
import {
  labelTracksFromCameraKeys,
  labelTracksHaveKeys,
  migrateKeyframesToChannelTracks,
  normalizeCameraTrack,
  normalizeLabelKeyTracks,
  normalizeStructureTracks,
  normalizeViewKeyTracks,
  projectHasChannelTracks
} from './channelTracks.js'

/**
 * @typedef {Object} AnimationCameraFraming
 * @property {[number, number, number]} center
 * @property {number} extent
 * @property {number} framingZoom
 */

/**
 * @typedef {Object} AnimationCameraPose
 * @property {[number, number, number]} position
 * @property {[number, number, number]} target
 * @property {[number, number, number]} up
 * @property {number} zoom
 * @property {AnimationCameraFraming} [framing]
 */

/**
 * @typedef {Object} AnimationViewport
 * @property {boolean} [axesVisible]
 * @property {boolean} [axesLinesVisible]
 */

/**
 * @typedef {Object} SerializedAtomLabel
 * @property {string} id
 * @property {number} atomIndex
 * @property {string} text
 * @property {string} [structureId]
 * @property {number} [size]
 * @property {string} [color]
 * @property {string} [background]
 * @property {number} [backgroundOpacity]
 * @property {number} [padding]
 * @property {number} [radius]
 * @property {number} [offsetY]
 * @property {'up' | 'down' | 'left' | 'right'} [liftDir]
 * @property {number} [screenDX] runtime/interpolated screen offset X (px)
 * @property {number} [screenDY] runtime/interpolated screen offset Y (px)
 * @property {boolean} [visible]
 * @property {boolean} [fadeEnabled]
 * @property {number} [fadeIn_s]
 * @property {number} [fadeOut_s]
 * @property {import('./easing.js').AnimationEasingKind} [fadeInEasing]
 * @property {import('./easing.js').AnimationEasingKind} [fadeOutEasing]
 * @property {[number, number, number, number]} [fadeInBezier]
 * @property {[number, number, number, number]} [fadeOutBezier]
 */

/**
 * @typedef {Object} SerializedMeasurement
 * @property {string} id
 * @property {'distance' | 'angle' | 'dihedral'} type
 * @property {number[]} atomIndices
 * @property {string} [structureId]
 * @property {string} [color]
 * @property {number} [size]
 * @property {number} [lineWidth]
 * @property {string} [background]
 * @property {number} [backgroundOpacity]
 * @property {number} [padding]
 * @property {number} [radius]
 * @property {number} [offsetY]
 * @property {'up' | 'down' | 'left' | 'right'} [liftDir]
 * @property {number} [screenDX] runtime/interpolated screen offset X (px)
 * @property {number} [screenDY] runtime/interpolated screen offset Y (px)
 * @property {boolean} [visible]
 * @property {boolean} [fadeEnabled]
 * @property {number} [fadeIn_s]
 * @property {number} [fadeOut_s]
 * @property {import('./easing.js').AnimationEasingKind} [fadeInEasing]
 * @property {import('./easing.js').AnimationEasingKind} [fadeOutEasing]
 * @property {[number, number, number, number]} [fadeInBezier]
 * @property {[number, number, number, number]} [fadeOutBezier]
 */

/**
 * @typedef {Object} SerializedView
 * @property {string} id
 * @property {string} [structureId]
 * @property {string} [componentKey]
 * @property {string} selection
 * @property {string} baseSelection
 * @property {{ type: string }} representation
 * @property {boolean} visible
 * @property {{ name: string, color?: string }} colorScheme
 * @property {Record<string, string> | null} [ssColors]
 * @property {Record<string, unknown>} material
 * @property {number} [helixWidth]
 * @property {number} [sheetWidth]
 * @property {number} [coilWidth]
 * @property {number} [tubeRadius]
 * @property {number} [atomScale]
 * @property {number} [bondScale]
 * @property {number} [pointSize]
 * @property {number} [quality]
 * @property {number} [meshSegments]
 * @property {boolean} [showMultipleBonds]
 * @property {number} [stickRoundness]
 * @property {'uniform' | 'atoms'} [bondColorMode]
 * @property {string} [bondColor]
 * @property {number} [surfaceInflate]
 * @property {'atoms' | 'backbone'} [surfaceSource]
 * @property {number} [skinShrink]
 * @property {'atoms' | 'backbone'} [skinSource]
 * @property {number} [surfaceSubdivision]
 * @property {number} [trajSmooth]
 * @property {boolean} [trajSmoothRestoreH] After Traj smooth, place hydrogens on smoothed parents
 * @property {boolean} [selectionEachFrame] Re-evaluate MDAnalysis selection each traj frame
 * @property {boolean} [fadeEnabled]
 * @property {number} [fadeIn_s]
 * @property {number} [fadeOut_s]
 * @property {import('./easing.js').AnimationEasingKind} [fadeInEasing]
 * @property {import('./easing.js').AnimationEasingKind} [fadeOutEasing]
 * @property {[number, number, number, number]} [fadeInBezier]
 * @property {[number, number, number, number]} [fadeOutBezier]
 * @property {number} [opacity] Base representation opacity 0–1 (animation fade multiplies this)
 * @property {{
 *   enabled?: boolean,
 *   mode?: 'camera' | 'world',
 *   axis?: 'x' | 'y' | 'z',
 *   near?: number,
 *   far?: number
 * }} [clip] Per-representation hard clip (camera slab or world axis)
 */

/**
 * @typedef {Object} AnimationKeyframe
 * @property {string} id
 * @property {string} [name]
 * @property {number} time_s
 * @property {number} [hold_s]
 * @property {AnimationEasingKind} [easing]
 * @property {[number, number, number, number]} [easingBezier]
 * @property {AnimationEasingKind} [cameraEasing]
 * @property {[number, number, number, number]} [cameraEasingBezier]
 * @property {AnimationEasingKind} [motionEasing]
 * @property {[number, number, number, number]} [motionEasingBezier]
 * @property {Record<string, { easing: AnimationEasingKind, easingBezier?: [number, number, number, number] }>} [motionEasings]
 *   Per-structureId molecule motion curve into this keyframe.
 * @property {AnimationCameraPose} camera
 * @property {SerializedView[]} views
 * @property {Record<string, unknown>} scene
 * @property {AnimationViewport} [viewport]
 * @property {SerializedAtomLabel[]} [labels]
 * @property {SerializedMeasurement[]} [measurements]
 * @property {{ indices: number[], xyz: number[] } | null} [coordPatch]
 *   Sparse absolute coordinates for atoms that differ from the project base pose
 *   (legacy single-structure / primary structure). Prefer ``coordPatches`` when multi-structure.
 * @property {Record<string, { indices: number[], xyz: number[] }> | null} [coordPatches]
 *   Per-structureId sparse absolute coordinates (v5+).
 * @property {number} [trajFrame]
 *   Logical trajectory playhead for this keyframe (inherited from the previous
 *   keyframe when omitted).
 */

/**
 * @typedef {'16:9' | '9:16' | '4:3' | '3:4' | '1:1' | 'custom'} AnimationAspectPreset
 */

/**
 * @typedef {'mp4' | 'webm' | 'mov' | 'gif' | 'png'} AnimationExportFormat
 */

/**
 * @typedef {Object} AnimationExportFrame
 * @property {AnimationAspectPreset} aspectPreset
 * @property {number} width
 * @property {number} height
 * @property {boolean} showGuide
 * @property {AnimationExportFormat} [exportFormat]
 * @property {boolean} [transparentBg]
 * @property {number} [quality]
 */

/**
 * @typedef {Object} AnimationProject
 * @property {'gatewizard-animation'} format
 * @property {number} version
 * @property {string} name
 * @property {{ path: string, topology?: string | null }} structure
 * @property {Array<{ id?: string, path: string, topology?: string | null, sourcePath?: string, kind?: string, label?: string, ctIndex?: number | null, modelIndex?: number | null, visible?: boolean }>} [structures]
 * @property {import('../visualizeGroups.js').VisibilityGroup[]} [visibilityGroups]
 * @property {number} fps
 * @property {number} duration_s
 * @property {AnimationKeyframe[]} keyframes
 *   Legacy shared-time keyframes (migrated into channel tracks on load).
 * @property {{ keys: import('./channelTracks.js').CameraChannelKey[] }} [cameraTrack]
 * @property {Record<string, { keys: import('./channelTracks.js').StructureChannelKey[] }>} [structureTracks]
 * @property {Record<string, { keys: import('./channelTracks.js').ViewChannelKey[] }>} [viewKeyTracks]
 * @property {Record<string, { keys: import('./channelTracks.js').LabelChannelKey[] }>} [labelKeyTracks]
 * @property {string[]} [viewTracks]
 * @property {AnimationExportFrame} [exportFrame]
 * @property {string} [outputFolder]
 * @property {Record<string, unknown>} [sceneDefaults]
 */

export const ANIMATION_FORMAT = 'gatewizard-animation'
/**
 * v4: optional per-keyframe sparse `coordPatch` for atom motion.
 * v5: multi-structure ``structures[]``, ``structureId`` on views, per-structure ``coordPatches``.
 * v6: ordered ``visibilityGroups`` for the Representations panel.
 * v7: keyframe ``trajFrame`` + per-view ``trajSmooth``; structures may include ``trajectory``.
 * v8: independent channel tracks (cameraTrack, structureTracks, viewKeyTracks).
 */
export const ANIMATION_VERSION = 8
export const DEFAULT_FPS = 30
export const DEFAULT_EASING = DEFAULT_EASING_KIND

/** @type {Record<AnimationAspectPreset, { width: number, height: number }>} */
export const EXPORT_ASPECT_PRESETS = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '4:3': { width: 1440, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
  '1:1': { width: 1080, height: 1080 },
  custom: { width: 1920, height: 1080 }
}

/** Quality 1–5. 2 draws at 2× and saves the requested size. */
export function normalizeExportQuality(value, fallback = 2) {
  const n = Number(value)
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? n : fallback
}

/** @returns {AnimationExportFrame} */
export function defaultExportFrame() {
  return {
    aspectPreset: '16:9',
    width: 1920,
    height: 1080,
    showGuide: true,
    exportFormat: DEFAULT_ANIMATION_EXPORT_FORMAT,
    transparentBg: false,
    quality: 2
  }
}

/**
 * @param {unknown} raw
 * @returns {AnimationExportFrame}
 */
export function normalizeExportFrame(raw) {
  const d = defaultExportFrame()
  const r = /** @type {Record<string, unknown>} */ (raw ?? {})
  const preset =
    typeof r.aspectPreset === 'string' && r.aspectPreset in EXPORT_ASPECT_PRESETS
      ? /** @type {AnimationAspectPreset} */ (r.aspectPreset)
      : d.aspectPreset
  const presetSize = EXPORT_ASPECT_PRESETS[preset]
  const width =
    typeof r.width === 'number' && r.width > 0
      ? Math.round(r.width)
      : preset === 'custom'
        ? d.width
        : presetSize.width
  const height =
    typeof r.height === 'number' && r.height > 0
      ? Math.round(r.height)
      : preset === 'custom'
        ? d.height
        : presetSize.height
  return {
    aspectPreset: preset,
    width,
    height,
    showGuide: r.showGuide !== false,
    exportFormat: coerceExportFormat(r.exportFormat, r.transparentBg === true),
    transparentBg: r.transparentBg === true,
    quality: normalizeExportQuality(r.quality)
  }
}

/**
 * @param {Partial<AnimationProject>} [overrides]
 * @returns {AnimationProject}
 */
export function createEmptyProject(overrides = {}) {
  return {
    format: ANIMATION_FORMAT,
    version: ANIMATION_VERSION,
    name: 'Untitled animation',
    structure: { path: '', topology: null },
    structures: [],
    visibilityGroups: [],
    fps: DEFAULT_FPS,
    duration_s: 10,
    keyframes: [],
    cameraTrack: { keys: [] },
    structureTracks: {},
    viewKeyTracks: {},
    labelKeyTracks: {},
    viewTracks: [],
    exportFrame: defaultExportFrame(),
    outputFolder: '',
    sceneDefaults: {},
    ...overrides
  }
}

/**
 * @param {unknown} data
 * @returns {AnimationProject}
 */
export function normalizeProject(data) {
  const raw = /** @type {Record<string, unknown>} */ (data ?? {})
  if (raw.format !== ANIMATION_FORMAT) {
    throw new Error('Not a GateWizard animation file (expected format gatewizard-animation)')
  }
  const keyframes = Array.isArray(raw.keyframes) ? raw.keyframes : []
  const structures = normalizeStructuresMeta(raw.structures ?? raw.structure)
  const primary = structures[0] || { path: '', topology: null }
  const project = createEmptyProject({
    name: typeof raw.name === 'string' ? raw.name : 'Animation',
    structure: {
      path: primary.path || '',
      topology: primary.topology ?? null
    },
    structures,
    visibilityGroups: normalizeVisibilityGroups(raw.visibilityGroups),
    fps: typeof raw.fps === 'number' && raw.fps > 0 ? raw.fps : DEFAULT_FPS,
    duration_s:
      typeof raw.duration_s === 'number' && raw.duration_s > 0
        ? raw.duration_s
        : Math.max(10, ...keyframes.map((k) => /** @type {AnimationKeyframe} */ (k).time_s ?? 0)),
    keyframes: keyframes.map((k, i) => normalizeKeyframe(k, i)),
    viewTracks: Array.isArray(raw.viewTracks)
      ? raw.viewTracks.map(String)
      : undefined,
    exportFrame: normalizeExportFrame(raw.exportFrame),
    outputFolder: typeof raw.outputFolder === 'string' ? raw.outputFolder : '',
    sceneDefaults:
      raw.sceneDefaults && typeof raw.sceneDefaults === 'object'
        ? /** @type {Record<string, unknown>} */ (raw.sceneDefaults)
        : {}
  })
  // Migrate v1–v4 views: assign primary structureId when missing
  const primaryId = primary.id
  if (primaryId) {
    for (const kf of project.keyframes) {
      kf.views = (kf.views || []).map((v) =>
        v.structureId ? v : { ...v, structureId: primaryId }
      )
      // Lift legacy single-structure motion onto per-structure maps.
      if (!kf.coordPatches?.[primaryId] && kf.coordPatch) {
        kf.coordPatches = { ...(kf.coordPatches || {}), [primaryId]: kf.coordPatch }
      }
      if ((!kf.motionEasings || !Object.keys(kf.motionEasings).length) && kf.motionEasing) {
        kf.motionEasings = {
          [primaryId]: {
            easing: kf.motionEasing,
            ...(kf.motionEasing === 'bezier' && kf.motionEasingBezier
              ? { easingBezier: kf.motionEasingBezier }
              : {})
          }
        }
      }
    }
  }
  const hasChannels =
    projectHasChannelTracks({
      cameraTrack: raw.cameraTrack,
      structureTracks: raw.structureTracks,
      viewKeyTracks: raw.viewKeyTracks,
      labelKeyTracks: raw.labelKeyTracks
    }) ||
    (Array.isArray(/** @type {any} */ (raw.cameraTrack)?.keys) &&
      /** @type {any} */ (raw.cameraTrack).keys.length > 0)

  if (
    hasChannels ||
    raw.cameraTrack ||
    raw.structureTracks ||
    raw.viewKeyTracks ||
    raw.labelKeyTracks
  ) {
    project.cameraTrack = normalizeCameraTrack(raw.cameraTrack)
    project.structureTracks = normalizeStructureTracks(raw.structureTracks)
    project.viewKeyTracks = normalizeViewKeyTracks(raw.viewKeyTracks)
    project.labelKeyTracks = normalizeLabelKeyTracks(raw.labelKeyTracks)
  }
  if (!projectHasChannelTracks(project) && project.keyframes.length) {
    const migrated = migrateKeyframesToChannelTracks(project.keyframes, primaryId ?? null)
    project.cameraTrack = migrated.cameraTrack
    project.structureTracks = migrated.structureTracks
    project.viewKeyTracks = migrated.viewKeyTracks
    project.labelKeyTracks = migrated.labelKeyTracks
  }
  if (!project.cameraTrack) project.cameraTrack = { keys: [] }
  if (!project.structureTracks) project.structureTracks = {}
  if (!project.viewKeyTracks) project.viewKeyTracks = {}
  if (!project.labelKeyTracks) project.labelKeyTracks = {}
  if (!raw.labelKeyTracks && !labelTracksHaveKeys(project.labelKeyTracks)) {
    project.labelKeyTracks = labelTracksFromCameraKeys(project.cameraTrack.keys)
  }
  project.viewTracks = reconcileViewTracks(
    project.viewTracks,
    project.keyframes,
    project.viewKeyTracks
  )

  const channelTimes = [
    ...(project.cameraTrack.keys || []).map((k) => k.time_s),
    ...Object.values(project.structureTracks).flatMap((t) => (t.keys || []).map((k) => k.time_s)),
    ...Object.values(project.viewKeyTracks).flatMap((t) => (t.keys || []).map((k) => k.time_s)),
    ...Object.values(project.labelKeyTracks ?? {}).flatMap((t) => (t.keys || []).map((k) => k.time_s))
  ]
  if (channelTimes.length && !(typeof raw.duration_s === 'number' && raw.duration_s > 0)) {
    project.duration_s = Math.max(10, ...channelTimes)
  }

  return project
}

function normalizeAtomLabel(raw) {
  const l = /** @type {Record<string, unknown>} */ (raw ?? {})
  if (typeof l.id !== 'string' || typeof l.atomIndex !== 'number' || typeof l.text !== 'string') {
    return null
  }
  return {
    id: l.id,
    atomIndex: l.atomIndex,
    text: l.text,
    structureId: typeof l.structureId === 'string' ? l.structureId : undefined,
    size: typeof l.size === 'number' ? l.size : 12,
    color: typeof l.color === 'string' ? l.color : '#ffffff',
    background: typeof l.background === 'string' ? l.background : '#000000',
    backgroundOpacity:
      typeof l.backgroundOpacity === 'number' && l.backgroundOpacity >= 0
        ? Math.min(1, l.backgroundOpacity)
        : 0.75,
    padding: typeof l.padding === 'number' && l.padding >= 0 ? Math.min(24, l.padding) : 6,
    radius: typeof l.radius === 'number' && l.radius >= 0 ? Math.min(24, l.radius) : 4,
    offsetY: typeof l.offsetY === 'number' && l.offsetY >= 0 ? Math.min(80, l.offsetY) : 22,
    liftDir:
      l.liftDir === 'up' || l.liftDir === 'down' || l.liftDir === 'left' || l.liftDir === 'right'
        ? l.liftDir
        : 'up',
    visible: l.visible !== false,
    ...normalizeFadeSettings(l)
  }
}

function normalizeMeasurement(raw) {
  const m = /** @type {Record<string, unknown>} */ (raw ?? {})
  if (
    typeof m.id !== 'string' ||
    (m.type !== 'distance' && m.type !== 'angle' && m.type !== 'dihedral') ||
    !Array.isArray(m.atomIndices)
  ) {
    return null
  }
  const atomIndices = m.atomIndices.filter((i) => typeof i === 'number')
  if (!atomIndices.length) return null
  return {
    id: m.id,
    type: /** @type {'distance' | 'angle' | 'dihedral'} */ (m.type),
    atomIndices,
    structureId: typeof m.structureId === 'string' ? m.structureId : undefined,
    color: typeof m.color === 'string' ? m.color : '#facc15',
    size: typeof m.size === 'number' ? m.size : 15,
    lineWidth: typeof m.lineWidth === 'number' ? m.lineWidth : 3,
    background: typeof m.background === 'string' ? m.background : '#000000',
    backgroundOpacity:
      typeof m.backgroundOpacity === 'number' && m.backgroundOpacity >= 0
        ? Math.min(1, m.backgroundOpacity)
        : 0.75,
    padding: typeof m.padding === 'number' && m.padding >= 0 ? Math.min(24, m.padding) : 6,
    radius: typeof m.radius === 'number' && m.radius >= 0 ? Math.min(24, m.radius) : 4,
    // Default 0 so older saves keep the chip centered on the measure midpoint.
    offsetY: typeof m.offsetY === 'number' && m.offsetY >= 0 ? Math.min(80, m.offsetY) : 0,
    liftDir:
      m.liftDir === 'up' || m.liftDir === 'down' || m.liftDir === 'left' || m.liftDir === 'right'
        ? m.liftDir
        : 'up',
    visible: m.visible !== false,
    ...normalizeFadeSettings(m)
  }
}

function normalizeCamera(raw) {
  const c = /** @type {Record<string, unknown>} */ (raw ?? {})
  const position = /** @type {[number, number, number]} */ (
    Array.isArray(c.position) ? c.position : [0, 0, 100]
  )
  const target = /** @type {[number, number, number]} */ (
    Array.isArray(c.target) ? c.target : [0, 0, 0]
  )
  const up = /** @type {[number, number, number]} */ (Array.isArray(c.up) ? c.up : [0, 1, 0])
  const zoom = typeof c.zoom === 'number' ? c.zoom : 1
  const framingRaw = /** @type {Record<string, unknown> | undefined} */ (c.framing)
  const center = Array.isArray(framingRaw?.center)
    ? /** @type {[number, number, number]} */ (framingRaw.center)
    : /** @type {[number, number, number]} */ ([...target])
  return {
    position: [...position],
    target: [...target],
    up: [...up],
    zoom,
    framing: {
      center: [...center],
      extent: typeof framingRaw?.extent === 'number' ? framingRaw.extent : 50,
      framingZoom: typeof framingRaw?.framingZoom === 'number' ? framingRaw.framingZoom : zoom
    }
  }
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @returns {AnimationKeyframe}
 */
/**
 * @param {unknown} raw
 * @returns {{ indices: number[], xyz: number[] } | null}
 */
export function normalizeCoordPatch(raw) {
  if (!raw || typeof raw !== 'object') return null
  const r = /** @type {Record<string, unknown>} */ (raw)
  if (!Array.isArray(r.indices) || !Array.isArray(r.xyz)) return null
  const indices = r.indices.filter((i) => typeof i === 'number' && Number.isFinite(i)).map((i) => Math.trunc(i))
  const xyz = r.xyz.filter((n) => typeof n === 'number' && Number.isFinite(n))
  if (!indices.length || xyz.length !== indices.length * 3) return null
  return { indices, xyz: xyz.map(Number) }
}

/**
 * @param {unknown} raw
 * @returns {Record<string, { indices: number[], xyz: number[] }> | null}
 */
export function normalizeCoordPatches(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  /** @type {Record<string, { indices: number[], xyz: number[] }>} */
  const out = {}
  for (const [sid, patch] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    const n = normalizeCoordPatch(patch)
    if (n) out[sid] = n
  }
  return Object.keys(out).length ? out : null
}

/**
 * @param {unknown} raw
 * @returns {Record<string, { easing: AnimationEasingKind, easingBezier?: [number, number, number, number] }> | undefined}
 */
export function normalizeMotionEasings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  /** @type {Record<string, { easing: AnimationEasingKind, easingBezier?: [number, number, number, number] }>} */
  const out = {}
  for (const [sid, entry] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    if (!sid || !entry || typeof entry !== 'object') continue
    const e = /** @type {Record<string, unknown>} */ (entry)
    const easing = normalizeEasingKind(e.easing)
    out[sid] = {
      easing,
      ...(easing === 'bezier'
        ? { easingBezier: normalizeBezier(e.easingBezier, easing) }
        : {})
    }
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * Prefer ``coordPatches[structureId]``; fall back to legacy ``coordPatch`` for the primary id.
 * @param {AnimationKeyframe | null | undefined} kf
 * @param {string | null | undefined} structureId
 * @param {string | null | undefined} [primaryId]
 */
export function coordPatchForStructure(kf, structureId, primaryId = null) {
  if (!kf) return null
  const sid = structureId || primaryId
  if (sid && kf.coordPatches?.[sid]) return kf.coordPatches[sid]
  if (sid && primaryId && sid === primaryId && kf.coordPatch) return kf.coordPatch
  if (!sid && kf.coordPatch) return kf.coordPatch
  return null
}

/**
 * @param {AnimationKeyframe | null | undefined} kf
 * @param {string | null | undefined} structureId
 * @returns {{ easing: AnimationEasingKind, easingBezier?: [number, number, number, number] }}
 */
export function motionEasingForStructure(kf, structureId) {
  const entry = structureId && kf?.motionEasings?.[structureId]
  if (entry?.easing) {
    return {
      easing: entry.easing,
      ...(entry.easing === 'bezier' && entry.easingBezier
        ? { easingBezier: entry.easingBezier }
        : {})
    }
  }
  const easing = normalizeEasingKind(kf?.motionEasing)
  return {
    easing,
    ...(easing === 'bezier' && kf?.motionEasingBezier
      ? { easingBezier: kf.motionEasingBezier }
      : {})
  }
}

function normalizeKeyframe(raw, index) {
  const k = /** @type {Record<string, unknown>} */ (raw ?? {})
  const camera = normalizeCamera(k.camera)
  const viewportRaw = /** @type {Record<string, unknown>} */ (k.viewport ?? {})
  const easing = normalizeEasingKind(k.easing)
  const cameraEasing = normalizeEasingKind(k.cameraEasing)
  const motionEasing = normalizeEasingKind(k.motionEasing)
  const motionEasings = normalizeMotionEasings(k.motionEasings)
  const coordPatch = normalizeCoordPatch(k.coordPatch)
  const coordPatches = normalizeCoordPatches(k.coordPatches)
  return {
    id: typeof k.id === 'string' ? k.id : crypto.randomUUID(),
    name: typeof k.name === 'string' ? k.name : `Keyframe ${index + 1}`,
    time_s: typeof k.time_s === 'number' ? k.time_s : index * 2,
    hold_s: typeof k.hold_s === 'number' ? k.hold_s : 0,
    easing,
    easingBezier: easing === 'bezier' ? normalizeBezier(k.easingBezier, easing) : undefined,
    cameraEasing,
    cameraEasingBezier:
      cameraEasing === 'bezier' ? normalizeBezier(k.cameraEasingBezier, cameraEasing) : undefined,
    motionEasing,
    motionEasingBezier:
      motionEasing === 'bezier' ? normalizeBezier(k.motionEasingBezier, motionEasing) : undefined,
    ...(motionEasings ? { motionEasings } : {}),
    camera,
    views: Array.isArray(k.views) ? /** @type {SerializedView[]} */ (k.views) : [],
    scene:
      k.scene && typeof k.scene === 'object'
        ? /** @type {Record<string, unknown>} */ (k.scene)
        : {},
    viewport: {
      axesVisible: viewportRaw.axesVisible !== false,
      axesLinesVisible: viewportRaw.axesLinesVisible === true
    },
    labels: Array.isArray(k.labels)
      ? k.labels.map(normalizeAtomLabel).filter(Boolean)
      : [],
    measurements: Array.isArray(k.measurements)
      ? k.measurements.map(normalizeMeasurement).filter(Boolean)
      : [],
    ...(coordPatch ? { coordPatch } : {}),
    ...(coordPatches ? { coordPatches } : {}),
    ...(typeof k.trajFrame === 'number' && Number.isFinite(k.trajFrame)
      ? { trajFrame: Math.max(0, k.trajFrame) }
      : {})
  }
}

/**
 * Deep plain-object copy safe for Electron IPC.
 * @param {unknown} value
 */
export function toPlainJson(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * Plain JSON snapshot safe for Electron IPC (avoids Svelte $state proxy clone errors).
 * @param {AnimationProject} project
 * @param {{ path: string, topology?: string | null }} [structure]
 * @returns {AnimationProject}
 */
export function serializeAnimationProject(project, structure) {
  const structures =
    Array.isArray(project.structures) && project.structures.length
      ? project.structures
      : structure
        ? [structure]
        : project.structure
          ? [project.structure]
          : []
  return toPlainJson({
    format: ANIMATION_FORMAT,
    version: ANIMATION_VERSION,
    name: project.name,
    structure: structure ?? project.structure,
    structures,
    visibilityGroups: normalizeVisibilityGroups(project.visibilityGroups),
    fps: project.fps,
    duration_s: project.duration_s,
    viewTracks: [...(project.viewTracks ?? [])],
    exportFrame: { ...(project.exportFrame ?? defaultExportFrame()) },
    cameraTrack: {
      keys: (project.cameraTrack?.keys ?? []).map((k) => ({
        id: k.id,
        time_s: k.time_s,
        camera: {
          position: [...k.camera.position],
          target: [...k.camera.target],
          up: [...k.camera.up],
          zoom: k.camera.zoom,
          framing: k.camera.framing
            ? {
                center: [...k.camera.framing.center],
                extent: k.camera.framing.extent,
                framingZoom: k.camera.framing.framingZoom
              }
            : undefined
        },
        cameraEasing: k.cameraEasing,
        cameraEasingBezier: k.cameraEasingBezier ? [...k.cameraEasingBezier] : undefined,
        scene: k.scene ? { ...k.scene } : {},
        viewport: k.viewport ? { ...k.viewport } : undefined,
        labels: (k.labels ?? []).map((l) => ({ ...l })),
        measurements: (k.measurements ?? []).map((m) => ({
          ...m,
          atomIndices: [...(m.atomIndices ?? [])]
        }))
      }))
    },
    structureTracks: Object.fromEntries(
      Object.entries(project.structureTracks ?? {}).map(([sid, track]) => [
        sid,
        {
          keys: (track.keys ?? []).map((k) => ({
            id: k.id,
            time_s: k.time_s,
            ...(k.coordPatch?.indices?.length
              ? { coordPatch: { indices: [...k.coordPatch.indices], xyz: [...k.coordPatch.xyz] } }
              : {}),
            ...(typeof k.trajFrame === 'number' ? { trajFrame: k.trajFrame } : {}),
            motionEasing: k.motionEasing,
            motionEasingBezier: k.motionEasingBezier ? [...k.motionEasingBezier] : undefined
          }))
        }
      ])
    ),
    viewKeyTracks: Object.fromEntries(
      Object.entries(project.viewKeyTracks ?? {}).map(([vid, track]) => [
        vid,
        {
          keys: (track.keys ?? []).map((k) => ({
            id: k.id,
            time_s: k.time_s,
            view: { ...k.view, ...normalizeFadeSettings(k.view) },
            styleEasing: k.styleEasing,
            styleEasingBezier: k.styleEasingBezier ? [...k.styleEasingBezier] : undefined
          }))
        }
      ])
    ),
    labelKeyTracks: Object.fromEntries(
      Object.entries(project.labelKeyTracks ?? {}).map(([lid, track]) => [
        lid,
        {
          keys: (track.keys ?? []).map((k) => ({
            id: k.id,
            time_s: k.time_s,
            label: { ...k.label, ...normalizeFadeSettings(k.label) }
          }))
        }
      ])
    ),
    keyframes: project.keyframes.map((k) => ({
      id: k.id,
      name: k.name,
      time_s: k.time_s,
      hold_s: k.hold_s,
      easing: k.easing,
      easingBezier: k.easingBezier ? [...k.easingBezier] : undefined,
      cameraEasing: k.cameraEasing,
      cameraEasingBezier: k.cameraEasingBezier ? [...k.cameraEasingBezier] : undefined,
      motionEasing: k.motionEasing,
      motionEasingBezier: k.motionEasingBezier ? [...k.motionEasingBezier] : undefined,
      ...(k.motionEasings && Object.keys(k.motionEasings).length
        ? {
            motionEasings: Object.fromEntries(
              Object.entries(k.motionEasings).map(([sid, entry]) => [
                sid,
                {
                  easing: entry.easing,
                  ...(entry.easingBezier ? { easingBezier: [...entry.easingBezier] } : {})
                }
              ])
            )
          }
        : {}),
      camera: {
        position: [...k.camera.position],
        target: [...k.camera.target],
        up: [...k.camera.up],
        zoom: k.camera.zoom,
        framing: k.camera.framing
          ? {
              center: [...k.camera.framing.center],
              extent: k.camera.framing.extent,
              framingZoom: k.camera.framing.framingZoom
            }
          : undefined
      },
      views: k.views.map((v) => ({
        id: v.id,
        structureId: v.structureId,
        componentKey: v.componentKey,
        selection: v.selection,
        baseSelection: v.baseSelection,
        representation: { type: v.representation.type },
        visible: v.visible,
        colorScheme: { ...v.colorScheme },
        ssColors: v.ssColors ? { ...v.ssColors } : null,
        material: { ...v.material },
        helixWidth: v.helixWidth,
        sheetWidth: v.sheetWidth,
        coilWidth: v.coilWidth,
        tubeRadius: v.tubeRadius,
        atomScale: v.atomScale,
        bondScale: v.bondScale,
        pointSize: v.pointSize,
        quality: v.quality,
        meshSegments: v.meshSegments,
        showMultipleBonds: v.showMultipleBonds !== false,
        stickRoundness: v.stickRoundness,
        bondColorMode: v.bondColorMode === 'atoms' ? 'atoms' : 'uniform',
        bondColor: v.bondColor,
        surfaceInflate: v.surfaceInflate,
        surfaceSource: v.surfaceSource,
        skinShrink: normalizeSkinShrink(v.skinShrink),
        skinSource: normalizeSkinSource(v.skinSource),
        surfaceSubdivision: v.surfaceSubdivision,
        trajSmooth: v.trajSmooth,
        trajSmoothRestoreH: v.trajSmoothRestoreH !== false,
        selectionEachFrame: v.selectionEachFrame === true,
        opacity: v.opacity,
        ...normalizeFadeSettings(v)
      })),
      scene: {
        ...k.scene,
        directionalLights: Array.isArray(k.scene?.directionalLights)
          ? k.scene.directionalLights.map((l) => ({
              enabled: l.enabled,
              position: Array.isArray(l.position) ? [...l.position] : [0, 0, 0],
              intensity: l.intensity,
              color: typeof l.color === 'string' ? l.color : '#ffffff'
            }))
          : undefined
      },
      viewport: k.viewport ? { ...k.viewport } : undefined,
      labels: (k.labels ?? []).map((l) => ({ ...l })),
      measurements: (k.measurements ?? []).map((m) => ({
        ...m,
        atomIndices: [...m.atomIndices]
      })),
      ...(k.coordPatch?.indices?.length
        ? {
            coordPatch: {
              indices: [...k.coordPatch.indices],
              xyz: [...k.coordPatch.xyz]
            }
          }
        : {}),
      ...(k.coordPatches && Object.keys(k.coordPatches).length
        ? {
            coordPatches: Object.fromEntries(
              Object.entries(k.coordPatches).map(([sid, patch]) => [
                sid,
                { indices: [...patch.indices], xyz: [...patch.xyz] }
              ])
            )
          }
        : {}),
      ...(typeof k.trajFrame === 'number' && Number.isFinite(k.trajFrame)
        ? { trajFrame: k.trajFrame }
        : {})
    })),
    outputFolder: project.outputFolder ?? '',
    sceneDefaults: project.sceneDefaults ? { ...project.sceneDefaults } : {}
  })
}

/**
 * @param {AnimationProject} project
 */
export function sortKeyframes(project) {
  project.keyframes.sort((a, b) => a.time_s - b.time_s)
}
