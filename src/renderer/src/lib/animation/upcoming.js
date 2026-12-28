/**
 * Representations the animation is about to show.
 *
 * Mounting them ahead of time, hidden, lets a crossfade or a fade-in start with
 * geometry that is ready.
 */

import { sortChannelKeys, viewIsShown } from './channelTracks.js'

/** How far ahead of the playhead to look, in animation seconds. */
export const PREPARE_AHEAD_S = 1.5

/**
 * Representation types each view needs now or soon, by view id.
 * @param {{ viewKeyTracks?: Record<string, { keys?: any[] }> } | null | undefined} project
 * @param {number} time_s
 * @param {number} [ahead_s]
 * @returns {Map<string, string[]>}
 */
export function upcomingRepresentations(project, time_s, ahead_s = PREPARE_AHEAD_S) {
  /** @type {Map<string, string[]>} */
  const out = new Map()
  for (const [viewId, track] of Object.entries(project?.viewKeyTracks ?? {})) {
    const keys = sortChannelKeys([...(track?.keys ?? [])])
    /** @type {Set<string>} */
    const types = new Set()
    for (let i = 0; i < keys.length; i++) {
      const next = keys[i + 1]
      if (keys[i].time_s > time_s + ahead_s) break
      if (next && next.time_s <= time_s) continue
      // Between two keys both representations are on screen.
      const pair = next ? [keys[i].view, next.view] : [keys[i].view]
      if (!pair.some(viewIsShown)) continue
      for (const view of pair) types.add(view?.representation?.type ?? 'points')
    }
    if (types.size) out.set(viewId, [...types])
  }
  return out
}

/**
 * Add hidden layers for the upcoming types that are not drawn yet.
 * @param {{ key: string, type: string, opacity: number }[]} drawn
 * @param {string[] | undefined} upcoming
 */
export function withPreparedLayers(drawn, upcoming) {
  if (!upcoming?.length) return drawn
  const missing = upcoming.filter((type) => !drawn.some((layer) => layer.type === type))
  return [...drawn, ...missing.map((type) => ({ key: type, type, opacity: 0 }))]
}
