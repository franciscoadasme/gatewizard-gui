import assert from 'node:assert/strict'
import test from 'node:test'
import {
  captureLabelKeyTracks,
  captureViewReplacementKeys,
  hideLiveViewsOutsideSample,
  interpolateChannelsAtTime,
  labelTracksFromCameraKeys,
  migrateKeyframesToChannelTracks,
  previousAnimationBeat,
  serializedViewsForAnimationCapture
} from './channelTracks.js'
import { serializeAnimationProject, normalizeProject } from './schema.js'
import { viewsApproximatelyEqual } from './keyframeEasing.js'
import { animExportFrameTime } from './timelinePlayhead.js'
import { syncProjectViewTracks } from './tracks.js'

function solidView(id, color, extras = {}) {
  return {
    id,
    structureId: 's1',
    selection: 'ion',
    baseSelection: 'ion',
    visible: true,
    opacity: 1,
    representation: { type: 'ball+stick' },
    colorScheme: { name: 'uniform', color },
    material: {},
    ...extras
  }
}

const cam = (zoom) => ({
  position: [0, 0, 10],
  target: [0, 0, 0],
  up: [0, 1, 0],
  zoom,
  framing: { center: [0, 0, 0], extent: 40, framingZoom: zoom }
})

test('migrateKeyframesToChannelTracks expands shared keyframes into channels', () => {
  const migrated = migrateKeyframesToChannelTracks(
    [
      {
        id: 'k0',
        name: 'A',
        time_s: 0,
        camera: cam(1),
        cameraEasing: 'linear',
        views: [
          {
            id: 'v1',
            structureId: 's1',
            selection: 'protein',
            visible: true,
            opacity: 1
          }
        ],
        scene: {},
        labels: [],
        measurements: [],
        coordPatches: { s1: { indices: [0], xyz: [0, 0, 0] } },
        motionEasings: { s1: { easing: 'linear' } }
      },
      {
        id: 'k1',
        name: 'B',
        time_s: 2,
        camera: cam(2),
        cameraEasing: 'easeInOutCubic',
        views: [
          {
            id: 'v1',
            structureId: 's1',
            selection: 'protein',
            visible: true,
            opacity: 1
          }
        ],
        scene: {},
        labels: [],
        measurements: [],
        coordPatches: { s1: { indices: [0], xyz: [10, 0, 0] } },
        motionEasings: { s1: { easing: 'linear' } }
      }
    ],
    's1'
  )

  assert.equal(migrated.cameraTrack.keys.length, 2)
  assert.equal(migrated.structureTracks.s1.keys.length, 2)
  assert.equal(migrated.viewKeyTracks.v1.keys.length, 2)
  assert.equal(migrated.cameraTrack.keys[0].time_s, 0)
  assert.equal(migrated.structureTracks.s1.keys[1].coordPatch.xyz[0], 10)
})

test('normalizeProject migrates legacy keyframes into channel tracks', () => {
  const project = normalizeProject({
    format: 'gatewizard-animation',
    version: 7,
    duration_s: 4,
    fps: 30,
    keyframes: [
      {
        id: 'a',
        time_s: 0,
        camera: cam(1),
        views: [{ id: 'v1', structureId: 's1', selection: 'all', visible: true }],
        scene: {},
        labels: [],
        measurements: [],
        coordPatches: { s1: { indices: [0], xyz: [0, 0, 0] } }
      },
      {
        id: 'b',
        time_s: 1,
        camera: cam(2),
        views: [{ id: 'v1', structureId: 's1', selection: 'all', visible: true }],
        scene: {},
        labels: [],
        measurements: [],
        coordPatches: { s1: { indices: [0], xyz: [4, 0, 0] } }
      }
    ],
    structures: [{ id: 's1', label: 'Mol' }]
  })

  assert.ok(project.cameraTrack.keys.length >= 2)
  assert.ok(project.structureTracks.s1?.keys?.length >= 2)
  assert.ok(project.viewKeyTracks.v1?.keys?.length >= 2)
})

