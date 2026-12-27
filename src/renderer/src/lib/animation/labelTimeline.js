/**
 * Timeline rows and visibility spans for independent label key tracks.
 */

import { DEFAULT_FADE_IN_S, DEFAULT_FADE_OUT_S, isFadeEnabled } from './fade.js'
import { labelTracksFromCameraKeys } from './channelTracks.js'

/**
 * @typedef {{
 *   id: string
 *   text?: string
 *   visible?: boolean
 *   fadeEnabled?: boolean
 *   fadeIn_s?: number
 *   fadeOut_s?: number
 * }} TimelineLabel
 */

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   labels?: TimelineLabel[]
 * }} LabelCameraKey
 */

/**
 * @typedef {{
 *   id: string
 *   time_s: number
 *   label: TimelineLabel
 * }} LabelChannelKey
 */

/**
 * @typedef {{ keys?: LabelChannelKey[] }} LabelKeyTrack
 */

/**
 * @typedef {{ id: string, text: string }} LabelTimelineRow
 */

/**
 * @typedef {{ start: number, end: number, kind: 'hold' | 'fadeIn' | 'fadeOut' }} LabelVisibilitySpan
 */

/**
 * Prefer saved label tracks; fall back to labels stored on camera keys.
 * @param {Record<string, LabelKeyTrack> | null | undefined} labelKeyTracks
 * @param {LabelCameraKey[] | null | undefined} cameraKeys
 * @returns {Record<string, LabelKeyTrack>}
 */
export function resolvedLabelTracks(labelKeyTracks, cameraKeys) {
  if (labelKeyTracks && Object.keys(labelKeyTracks).length) return labelKeyTracks
  return labelTracksFromCameraKeys(cameraKeys)
}

/**
 * @param {LabelChannelKey | null | undefined} key
 * @returns {TimelineLabel | null}
 */
export function labelOnChannelKey(key) {
  const lab = key?.label
  if (!lab || lab.visible === false) return null
  return lab
}

/**
 * @param {Record<string, LabelKeyTrack> | null | undefined} labelKeyTracks
 * @param {string} labelId
 * @returns {LabelChannelKey[]}
 */
export function keysForLabelTrack(labelKeyTracks, labelId) {
  return [...(labelKeyTracks?.[labelId]?.keys ?? [])].sort((a, b) => a.time_s - b.time_s)
}

/**
 * Labels that appear on any label track, plus live labels that are not keyed yet.
 * @param {Record<string, LabelKeyTrack> | null | undefined} labelKeyTracks
 * @param {Array<{ id?: string, text?: string }> | null | undefined} liveLabels
 * @returns {LabelTimelineRow[]}
 */
export function labelTimelineRows(labelKeyTracks, liveLabels) {
  /** @type {Map<string, LabelTimelineRow>} */
  const rows = new Map()
  for (const [id, track] of Object.entries(labelKeyTracks ?? {})) {
    const keys = [...(track?.keys ?? [])].sort((a, b) => a.time_s - b.time_s)
    if (!keys.length) continue
    const last = keys[keys.length - 1]
    rows.set(id, {
      id,
      text: String(last?.label?.text || keys.find((key) => key.label?.text)?.label?.text || id)
    })
  }
  for (const lab of liveLabels ?? []) {
    if (!lab?.id || rows.has(lab.id)) continue
    rows.set(lab.id, { id: lab.id, text: String(lab.text || lab.id) })
  }
  return [...rows.values()]
}

/**
 * @param {TimelineLabel | null | undefined} label
 * @param {number} segmentDuration
 */
function fadeInDuration(label, segmentDuration) {
  if (!isFadeEnabled(label)) return 0
  const raw = typeof label?.fadeIn_s === 'number' ? label.fadeIn_s : DEFAULT_FADE_IN_S
  return Math.min(Math.max(0, raw), Math.max(0, segmentDuration))
}

/**
 * @param {TimelineLabel | null | undefined} label
 * @param {number} segmentDuration
 */
function fadeOutDuration(label, segmentDuration) {
  if (label && !isFadeEnabled(label)) return 0
  const raw = typeof label?.fadeOut_s === 'number' ? label.fadeOut_s : DEFAULT_FADE_OUT_S
  return Math.min(Math.max(0, raw), Math.max(0, segmentDuration))
}

/**
 * @param {LabelVisibilitySpan[]} spans
 * @param {number} start
 * @param {number} end
 * @param {'hold' | 'fadeIn' | 'fadeOut'} kind
 */
function pushSpan(spans, start, end, kind) {
  if (!(end > start + 1e-9)) return
  const last = spans[spans.length - 1]
  if (last && last.kind === kind && Math.abs(last.end - start) < 1e-9) {
    last.end = end
    return
  }
  spans.push({ start, end, kind })
}

/**
 * Visibility of one label across its own keys, matching playback fade.
 * @param {LabelChannelKey[] | null | undefined} keys
 * @param {number} duration_s
 * @returns {LabelVisibilitySpan[]}
 */
export function labelVisibilitySpans(keys, duration_s) {
  const sorted = [...(keys ?? [])].sort((a, b) => a.time_s - b.time_s)
  const duration = Math.max(0, duration_s)
  /** @type {LabelVisibilitySpan[]} */
  const spans = []
  if (!sorted.length) return spans

  for (let i = 1; i < sorted.length; i++) {
    const from = sorted[i - 1]
    const to = sorted[i]
    const a = labelOnChannelKey(from)
    const b = labelOnChannelKey(to)
    const seg = Math.max(0, to.time_s - from.time_s)
    if (a && b) {
      pushSpan(spans, from.time_s, to.time_s, 'hold')
    } else if (!a && b) {
      const fade = fadeInDuration(b, seg)
      pushSpan(spans, from.time_s, from.time_s + fade, 'fadeIn')
      pushSpan(spans, from.time_s + fade, to.time_s, 'hold')
    } else if (a && !b) {
      const fade = fadeOutDuration(to.label ?? a, seg)
      pushSpan(spans, from.time_s, to.time_s - fade, 'hold')
      pushSpan(spans, to.time_s - fade, to.time_s, 'fadeOut')
    }
  }

  const last = sorted[sorted.length - 1]
  if (labelOnChannelKey(last)) {
    pushSpan(spans, last.time_s, duration, 'hold')
  }
  return spans
}

/**
 * Camera keys that store this label, including a hidden label.
 * Kept for callers that still read labels off camera keys.
 * @param {LabelCameraKey[] | null | undefined} cameraKeys
 * @param {string} labelId
 * @returns {LabelCameraKey[]}
 */
export function cameraKeysForLabel(cameraKeys, labelId) {
  return [...(cameraKeys ?? [])]
    .filter((key) => (key.labels ?? []).some((lab) => lab.id === labelId))
    .sort((a, b) => a.time_s - b.time_s)
}

/**
 * @param {LabelCameraKey | null | undefined} key
 * @param {string} labelId
 * @returns {TimelineLabel | null}
 */
export function labelOnCameraKey(key, labelId) {
  const found = (key?.labels ?? []).find((lab) => lab.id === labelId)
  if (!found || found.visible === false) return null
  return found
}
