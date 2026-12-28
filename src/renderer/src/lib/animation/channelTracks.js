/**
 * Per-channel animation keys with independent times.
 * Camera, structure motion, and representation view keys are sampled separately.
 */

import { applyEasing, DEFAULT_EASING_KIND, normalizeBezier, normalizeEasingKind } from './easing.js'
import { normalizeFadeSettings, computeOverlayOpacity } from './fade.js'
import { interpolateCameraPose } from './cameraPoseMath.js'
import {
  interpolateLabels,
  interpolateMeasurements,
  interpolateScene,
  interpolateView
} from './interpolate.js'
import { lerpPatches, normalizeCoordPatch, rawCoordPatch } from '../viewer/workingCoords.js'
import { overlaysApproximatelyEqual, viewsApproximatelyEqual } from './keyframeEasing.js'
import { interpolateTrajFrame } from './trajFrame.js'

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   camera: import('./schema.js').AnimationCameraPose
 *   cameraEasing?: import('./easing.js').AnimationEasingKind
 *   cameraEasingBezier?: [number, number, number, number]
 *   scene?: Record<string, unknown>
 *   viewport?: import('./schema.js').AnimationViewport
 *   labels?: import('./schema.js').SerializedAtomLabel[]
 *   measurements?: import('./schema.js').SerializedMeasurement[]
 * }} CameraChannelKey
 */

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   coordPatch?: { indices: number[], xyz: number[] } | null
 *   trajFrame?: number
 *   motionEasing?: import('./easing.js').AnimationEasingKind
 *   motionEasingBezier?: [number, number, number, number]
 * }} StructureChannelKey
 */

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   view: import('./schema.js').SerializedView
 *   styleEasing?: import('./easing.js').AnimationEasingKind
 *   styleEasingBezier?: [number, number, number, number]
 * }} ViewChannelKey
 */

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   label: import('./schema.js').SerializedAtomLabel
 * }} LabelChannelKey
 */

/**
 * @typedef {{ keys: CameraChannelKey[] }} CameraTrack
 * @typedef {{ keys: StructureChannelKey[] }} StructureTrack
 * @typedef {{ keys: ViewChannelKey[] }} ViewKeyTrack
 * @typedef {{ keys: LabelChannelKey[] }} LabelKeyTrack
 */

/** @param {Array<{ time_s: number }>} keys */
export function sortChannelKeys(keys) {
  keys.sort((a, b) => a.time_s - b.time_s)
  return keys
}

/**
 * @template {{ time_s: number }} T
 * @param {T[]} keys
 * @param {number} time_s
 * @returns {{ from: T, to: T, rawT: number, segmentDuration: number } | null}
 */
export function findChannelSegment(keys, time_s) {
  if (!keys?.length) return null
  const sorted = [...keys].sort((a, b) => a.time_s - b.time_s)
  if (sorted.length === 1) {
    return { from: sorted[0], to: sorted[0], rawT: 0, segmentDuration: 0 }
  }
  if (time_s <= sorted[0].time_s) {
    return { from: sorted[0], to: sorted[0], rawT: 0, segmentDuration: 0 }
  }
  let from = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    const to = sorted[i]
    if (time_s <= to.time_s) {
      const segmentDuration = Math.max(0.001, to.time_s - from.time_s)
      const rawT = (time_s - from.time_s) / segmentDuration
      return { from, to, rawT, segmentDuration }
    }
    from = to
  }
  const last = sorted[sorted.length - 1]
  return { from: last, to: last, rawT: 0, segmentDuration: 0 }
}

/**
 * @param {number} rawT
 * @param {import('./easing.js').AnimationEasingKind | undefined} easing
 * @param {[number, number, number, number] | undefined} bezier
 */
export function easedT(rawT, easing, bezier) {
  return applyEasing(rawT, easing ?? DEFAULT_EASING_KIND, bezier)
}

/**
 * @param {unknown} raw
 * @returns {CameraTrack}
 */
