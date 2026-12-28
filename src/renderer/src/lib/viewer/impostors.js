/**
 * Spheres and cylinders drawn as flat quads.
 *
 * Each instance is two triangles. The fragment shader works out where the view
 * ray meets the real sphere or cylinder and writes that point's position,
 * normal, and depth, so the shape is exact at any zoom and costs far less than
 * a mesh with hundreds of triangles.
 *
 * The normal three.js material does the rest. Lights, fog, clip planes,
 * shadows, opacity, toon shading, and glow keep working because the patch only
 * replaces the values those steps read. Instance matrices and colors are the
 * same ones the mesh version uses.
 *
 * The viewer camera and the shadow cameras are orthographic, so every view ray
 * runs along the view axis. A perspective camera needs the mesh version.
 */

import {
  AddEquation,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  FrontSide,
  MeshDepthMaterial,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  TorusGeometry,
  ZeroFactor
} from 'three'
import { isExportCaptureActive } from './exportCapture.js'

/** @typedef {'sphere' | 'cylinder'} ImpostorShape */

/** Extra quad width, so the soft edge pixel is not cut off. */
const QUAD_PAD = '1.15'

/**
 * Two triangles facing the camera. For cylinders, `radius` is the unscaled
 * radius, the same number a `CylinderGeometry` would get.
 * @param {number} [radius]
 */
export function createImpostorGeometry(radius = 1) {
  const geometry = new BufferGeometry()
  const r = radius
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, r, 1, -1, r, 1, 1, r, -1, 1, r]), 3)
  )
  geometry.setAttribute(
    'normal',
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3)
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  return geometry
}

const VARYINGS = {
  sphere: `
varying vec2 vImpPoint;
flat varying vec3 vImpCenter;
flat varying float vImpRadius;
`,
  cylinder: `
varying vec2 vImpPoint;
varying float vImpAcross;
flat varying vec3 vImpCenter;
flat varying vec3 vImpAxis;
flat varying float vImpHalf;
flat varying float vImpRadius;
`
}

const PROJECT = {
  sphere: `
mat4 impModelView = modelViewMatrix * instanceMatrix;
vImpCenter = impModelView[3].xyz;
vImpRadius = length(impModelView[0].xyz);
vImpPoint = position.xy * ${QUAD_PAD};
vec4 mvPosition = vec4(vImpCenter + vec3(vImpPoint * vImpRadius, 0.0), 1.0);
gl_Position = projectionMatrix * mvPosition;
`,
  cylinder: `
mat4 impModelView = modelViewMatrix * instanceMatrix;
vImpCenter = impModelView[3].xyz;
float impLength = max(length(impModelView[1].xyz), 1e-6);
vImpAxis = impModelView[1].xyz / impLength;
vImpHalf = 0.5 * impLength;
vImpRadius = position.z * length(impModelView[0].xyz);
float impTilt = length(vImpAxis.xy);
vec2 impAlong = impTilt > 1e-4 ? vImpAxis.xy / impTilt : vec2(1.0, 0.0);
float impReach = vImpHalf * impTilt + vImpRadius * abs(vImpAxis.z);
vImpAcross = position.y * ${QUAD_PAD};
vImpPoint = impAlong * position.x * impReach
  + vec2(-impAlong.y, impAlong.x) * vImpAcross * vImpRadius;
vec4 mvPosition = vec4(vImpCenter + vec3(vImpPoint, 0.0), 1.0);
gl_Position = projectionMatrix * mvPosition;
`
}

