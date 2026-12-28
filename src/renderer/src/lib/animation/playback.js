import { applyCameraPose } from './cameraPose.js'
import { adoptSceneLightingForViews } from '../goodsellSceneLighting.svelte.js'
import { mainViewerFramingAnchor } from '../../components/viewer/CameraRig.svelte'
import { interpolateAtTime } from './interpolate.js'
import {
  hideLiveViewsOutsideSample,
  interpolateChannelsAtTime,
  projectHasChannelTracks
} from './channelTracks.js'
import {
  applySceneSettings,
  deserializeAtomLabels,
  deserializeMeasurements,
  deserializeView,
  mergeSerializedViewInto
} from './serialize.js'
import { applyPatchToAtoms } from '../viewer/workingCoords.js'
import {
  deriveViewTracks,
  firstViewSnapshot,
  mergeTrackOrder,
  viewSnapshotAtOrBeforeTime
} from './tracks.js'
import { viewListNeedsReplace } from './timelinePlayhead.js'
export { startPlayback } from './playbackClock.js'

/**
 * @param {Record<string, unknown>} live
 * @param {import('./schema.js').SerializedView | undefined} stateView
 * @param {import('./schema.js').SerializedView | null | undefined} template
 * @param {boolean} hasSnapshotAtOrBeforeTime
 */
function applyViewVisibilityFromState(live, stateView, template, hasSnapshotAtOrBeforeTime) {
  if (stateView) {
    // Hidden representations are created with opacity 1. Honor the visible flag
    // so playback does not turn them back on and invent a style segment.
    if (stateView.visible === false) {
      live.visible = false
      live.opacity = 0
      return
    }
    const opacity = typeof stateView.opacity === 'number' ? stateView.opacity : 1
    live.visible = opacity > 0.001
    live.opacity = opacity
    return
  }
  if (hasSnapshotAtOrBeforeTime && template) {
    live.visible = template.visible !== false
    if (live.visible) {
      live.opacity =
        typeof template.opacity === 'number' && Number.isFinite(template.opacity)
          ? Math.max(0, Math.min(1, template.opacity))
          : 1
    } else {
      live.opacity = 0
    }
    return
  }
  live.visible = false
  live.opacity = 0
}

/**
 * @param {import('./schema.js').AnimationKeyframe[]} keyframes
 * @param {number} time_s
 * @param {{
 *   getViews: () => Record<string, unknown>[]
 *   setViews: (views: Record<string, unknown>[]) => void
 *   structureCtx: { path: string | null, atoms?: unknown[], bonds?: unknown[], residues?: unknown[] }
 *   getOverlayAtoms?: () => import('./overlayAtoms.js').OverlayAtomSource | Array<{ index: number }>
 *   applyFraming?: (framing: import('./schema.js').AnimationCameraFraming) => void
 *   applyViewport?: (viewport: import('./schema.js').AnimationViewport) => void
 *   setLabels?: (labels: Record<string, unknown>[]) => void
 *   setMeasurements?: (measurements: Record<string, unknown>[]) => void
 * }} ctx
 * @param {{
 *   views: import('./schema.js').SerializedView[]
 *   camera: import('./schema.js').AnimationCameraPose
 *   scene: Record<string, unknown>
 *   viewport?: import('./schema.js').AnimationViewport
 *   labels?: import('./schema.js').SerializedAtomLabel[]
 *   measurements?: import('./schema.js').SerializedMeasurement[]
 * }} state
 * @param {string[]} viewTracks
 */
