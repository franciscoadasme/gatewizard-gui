import { EqualDepth, LessEqualDepth } from 'three'
import { MATERIAL_EFFECTS, isMaterialEffect } from '../materialEffects.js'

/** @type {Record<string, string>} */
const SHADERS = {
  Contour: `
    float gray = dot(fxBase, vec3(0.2126, 0.7152, 0.0722));
    vec3 tint = mix(vec3(gray), fxBase, 0.35);
    float edge = smoothstep(0.18, 0.92, fxRim);
    float line = smoothstep(0.62, 0.97, fxRim);
    fxColor = tint * (0.035 + 0.16 * fxRim + 0.04 * fxDiffuse)
      + mix(tint, vec3(1.0), 0.55) * (0.62 * edge * edge + 0.38 * line);
  `,
  Glass: `
    float fresnel = pow(fxRim, 2.6);
    float strip = fxSoftbox(fxReflect, max(fxRough, 0.35));
    fxColor = fxBase * (0.45 + 0.30 * fxFacing)
      + mix(fxBase, vec3(1.0), 0.55) * (0.55 * fresnel)
      + vec3(1.0) * (strip * 0.30 + fxSpec * 0.65);
    fxAlpha = clamp(0.20 + 0.48 * fresnel + 0.22 * strip + 0.55 * fxSpec, 0.0, 0.92);
  `,
  'Frosted glass': `
    float grain = fxHash(floor(gl_FragCoord.xy * 0.75)) - 0.5;
    float fresnel = pow(fxRim, 1.6);
    fxColor = fxBase * (0.48 + 0.35 * fxDiffuse + 0.12 * grain)
      + vec3(0.10 + 0.32 * fresnel + 0.35 * fxSpec);
    fxAlpha = clamp(0.48 + 0.38 * fresnel + 0.15 * fxSpec + 0.05 * grain, 0.0, 0.97);
  `,
  Iridescent: `
    float phase = fxFacing * 1.25 + fxN.x * 0.22 + fxN.y * 0.35 + fxWorld.z * 0.006;
    vec3 film = fxSpectrum(phase);
    vec3 tinted = mix(fxBase, film, 0.48 + 0.30 * fxRim);
    vec3 env = fxEnvironment(fxReflect, fxRough);
    fxColor = tinted * (0.30 + 0.48 * fxDiffuse)
      + tinted * env * (0.20 + 0.45 * fxMetal)
      + vec3(1.0) * fxSpec * 0.9;
  `,
  Hologram: `
    float scan = 0.5 + 0.5 * sin(fxWorld.z * 5.0);
    float lines = smoothstep(0.55, 0.95, scan);
    float edge = pow(fxRim, 1.5);
    fxColor = fxBase * (0.35 + 0.45 * lines) + mix(fxBase, vec3(1.0), 0.45) * edge;
    fxAlpha = clamp(0.16 + 0.20 * lines + 0.64 * edge, 0.0, 0.95);
  `,
  Chrome: `
    vec3 env = fxEnvironment(fxReflect, fxRough);
    vec3 tint = mix(vec3(1.0), fxBase, 0.35 + 0.65 * fxMetal);
    fxColor = tint * env + mix(vec3(1.0), fxBase, 0.4) * fxSpec;
  `,
  Velvet: `
    float fiber = fxNoise(fxWorld * 3.2);
    float sheen = pow(fxRim, 1.7);
    vec3 light = mix(fxBase, vec3(1.0), 0.38);
    fxColor = fxBase * (0.16 + 0.48 * fxDiffuse)
      + light * sheen * (0.65 + 0.20 * fiber)
      + fxBase * (fiber - 0.5) * 0.12;
  `,
  Jelly: `
    float wrap = 0.5 + 0.5 * dot(fxN, fxKey);
    vec3 scatter = mix(fxBase, vec3(1.0), 0.18);
    fxColor = fxBase * (0.55 + 0.30 * wrap)
      + scatter * (0.22 * pow(fxFacing, 1.5))
      + vec3(1.0) * (fxSpec * 0.95 + 0.12 * pow(fxRim, 3.0));
  `,
  Marble: `
    vec3 p = fxWorld * 0.075;
    float turbulence = fxNoise(p) * 0.55 + fxNoise(p * 2.1) * 0.28 + fxNoise(p * 4.3) * 0.17;
    float wave = sin((p.x + p.y * 0.7 + p.z * 0.45 + turbulence * 3.8) * 3.14159);
    float vein = 1.0 - smoothstep(0.0, 0.16, abs(wave));
    float fine = 1.0 - smoothstep(0.0, 0.07, abs(sin((p.z - p.x * 0.6 + turbulence * 5.0) * 4.0)));
    vec3 stone = mix(fxBase, vec3(0.96, 0.94, 0.89), 0.30 + 0.25 * turbulence);
    vec3 mineral = fxBase * 0.38;
    stone = mix(stone, mineral, clamp(vein * 0.78 + fine * 0.30, 0.0, 0.9));
    fxColor = stone * (0.42 + 0.58 * fxDiffuse)
      + vec3(1.0) * fxSpec * 0.65
      + fxEnvironment(fxReflect, fxRough) * 0.06;
  `
}

