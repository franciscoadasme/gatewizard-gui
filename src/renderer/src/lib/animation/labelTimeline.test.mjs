import assert from 'node:assert/strict'
import test from 'node:test'
import { labelTracksFromCameraKeys } from './channelTracks.js'
import {
  keysForLabelTrack,
  labelTimelineRows,
  labelVisibilitySpans,
  resolvedLabelTracks
} from './labelTimeline.js'

const label = (id, text, extras = {}) => ({
  id,
  text,
  visible: true,
  fadeEnabled: true,
  fadeIn_s: 0.4,
  fadeOut_s: 0.4,
  ...extras
})

const key = (id, time_s, lab) => ({ id, time_s, label: lab })

test('labelTimelineRows keeps keyed labels and adds uncaptured live labels', () => {
  const rows = labelTimelineRows(
    {
      a: { keys: [key('k0', 0, label('a', 'CA'))] },
      b: { keys: [key('k1', 2, label('b', 'CB'))] }
    },
    [
      { id: 'a', text: 'CA' },
      { id: 'c', text: 'NEW' }
    ]
  )
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a', 'b', 'c']
  )
  assert.equal(rows.find((row) => row.id === 'b')?.text, 'CB')
  assert.equal(rows.find((row) => row.id === 'c')?.text, 'NEW')
})

test('labelVisibilitySpans holds a label that stays on every key', () => {
  const spans = labelVisibilitySpans(
    [key('k0', 1, label('a', 'CA')), key('k1', 3, label('a', 'CA'))],
    5
  )
  assert.deepEqual(spans, [{ start: 1, end: 5, kind: 'hold' }])
})

test('labelVisibilitySpans fades a label in and out around the keys that store it', () => {
  const spans = labelVisibilitySpans(
    [
      key('k0', 0, label('a', 'CA', { visible: false })),
      key('k1', 2, label('a', 'CA')),
      key('k2', 4, label('a', 'CA', { visible: false }))
    ],
    6
  )
  assert.equal(spans[0].kind, 'fadeIn')
  assert.ok(Math.abs(spans[0].start - 0) < 1e-9)
  assert.ok(Math.abs(spans[0].end - 0.4) < 1e-9)
  assert.equal(spans[1].kind, 'hold')
  assert.ok(Math.abs(spans[1].end - 3.6) < 1e-9)
  assert.equal(spans[2].kind, 'fadeOut')
  assert.ok(Math.abs(spans[2].start - 3.6) < 1e-9)
  assert.ok(Math.abs(spans[2].end - 4) < 1e-9)
  assert.equal(
    keysForLabelTrack(
      {
        a: {
          keys: [key('k0', 0, label('a', 'CA', { visible: false })), key('k1', 2, label('a', 'CA'))]
        }
      },
      'a'
    ).length,
    2
  )
})

test('resolvedLabelTracks rebuilds independent keys from camera labels', () => {
  const tracks = resolvedLabelTracks(
    {},
    [
      { id: 'c0', time_s: 0, labels: [label('a', 'CA')] },
      { id: 'c1', time_s: 2, labels: [label('a', 'CA'), label('b', 'CB')] },
      { id: 'c2', time_s: 4, labels: [label('b', 'CB')] }
    ]
  )
  assert.equal(tracks.a.keys.length, 3)
  assert.equal(tracks.a.keys[2].label.visible, false)
  assert.equal(tracks.b.keys[0].label.visible, false)
  assert.equal(tracks.b.keys[0].time_s, 0)
  assert.equal(labelTracksFromCameraKeys([]).a, undefined)
})
