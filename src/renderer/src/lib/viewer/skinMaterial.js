/**
 * Ray-traced molecular skin, ported from Geogram's geomol shaders.
 * Geogram: Copyright (c) Inria, Bruno Lévy and Matthieu Chavent, BSD 3-Clause.
 *
 * The three.js material still does lighting, clipping, fog and shadows; this
 * patch only finds where the view ray meets each sphere or hyperboloid.
 */
import {
  BufferAttribute,
  DataTexture,
  FloatType,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  NearestFilter,
  RGBAFormat,
  ShaderChunk,
  Vector2
} from 'three'
import { addShaderPatch } from './impostors.js'
import { SKIN_STRIDE } from './skinGeometry.js'

/** @param {Float32Array} data */
function dataTexture(data) {
  const count = Math.max(1, data.length / 4)
  const width = Math.min(1024, count)
  const height = Math.ceil(count / width)
  let padded = data
  if (data.length !== width * height * 4) {
    padded = new Float32Array(width * height * 4)
    padded.set(data)
  }
  const texture = new DataTexture(padded, width, height, RGBAFormat, FloatType)
  texture.minFilter = NearestFilter
  texture.magFilter = NearestFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}

/**
 * GPU data for one skin build.
 * @param {{ cells: Float32Array, planes: Float32Array, shrink: number }} built
 * @param {Float64Array} spheres positions and radii the build used
 */
export function createSkinResources(built, spheres) {
  const count = built.cells.length / SKIN_STRIDE
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  const buffer = new InstancedInterleavedBuffer(built.cells, SKIN_STRIDE, 1)
  const names = ['skinEq1', 'skinEq2', 'skinImp1', 'skinImp2', 'skinOwners', 'skinPlanes']
  names.forEach((name, i) => {
    geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, i * 4))
  })
  geometry.instanceCount = count

  const n = spheres.length / 4
  const positions = new Float32Array(n * 4)
  for (let i = 0; i < n * 4; i++) positions[i] = spheres[i]

  const planes = dataTexture(built.planes)
  const colors = dataTexture(new Float32Array(n * 4))
  const atoms = dataTexture(positions)
  const s = built.shrink
  return {
    geometry,
    planes,
    colors,
    atoms,
    axis: new Vector2(-1 / (1 - s), 1 / s),
    bytes:
      built.cells.byteLength +
      built.planes.byteLength +
      colors.image.data.byteLength +
      atoms.image.data.byteLength,
    dispose() {
      geometry.dispose()
      planes.dispose()
      colors.dispose()
      atoms.dispose()
    }
  }
}

/** @typedef {ReturnType<typeof createSkinResources>} SkinResources */

const VERTEX = `
attribute vec4 skinEq1;
attribute vec4 skinEq2;
attribute vec4 skinImp1;
attribute vec4 skinImp2;
attribute vec4 skinOwners;
attribute vec4 skinPlanes;
uniform float skinExpand;
uniform mat4 skinViewToLocal;
varying vec3 vSkinOrigin;
flat varying vec3 vSkinDir;
flat varying vec4 vSkinEq1;
flat varying vec4 vSkinEq2;
flat varying vec4 vSkinOwners;
flat varying vec4 vSkinPlanes;
flat varying vec4 vSkinImp1;
flat varying vec4 vSkinImp2;
`

const PROJECT = `
vSkinImp1 = skinImp1;
vSkinImp2 = skinImp2;
vSkinEq1 = skinEq1;
vSkinEq2 = skinEq2;
vSkinOwners = skinOwners;
vSkinPlanes = skinPlanes;
vec3 skinCenter = skinImp1.xyz;
float skinRadius = skinImp1.w;
if (skinEq2.w > 0.5 && skinEq2.w < 2.5) {
  skinCenter = 0.5 * (skinImp1.xyz + skinImp2.xyz);
  skinRadius = 0.5 * distance(skinImp1.xyz, skinImp2.xyz) + max(skinImp1.w, skinImp2.w);
}
skinRadius += skinExpand;
vec4 skinCenterView = modelViewMatrix * vec4(skinCenter, 1.0);
float skinScale = length(modelViewMatrix[0].xyz);
vec4 mvPosition = vec4(skinCenterView.xyz + vec3(position.xy * skinRadius * skinScale, 0.0), 1.0);
gl_Position = projectionMatrix * mvPosition;
vSkinOrigin = (skinViewToLocal * mvPosition).xyz;
vSkinDir = normalize((skinViewToLocal * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
`

