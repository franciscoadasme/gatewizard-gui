import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  GreaterDepth,
  Mesh,
  OneFactor,
  ShaderMaterial,
  ZeroFactor
} from 'three'

/** True while a figure or animation export has cleared the scene background. */
let exportCaptureActive = false

/**
 * Drawing-buffer size while a figure or animation export is rendering.
 * Camera rig must not rebuild the frustum from this resize.
 * @type {{ width: number, height: number, bokehFactor: number } | null}
 */
let exportDrawSize = null

/** @type {Set<(size: { width: number, height: number, bokehFactor: number } | null) => void>} */
const exportDrawListeners = new Set()

export function isExportResizeActive() {
  return exportDrawSize != null
}

/**
 * @param {(size: { width: number, height: number, bokehFactor: number } | null) => void} fn
 * @returns {() => void}
 */
export function subscribeExportDrawSize(fn) {
  exportDrawListeners.add(fn)
  fn(exportDrawSize)
  return () => exportDrawListeners.delete(fn)
}

/** @param {{ width: number, height: number, bokehFactor: number } | null} size */
function setExportDrawSize(size) {
  exportDrawSize = size
  for (const fn of exportDrawListeners) fn(size)
}

const _clearColor = new Color()

export function isExportCaptureActive() {
  return exportCaptureActive
}

/**
 * Marks everything solid as fully opaque in a transparent image.
 *
 * Smoothed edges leave an opacity below one behind, even where another solid
 * shape is right underneath, and that would show as bright rims. This covers
 * the view at the far depth, so it only touches samples where something was
 * drawn. It runs after the solid shapes and before the see-through ones.
 */
function createSolidFill() {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 1, 3, -1, 1, -1, 3, 1]), 3)
  )
  const material = new ShaderMaterial({
    vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    depthFunc: GreaterDepth,
    depthWrite: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: ZeroFactor,
    blendDst: OneFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: ZeroFactor
  })
  const fill = new Mesh(geometry, material)
  fill.frustumCulled = false
  fill.renderOrder = Number.MAX_SAFE_INTEGER
  return fill
}

/**
 * @param {{ scene?: import('three').Scene | null, renderer?: import('three').WebGLRenderer | null }} ctx
 * @returns {{
 *   scene: import('three').Scene,
 *   renderer: import('three').WebGLRenderer,
 *   prevBackground: import('three').Color | import('three').Texture | null,
 *   prevClear: import('three').Color,
 *   prevAlpha: number,
 *   fill: import('three').Mesh
 * }}
 */
export function beginTransparentCapture({ scene, renderer }) {
  if (!scene || !renderer) {
    throw new Error('Viewer is not ready for a transparent export')
  }
  const prevBackground = scene.background ?? null
  const prevClear = renderer.getClearColor(_clearColor).clone()
  const prevAlpha = renderer.getClearAlpha()
  exportCaptureActive = true
  scene.background = null
  renderer.setClearColor(0x000000, 0)
  const fill = createSolidFill()
  scene.add(fill)
  return { scene, renderer, prevBackground, prevClear, prevAlpha, fill }
}

/**
 * @param {ReturnType<typeof beginTransparentCapture> | null | undefined} handle
 */
export function endTransparentCapture(handle) {
  exportCaptureActive = false
  if (!handle) return
  const { scene, renderer, prevBackground, prevClear, prevAlpha, fill } = handle
  scene.remove(fill)
  fill.geometry.dispose()
  fill.material.dispose()
  scene.background = prevBackground
  renderer.setClearColor(prevClear, prevAlpha)
}

/**
 * Temporarily set the drawing buffer to `width` × `height` CSS pixels at 1× DPR.
 * @param {{
 *   renderer?: import('three').WebGLRenderer | null
 *   camera?: import('three').Camera | null
 *   width: number
 *   height: number
 *   adjustFrustum?: boolean
 * }} opts
 * @returns {{
 *   renderer: import('three').WebGLRenderer
 *   camera: import('three').Camera | null
 *   prevPixelRatio: number
 *   prevCssW: number
 *   prevCssH: number
 *   prevStyleW: string
 *   prevStyleH: string
 *   prevFrustum: { left: number, right: number, top: number, bottom: number } | null
 * } | null}
 */
export function beginExportRendererSize({
  renderer,
  camera = null,
  width,
  height,
  adjustFrustum = true
}) {
  if (!renderer) return null
  const canvas = renderer.domElement
  const outW = Math.max(1, Math.round(width))
  const outH = Math.max(1, Math.round(height))
  const prevPixelRatio = renderer.getPixelRatio()
  const prevCssW = canvas.clientWidth || canvas.width / (prevPixelRatio || 1) || outW
  const prevCssH = canvas.clientHeight || canvas.height / (prevPixelRatio || 1) || outH
  const prevStyleW = canvas.style.width
  const prevStyleH = canvas.style.height

  /** @type {{ left: number, right: number, top: number, bottom: number } | null} */
  let prevFrustum = null
  if (
    adjustFrustum &&
    camera &&
    'isOrthographicCamera' in camera &&
    camera.isOrthographicCamera
  ) {
    const ortho = /** @type {import('three').OrthographicCamera} */ (camera)
    prevFrustum = { left: ortho.left, right: ortho.right, top: ortho.top, bottom: ortho.bottom }
    const halfH = (ortho.top - ortho.bottom) / 2
    const aspect = outW / outH
    ortho.left = -halfH * aspect
    ortho.right = halfH * aspect
    ortho.updateProjectionMatrix()
  }

  const bokehFactor = prevCssH > 0 ? outH / prevCssH : 1
  renderer.setPixelRatio(1)
  renderer.setSize(outW, outH, false)
  setExportDrawSize({ width: outW, height: outH, bokehFactor })
  return {
    renderer,
    camera,
    prevPixelRatio,
    prevCssW,
    prevCssH,
    prevStyleW,
    prevStyleH,
    prevFrustum
  }
}

/**
 * @param {ReturnType<typeof beginExportRendererSize>} handle
 */
export function endExportRendererSize(handle) {
  setExportDrawSize(null)
  if (!handle) return
  const {
    renderer,
    camera,
    prevPixelRatio,
    prevCssW,
    prevCssH,
    prevStyleW,
    prevStyleH,
    prevFrustum
  } = handle
  renderer.setPixelRatio(prevPixelRatio)
  renderer.setSize(prevCssW, prevCssH, false)
  renderer.domElement.style.width = prevStyleW
  renderer.domElement.style.height = prevStyleH
  if (prevFrustum && camera && 'isOrthographicCamera' in camera && camera.isOrthographicCamera) {
    const ortho = /** @type {import('three').OrthographicCamera} */ (camera)
    ortho.left = prevFrustum.left
    ortho.right = prevFrustum.right
    ortho.top = prevFrustum.top
    ortho.bottom = prevFrustum.bottom
    ortho.updateProjectionMatrix()
  }
}