export function normalizeCameraTrack(raw) {
  const r = /** @type {Record<string, unknown>} */ (raw ?? {})
  const keys = Array.isArray(r.keys) ? r.keys : []
  return {
    keys: sortChannelKeys(
      keys.map((k, i) => normalizeCameraChannelKey(k, i)).filter(Boolean)
    )
  }
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @returns {CameraChannelKey | null}
 */
function normalizeCameraChannelKey(raw, index) {
  const k = /** @type {Record<string, unknown>} */ (raw ?? {})
  const cam = k.camera && typeof k.camera === 'object' ? /** @type {any} */ (k.camera) : null
  if (!cam || !Array.isArray(cam.position) || !Array.isArray(cam.target)) return null
  const cameraEasing = normalizeEasingKind(k.cameraEasing)
  return {
    id: typeof k.id === 'string' ? k.id : crypto.randomUUID(),
    time_s: typeof k.time_s === 'number' ? k.time_s : index,
    camera: {
      position: [...cam.position],
      target: [...cam.target],
      up: Array.isArray(cam.up) ? [...cam.up] : [0, 1, 0],
      zoom: typeof cam.zoom === 'number' ? cam.zoom : 1,
      framing: cam.framing
    },
    cameraEasing,
    cameraEasingBezier:
      cameraEasing === 'bezier' ? normalizeBezier(k.cameraEasingBezier, cameraEasing) : undefined,
    scene: k.scene && typeof k.scene === 'object' ? /** @type {Record<string, unknown>} */ (k.scene) : {},
    viewport: k.viewport && typeof k.viewport === 'object'
      ? /** @type {import('./schema.js').AnimationViewport} */ (k.viewport)
      : undefined,
    labels: Array.isArray(k.labels) ? /** @type {any[]} */ (k.labels) : [],
    measurements: Array.isArray(k.measurements) ? /** @type {any[]} */ (k.measurements) : []
  }
}

/**
 * @param {unknown} raw
 * @returns {Record<string, StructureTrack>}
 */
export function normalizeStructureTracks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  /** @type {Record<string, StructureTrack>} */
  const out = {}
  for (const [sid, track] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    const t = /** @type {Record<string, unknown>} */ (track ?? {})
    const keys = Array.isArray(t.keys) ? t.keys : []
    out[sid] = {
      keys: sortChannelKeys(
        keys.map((k, i) => normalizeStructureChannelKey(k, i)).filter(Boolean)
      )
    }
  }
  return out
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @returns {StructureChannelKey | null}
 */
function normalizeStructureChannelKey(raw, index) {
  const k = /** @type {Record<string, unknown>} */ (raw ?? {})
  const motionEasing = normalizeEasingKind(k.motionEasing)
  const coordPatch = rawCoordPatch(normalizeCoordPatch(k.coordPatch))
  return {
    id: typeof k.id === 'string' ? k.id : crypto.randomUUID(),
    time_s: typeof k.time_s === 'number' ? k.time_s : index,
    ...(coordPatch ? { coordPatch } : {}),
    ...(typeof k.trajFrame === 'number' && Number.isFinite(k.trajFrame)
      ? { trajFrame: Math.max(0, k.trajFrame) }
      : {}),
    motionEasing,
    motionEasingBezier:
      motionEasing === 'bezier' ? normalizeBezier(k.motionEasingBezier, motionEasing) : undefined
  }
}

/**
 * @param {unknown} raw
 * @returns {Record<string, ViewKeyTrack>}
 */
export function normalizeViewKeyTracks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  /** @type {Record<string, ViewKeyTrack>} */
  const out = {}
  for (const [vid, track] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    const t = /** @type {Record<string, unknown>} */ (track ?? {})
    const keys = Array.isArray(t.keys) ? t.keys : []
    out[vid] = {
      keys: sortChannelKeys(
        keys.map((k, i) => normalizeViewChannelKey(k, i, vid)).filter(Boolean)
      )
    }
  }
  return out
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @param {string} viewId
 * @returns {ViewChannelKey | null}
 */
function normalizeViewChannelKey(raw, index, viewId) {
  const k = /** @type {Record<string, unknown>} */ (raw ?? {})
  const view = k.view && typeof k.view === 'object' ? /** @type {any} */ (k.view) : null
  if (!view) return null
  const styleEasing = normalizeEasingKind(k.styleEasing)
  return {
    id: typeof k.id === 'string' ? k.id : crypto.randomUUID(),
    time_s: typeof k.time_s === 'number' ? k.time_s : index,
    view: {
      ...view,
      id: String(view.id || viewId),
      ...normalizeFadeSettings(view)
    },
    styleEasing,
    styleEasingBezier:
      styleEasing === 'bezier' ? normalizeBezier(k.styleEasingBezier, styleEasing) : undefined
  }
}

/**
 * @param {unknown} raw
 * @returns {Record<string, LabelKeyTrack>}
 */
export function normalizeLabelKeyTracks(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  /** @type {Record<string, LabelKeyTrack>} */
  const out = {}
  for (const [lid, track] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    const t = /** @type {Record<string, unknown>} */ (track ?? {})
    const keys = Array.isArray(t.keys) ? t.keys : []
    out[lid] = {
      keys: sortChannelKeys(
        keys.map((k, i) => normalizeLabelChannelKey(k, i, lid)).filter(Boolean)
      )
    }
  }
  return out
}

/**
 * @param {unknown} raw
 * @param {number} index
 * @param {string} labelId
 * @returns {LabelChannelKey | null}
 */
function normalizeLabelChannelKey(raw, index, labelId) {
  const k = /** @type {Record<string, unknown>} */ (raw ?? {})
  const label = k.label && typeof k.label === 'object' ? /** @type {any} */ (k.label) : null
  const next = label ?? (labelId ? { id: labelId } : null)
  if (!next || typeof next.id !== 'string') return null
  return {
    id: typeof k.id === 'string' ? k.id : crypto.randomUUID(),
    time_s: typeof k.time_s === 'number' ? k.time_s : index,
    label: {
      ...next,
      id: String(next.id || labelId),
      ...normalizeFadeSettings(next)
    }
  }
}

/**
 * @param {Record<string, LabelKeyTrack> | null | undefined} tracks
 */
export function labelTracksHaveKeys(tracks) {
  return Object.values(tracks ?? {}).some((track) => (track?.keys?.length ?? 0) > 0)
}

/**
 * Build independent label tracks from labels stored on camera keys.
 * A later camera key that drops a label writes a hidden key so fade-out still plays.
 * @param {Array<{ time_s: number, labels?: import('./schema.js').SerializedAtomLabel[] }> | null | undefined} cameraKeys
 * @returns {Record<string, LabelKeyTrack>}
 */
export function labelTracksFromCameraKeys(cameraKeys) {
  const keys = [...(cameraKeys ?? [])].sort((a, b) => a.time_s - b.time_s)
  /** @type {Record<string, LabelKeyTrack>} */
  const tracks = {}
  /** @type {Set<string>} */
  const seen = new Set()
  for (let camIndex = 0; camIndex < keys.length; camIndex++) {
    const cam = keys[camIndex]
    /** @type {Map<string, import('./schema.js').SerializedAtomLabel>} */
    const present = new Map()
    for (const lab of cam.labels ?? []) {
      if (!lab?.id) continue
      present.set(lab.id, lab)
    }
    for (const [id, lab] of present) {
      if (!tracks[id]) {
        tracks[id] = { keys: [] }
        const prev = keys[camIndex - 1]
        if (prev && cam.time_s > prev.time_s + 1e-9) {
          tracks[id].keys.push({
            id: crypto.randomUUID(),
            time_s: prev.time_s,
            label: { ...lab, visible: false }
          })
        }
      }
      tracks[id].keys.push({
        id: crypto.randomUUID(),
        time_s: cam.time_s,
        label: { ...lab }
      })
      seen.add(id)
    }
    for (const id of seen) {
      if (present.has(id)) continue
      const track = tracks[id]
      const last = track?.keys[track.keys.length - 1]
      if (!last || last.label.visible === false) continue
      track.keys.push({
        id: crypto.randomUUID(),
        time_s: cam.time_s,
        label: { ...last.label, visible: false }
      })
    }
  }
  return tracks
}

/**
 * @param {Record<string, LabelKeyTrack> | null | undefined} tracks
 * @param {number} time_s
 * @returns {import('./schema.js').SerializedAtomLabel[]}
 */
export function sampleLabelTracksAtTime(tracks, time_s) {
  /** @type {import('./schema.js').SerializedAtomLabel[]} */
  const labels = []
  for (const track of Object.values(tracks ?? {})) {
    const keys = [...(track?.keys ?? [])].sort((a, b) => a.time_s - b.time_s)
    if (!keys.length) continue
    if (time_s + 1e-9 < keys[0].time_s) continue
    const seg = findChannelSegment(keys, time_s)
    if (!seg) continue
    const sampled = interpolateLabels(
      seg.from.label ? [seg.from.label] : [],
      seg.to.label ? [seg.to.label] : [],
      seg.from === seg.to ? 0 : seg.rawT,
      seg.rawT,
      seg.segmentDuration
    )
    labels.push(...sampled)
  }
  return labels
}

/**
 * @template {{ time_s: number }} T
 * @param {T[] | null | undefined} keys
 * @param {number} time_s
 * @returns {T | null}
 */
function previousKeyAtTime(keys, time_s) {
  let best = null
  for (const key of keys || []) {
    if (key.time_s > time_s + 1e-6) continue
    if (!best || key.time_s > best.time_s) best = key
  }
  return best
}

/**
 * Write label keys at the playhead. Unchanged labels keep their previous key.
 * A label that disappeared gets a hidden key so fade-out still plays.
 * @param {Record<string, LabelKeyTrack> | null | undefined} tracks
 * @param {import('./schema.js').SerializedAtomLabel[] | null | undefined} liveLabels
 * @param {number} time_s
 * @returns {Record<string, LabelKeyTrack>}
 */
export function captureLabelKeyTracks(tracks, liveLabels, time_s) {
  /** @type {Record<string, LabelKeyTrack>} */
  const next = { ...(tracks ?? {}) }
  /** @type {Map<string, import('./schema.js').SerializedAtomLabel>} */
  const live = new Map()
  for (const lab of liveLabels ?? []) {
    if (lab?.id) live.set(lab.id, lab)
  }
  const ids = new Set([...Object.keys(next), ...live.keys()])
  for (const id of ids) {
    const prevKeys = next[id]?.keys ?? []
    const prev = previousKeyAtTime(prevKeys, time_s)
    const current = live.get(id)
    if (current) {
      const unchanged =
        prev && overlaysApproximatelyEqual([prev.label], [{ ...current, id }])
      if (unchanged) continue
      next[id] = {
        keys: upsertChannelKey(prevKeys, {
          id: crypto.randomUUID(),
          time_s,
          label: { ...current, id }
        })
      }
      continue
    }
    if (!prev?.label || prev.label.visible === false) continue
    next[id] = {
      keys: upsertChannelKey(prevKeys, {
        id: crypto.randomUUID(),
        time_s,
        label: { ...prev.label, visible: false }
      })
    }
  }
  return next
}

/**
 * Expand legacy shared keyframes into independent channel tracks.
 * @param {import('./schema.js').AnimationKeyframe[]} keyframes
 * @param {string | null} [primaryId]
 */
export function migrateKeyframesToChannelTracks(keyframes, primaryId = null) {
  /** @type {CameraChannelKey[]} */
  const cameraKeys = []
  /** @type {Record<string, StructureChannelKey[]>} */
  const structureKeys = {}
  /** @type {Record<string, ViewChannelKey[]>} */
  const viewKeys = {}

  for (const kf of keyframes || []) {
    cameraKeys.push({
      id: crypto.randomUUID(),
      time_s: kf.time_s,
      camera: kf.camera,
      cameraEasing: kf.cameraEasing ?? kf.easing,
      cameraEasingBezier: kf.cameraEasingBezier ?? kf.easingBezier,
      scene: kf.scene ?? {},
      viewport: kf.viewport,
      labels: kf.labels ?? [],
      measurements: kf.measurements ?? []
    })

    const patches = { ...(kf.coordPatches || {}) }
    if (primaryId && kf.coordPatch && !patches[primaryId]) {
      patches[primaryId] = kf.coordPatch
    }
    const sidList = Object.keys(patches)
    if (!sidList.length && typeof kf.trajFrame === 'number' && primaryId) {
      sidList.push(primaryId)
    }
    for (const sid of sidList) {
      if (!structureKeys[sid]) structureKeys[sid] = []
      const me = kf.motionEasings?.[sid]
      structureKeys[sid].push({
        id: crypto.randomUUID(),
        time_s: kf.time_s,
        ...(patches[sid] ? { coordPatch: rawCoordPatch(patches[sid]) } : {}),
        ...(typeof kf.trajFrame === 'number' ? { trajFrame: kf.trajFrame } : {}),
        motionEasing: me?.easing ?? kf.motionEasing,
        motionEasingBezier: me?.easingBezier ?? kf.motionEasingBezier
      })
    }

    for (const v of kf.views || []) {
      const vid = String(v.id)
      if (!viewKeys[vid]) viewKeys[vid] = []
      viewKeys[vid].push({
        id: crypto.randomUUID(),
        time_s: kf.time_s,
        view: JSON.parse(JSON.stringify(v)),
        styleEasing: DEFAULT_EASING_KIND
      })
    }
  }

  /** @type {Record<string, StructureTrack>} */
  const structureTracks = {}
  for (const [sid, keys] of Object.entries(structureKeys)) {
    structureTracks[sid] = { keys: sortChannelKeys(keys) }
  }
  /** @type {Record<string, ViewKeyTrack>} */
  const viewKeyTracks = {}
  for (const [vid, keys] of Object.entries(viewKeys)) {
    viewKeyTracks[vid] = { keys: sortChannelKeys(keys) }
  }

  const cameraTrack = { keys: sortChannelKeys(cameraKeys) }
  return {
    cameraTrack,
    structureTracks,
    viewKeyTracks,
    labelKeyTracks: labelTracksFromCameraKeys(cameraTrack.keys)
  }
}

/**
 * @param {import('./schema.js').AnimationProject} project
 * @returns {boolean}
 */
export function projectHasChannelTracks(project) {
  return !!(
    project?.cameraTrack?.keys?.length ||
    (project?.structureTracks && Object.keys(project.structureTracks).length) ||
    (project?.viewKeyTracks && Object.keys(project.viewKeyTracks).length) ||
    labelTracksHaveKeys(project?.labelKeyTracks)
  )
}

/**
 * Upsert a key at time_s on a sorted key list (merge within 0.05s).
 * @template {{ id: string, time_s: number }} T
 * @param {T[]} keys
 * @param {T} key
 * @returns {T[]}
 */
export function upsertChannelKey(keys, key) {
  const next = [...(keys || [])]
  const idx = next.findIndex((k) => Math.abs(k.time_s - key.time_s) < 0.05)
  if (idx >= 0) {
    next[idx] = { ...key, id: next[idx].id, time_s: key.time_s }
  } else {
    next.push(key)
  }
  return sortChannelKeys(next)
}

/**
 * @param {number} a
 * @param {number} b
 * @param {number} t
 */
function lerpNum(a, b, t) {
  return a + (b - a) * t
}

/**
 * Sample independent channels at playhead time.
 * @param {import('./schema.js').AnimationProject} project
 * @param {number} time_s
 * @param {Map<number, [number, number, number]> | null | ((structureId: string) => Map<number, [number, number, number]> | null)} [baseCoords]
 *   Base positions of the primary structure, or a lookup for every structure.
 * @param {string | null} [primaryStructureId]
 */
export function interpolateChannelsAtTime(
  project,
  time_s,
  baseCoords = null,
  primaryStructureId = null
) {
  const cameraTrack = project.cameraTrack ?? { keys: [] }
  const structureTracks = project.structureTracks ?? {}
  const viewKeyTracks = project.viewKeyTracks ?? {}
  const labelKeyTracks = project.labelKeyTracks ?? {}
  const viewOrder =
    Array.isArray(project.viewTracks) && project.viewTracks.length
      ? project.viewTracks
      : Object.keys(viewKeyTracks)

  const camSeg = findChannelSegment(cameraTrack.keys, time_s)
  if (
    !camSeg &&
    !Object.keys(structureTracks).length &&
    !Object.keys(viewKeyTracks).length &&
    !labelTracksHaveKeys(labelKeyTracks)
  ) {
    return null
  }

  let camera = camSeg?.from.camera
  let scene = camSeg?.from.scene ?? {}
  let viewport = camSeg?.from.viewport
  let labels = camSeg?.from.labels ?? []
  let measurements = camSeg?.from.measurements ?? []

  if (camSeg && camSeg.from !== camSeg.to) {
    const t = easedT(camSeg.rawT, camSeg.to.cameraEasing, camSeg.to.cameraEasingBezier)
    const pose = interpolateCameraPose(camSeg.from.camera, camSeg.to.camera, t)
    const fa = camSeg.from.camera.framing
    const fb = camSeg.to.camera.framing
    camera = {
      ...pose,
      framing:
        fa && fb
          ? {
              center: [
                lerpNum(fa.center[0], fb.center[0], t),
                lerpNum(fa.center[1], fb.center[1], t),
                lerpNum(fa.center[2], fb.center[2], t)
              ],
              extent: lerpNum(fa.extent, fb.extent, t),
              framingZoom: lerpNum(fa.framingZoom ?? 1, fb.framingZoom ?? 1, t)
            }
          : fa || fb
    }
    scene = interpolateScene(camSeg.from.scene ?? {}, camSeg.to.scene ?? {}, t)
    viewport = t < 0.5 ? camSeg.from.viewport : camSeg.to.viewport
    labels = interpolateLabels(
      camSeg.from.labels,
      camSeg.to.labels,
      t,
      camSeg.rawT,
      camSeg.segmentDuration
    )
    measurements = interpolateMeasurements(
      camSeg.from.measurements,
      camSeg.to.measurements,
      t,
      camSeg.rawT,
      camSeg.segmentDuration
    )
  }

  if (project.labelKeyTracks && Object.keys(labelKeyTracks).length) {
    labels = sampleLabelTracksAtTime(labelKeyTracks, time_s)
  }

  /** @type {Record<string, { indices: number[], xyz: number[] }>} */
  const coordPatches = {}
  let trajFrame = /** @type {number | null} */ (null)
  let primaryPatch = /** @type {{ indices: number[], xyz: number[] } | null} */ (null)

  for (const [sid, track] of Object.entries(structureTracks)) {
    const sortedKeys = [...(track.keys || [])].sort((a, b) => a.time_s - b.time_s)
    if (!sortedKeys.length) continue
    // No motion before the first structure key (independent channel start).
    if (time_s + 1e-9 < sortedKeys[0].time_s) continue
    const seg = findChannelSegment(sortedKeys, time_s)
    if (!seg) continue
    const t = easedT(seg.rawT, seg.to.motionEasing, seg.to.motionEasingBezier)
    const base = typeof baseCoords === 'function' ? baseCoords(sid) : baseCoords
    const patch = lerpPatches(seg.from.coordPatch ?? null, seg.to.coordPatch ?? null, t, base)
    if (patch) {
      coordPatches[sid] = patch
      if (sid === primaryStructureId) primaryPatch = patch
    }
    const tf = interpolateTrajFrame(seg.from, seg.to, t, sortedKeys)
    if (typeof tf === 'number' && (sid === primaryStructureId || trajFrame == null)) {
      trajFrame = tf
    }
  }

  /** @type {import('./schema.js').SerializedView[]} */
  const views = []
  for (const vid of viewOrder) {
    const track = viewKeyTracks[vid]
    const sortedKeys = [...(track?.keys || [])].sort((a, b) => a.time_s - b.time_s)
    if (!sortedKeys.length) continue
    // Hold first representation key only once we reach it.
    if (time_s + 1e-9 < sortedKeys[0].time_s) continue
    const seg = findChannelSegment(sortedKeys, time_s)
    if (!seg) continue
    const fromV = seg.from.view
    const toV = seg.to.view
    const showHideBlend =
      seg.from !== seg.to && viewIsShown(fromV) !== viewIsShown(toV)
    const fadeFactor =
      seg.from === seg.to
        ? fromV.visible === false
          ? 0
          : 1
        : showHideBlend
          ? 1
          : computeOverlayOpacity(fromV, toV, seg.rawT, seg.segmentDuration)
    /** @type {import('./schema.js').SerializedView} */
    let styled
    if (seg.from === seg.to) {
      styled = JSON.parse(JSON.stringify(fromV))
    } else {
      const t = easedT(seg.rawT, seg.to.styleEasing, seg.to.styleEasingBezier)
      styled = interpolateView(fromV, toV, t)
    }
    const baseOpacity = typeof styled.opacity === 'number' ? styled.opacity : 1
    const opacity = Math.max(0, Math.min(1, baseOpacity * fadeFactor))
    views.push({
      ...styled,
      opacity,
      visible: opacity > 0.001
    })
  }

  if (!camera && !views.length && !Object.keys(coordPatches).length) return null

  return {
    camera: camera ?? {
      position: [0, 0, 50],
      target: [0, 0, 0],
      up: [0, 1, 0],
      zoom: 1
    },
    views,
    scene,
    viewport,
    labels,
    measurements,
    coordPatch: primaryPatch,
    ...(Object.keys(coordPatches).length ? { coordPatches } : {}),
    ...(trajFrame != null ? { trajFrame } : {})
  }
}

/** @param {import('./schema.js').SerializedView | null | undefined} view */
export function viewIsShown(view) {
  return !!view && view.visible !== false && (typeof view.opacity !== 'number' || view.opacity > 0.001)
}

/**
 * @param {import('./schema.js').SerializedView} view
 * @returns {import('./schema.js').SerializedView}
 */
export function hiddenViewSnapshot(view) {
  return { ...JSON.parse(JSON.stringify(view)), visible: false, opacity: 0 }
}

/**
 * Latest keyed time strictly before `time_s`, ignoring merges within 0.05s.
 * @param {import('./schema.js').AnimationProject | null | undefined} project
 * @param {number} time_s
 * @returns {number | null}
 */
export function previousAnimationBeat(project, time_s) {
  if (!project) return null
  let best = /** @type {number | null} */ (null)
  /** @param {number | undefined} t */
  const consider = (t) => {
    if (typeof t !== 'number' || !Number.isFinite(t)) return
    if (t >= time_s - 0.05) return
    if (best == null || t > best) best = t
  }
  for (const key of project.cameraTrack?.keys ?? []) consider(key.time_s)
  for (const track of Object.values(project.structureTracks ?? {})) {
    for (const key of track?.keys ?? []) consider(key.time_s)
  }
  for (const track of Object.values(project.viewKeyTracks ?? {})) {
    for (const key of track?.keys ?? []) consider(key.time_s)
  }
  for (const track of Object.values(project.labelKeyTracks ?? {})) {
    for (const key of track?.keys ?? []) consider(key.time_s)
  }
  return best
}

/**
 * Stamp live representation keys, hide tracks that left the scene, and backfill
 * a hidden key so a newly captured view can blend in from the previous beat.
 * @param {Record<string, { keys?: Array<{ id: string, time_s: number, view: import('./schema.js').SerializedView, styleEasing?: string }> }>} viewKeyTracks
 * @param {import('./schema.js').SerializedView[]} liveViews
 * @param {number} time_s
 * @param {number | null} previousBeat
 * @param {() => string} [makeId]
 */
export function captureViewReplacementKeys(
  viewKeyTracks,
  liveViews,
  time_s,
  previousBeat,
  makeId = () => crypto.randomUUID()
) {
  /** @type {Record<string, { keys: any[] }>} */
  const next = { ...(viewKeyTracks ?? {}) }
  const liveIds = new Set((liveViews ?? []).map((view) => String(view.id)))

  for (const sv of liveViews ?? []) {
    const vid = String(sv.id)
    let keys = [...(next[vid]?.keys ?? [])]
    const prevKey = previousKeyAtTime(keys, time_s)
    if (!prevKey && previousBeat != null && previousBeat < time_s - 0.05) {
      keys = upsertChannelKey(keys, {
        id: makeId(),
        time_s: previousBeat,
        view: hiddenViewSnapshot(sv),
        styleEasing: 'linear'
      })
    }
    const prior = previousKeyAtTime(keys, time_s)
    const styleChanged = !prior?.view || !viewsApproximatelyEqual(prior.view, sv)
    const showHide =
      !!prior?.view && viewIsShown(prior.view) !== viewIsShown(sv)
    keys = upsertChannelKey(keys, {
      id: makeId(),
      time_s,
      view: JSON.parse(JSON.stringify(sv)),
      styleEasing: showHide
        ? 'linear'
        : styleChanged
          ? (prior?.styleEasing ?? DEFAULT_EASING_KIND)
          : 'linear'
    })
    next[vid] = { keys }
  }

  for (const [vid, track] of Object.entries(next)) {
    if (liveIds.has(vid)) continue
    const keys = [...(track?.keys ?? [])]
    const prevKey = previousKeyAtTime(keys, time_s)
    if (!prevKey?.view) continue
    next[vid] = {
      keys: upsertChannelKey(keys, {
        id: makeId(),
        time_s,
        view: hiddenViewSnapshot(prevKey.view),
        styleEasing: 'linear'
      })
    }
  }

  return next
}

/**
 * Hide live views that the current animation sample does not include.
 * Selection highlights stay visible.
 * @param {Array<Record<string, unknown>>} liveViews
 * @param {Array<{ id?: unknown }>} sampledViews
 */
export function hideLiveViewsOutsideSample(liveViews, sampledViews) {
  const sampled = new Set((sampledViews ?? []).map((view) => String(view.id)))
  for (const live of liveViews ?? []) {
    if (live._isSelHighlight) continue
    if (sampled.has(String(live.id))) {
      delete live._animHiddenBySample
      continue
    }
    const shown = live.visible !== false && (typeof live.opacity !== 'number' || live.opacity > 0.001)
    if (shown) {
      live._animCaptureVisible = true
      live._animCaptureOpacity = typeof live.opacity === 'number' ? live.opacity : 1
    }
    live._animHiddenBySample = true
    live.visible = false
    live.opacity = 0
  }
  return liveViews
}

/**
 * Unkeyed views hidden only by playback still capture as the representation
 * the user generated, so a later Capture can blend them in.
 * @param {Array<Record<string, unknown>>} liveViews
 * @param {import('./schema.js').SerializedView[]} serializedViews
 * @param {Record<string, { keys?: unknown[] }> | null | undefined} viewKeyTracks
 */
export function serializedViewsForAnimationCapture(liveViews, serializedViews, viewKeyTracks) {
  const liveById = new Map((liveViews ?? []).map((view) => [String(view.id), view]))
  return (serializedViews ?? []).map((sv) => {
    const id = String(sv.id)
    const keyed = (viewKeyTracks?.[id]?.keys?.length ?? 0) > 0
    const live = liveById.get(id)
    if (keyed || !live?._animHiddenBySample) return sv
    const opacity =
      typeof live._animCaptureOpacity === 'number' && live._animCaptureOpacity > 0.001
        ? live._animCaptureOpacity
        : 1
    return {
      ...sv,
      visible: live._animCaptureVisible !== false,
      opacity
    }
  })
}