const FRAGMENT = `
varying vec3 vSkinOrigin;
flat varying vec3 vSkinDir;
flat varying vec4 vSkinEq1;
flat varying vec4 vSkinEq2;
flat varying vec4 vSkinOwners;
flat varying vec4 vSkinPlanes;
flat varying vec4 vSkinImp1;
flat varying vec4 vSkinImp2;
uniform sampler2D skinPlaneData;
uniform sampler2D skinColorData;
uniform sampler2D skinAtomData;
uniform vec2 skinAxis;
uniform float skinExpand;
uniform mat4 projectionMatrix;
uniform mat4 skinLocalToView;
uniform mat4 skinLocalToWorld;

vec3 impNormal;
vec3 impToCamera;
float impFogDepth;
vec2 impClipZW;
#define vNormal impNormal
#define vViewPosition impToCamera
#define vClipPosition impToCamera
#define vFogDepth impFogDepth
#define vHighPrecisionZW impClipZW

#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
vec4 impShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
#define vDirectionalShadowCoord impShadowCoord
#endif

vec4 skinFetch(sampler2D data, int i) {
  int w = textureSize(data, 0).x;
  return texelFetch(data, ivec2(i - (i / w) * w, i / w), 0);
}

bool skinInside(vec3 p) {
  // Geogram's original imposters bound the edge and triangle hyperboloids;
  // our larger quads need the same cylindrical limit.
  if (vSkinEq2.w > 0.5 && vSkinEq2.w < 2.5) {
    vec3 axis = vSkinEq2.xyz;
    vec3 d = p - vSkinEq1.xyz;
    float along = dot(d, axis);
    vec3 radial = d - along * axis;
    float radius = max(vSkinImp1.w, vSkinImp2.w) + skinExpand * 2.0 + 0.002;
    if (dot(radial, radial) > radius * radius) return false;
    float a = dot(vSkinImp1.xyz - vSkinEq1.xyz, axis);
    float c = dot(vSkinImp2.xyz - vSkinEq1.xyz, axis);
    float margin = skinExpand * 2.0 + 0.002;
    if (along < min(a, c) - margin || along > max(a, c) + margin) return false;
  }
  int b = int(vSkinPlanes.x + 0.5);
  int e = int(vSkinPlanes.y + 0.5);
  for (int k = b; k < e; k++) {
    vec4 P = skinFetch(skinPlaneData, k);
    if (dot(P.xyz, p) + P.w > skinExpand * length(P.xyz) + 0.0005) return false;
  }
  #if NUM_CLIPPING_PLANES > 0
  vec3 viewP = (skinLocalToView * vec4(p, 1.0)).xyz;
  for (int i = 0; i < NUM_CLIPPING_PLANES; i++) {
    vec4 plane = clippingPlanes[i];
    if (dot(-viewP, plane.xyz) > plane.w) return false;
  }
  #endif
  return true;
}
`