const COMMON = `
uniform float fxStrength;
float fxHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
float fxHash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float fxNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fxHash3(i), fxHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(fxHash3(i + vec3(0.0, 1.0, 0.0)), fxHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(fxHash3(i + vec3(0.0, 0.0, 1.0)), fxHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(fxHash3(i + vec3(0.0, 1.0, 1.0)), fxHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
vec3 fxSpectrum(float t) {
  return 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
}
float fxSoftbox(vec3 r, float rough) {
  float w = 0.06 + rough * 0.35;
  float a = 1.0 - smoothstep(0.10, 0.10 + w, abs(r.x + 0.48));
  float b = smoothstep(-0.15, 0.25, r.y);
  float c = 1.0 - smoothstep(0.04, 0.04 + w, abs(r.x - 0.62));
  return clamp(a * b + 0.65 * c, 0.0, 1.0);
}
vec3 fxEnvironment(vec3 r, float rough) {
  float w = 0.03 + rough * 0.3;
  float sky = smoothstep(-w, w + 0.08, r.y);
  vec3 env = mix(vec3(0.10, 0.11, 0.14), vec3(0.82, 0.88, 0.96), sky);
  env = mix(env, vec3(0.42, 0.46, 0.55), smoothstep(0.35, 1.0, r.y));
  env += vec3(0.65) * fxSoftbox(r, rough);
  env += vec3(0.30, 0.25, 0.22) * (1.0 - smoothstep(0.0, 0.25 + w, abs(r.y + 0.55)));
  return min(env, vec3(1.0));
}
`

/**
 * @param {string} name
 */
function effectCode(name) {
  return `
{
  vec3 fxN = normal / max(length(normal), 0.00001);
  vec3 fxV = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
  if (dot(fxN, fxV) < 0.0) fxN = -fxN;
  float fxFacing = clamp(dot(fxN, fxV), 0.0, 1.0);
  float fxRim = 1.0 - fxFacing;
  vec3 fxBase = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  vec3 fxKey = normalize(vec3(-0.45, 0.65, 0.62));
  float fxDiffuse = max(dot(fxN, fxKey), 0.0);
  float fxRough = clamp(roughnessFactor, 0.02, 1.0);
  float fxMetal = clamp(metalnessFactor, 0.0, 1.0);
  vec3 fxReflect = reflect(-fxV, fxN);
  float fxPower = mix(180.0, 8.0, sqrt(fxRough));
  float fxSpec = pow(max(dot(fxN, normalize(fxKey + fxV)), 0.0), fxPower) * (1.0 - 0.65 * fxRough);
  vec3 fxView = -vViewPosition;
  vec3 fxWorld = (fxView - viewMatrix[3].xyz) * mat3(viewMatrix);
  vec3 fxColor = fxBase;
  float fxAlpha = 1.0;
  ${SHADERS[name]}
  vec3 fxLinear = pow(clamp(fxColor, 0.0, 1.0), vec3(2.2)) + totalEmissiveRadiance;
  outgoingLight = mix(outgoingLight, fxLinear, fxStrength);
  diffuseColor.a *= mix(1.0, fxAlpha, fxStrength);
}
`
}

