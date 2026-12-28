import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enableSvelteModules } from './svelteTestLoader.mjs'

enableSvelteModules()
// Svelte rune modules need the loader above, which runs after static imports.
/** @type {any} */
const serialize = await import('../animation/serialize.js')
/** @type {any} */
const schema = await import('../animation/schema.js')
/** @type {any} */
const viewpoint = await import('../viewpoint.js')
/** @type {any} */
const interpolate = await import('../animation/interpolate.js')
/** @type {any} */
const easing = await import('../animation/keyframeEasing.js')
/** @type {any} */
const presets = await import('./stylePresets.js')
/** @type {any} */
const lighting = await import('../goodsellSceneLighting.svelte.js')
/** @type {any} */
const settings = await import('../viewerSettings.svelte.js')

/** @param {any} value @returns {any} */
const json = (value) => JSON.parse(JSON.stringify(value))
const camera = { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0], zoom: 1 }
const ctx = { path: 'test.pdb', atoms: [], bonds: [], residues: [] }

/** @param {Record<string, any>} [extra] @returns {any} */
function skinView(extra = {}) {
  return serialize.serializeView({
    id: 'v',
    selection: 'protein',
    baseSelection: 'protein',
    representation: { type: 'skin' },
    visible: true,
    opacity: 1,
    colorScheme: { name: 'constant', color: '#b9c6d8' },
    material: { preset: 'Default', metalness: 0.08, roughness: 0.48, emissiveIntensity: 0 },
    skinShrink: 0.7,
    skinSource: 'backbone',
    ...extra
  })
}

/** @param {any} view */
function oldView(view) {
  const old = json(view)
  delete old.skinShrink
  delete old.skinSource
  return old
}

/** @param {any} view @param {number} shrink @param {string} source */
function assertSkin(view, shrink, source) {
  assert.equal(view.representation.type, 'skin')
  assert.equal(view.skinShrink, shrink)
  assert.equal(view.skinSource, source)
}

/** @param {string} id */
function scene(id) {
  return presets.sceneForPreset(presets.STYLE_PRESETS.find((/** @type {any} */ p) => p.id === id))
}

test('skin settings survive saved views and old views get defaults', () => {
  const saved = skinView()
  assertSkin(serialize.deserializeView(json(saved), ctx), 0.7, 'backbone')

  const vp = viewpoint.buildViewpoint({
    snapshot: { camera, views: [saved], scene: scene('skin'), labels: [], measurements: [] },
    structure: { path: 'test.pdb' }
  })
  const loaded = viewpoint.normalizeViewpoint(json(viewpoint.serializeViewpoint(vp)))
  assertSkin(loaded.views[0], 0.7, 'backbone')
  assert.equal(loaded.scene.customBackgroundHex, scene('skin').customBackgroundHex)

  const old = oldView(saved)
  assertSkin(serialize.deserializeView(old, ctx), 0.5, 'atoms')
  const oldVp = viewpoint.normalizeViewpoint({ ...json(vp), views: [old] })
  assertSkin(oldVp.views[0], 0.5, 'atoms')

  const live = serialize.deserializeView(json(saved), ctx)
  serialize.mergeSerializedViewInto(live, old)
  assertSkin(live, 0.5, 'atoms')
  assert.equal(skinView({ skinShrink: 5 }).skinShrink, 0.9)
  assert.equal(skinView({ skinShrink: -1 }).skinShrink, 0.1)
})

test('skin settings and resolved styles survive saved animations', () => {
  const glow = skinView({
    material: {
      preset: 'Glowing',
      emissiveIntensity: 1.6,
      glowEmitLight: true,
      glowPreset: true
    }
  })
  const project = schema.createEmptyProject({
    keyframes: [{ id: 'k', time_s: 0, camera, views: [glow] }],
    cameraTrack: { keys: [{ id: 'c', time_s: 0, camera, scene: scene('glowing-skin') }] },
    viewKeyTracks: { v: { keys: [{ id: 'vk', time_s: 0, view: glow }] } },
    viewTracks: ['v']
  })
  const saved = json(schema.serializeAnimationProject(project))
  const loaded = schema.normalizeProject(saved)
  assertSkin(loaded.keyframes[0].views[0], 0.7, 'backbone')
  assertSkin(loaded.viewKeyTracks.v.keys[0].view, 0.7, 'backbone')
  assert.equal(loaded.viewKeyTracks.v.keys[0].view.material.glowPreset, true)
  assert.equal(loaded.cameraTrack.keys[0].scene.customBackgroundHex, '#000000')

  const old = json(saved)
  old.keyframes[0].views[0] = oldView(old.keyframes[0].views[0])
  old.viewKeyTracks.v.keys[0].view = oldView(old.viewKeyTracks.v.keys[0].view)
  const oldLoaded = schema.normalizeProject(old)
  assertSkin(serialize.deserializeView(oldLoaded.viewKeyTracks.v.keys[0].view, ctx), 0.5, 'atoms')
  assertSkin(serialize.deserializeView(oldLoaded.keyframes[0].views[0], ctx), 0.5, 'atoms')
})