/** Each block sets `impNormal`, `impPosition` (view space), and `impEdge` (pixel coverage). */
const TRACE = {
  sphere: `
float impDist = length(vImpPoint);
float impEdge = clamp((1.0 - impDist) / max(fwidth(impDist), 1e-6) + 0.5, 0.0, 1.0);
if (impEdge <= 0.0) discard;
impNormal = vec3(
  vImpPoint / max(impDist, 1.0),
  IMP_FACE * sqrt(max(1.0 - impDist * impDist, 0.0))
);
vec3 impPosition = vImpCenter + vImpRadius * impNormal;
`,
  cylinder: `
float impEdge = clamp(
  (1.0 - abs(vImpAcross)) / max(fwidth(vImpAcross), 1e-6) + 0.5, 0.0, 1.0
);
if (impEdge <= 0.0) discard;
vec3 impRay = vec3(vImpPoint, 0.0);
float impRayAlong = dot(impRay, vImpAxis);
vec3 impRayAcross = impRay - impRayAlong * vImpAxis;
vec3 impStep = vec3(0.0, 0.0, 1.0) - vImpAxis.z * vImpAxis;
float impA = max(dot(impStep, impStep), 1e-8);
float impB = dot(impRayAcross, impStep);
float impC = dot(impRayAcross, impRayAcross) - vImpRadius * vImpRadius;
float impT = (-impB + IMP_FACE * sqrt(max(impB * impB - impA * impC, 0.0))) / impA;
float impS = impRayAlong + impT * vImpAxis.z;
if (abs(impS) <= vImpHalf) {
  impNormal = normalize(impRayAcross + impT * impStep);
} else {
  // Past the end of the side wall: the ray can only meet the flat cap.
  float impCap = IMP_FACE * (vImpAxis.z < 0.0 ? -1.0 : 1.0);
  if (abs(vImpAxis.z) < 1e-5) discard;
  impS = impCap * vImpHalf;
  impT = (impS - impRayAlong) / vImpAxis.z;
  vec3 impOut = impRayAcross + impT * impStep;
  if (dot(impOut, impOut) > vImpRadius * vImpRadius) discard;
  impNormal = impCap * vImpAxis;
}
vec3 impPosition = vImpCenter + impRay + vec3(0.0, 0.0, impT);
impAlongUnit = impS / (2.0 * vImpHalf);
`
}

/** Values the three.js chunks read, redirected to the traced point. */
const REDIRECT = `
vec3 impNormal;
vec3 impToCamera;
float impFogDepth;
float impAlongUnit;
vec2 impClipZW;
uniform mat4 projectionMatrix;
uniform bool impSeeThrough;
#define vNormal impNormal
#define vViewPosition impToCamera
#define vClipPosition impToCamera
#define vFogDepth impFogDepth
#define vBondY impAlongUnit
#define vHighPrecisionZW impClipZW
`

/** Only for materials that receive shadows. */
const REDIRECT_SHADOW = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
vec4 impShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
#define vDirectionalShadowCoord impShadowCoord
#endif
`

const FINISH = `
impToCamera = -impPosition;
impFogDepth = -impPosition.z;
vec4 impClip = projectionMatrix * vec4(impPosition, 1.0);
impClipZW = impClip.zw;
gl_FragDepth = clamp(0.5 * impClip.z / impClip.w + 0.5, 0.0, 1.0);
#ifdef IMP_BACK
impNormal = -impNormal;
#endif
`

const FINISH_SHADOW = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
vec3 impWorld = (impPosition - viewMatrix[3].xyz) * mat3(viewMatrix);
vec3 impWorldNormal = impNormal * mat3(viewMatrix);
for (int k = 0; k < NUM_DIR_LIGHT_SHADOWS; k++) {
  impShadowCoord[k] = directionalShadowMatrix[k]
    * vec4(impWorld + impWorldNormal * directionalLightShadows[k].shadowNormalBias, 1.0);
}
#endif
`

/**
 * True while drawing outlines onto a transparent background. They write no
 * depth, so the capture cannot mark them as opaque afterwards. Their edge then
 * counts twice, once as filled samples and once as opacity, so the shader takes
 * its square root.
 */
const seeThrough = { value: false }

/**
 * Run `patch` after any shader patch the material already has.
 * @param {import('three').Material} material
 * @param {string} key distinguishes this patch in three.js's program cache
 * @param {(shader: { vertexShader: string, fragmentShader: string, uniforms: Record<string, any> }) => void} patch
 */
export function addShaderPatch(material, key, patch) {
  const before = Object.hasOwn(material, 'onBeforeCompile') ? material.onBeforeCompile : null
  const beforeKey = Object.hasOwn(material, 'customProgramCacheKey')
    ? material.customProgramCacheKey
    : null
  material.onBeforeCompile = (shader, renderer) => {
    before?.call(material, shader, renderer)
    patch(shader)
  }
  material.customProgramCacheKey = () => `${beforeKey?.call(material) ?? ''}|${key}`
  material.needsUpdate = true
}

/**
 * @param {import('three').Material} material
 * @param {ImpostorShape} shape
 * @param {boolean} back draw the far side of the shape, as `BackSide` does for a mesh
 */
