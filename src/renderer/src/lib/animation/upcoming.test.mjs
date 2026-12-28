import assert from 'node:assert/strict'
import test from 'node:test'
import { representationDrawLayers } from './interpolate.js'
import { upcomingRepresentations, withPreparedLayers } from './upcoming.js'

const key = (time_s, type, visible = true) => ({
  time_s,
  view: { id: 'a', visible, opacity: visible ? 1 : 0, representation: { type } }
})
const project = (...keys) => ({ viewKeyTracks: { a: { keys } } })

test('the next representation is asked for before its blend starts', () => {
  const p = project(key(0, 'cartoon'), key(4, 'cartoon'), key(6, 'vdw'))
  assert.deepEqual(upcomingRepresentations(p, 1).get('a'), ['cartoon'])
  assert.deepEqual(upcomingRepresentations(p, 3).get('a'), ['cartoon', 'vdw'])
  assert.deepEqual(upcomingRepresentations(p, 5).get('a'), ['cartoon', 'vdw'])
  assert.deepEqual(upcomingRepresentations(p, 6).get('a'), ['vdw'])
})

test('hidden representations are asked for only when they are about to appear', () => {
  const p = project(key(0, 'surface', false), key(5, 'surface', false), key(8, 'surface'))
  assert.equal(upcomingRepresentations(p, 0).has('a'), false)
  assert.deepEqual(upcomingRepresentations(p, 4).get('a'), ['surface'])
})

test('a layer keeps its key before, during, and after a blend', () => {
  const blend = (t) => ({ opacity: 1, representation: { type: 'vdw' }, reprBlend: { fromType: 'cartoon', toType: 'vdw', t } })
  const before = withPreparedLayers(
    representationDrawLayers({ opacity: 1, representation: { type: 'cartoon' } }),
    ['cartoon', 'vdw']
  )
  assert.deepEqual(before, [
    { key: 'cartoon', type: 'cartoon', opacity: 1 },
    { key: 'vdw', type: 'vdw', opacity: 0 }
  ])
  assert.deepEqual(representationDrawLayers(blend(0.5)).map((l) => l.key), ['cartoon', 'vdw'])
  assert.deepEqual(representationDrawLayers(blend(1)).map((l) => l.key), ['vdw'])
})
