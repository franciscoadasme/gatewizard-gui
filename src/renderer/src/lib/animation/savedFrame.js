/**
 * Compare the live viewer with the animation sampled at the playhead.
 */

import { interpolateChannelsAtTime } from './channelTracks.js'
import {
  cameraChannelNeedsKey,
  coordPatchesApproximatelyEqual,
  viewsApproximatelyEqual
} from './keyframeEasing.js'

/**
 * @param {import('./schema.js').SerializedView[] | null | undefined} liveViews
 * @param {import('./schema.js').SerializedView[] | null | undefined} savedViews
 * @param {Record<string, { keys?: unknown[] }> | null | undefined} viewKeyTracks
 */
function viewsMatchSavedFrame(liveViews, savedViews, viewKeyTracks) {
  const live = Array.isArray(liveViews) ? liveViews : []
  const saved = Array.isArray(savedViews) ? savedViews : []
  const savedById = new Map(saved.map((view) => [String(view.id), view]))
  const liveById = new Map(live.map((view) => [String(view.id), view]))
  for (const [id, savedView] of savedById) {
    if (!viewsApproximatelyEqual(savedView, liveById.get(id))) return false
  }
  for (const liveView of live) {
    const id = String(liveView.id)
    if (savedById.has(id)) continue
    if ((viewKeyTracks?.[id]?.keys?.length ?? 0) > 0) continue
    return false
  }
  return true
}

/**
 * True when the live viewer matches the animation at `time_s`.
 * A project with no keys is never a saved frame.
 * @param {import('./schema.js').AnimationProject | null | undefined} project
 * @param {number} time_s
 * @param {{
 *   camera?: import('./schema.js').AnimationCameraPose | null
 *   scene?: Record<string, unknown> | null
 *   viewport?: { axesVisible?: boolean, axesLinesVisible?: boolean } | null
 *   labels?: unknown
 *   measurements?: unknown
 *   views?: import('./schema.js').SerializedView[]
 * } | null | undefined} live
 * @param {{ indices: number[], xyz: number[] } | null | undefined} [liveCoordPatch]
 * @param {Map<number, [number, number, number]> | null} [baseCoords]
 * @param {string | null} [primaryStructureId]
 */
export function liveViewMatchesSavedFrame(
  project,
  time_s,
  live,
  liveCoordPatch = null,
  baseCoords = null,
  primaryStructureId = null
) {
  if (!project || !live) return false
  const saved = interpolateChannelsAtTime(project, time_s, baseCoords, primaryStructureId)
  if (!saved) return false
  if (
    cameraChannelNeedsKey(
      {
        camera: saved.camera,
        scene: saved.scene,
        viewport: saved.viewport,
        labels: saved.labels,
        measurements: saved.measurements
      },
      live
    )
  ) {
    return false
  }
  if (!viewsMatchSavedFrame(live.views, saved.views, project.viewKeyTracks)) return false
  return coordPatchesApproximatelyEqual(liveCoordPatch ?? null, saved.coordPatch ?? null)
}