test('camera and structure keys at different times animate independently', () => {
  const project = {
    cameraTrack: {
      keys: [
        {
          id: 'c0',
          time_s: 0,
          camera: cam(1),
          cameraEasing: 'linear'
        },
        {
          id: 'c1',
          time_s: 2,
          camera: cam(3),
          cameraEasing: 'linear'
        }
      ]
    },
    structureTracks: {
      s1: {
        keys: [
          {
            id: 'm0',
            time_s: 1,
            coordPatch: { indices: [0], xyz: [0, 0, 0] },
            motionEasing: 'linear'
          },
          {
            id: 'm1',
            time_s: 3,
            coordPatch: { indices: [0], xyz: [10, 0, 0] },
            motionEasing: 'linear'
          }
        ]
      }
    },
    viewKeyTracks: {},
    viewTracks: []
  }

  const at0 = interpolateChannelsAtTime(project, 0, null, 's1')
  assert.ok(at0)
  assert.equal(at0.camera.zoom, 1)
  assert.equal(at0.coordPatches?.s1, undefined)

  const at1 = interpolateChannelsAtTime(project, 1, null, 's1')
  assert.ok(at1)
  assert.ok(Math.abs(at1.camera.zoom - 2) < 1e-6, `camera mid at t=1, zoom=${at1.camera.zoom}`)
  assert.ok(at1.coordPatches?.s1)
  assert.ok(Math.abs(at1.coordPatches.s1.xyz[0]) < 1e-6)

  const at2 = interpolateChannelsAtTime(project, 2, null, 's1')
  assert.ok(at2)
  assert.equal(at2.camera.zoom, 3)
  assert.ok(Math.abs(at2.coordPatches.s1.xyz[0] - 5) < 1e-6)

  const at3 = interpolateChannelsAtTime(project, 3, null, 's1')
  assert.ok(at3)
  assert.equal(at3.camera.zoom, 3)
  assert.ok(Math.abs(at3.coordPatches.s1.xyz[0] - 10) < 1e-6)
})

test('channel playback blends background, lights, fog, and shadows with the camera easing', () => {
  const pose = cam(1)
  const project = {
    cameraTrack: {
      keys: [
        {
          id: 'c0',
          time_s: 0,
          camera: pose,
          cameraEasing: 'linear',
          scene: {
            backgroundMode: 'custom',
            customBackgroundHex: '#000000',
            ambientIntensity: 0,
            hemisphereIntensity: 0,
            fog: { enabled: true, near: 70, far: 200, color: '#000000', matchBackground: false },
            shadows: { enabled: true, strength: 0, softness: 0.45 }
          }
        },
        {
          id: 'c1',
          time_s: 2,
          camera: pose,
          cameraEasing: 'linear',
          scene: {
            backgroundMode: 'custom',
            customBackgroundHex: '#ffffff',
            ambientIntensity: 2,
            hemisphereIntensity: 2,
            fog: { enabled: true, near: 140, far: 200, color: '#ffffff', matchBackground: false },
            shadows: { enabled: true, strength: 1, softness: 0.45 }
          }
        }
      ]
    },
    structureTracks: {},
    viewKeyTracks: {},
    viewTracks: []
  }
  const mid = interpolateChannelsAtTime(project, 1, null, 's1')
  assert.ok(mid)
  assert.equal(mid.scene.customBackgroundHex, '#808080')
  assert.ok(Math.abs(mid.scene.ambientIntensity - 1) < 1e-6)
  assert.ok(Math.abs(mid.scene.hemisphereIntensity - 1) < 1e-6)
  assert.ok(Math.abs(mid.scene.fog.near - 105) < 1e-6)
  assert.ok(Math.abs(mid.scene.shadows.strength - 0.5) < 1e-6)
})

test('export frame clock stays i/fps for channel projects', () => {
  assert.equal(animExportFrameTime(0, 30, 10), 0)
  assert.equal(animExportFrameTime(15, 30, 10), 0.5)
  assert.equal(animExportFrameTime(30, 30, 10), 1)
  assert.equal(animExportFrameTime(999, 30, 2), 2)
})