/** @typedef {import('three').Material & Record<string, any>} AnyMaterial */

/**
 * @typedef {{
 *   name: string,
 *   active: boolean,
 *   strength: { value: number },
 *   before: AnyMaterial['onBeforeCompile'] | null,
 *   beforeKey: AnyMaterial['customProgramCacheKey'] | null,
 *   compile: AnyMaterial['onBeforeCompile'],
 *   key: AnyMaterial['customProgramCacheKey'],
 *   transparent: boolean,
 *   saved: null | { transparent: boolean, depthWrite: boolean, depthFunc: import('three').DepthModes }
 * }} FinishState
 */

/** @type {WeakMap<object, { mesh: import('three').Mesh, prepass: import('three').Mesh, order: number }>} */
const skinPrepasses = new WeakMap()

/**
 * Tell the finish renderer how a skin draws its nearest layer when transparent.
 * @param {import('three').Material} material
 * @param {{ mesh: import('three').Mesh, prepass: import('three').Mesh, order: number }} info
 */
export function setSkinPrepass(material, info) {
  skinPrepasses.set(material, info)
}

/** @type {WeakMap<object, FinishState>} */
const states = new WeakMap()

/** @param {AnyMaterial} material @param {FinishState} state */
function installed(material, state) {
  if (material.onBeforeCompile === state.compile) return true
  return String(material.customProgramCacheKey()).includes('|finish:')
}

/** @param {AnyMaterial} material @param {FinishState} state */
function install(material, state) {
  state.before = Object.hasOwn(material, 'onBeforeCompile') ? material.onBeforeCompile : null
  state.beforeKey = Object.hasOwn(material, 'customProgramCacheKey')
    ? material.customProgramCacheKey
    : null
  const before = state.before
  const beforeKey = state.beforeKey
  state.compile = (shader, renderer) => {
    before?.call(material, shader, renderer)
    if (!state.active) return
    shader.uniforms.fxStrength = state.strength
    // The impostor patches add their own edge coverage to this same chunk.
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${COMMON}\nvoid main() {`)
      .replace(
        '#include <opaque_fragment>',
        `${effectCode(state.name)}\n#include <opaque_fragment>`
      )
  }
  state.key = () => {
    const base = beforeKey?.call(material) ?? ''
    return state.active ? `${base}|finish:${state.name}` : base
  }
  material.onBeforeCompile = state.compile
  material.customProgramCacheKey = state.key
  material.needsUpdate = true
}

/** @param {AnyMaterial} material @param {FinishState} state */
function restoreTransparency(material, state) {
  if (!state.saved) return
  const skin = skinPrepasses.get(material)
  const translucent = skin ? material.opacity < 0.999 : material.opacity < 1
  if (material.transparent !== translucent) material.needsUpdate = true
  material.transparent = translucent
  material.depthWrite = !translucent
  if (skin) {
    const mesh = skin.mesh
    const single = translucent && material.depthTest
    material.depthFunc = single ? EqualDepth : LessEqualDepth
    skin.prepass.visible = single
    mesh.renderOrder = translucent ? skin.order + 2 : skin.order
    skin.prepass.renderOrder = mesh.renderOrder - 0.25
  }
  state.saved = null
}