function applyViewsFromAnimation(keyframes, time_s, ctx, state, viewTracks) {
  const liveViews = ctx.getViews()
  const stateById = new Map(state.views.map((v) => [String(v.id), v]))
  const liveById = new Map(liveViews.map((v) => [String(v.id), v]))
  const trackOrder = mergeTrackOrder(viewTracks, [
    ...state.views,
    ...deriveViewTracks(keyframes).map((id) => ({ id })),
    ...liveViews.map((v) => ({ id: String(v.id) }))
  ])
  const result = []
  const processed = new Set()

  for (const id of trackOrder) {
    const stateView = stateById.get(id)
    const live = liveById.get(id)
    const snapshotAtTime = viewSnapshotAtOrBeforeTime(keyframes, id, time_s)
    const template = stateView ?? snapshotAtTime ?? firstViewSnapshot(keyframes, id)
    const hasSnapshot = snapshotAtTime != null

    if (!template && !live) continue

    if (template) {
      if (live) {
        mergeSerializedViewInto(live, template)
        applyViewVisibilityFromState(live, stateView, template, hasSnapshot)
        result.push(live)
      } else {
        const view = deserializeView(template, ctx.structureCtx)
        applyViewVisibilityFromState(view, stateView, template, hasSnapshot)
        result.push(view)
      }
    } else if (live) {
      live.visible = false
      live.opacity = 0
      result.push(live)
    }
    processed.add(id)
  }

  for (const serialized of state.views) {
    const id = String(serialized.id)
    if (processed.has(id)) continue
    const live = liveById.get(id)
    const snapshotAtTime = viewSnapshotAtOrBeforeTime(keyframes, id, time_s)
    const template = serialized
    const hasSnapshot = snapshotAtTime != null
    if (live) {
      mergeSerializedViewInto(live, template)
      applyViewVisibilityFromState(live, serialized, template, hasSnapshot)
      result.push(live)
    } else {
      const view = deserializeView(template, ctx.structureCtx)
      applyViewVisibilityFromState(view, serialized, template, hasSnapshot)
      result.push(view)
    }
    processed.add(id)
  }

  if (typeof window !== 'undefined' && window.__gwAnimDebug) {
    const now = Date.now()
    if (!applyViewsFromAnimation._lastLog || now - applyViewsFromAnimation._lastLog > 400) {
      applyViewsFromAnimation._lastLog = now
      console.debug(
        '[animation] t=' + time_s.toFixed(2),
        result.map((v) => ({
          id: String(v.id).slice(0, 8),
          visible: v.visible,
          opacity: v.opacity,
          atomsLen: /** @type {{ length?: number }} */ (v.atoms)?.length
        }))
      )
    }
  }

  if (viewListNeedsReplace(liveViews, result)) ctx.setViews(result)
}

/**
 * @param {import('./schema.js').AnimationProject | import('./schema.js').AnimationKeyframe[]} projectOrKeyframes
 * @param {number} time_s
 * @param {{
 *   getViews: () => Record<string, unknown>[]
 *   setViews: (views: Record<string, unknown>[]) => void
 *   structureCtx: { path: string | null, atoms?: unknown[], bonds?: unknown[], residues?: unknown[] }
 *   applyFraming?: (framing: import('./schema.js').AnimationCameraFraming) => void
 *   applyViewport?: (viewport: import('./schema.js').AnimationViewport) => void
 *   setLabels?: (labels: Record<string, unknown>[]) => void
 *   setMeasurements?: (measurements: Record<string, unknown>[]) => void
 *   setCoordOverlay?: (patch: { indices: number[], xyz: number[] } | null) => void
 *   setCoordOverlays?: (patches: Record<string, { indices: number[], xyz: number[] }> | null) => void
 *   setTrajFrame?: (frame: number) => void
 *   baseCoords?: Map<number, [number, number, number]> | null
 *   baseCoordsOf?: (structureId: string) => Map<number, [number, number, number]> | null
 *   primaryStructureId?: string | null
 * }} ctx
 * @param {string[]} [viewTracks]
 */
