import assert from 'node:assert/strict'
import test from 'node:test'
import { liveViewMatchesSavedFrame } from './savedFrame.js'

const camera = {
  position: [0, 10, 40],
  target: [0, 0, 0],
  up: [0, 1, 0],
  zoom: 1,
  framing: { center: [0, 0, 0], extent: 50, framingZoom: 1 }
}

const scene = { theme: 'dark', backgroundMode: 'theme' }
const viewport = { axesVisible: true, axesLinesVisible: false }
const view = {
  id: 'prot',
  visible: true,
  opacity: 1,
  selection: 'protein',
  representation: { type: 'cartoon' },
  colorScheme: { name: 'ss' }
}

const live = {
  camera,
  scene,
  viewport,
  labels: [],
  measurements: [],
  views: [view]
}

function projectWithKey() {
  return {
    cameraTrack: {
      keys: [
        {
          id: 'c0',
          time_s: 0,
          camera,
          cameraEasing: 'linear',
          scene,
          viewport,
          labels: [],
          measurements: []
        }
      ]
    },
    structureTracks: {},
    viewKeyTracks: {
      prot: { keys: [{ id: 'v0', time_s: 0, view }] }
    },
    viewTracks: ['prot']
  }
}

test('liveViewMatchesSavedFrame is false before any key exists', () => {
  assert.equal(
    liveViewMatchesSavedFrame(
      { cameraTrack: { keys: [] }, structureTracks: {}, viewKeyTracks: {}, viewTracks: [] },
      0,
      live
    ),
    false
  )
})

test('liveViewMatchesSavedFrame accepts the captured view', () => {
  assert.equal(liveViewMatchesSavedFrame(projectWithKey(), 0, live), true)
})

test('liveViewMatchesSavedFrame notices a moved camera', () => {
  const moved = {
    ...live,
    camera: { ...camera, position: [8, 10, 40] }
  }
  assert.equal(liveViewMatchesSavedFrame(projectWithKey(), 0, moved), false)
})

test('liveViewMatchesSavedFrame notices a representation that was never keyed', () => {
  const extra = {
    ...live,
    views: [
      view,
      {
        id: 'ions',
        visible: true,
        opacity: 1,
        selection: 'ion',
        representation: { type: 'vdw' },
        colorScheme: { name: 'cpk' }
      }
    ]
  }
  assert.equal(liveViewMatchesSavedFrame(projectWithKey(), 0, extra), false)
})