test('syncProjectViewTracks keeps channel viewKeyTracks ids when keyframes empty', () => {
  const project = {
    keyframes: [],
    viewTracks: ['ion'],
    viewKeyTracks: {
      ion: {
        keys: [
          { id: 'a', time_s: 0, view: solidView('ion', '#ff0000'), styleEasing: 'linear' },
          { id: 'b', time_s: 2, view: solidView('ion', '#0000ff'), styleEasing: 'linear' }
        ]
      }
    }
  }
  syncProjectViewTracks(project)
  assert.deepEqual(project.viewTracks, ['ion'])

  const mid = interpolateChannelsAtTime({ ...project, viewTracks: [] }, 1, null, 's1')
  assert.ok(mid)
  assert.equal(mid.views.length, 1)
  assert.ok(mid.views[0].colorScheme?.color)
  assert.notEqual(mid.views[0].colorScheme.color, '#ff0000')
  assert.notEqual(mid.views[0].colorScheme.color, '#0000ff')
})

test('representation style keys lerp color independently of structure motion', () => {
  const project = {
    viewTracks: ['ion'],
    cameraTrack: { keys: [{ id: 'c0', time_s: 0, camera: cam(1), cameraEasing: 'linear' }] },
    structureTracks: {
      s1: {
        keys: [
          {
            id: 'm0',
            time_s: 0,
            coordPatch: { indices: [0], xyz: [0, 0, 0] },
            motionEasing: 'linear'
          },
          {
            id: 'm1',
            time_s: 1,
            coordPatch: { indices: [0], xyz: [10, 0, 0] },
            motionEasing: 'linear'
          }
        ]
      }
    },
    viewKeyTracks: {
      ion: {
        keys: [
          {
            id: 'v0',
            time_s: 2,
            view: solidView('ion', '#000000'),
            styleEasing: 'linear'
          },
          {
            id: 'v1',
            time_s: 4,
            view: solidView('ion', '#ffffff'),
            styleEasing: 'linear'
          }
        ]
      }
    }
  }

  const at05 = interpolateChannelsAtTime(project, 0.5, null, 's1')
  assert.ok(at05.coordPatches?.s1)
  assert.ok(Math.abs(at05.coordPatches.s1.xyz[0] - 5) < 1e-6)
  assert.equal(at05.views.length, 0, 'style keys have not started yet')

  const at3 = interpolateChannelsAtTime(project, 3, null, 's1')
  assert.ok(at3.views.length === 1)
  assert.equal(at3.coordPatches?.s1?.xyz[0], 10)
  // Mid gray between black and white with linear style easing
  const hex = String(at3.views[0].colorScheme.color).toLowerCase()
  assert.match(hex, /^#[0-9a-f]{6}$/)
  const r = parseInt(hex.slice(1, 3), 16)
  assert.ok(r > 80 && r < 180, `expected mid gray red channel, got ${hex}`)
})

test('channel playback blends label and measurement settings between camera keys', () => {
  const pose = cam(1)
  const label = (size, extras = {}) => ({
    id: 'lbl',
    atomIndex: 4,
    text: 'CA',
    size,
    color: '#ffffff',
    background: '#000000',
    backgroundOpacity: extras.backgroundOpacity ?? 0.2,
    padding: extras.padding ?? 2,
    radius: extras.radius ?? 0,
    offsetY: extras.offsetY ?? 10,
    liftDir: extras.liftDir ?? 'up',
    visible: true,
    fadeEnabled: false
  })
  const measurement = (size, extras = {}) => ({
    id: 'meas',
    type: 'distance',
    atomIndices: [1, 2],
    size,
    lineWidth: extras.lineWidth ?? 2,
    color: '#facc15',
    background: '#000000',
    backgroundOpacity: extras.backgroundOpacity ?? 0.2,
    padding: extras.padding ?? 2,
    radius: extras.radius ?? 0,
    offsetY: extras.offsetY ?? 0,
    liftDir: extras.liftDir ?? 'up',
    visible: true,
    fadeEnabled: false
  })
  const project = {
    cameraTrack: {
      keys: [
        {
          id: 'c0',
          time_s: 0,
          camera: pose,
          cameraEasing: 'linear',
          labels: [label(12)],
          measurements: [measurement(10)]
        },
        {
          id: 'c1',
          time_s: 2,
          camera: pose,
          cameraEasing: 'linear',
          labels: [
            label(24, {
              backgroundOpacity: 1,
              padding: 10,
              radius: 8,
              offsetY: 30,
              liftDir: 'right'
            })
          ],
          measurements: [
            measurement(20, {
              lineWidth: 6,
              backgroundOpacity: 1,
              padding: 10,
              radius: 8,
              offsetY: 20,
              liftDir: 'right'
            })
          ]
        }
      ]
    },
    structureTracks: {},
    viewKeyTracks: {},
    viewTracks: []
  }

  const mid = interpolateChannelsAtTime(project, 1, null, 's1')
  assert.ok(mid)
  assert.equal(mid.labels.length, 1)
  assert.ok(Math.abs(mid.labels[0].size - 18) < 1e-6)
  assert.ok(Math.abs(mid.labels[0].backgroundOpacity - 0.6) < 1e-6)
  assert.ok(Math.abs(mid.labels[0].padding - 6) < 1e-6)
  assert.ok(Math.abs(mid.labels[0].radius - 4) < 1e-6)
  assert.ok(Math.abs(mid.labels[0].screenDX - 15) < 1e-6)
  assert.ok(Math.abs(mid.labels[0].screenDY - -5) < 1e-6)
  assert.equal(mid.measurements.length, 1)
  assert.ok(Math.abs(mid.measurements[0].size - 15) < 1e-6)
  assert.ok(Math.abs(mid.measurements[0].lineWidth - 4) < 1e-6)
  assert.ok(Math.abs(mid.measurements[0].radius - 4) < 1e-6)
})

test('label tracks sample independently of camera key times', () => {
  const pose = cam(1)
  const project = {
    cameraTrack: {
      keys: [
        { id: 'c0', time_s: 0, camera: pose, cameraEasing: 'linear', labels: [], measurements: [] },
        { id: 'c1', time_s: 4, camera: pose, cameraEasing: 'linear', labels: [], measurements: [] }
      ]
    },
    structureTracks: {},
    viewKeyTracks: {},
    labelKeyTracks: {
      lab: {
        keys: [
          {
            id: 'l0',
            time_s: 1,
            label: {
              id: 'lab',
              atomIndex: 0,
              text: 'CA',
              size: 10,
              visible: true,
              fadeEnabled: false
            }
          },
          {
            id: 'l1',
            time_s: 3,
            label: {
              id: 'lab',
              atomIndex: 0,
              text: 'CA',
              size: 30,
              visible: true,
              fadeEnabled: false
            }
          }
        ]
      }
    },
    viewTracks: []
  }
  assert.equal(interpolateChannelsAtTime(project, 0.5, null, 's1')?.labels.length ?? 0, 0)
  const mid = interpolateChannelsAtTime(project, 2, null, 's1')
  assert.equal(mid?.labels.length, 1)
  assert.ok(Math.abs((mid?.labels[0].size ?? 0) - 20) < 1e-6)
})

test('labelTracksFromCameraKeys writes hide keys when a label leaves a later camera key', () => {
  const tracks = labelTracksFromCameraKeys([
    { time_s: 0, labels: [{ id: 'a', atomIndex: 0, text: 'CA', visible: true }] },
    { time_s: 2, labels: [] }
  ])
  assert.equal(tracks.a.keys.length, 2)
  assert.equal(tracks.a.keys[1].label.visible, false)
})

test('captureLabelKeyTracks writes a new key only when the label changes', () => {
  const first = captureLabelKeyTracks(
    {},
    [{ id: 'a', atomIndex: 0, text: 'CA', size: 12, visible: true }],
    0
  )
  const same = captureLabelKeyTracks(
    first,
    [{ id: 'a', atomIndex: 0, text: 'CA', size: 12, visible: true }],
    2
  )
  assert.equal(same.a.keys.length, 1)
  const changed = captureLabelKeyTracks(
    same,
    [{ id: 'a', atomIndex: 0, text: 'CA', size: 18, visible: true }],
    2
  )
  assert.equal(changed.a.keys.length, 2)
  const hidden = captureLabelKeyTracks(changed, [], 4)
  assert.equal(hidden.a.keys.length, 3)
  assert.equal(hidden.a.keys[2].label.visible, false)
})

function replacementProject() {
  const points = solidView('points', '#ffffff', {
    selection: 'all',
    baseSelection: 'all',
    representation: { type: 'points' }
  })
  const cartoon = solidView('cartoon', '#88aaff', {
    selection: 'protein',
    baseSelection: 'protein',
    representation: { type: 'cartoon' }
  })
  let viewKeyTracks = {
    points: {
      keys: [{ id: 'p0', time_s: 0, view: points, styleEasing: 'linear' }]
    }
  }
  let n = 0
  viewKeyTracks = captureViewReplacementKeys(viewKeyTracks, [cartoon], 5, 0, () => `k${++n}`)
  return {
    cameraTrack: {
      keys: [
        { id: 'c0', time_s: 0, camera: cam(1), cameraEasing: 'linear' },
        { id: 'c1', time_s: 5, camera: cam(1), cameraEasing: 'linear' }
      ]
    },
    structureTracks: {},
    viewKeyTracks,
    viewTracks: ['points', 'cartoon'],
    keyframes: [],
    duration_s: 10,
    fps: 30,
    name: 'blend'
  }
}

test('auto-generate capture hides the replaced view and backfills the new one', () => {
  const project = replacementProject()
  const pointKeys = project.viewKeyTracks.points.keys
  const cartoonKeys = project.viewKeyTracks.cartoon.keys
  assert.equal(pointKeys.length, 2)
  assert.equal(pointKeys[1].time_s, 5)
  assert.equal(pointKeys[1].view.visible, false)
  assert.equal(pointKeys[1].view.opacity, 0)
  assert.equal(cartoonKeys.length, 2)
  assert.equal(cartoonKeys[0].time_s, 0)
  assert.equal(cartoonKeys[0].view.visible, false)
  assert.equal(cartoonKeys[0].view.opacity, 0)
  assert.equal(cartoonKeys[1].time_s, 5)
  assert.equal(cartoonKeys[1].view.visible, true)
})

test('shown-to-hidden representations crossfade across the whole segment', () => {
  const project = replacementProject()
  const at0 = interpolateChannelsAtTime(project, 0, null, 's1')
  const mid = interpolateChannelsAtTime(project, 2.5, null, 's1')
  const at5 = interpolateChannelsAtTime(project, 5, null, 's1')
  assert.ok(at0 && mid && at5)
  const shown = (state, id) => state.views.find((view) => view.id === id)
  assert.equal(shown(at0, 'points')?.visible, true)
  assert.ok((shown(at0, 'points')?.opacity ?? 0) > 0.99)
  assert.ok((shown(at0, 'cartoon')?.opacity ?? 1) < 0.01)
  assert.ok((shown(mid, 'points')?.opacity ?? 0) > 0.2)
  assert.ok((shown(mid, 'points')?.opacity ?? 1) < 0.8)
  assert.ok((shown(mid, 'cartoon')?.opacity ?? 0) > 0.2)
  assert.ok((shown(mid, 'cartoon')?.opacity ?? 1) < 0.8)
  assert.ok((shown(at5, 'points')?.opacity ?? 1) < 0.01)
  assert.equal(shown(at5, 'cartoon')?.visible, true)
  assert.ok((shown(at5, 'cartoon')?.opacity ?? 0) > 0.99)
})

test('playback hides a live generated view that is absent from the sample', () => {
  const live = [
    { id: 'cartoon', visible: true, opacity: 1 },
    { id: 'sel', visible: true, opacity: 1, _isSelHighlight: true }
  ]
  hideLiveViewsOutsideSample(live, [{ id: 'points' }])
  assert.equal(live[0].visible, false)
  assert.equal(live[0].opacity, 0)
  assert.equal(live[1].visible, true)
  const restored = serializedViewsForAnimationCapture(
    live,
    [{ id: 'cartoon', visible: false, opacity: 0, representation: { type: 'cartoon' } }],
    {}
  )
  assert.equal(restored[0].visible, true)
  assert.equal(restored[0].opacity, 1)
})

test('serialize and load keep replaced and generated representation tracks', () => {
  const project = replacementProject()
  const saved = serializeAnimationProject(project, { path: 'x.pdb', topology: null })
  const loaded = normalizeProject(saved)
  assert.ok(loaded.viewTracks.includes('points'))
  assert.ok(loaded.viewTracks.includes('cartoon'))
  assert.equal(loaded.viewKeyTracks.points.keys.length, 2)
  assert.equal(loaded.viewKeyTracks.cartoon.keys.length, 2)
  assert.equal(loaded.viewKeyTracks.points.keys[1].view.opacity, 0)
  assert.equal(loaded.viewKeyTracks.cartoon.keys[0].view.opacity, 0)
  const before = interpolateChannelsAtTime(project, 2.5, null, 's1')
  const after = interpolateChannelsAtTime(loaded, 2.5, null, 's1')
  assert.ok(before && after)
  assert.equal(after.views.length, before.views.length)
  for (const view of before.views) {
    const loadedView = after.views.find((item) => item.id === view.id)
    assert.ok(loadedView)
    assert.ok(Math.abs((loadedView.opacity ?? 0) - (view.opacity ?? 0)) < 1e-6)
  }
})

test('previousAnimationBeat finds the latest key before the playhead', () => {
  const project = replacementProject()
  assert.equal(previousAnimationBeat(project, 5), 0)
  assert.equal(previousAnimationBeat(project, 0), null)
})

test('viewsApproximatelyEqual detects color-only style changes', () => {
  const a = solidView('ion', '#ff0000')
  const b = solidView('ion', '#00ff00')
  assert.equal(viewsApproximatelyEqual(a, a), true)
  assert.equal(viewsApproximatelyEqual(a, b), false)
  assert.equal(viewsApproximatelyEqual(a, { ...a, opacity: 0.5 }), false)
})

test('style easing lerps constant colorScheme, bondColor, and material.color', async () => {
  const { interpolateView } = await import('./interpolate.js')
  const a = {
    id: 'ion',
    selection: 'ion',
    baseSelection: 'ion',
    representation: { type: 'ball-stick' },
    visible: true,
    opacity: 1,
    colorScheme: { name: 'constant', color: '#ff0000' },
    material: { preset: 'Default', color: '#ff0000', metalness: 0, roughness: 0.5, emissiveIntensity: 0 },
    bondColor: '#ff0000',
    ssColors: null
  }
  const b = {
    ...a,
    colorScheme: { name: 'constant', color: '#0000ff' },
    material: { preset: 'Default', color: '#0000ff', metalness: 0, roughness: 0.5, emissiveIntensity: 0 },
    bondColor: '#0000ff'
  }
  const mid = interpolateView(a, b, 0.5)
  assert.equal(mid.colorScheme.color, '#800080')
  assert.equal(mid.bondColor, '#800080')
  assert.equal(mid.material.color, '#800080')
})

test('the trajectory runs through every frame between two structure keys', () => {
  const project = {
    cameraTrack: { keys: [{ id: 'c0', time_s: 0, camera: cam(1), cameraEasing: 'linear' }] },
    structureTracks: {
      s1: {
        keys: [
          { id: 'm0', time_s: 0, trajFrame: 0, motionEasing: 'linear' },
          { id: 'm1', time_s: 4, trajFrame: 99, motionEasing: 'linear' },
          { id: 'm2', time_s: 6, trajFrame: 49, motionEasing: 'linear' }
        ]
      }
    },
    viewKeyTracks: {}
  }
  const frameAt = (t) => interpolateChannelsAtTime(project, t, null, 's1').trajFrame
  const shown = new Set()
  for (let i = 0; i <= 120; i++) shown.add(Math.round(frameAt(i / 30)))
  assert.equal(shown.size, 100)
  assert.equal(frameAt(0), 0)
  assert.equal(frameAt(2), 49.5)
  assert.equal(frameAt(4), 99)
  assert.equal(frameAt(5), 74, 'a later key can run it backwards')
  assert.equal(frameAt(8), 49, 'the last key holds')
})

test('a structure key without a trajectory frame keeps the previous one', () => {
  const project = {
    cameraTrack: { keys: [{ id: 'c0', time_s: 0, camera: cam(1), cameraEasing: 'linear' }] },
    structureTracks: {
      s1: {
        keys: [
          { id: 'm0', time_s: 0, trajFrame: 10, motionEasing: 'linear' },
          { id: 'm1', time_s: 1, motionEasing: 'linear' },
          { id: 'm2', time_s: 2, trajFrame: 20, motionEasing: 'linear' }
        ]
      }
    },
    viewKeyTracks: {}
  }
  const frameAt = (t) => interpolateChannelsAtTime(project, t, null, 's1').trajFrame
  assert.equal(frameAt(0.5), 10)
  assert.equal(frameAt(1.5), 15)
})