const TRACE = `
vec3 skinC = vSkinEq1.xyz;
float skinType = vSkinEq2.w;
vec3 skinN = vSkinEq2.xyz;
vec3 skinD = vSkinDir;
// Start at the point of the ray nearest the center, for precision.
vec3 skinO = vSkinOrigin + dot(skinC - vSkinOrigin, skinD) * skinD;
vec3 skinCO = skinO - skinC;
bool skinSphere = skinType < 0.5 || skinType > 2.5;
float skinAlpha = skinType < 1.5 ? skinAxis.x : skinAxis.y;
float skinBeta = skinType < 1.5 ? skinAxis.y : skinAxis.x;
float skinA;
float skinB;
float skinK;
if (skinSphere) {
  // An atom grows outward; a tetrahedron patch surrounds a cavity.
  float r = skinType < 0.5 ? vSkinEq1.w + skinExpand : max(0.0, vSkinEq1.w - skinExpand);
  skinA = 1.0;
  skinB = 2.0 * dot(skinCO, skinD);
  skinK = dot(skinCO, skinCO) - r * r;
} else {
  float gamma = skinAlpha - skinBeta;
  float coN = dot(skinCO, skinN);
  float dN = dot(skinD, skinN);
  skinA = gamma * dN * dN + skinBeta;
  skinB = 2.0 * (gamma * coN * dN + skinBeta * dot(skinD, skinCO));
  skinK = gamma * coN * coN + skinBeta * dot(skinCO, skinCO) + vSkinEq1.w;
  #ifdef SKIN_OUTLINE
  skinK -= skinExpand * 2.0 * max(abs(skinAlpha), abs(skinBeta)) * 0.6;
  #endif
}
float skinT1;
float skinT2;
float skinSign1 = 1.0;
if (abs(skinA) < 1e-6) {
  if (abs(skinB) < 1e-6) discard;
  skinT1 = -skinK / skinB;
  skinT2 = skinT1;
} else {
  float delta = skinB * skinB - 4.0 * skinA * skinK;
  if (delta < 0.0) discard;
  float sq = sqrt(delta);
  float q1 = (-skinB - sq) / (2.0 * skinA);
  float q2 = (-skinB + sq) / (2.0 * skinA);
  skinT1 = min(q1, q2);
  skinT2 = max(q1, q2);
  if (skinA < 0.0) skinSign1 = -1.0;
}
float skinT;
float skinSign;
#ifdef SKIN_OUTLINE
// The far side of a slightly larger skin stays behind the skin itself.
skinT = skinT2;
skinSign = -skinSign1;
if (!skinInside(skinO + skinT * skinD)) {
  skinT = skinT1;
  skinSign = skinSign1;
  if (!skinInside(skinO + skinT * skinD)) discard;
}
#else
skinT = skinT1;
skinSign = skinSign1;
if (!skinInside(skinO + skinT * skinD)) {
  skinT = skinT2;
  skinSign = -skinSign1;
  if (!skinInside(skinO + skinT * skinD)) discard;
}
#endif
vec3 skinP = skinO + skinT * skinD;
vec3 skinCM = skinP - skinC;
vec3 skinGradient = skinCM;
if (!skinSphere) {
  vec3 along = dot(skinCM, skinN) * skinN;
  skinGradient = skinAlpha * along + skinBeta * (skinCM - along);
}
impNormal = skinSign * normalize(mat3(skinLocalToView) * skinGradient);
// Light the side facing the camera, including the inside seen through a cut.
if (impNormal.z < 0.0) impNormal = -impNormal;
vec3 impPosition = (skinLocalToView * vec4(skinP, 1.0)).xyz;
impToCamera = -impPosition;
impFogDepth = -impPosition.z;
vec4 impClip = projectionMatrix * vec4(impPosition, 1.0);
impClipZW = impClip.zw;
gl_FragDepth = clamp(0.5 * impClip.z / impClip.w + 0.5, 0.0, 1.0);
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
vec3 impWorld = (skinLocalToWorld * vec4(skinP, 1.0)).xyz;
vec3 impWorldNormal = impNormal * mat3(viewMatrix);
for (int k = 0; k < NUM_DIR_LIGHT_SHADOWS; k++) {
  impShadowCoord[k] = directionalShadowMatrix[k]
    * vec4(impWorld + impWorldNormal * directionalLightShadows[k].shadowNormalBias, 1.0);
}
#endif
`

const COLOR = `
vec3 skinColor = vec3(0.0);
float skinWeight = 0.0;
for (int i = 0; i < 4; i++) {
  float owner = vSkinOwners[i];
  if (owner < -0.5) continue;
  int index = int(owner + 0.5);
  vec3 d = skinP - skinFetch(skinAtomData, index).xyz;
  float w = 1.0 / (0.05 + dot(d, d) * dot(d, d));
  skinColor += w * skinFetch(skinColorData, index).rgb;
  skinWeight += w;
}
diffuseColor.rgb *= skinWeight > 0.0 ? skinColor / skinWeight : vec3(0.75);
`

