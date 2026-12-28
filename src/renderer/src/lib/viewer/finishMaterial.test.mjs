import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Scene } from 'three'
import { applyFinish, registerFinishLayer } from './finishMaterial.js'
import { addShaderPatch } from './impostors.js'
import { MATERIAL_EFFECTS } from '../materialEffects.js'
import { MATERIAL_PRESETS, buildMaterialFromPreset } from '../colorSchemes.js'
import { interpolateView } from '../animation/interpolate.js'

test('every finish is available as a material preset', () => {
  for (const name of Object.keys(MATERIAL_EFFECTS)) {
    assert.ok(MATERIAL_PRESETS[name], name)
    const material = buildMaterialFromPreset(name)
    assert.equal(material.preset, name)
    assert.equal(material.effectStrength, 1)
  }
})

test('finishes preserve existing shaders and restore the original material', () => {
  const scene = new Scene()
  const root = new Group()
  scene.add(root)
  const material = new MeshStandardMaterial()
  addShaderPatch(material, 'base', (shader) => {
    shader.fragmentShader += '\n// base patch'
  })
  const original = material.onBeforeCompile
  const originalKey = material.customProgramCacheKey()
  const outline = new MeshBasicMaterial()
  root.add(new Mesh(undefined, material), new Mesh(undefined, outline))

  let settings = /** @type {any} */ (buildMaterialFromPreset('Glass'))
  const unregister = registerFinishLayer(scene, { root, settings: () => settings })
  const render = () =>
    scene.onBeforeRender(
      /** @type {any} */ (null),
      scene,
      /** @type {any} */ (null),
      /** @type {any} */ (null)
    )

  render()
  assert.equal(material.transparent, true)
  assert.equal(material.depthWrite, false)
  assert.equal(Object.hasOwn(outline, 'onBeforeCompile'), false)
  const shader = {
    vertexShader: '',
    fragmentShader: 'void main() {\n#include <opaque_fragment>\n}',
    uniforms: /** @type {Record<string, any>} */ ({})
  }
  material.onBeforeCompile(/** @type {any} */ (shader), /** @type {any} */ (null))
  assert.match(shader.fragmentShader, /base patch/)
  assert.match(shader.fragmentShader, /fxStrength/)
  settings = { ...settings, effectStrength: 0.4 }
  render()
  assert.equal(shader.uniforms.fxStrength.value, 0.4)

  // A surface can rebuild its own shader while the finish is active.
  delete (/** @type {any} */ (material).onBeforeCompile)
  delete (/** @type {any} */ (material).customProgramCacheKey)
  render()
  assert.match(material.customProgramCacheKey(), /finish:Glass/)

  settings = buildMaterialFromPreset('Contour')
  render()
  assert.equal(material.transparent, false)
  assert.equal(material.depthWrite, true)
  assert.match(material.customProgramCacheKey(), /finish:Contour/)

  settings = buildMaterialFromPreset('Default')
  render()
  assert.equal(Object.hasOwn(material, 'onBeforeCompile'), false)

  material.onBeforeCompile = original
  applyFinish(root, buildMaterialFromPreset('Velvet'))
  material.opacity = 0.5
  applyFinish(root, buildMaterialFromPreset('Glass'))
  applyFinish(root, null)
  assert.equal(material.onBeforeCompile, original)
  assert.equal(material.transparent, true)
  assert.notEqual(originalKey, '')
  unregister()
})

test('animated finishes keep their intensity', () => {
  const view = (/** @type {any} */ material) =>
    /** @type {any} */ ({
      id: '1',
      representation: { type: 'vdw' },
      colorScheme: { name: 'cpk' },
      material,
      opacity: 1,
      visible: true
    })
  const a = view({ ...buildMaterialFromPreset('Glass'), effectStrength: 0.2 })
  const b = view({ ...buildMaterialFromPreset('Glass'), effectStrength: 0.8 })
  const mid = /** @type {any} */ (interpolateView(a, b, 0.5))
  assert.equal(mid.material.preset, 'Glass')
  assert.ok(Math.abs(mid.material.effectStrength - 0.5) < 1e-6)
  const c = view(buildMaterialFromPreset('Chrome'))
  assert.equal(/** @type {any} */ (interpolateView(a, c, 0.2)).material.preset, 'Glass')
  assert.equal(/** @type {any} */ (interpolateView(a, c, 0.8)).material.preset, 'Chrome')
})