export function applyAnimationAtTime(projectOrKeyframes, time_s, ctx, viewTracks = []) {
  const primaryId = ctx.primaryStructureId ?? null
  const project = Array.isArray(projectOrKeyframes)
    ? {
        keyframes: projectOrKeyframes,
        viewTracks,
        cameraTrack: { keys: [] },
        structureTracks: {},
        viewKeyTracks: {}
      }
    : projectOrKeyframes
  const tracks = viewTracks.length ? viewTracks : project.viewTracks ?? []

  const state = projectHasChannelTracks(project)
    ? interpolateChannelsAtTime(project, time_s, ctx.baseCoordsOf ?? ctx.baseCoords ?? null, primaryId)
    : interpolateAtTime(
        project.keyframes ?? [],
        time_s,
        tracks,
        ctx.baseCoords ?? null,
        primaryId
      )
  if (!state) return

  if (state.camera.framing) {
    ctx.applyFraming?.(state.camera.framing)
    const f = state.camera.framing
    mainViewerFramingAnchor.fn(f.center[0], f.center[1], f.center[2], f.extent)
  }

  applyCameraPose(state.camera)
  applySceneSettings(state.scene)
  if (state.viewport) ctx.applyViewport?.(state.viewport)

  if (projectHasChannelTracks(project)) {
    applyViewsFromChannelState(ctx, state)
  } else {
    applyViewsFromAnimation(project.keyframes ?? [], time_s, ctx, state, tracks)
  }
  adoptSceneLightingForViews(ctx.getViews(), state.scene)

  if (ctx.setCoordOverlays) {
    // Always call (including {}) so empty samples restore the base pose.
    ctx.setCoordOverlays(
      state.coordPatches && Object.keys(state.coordPatches).length ? state.coordPatches : {}
    )
  } else {
    ctx.setCoordOverlay?.(state.coordPatch ?? null)
  }
  if (typeof state.trajFrame === 'number' && Number.isFinite(state.trajFrame)) {
    ctx.setTrajFrame?.(state.trajFrame)
  }

  const overlaySource = ctx.getOverlayAtoms?.() ?? patchedAtoms(ctx.structureCtx.atoms, state.coordPatch)
  if (ctx.setLabels) {
    ctx.setLabels(deserializeAtomLabels(state.labels ?? [], overlaySource))
  }
  if (ctx.setMeasurements) {
    ctx.setMeasurements(deserializeMeasurements(state.measurements ?? [], overlaySource))
  }
}

/**
 * @param {unknown[] | undefined} atoms
 * @param {{ indices: number[], xyz: number[] } | null | undefined} patch
 */
function patchedAtoms(atoms, patch) {
  const list = /** @type {Array<{ index: number, x: number, y: number, z: number, element?: string, name?: string }>} */ (
    atoms ?? []
  )
  return patch ? applyPatchToAtoms(list, patch) : list
}

/**
 * @param {{
 *   getViews: () => Record<string, unknown>[]
 *   setViews: (views: Record<string, unknown>[]) => void
 *   structureCtx: { path: string | null, atoms?: unknown[], bonds?: unknown[], residues?: unknown[] }
 * }} ctx
 * @param {{ views?: import('./schema.js').SerializedView[] }} state
 */
function applyViewsFromChannelState(ctx, state) {
  const liveViews = ctx.getViews()
  const nextViews = state.views ?? []
  if (!nextViews.length) return
  const byId = new Map(liveViews.map((v) => [String(v.id), v]))
  /** @type {Record<string, unknown>[]} */
  const result = []
  let styleTouched = false
  for (const sv of nextViews) {
    const id = String(sv.id)
    const live = byId.get(id)
    if (live) {
      const prevSchemeSig = live._colorSchemeSig
      const prevBond = live.bondColor
      const prevMat = JSON.stringify(live.material ?? null)
      mergeSerializedViewInto(live, sv)
      applyViewVisibilityFromState(live, sv, null, true)
      if (
        live._colorSchemeSig !== prevSchemeSig ||
        live.bondColor !== prevBond ||
        JSON.stringify(live.material ?? null) !== prevMat
      ) {
        styleTouched = true
      }
      result.push(live)
    } else {
      styleTouched = true
      result.push(deserializeView(sv, ctx.structureCtx))
    }
  }
  // Keep live views that are not in the sample, but hide them until a key shows them.
  for (const live of liveViews) {
    if (live._isSelHighlight) {
      result.push(live)
      continue
    }
    if (!nextViews.some((v) => String(v.id) === String(live.id))) {
      result.push(live)
    }
  }
  hideLiveViewsOutsideSample(result, nextViews)
  // Always publish a new array so canvas props (getColor / colorRevision) refresh each sample.
  if (styleTouched || viewListNeedsReplace(liveViews, result) || nextViews.length) {
    ctx.setViews([...result])
  }
}