// Discarded neighboring pixels make normal derivatives undefined at patch edges.
const PHYSICAL = ShaderChunk.lights_physical_fragment.replace(
  'float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );',
  `float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
if (any(isnan(dxy)) || any(isinf(dxy)) || geometryRoughness > 0.5) geometryRoughness = 0.0;`
)

// The skin always faces the camera and impNormal is already a unit vector.
// The default normal chunk produces invalid values along patch edges on some GPUs.
const NORMAL = `
float faceDirection = 1.0;
vec3 normal = impNormal;
vec3 nonPerturbedNormal = normal;
`

/**
 * Uniforms shared by the materials of one mesh.
 * @param {boolean} outline
 */
export function createSkinUniforms(outline = false) {
  return {
    skinPlaneData: { value: /** @type {DataTexture | null} */ (null) },
    skinColorData: { value: /** @type {DataTexture | null} */ (null) },
    skinAtomData: { value: /** @type {DataTexture | null} */ (null) },
    skinAxis: { value: new Vector2(-2, 2) },
    skinExpand: { value: 0 },
    skinViewToLocal: { value: new Matrix4() },
    skinLocalToView: { value: new Matrix4() },
    skinLocalToWorld: { value: new Matrix4() },
    outline
  }
}

/** @typedef {ReturnType<typeof createSkinUniforms>} SkinUniforms */

/**
 * Add skin tracing to a material, after its own patches such as glow.
 * @param {import('three').Material} material
 * @param {SkinUniforms} uniforms
 * @param {{ colored?: boolean }} [options]
 */
export function patchSkinMaterial(material, uniforms, { colored = true } = {}) {
  const outline = uniforms.outline
  addShaderPatch(
    material,
    `skin-${outline ? 'outline' : colored ? 'color' : 'depth'}`,
    (shader) => {
      for (const [name, value] of Object.entries(uniforms)) {
        if (name !== 'outline') shader.uniforms[name] = /** @type {any} */ (value)
      }
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `${VERTEX}\nvoid main() {`)
        .replace('#include <project_vertex>', PROJECT)
      let fragment = shader.fragmentShader
      // Shadow matrices are only declared by materials that receive shadows.
      const shadowed = fragment.includes('#include <shadowmap_pars_fragment>')
      let head = FRAGMENT
      let trace = TRACE
      if (!shadowed) {
        head = head.replace(
          /#if defined\( USE_SHADOWMAP \)[\s\S]*?#define vDirectionalShadowCoord impShadowCoord\n#endif/,
          ''
        )
        trace = trace.replace(/#if defined\( USE_SHADOWMAP \)[\s\S]*?#endif\n/, '')
      }
      fragment = fragment
        .replace(
          'void main() {',
          `${outline ? '#define SKIN_OUTLINE\n' : ''}${head}\nvoid main() {\n${trace}`
        )
        .replace('#include <color_fragment>', colored ? COLOR : '#include <color_fragment>')
        .replace('#include <lights_physical_fragment>', PHYSICAL)
        .replace('#include <normal_fragment_begin>', NORMAL)
      shader.fragmentShader = fragment
    }
  )
}

/**
 * @param {SkinUniforms} uniforms
 * @param {SkinResources} resources
 */
export function bindSkinResources(uniforms, resources) {
  uniforms.skinPlaneData.value = resources.planes
  uniforms.skinColorData.value = resources.colors
  uniforms.skinAtomData.value = resources.atoms
  uniforms.skinAxis.value.copy(resources.axis)
}

/**
 * @param {SkinUniforms} uniforms
 * @param {import('three').Object3D} object
 * @param {import('three').Camera} camera
 */
export function updateSkinCamera(uniforms, object, camera) {
  uniforms.skinViewToLocal.value.copy(object.matrixWorld).invert().multiply(camera.matrixWorld)
  uniforms.skinLocalToView.value.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld)
  uniforms.skinLocalToWorld.value.copy(object.matrixWorld)
}