function patchMaterial(material, shape, back) {
  addShaderPatch(material, `impostor-${shape}-${back ? 'back' : 'front'}`, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${VARYINGS[shape]}\nvoid main() {`)
      .replace('#include <project_vertex>', PROJECT[shape])
    const defines = back
      ? '#define IMP_FACE -1.0\n#define IMP_BACK\n'
      : '#define IMP_FACE 1.0\n'
    const shadowed = shader.fragmentShader.includes('#include <shadowmap_pars_fragment>')
    const redirect = REDIRECT + (shadowed ? REDIRECT_SHADOW : '')
    const finish = FINISH + (shadowed ? FINISH_SHADOW : '')
    shader.uniforms.impSeeThrough = seeThrough
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `${VARYINGS[shape]}\n${defines}${redirect}\nvoid main() {\n${TRACE[shape]}\n${finish}`
      )
      .replace(
        '#include <opaque_fragment>',
        'diffuseColor.a *= impSeeThrough ? sqrt(impEdge) : impEdge;\n#include <opaque_fragment>'
      )
  })
}

/**
 * A quad edge is not a real edge, so multisampling alone leaves it jagged. For
 * solid shapes the edge coverage picks the samples to fill. Blended shapes use
 * the coverage as opacity instead.
 * @param {import('three').Material} material
 */
function syncEdgeMode(material) {
  const solid = !material.transparent
  seeThrough.value = solid && !material.depthWrite && isExportCaptureActive()
  // Replacing the color keeps the background from showing between touching
  // shapes.
  material.blending = solid && !seeThrough.value ? CustomBlending : NormalBlending
  if (material.alphaToCoverage === solid) return
  material.alphaToCoverage = solid
  material.needsUpdate = true
}

/**
 * Turn an instanced mesh built on `createImpostorGeometry` into an impostor.
 * Set the material's own patches (glow, split bond colors) before calling this.
 * @param {import('three').InstancedMesh} mesh
 * @param {ImpostorShape} shape
 */
export function makeImpostor(mesh, shape) {
  const material = /** @type {import('three').Material} */ (mesh.material)
  const back = material.side === BackSide
  material.side = FrontSide
  // The quad itself always faces the camera, also from a light.
  material.shadowSide = FrontSide
  patchMaterial(material, shape, back)
  material.blendEquation = AddEquation
  material.blendSrc = OneFactor
  material.blendDst = ZeroFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  syncEdgeMode(material)

  // three.js shadows a front-side mesh from its far side, which avoids
  // self-shadowing speckles. Do the same here.
  const depth = new MeshDepthMaterial()
  patchMaterial(depth, shape, !back)
  mesh.customDepthMaterial = depth
  mesh.onBeforeRender = () => syncEdgeMode(material)
  mesh.frustumCulled = false
}

/**
 * One bend of a pipe, for `makeBends`. Its angle is set per instance.
 * @param {number} bendRadius
 * @param {number} tubeRadius
 * @param {number} radialSegments
 * @param {number} tubularSegments
 */
export function createBendGeometry(bendRadius, tubeRadius, radialSegments, tubularSegments) {
  const geometry = new TorusGeometry(bendRadius, tubeRadius, radialSegments, tubularSegments, 1)
  const { position, normal, uv } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const around = uv.getY(i) * Math.PI * 2
    const c = Math.cos(around)
    const s = Math.sin(around)
    // x: how far along the bend. y, z: the tube's cross section.
    position.setXYZ(i, uv.getX(i), bendRadius + tubeRadius * c, tubeRadius * s)
    normal.setXYZ(i, 0, c, s)
  }
  return geometry
}

/** @param {import('three').Material} material */
function patchBendMaterial(material) {
  addShaderPatch(material, 'pipe-bend', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        'void main() {',
        `attribute float instanceSweep;
void main() {
float bendAngle = position.x * instanceSweep;
vec2 bendDir = vec2(cos(bendAngle), sin(bendAngle));`
      )
      .replace(
        '#include <beginnormal_vertex>',
        'vec3 objectNormal = vec3(normal.y * bendDir, normal.z);'
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position.y * bendDir, position.z);')
  })
}

/**
 * Bend every instance of a `createBendGeometry` mesh by its `instanceSweep`
 * angle, so all bends of a molecule are one draw call.
 * @param {import('three').InstancedMesh} mesh
 */
export function makeBends(mesh) {
  patchBendMaterial(/** @type {import('three').Material} */ (mesh.material))
  const depth = new MeshDepthMaterial()
  patchBendMaterial(depth)
  mesh.customDepthMaterial = depth
  mesh.frustumCulled = false
}