test('skin animation interpolates shrink and crossfades to other representations', () => {
  const a = skinView({ skinShrink: 0.2, skinSource: 'atoms' })
  const b = skinView({ skinShrink: 0.8, skinSource: 'backbone' })
  const quarter = interpolate.interpolateView(a, b, 0.25)
  assert.ok(Math.abs(quarter.skinShrink - 0.35) < 1e-9)
  assert.equal(quarter.skinSource, 'atoms')
  assert.equal(interpolate.interpolateView(a, b, 0.75).skinSource, 'backbone')
  assert.equal(interpolate.interpolateView(oldView(a), b, 0).skinShrink, 0.5)

  assert.equal(easing.viewsApproximatelyEqual(a, json(a)), true)
  assert.equal(easing.viewsApproximatelyEqual(a, { ...a, skinShrink: 0.3 }), false)
  assert.equal(easing.viewsApproximatelyEqual(a, { ...a, skinSource: 'backbone' }), false)
  assert.equal(
    easing.viewsApproximatelyEqual(skinView({ skinShrink: 0.5, skinSource: 'atoms' }), oldView(a)),
    true
  )

  const cartoon = skinView({ representation: { type: 'cartoon' } })
  const layers = interpolate.representationDrawLayers(interpolate.interpolateView(a, cartoon, 0.4))
  assert.deepEqual(
    layers.map((/** @type {any} */ l) => l.type),
    ['skin', 'cartoon']
  )
})

test('scene transitions blend backgrounds and fade extra lights', () => {
  const start = { ...scene('default'), theme: 'dark' }
  const end = { ...scene('studio'), theme: 'dark' }
  const mid = interpolate.interpolateScene(start, end, 0.5)
  assert.equal(mid.backgroundMode, 'custom')
  assert.notEqual(mid.customBackgroundHex, '#0c0e12')
  assert.notEqual(mid.customBackgroundHex, end.customBackgroundHex)
  assert.equal(interpolate.interpolateScene(start, end, 0).backgroundMode, 'theme')
  assert.equal(
    interpolate.interpolateScene(start, end, 1).customBackgroundHex,
    end.customBackgroundHex
  )

  const dark = scene('glowing-ligands')
  const light = scene('goodsell')
  assert.equal(interpolate.interpolateScene(dark, light, 0).customBackgroundHex, '#000000')
  assert.notEqual(interpolate.interpolateScene(dark, light, 0.5).customBackgroundHex, '#000000')

  const one = { directionalLights: [end.directionalLights[0]] }
  const three = { directionalLights: end.directionalLights }
  const between = interpolate.interpolateScene(one, three, 0.5)
  assert.equal(between.directionalLights.length, 3)
  assert.ok(
    Math.abs(between.directionalLights[2].intensity - end.directionalLights[2].intensity / 2) < 1e-9
  )
  assert.equal(interpolate.interpolateScene(one, three, 0).directionalLights.length, 1)
})

test('Goodsell lighting keeps the lighting chosen by a preset or keyframe', () => {
  const goodsell = [
    skinView({
      material: { preset: 'Goodsell', useGoodsellLighting: true }
    })
  ]
  lighting.syncGoodsellSceneLighting(false)
  serialize.applySceneSettings(scene('goodsell'))
  lighting.adoptSceneLightingForViews(goodsell, scene('goodsell'))
  lighting.syncGoodsellSceneLighting(true)
  assert.equal(settings.viewerSettings.ambientIntensity, scene('goodsell').ambientIntensity)

  serialize.applySceneSettings(scene('studio'))
  lighting.adoptSceneLightingForViews([skinView()], scene('studio'))
  lighting.syncGoodsellSceneLighting(false)
  assert.equal(settings.viewerSettings.ambientIntensity, scene('studio').ambientIntensity)
  assert.equal(settings.viewerSettings.directionalLights.length, 3)

  // Switching a material manually still applies and restores flat lighting.
  lighting.syncGoodsellSceneLighting(true)
  assert.equal(settings.viewerSettings.ambientIntensity, 0.88)
  lighting.syncGoodsellSceneLighting(false)
  assert.equal(settings.viewerSettings.ambientIntensity, scene('studio').ambientIntensity)
})