/** @param {AnyMaterial} material */
function remove(material) {
  const state = states.get(material)
  if (!state) return
  state.active = false
  if (material.onBeforeCompile === state.compile) {
    if (state.before) material.onBeforeCompile = state.before
    else delete material.onBeforeCompile
    if (state.beforeKey) material.customProgramCacheKey = state.beforeKey
    else delete material.customProgramCacheKey
  }
  restoreTransparency(material, state)
  material.needsUpdate = true
  states.delete(material)
}

/**
 * Apply a finish to every lit mesh below a representation.
 * @param {import('three').Object3D} root
 * @param {{ preset?: string, effectStrength?: number } | null | undefined} settings
 */
export function applyFinish(root, settings) {
  const name = isMaterialEffect(settings?.preset) ? /** @type {string} */ (settings?.preset) : ''
  const raw = settings?.effectStrength
  const strength =
    typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1
  root.traverse((object) => {
    const mesh = /** @type {import('three').Mesh} */ (object)
    if (!mesh.material) return
    for (const entry of [mesh.material].flat()) {
      const material = /** @type {AnyMaterial} */ (entry)
      if (!material.isMeshStandardMaterial) {
        if (states.has(material)) remove(material)
        continue
      }
      let state = states.get(material)
      if (!name) {
        if (state) remove(material)
        continue
      }
      if (state && (state.name !== name || !installed(material, state))) {
        // The surface may have replaced its own shader; keep that replacement.
        if (!installed(material, state)) {
          state.active = false
          restoreTransparency(material, state)
          states.delete(material)
        } else {
          remove(material)
        }
        state = undefined
      }
      if (!state) {
        state = {
          name,
          active: true,
          strength: { value: strength },
          before: null,
          beforeKey: null,
          compile: material.onBeforeCompile,
          key: material.customProgramCacheKey,
          transparent: !!MATERIAL_EFFECTS[name].transparent,
          saved: null
        }
        states.set(material, state)
        install(material, state)
      }
      state.strength.value = strength
      if (state.transparent && strength > 0) {
        if (!state.saved) {
          state.saved = {
            transparent: material.transparent,
            depthWrite: material.depthWrite,
            depthFunc: material.depthFunc
          }
        }
        if (!material.transparent) {
          material.transparent = true
          material.needsUpdate = true
        }
        material.depthWrite = false
        const skin = skinPrepasses.get(material)
        if (skin) {
          const single = material.depthTest
          material.depthFunc = single ? EqualDepth : LessEqualDepth
          skin.prepass.visible = single
          mesh.renderOrder = skin.order + 2
          skin.prepass.renderOrder = mesh.renderOrder - 0.25
        }
      } else if (state.saved) {
        restoreTransparency(material, state)
      }
    }
  })
}

/**
 * @typedef {{ root: import('three').Object3D, settings: () => any }} FinishLayer
 */

/** @type {WeakMap<import('three').Scene, Set<FinishLayer>>} */
const scenes = new WeakMap()
/** @type {WeakSet<FinishLayer>} */
const activeLayers = new WeakSet()

/** @param {FinishLayer} layer */
export function syncFinishLayer(layer) {
  const settings = layer.settings()
  const active = isMaterialEffect(settings?.preset)
  if (!active && !activeLayers.has(layer)) return
  applyFinish(layer.root, settings)
  if (active) activeLayers.add(layer)
  else activeLayers.delete(layer)
}

/**
 * Synchronize before the renderer sorts solid and transparent objects.
 * @param {import('three').Scene} scene
 * @param {FinishLayer} layer
 */
export function registerFinishLayer(scene, layer) {
  let layers = scenes.get(scene)
  if (!layers) {
    layers = new Set()
    scenes.set(scene, layers)
    const registered = layers
    const before = scene.onBeforeRender
    scene.onBeforeRender = function (...args) {
      before.apply(this, args)
      for (const item of registered) syncFinishLayer(item)
    }
  }
  layers.add(layer)
  const registered = layers
  return () => {
    registered.delete(layer)
    activeLayers.delete(layer)
  }
}
