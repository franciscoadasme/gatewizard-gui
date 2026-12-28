import {
  beginTransparentCapture,
  endTransparentCapture,
  isExportCaptureActive
} from './exportCapture.js'
import { STYLE_BACKGROUNDS } from './stylePresets.js'

/** Previews rendered from chains A and B of the 6RV2 channel. */
const files = /** @type {Record<string, string>} */ (
  import.meta.glob('../../assets/styles/*.webp', { eager: true, query: '?url', import: 'default' })
)

/** @type {Record<string, string>} */
const thumbnails = {}
for (const [path, url] of Object.entries(files)) {
  const id = path.slice(path.lastIndexOf('/') + 1).replace(/\.webp$/, '')
  thumbnails[id] = url
}

const transparentFiles = /** @type {Record<string, string>} */ (
  import.meta.glob('../../assets/styles/transparent/*.webp', {
    eager: true,
    query: '?url',
    import: 'default'
  })
)

/** @type {Record<string, string>} */
const transparentThumbnails = {}
for (const [path, url] of Object.entries(transparentFiles)) {
  const id = path.slice(path.lastIndexOf('/') + 1).replace(/\.webp$/, '')
  transparentThumbnails[id] = url
}

export const PREVIEW_BACKGROUNDS = STYLE_BACKGROUNDS

/** @typedef {'original' | 'dark' | 'light'} PreviewBackground */

/** @param {import('./stylePresets.js').StylePreset} preset */
export function styleThumbnail(preset) {
  if (preset.thumbnail) return preset.thumbnail
  return preset.custom ? undefined : thumbnails[preset.id]
}

/** @param {import('./stylePresets.js').StylePreset} preset */
export function transparentStyleThumbnail(preset) {
  if (preset.thumbnail) return preset.thumbnailTransparent
  return preset.custom ? undefined : transparentThumbnails[preset.id]
}

/**
 * Render once without the background and copy the result before restoring the viewer.
 * @template T
 * @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Scene} scene
 * @param {import('three').Camera} camera
 * @param {() => T} copy
 * @returns {T | undefined}
 */
export function withTransparentRender(renderer, scene, camera, copy) {
  if (isExportCaptureActive()) return undefined
  const handle = beginTransparentCapture({ scene, renderer })
  try {
    renderer.render(scene, camera)
    return copy()
  } finally {
    endTransparentCapture(handle)
    renderer.render(scene, camera)
  }
}

/**
 * Remove the surrounding background from previews saved before transparent
 * previews were stored.
 * @param {string} url
 * @returns {Promise<string>}
 */
export function removePreviewBackground(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onerror = () => reject(new Error('Could not load the style preview'))
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Could not read the style preview'))
        return
      }
      ctx.drawImage(img, 0, 0)
      const { width, height } = canvas
      const image = ctx.getImageData(0, 0, width, height)
      const d = image.data
      const bg = [d[0], d[1], d[2]]
      const seen = new Uint8Array(width * height)
      const queue = new Int32Array(width * height)
      let head = 0
      let tail = 0
      /** @param {number} i */
      const add = (i) => {
        if (seen[i]) return
        seen[i] = 1
        const diff = Math.max(
          Math.abs(d[i * 4] - bg[0]),
          Math.abs(d[i * 4 + 1] - bg[1]),
          Math.abs(d[i * 4 + 2] - bg[2])
        )
        if (diff > 24) return
        d[i * 4 + 3] = 0
        queue[tail++] = i
      }
      for (let x = 0; x < width; x++) {
        add(x)
        add((height - 1) * width + x)
      }
      for (let y = 0; y < height; y++) {
        add(y * width)
        add(y * width + width - 1)
      }
      while (head < tail) {
        const i = queue[head++]
        const x = i % width
        if (x > 0) add(i - 1)
        if (x < width - 1) add(i + 1)
        if (i >= width) add(i - width)
        if (i < width * (height - 1)) add(i + width)
      }
      ctx.putImageData(image, 0, 0)
      resolve(canvas.toDataURL('image/webp', 0.85))
    }
    img.src = url
  })
}

/**
 * Capture a small preview of the current viewer, cropped around the given views.
 * @param {{
 *   renderer: import('three').WebGLRenderer | null,
 *   scene: import('three').Scene | null,
 *   camera: import('three').Camera | null,
 *   views: any[],
 *   xyz?: Float32Array | null,
 *   transparent?: boolean
 * }} options
 * @returns {string | undefined}
 */
export function captureStyleThumbnail({
  renderer,
  scene,
  camera,
  views,
  xyz = null,
  transparent = false
}) {
  if (!renderer || !scene || !camera) return undefined
  try {
    const source = renderer.domElement
    if (!source.width || !source.height) return undefined
    camera.updateMatrixWorld()
    const v = camera.position.clone()
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const view of views) {
      if (view.visible === false || !view.atoms?.length) continue
      const atoms = view.atoms
      const step = Math.max(1, Math.floor(atoms.length / 3000))
      for (let i = 0; i < atoms.length; i += step) {
        const a = atoms[i]
        let x = a.x
        let y = a.y
        let z = a.z
        if (xyz && typeof a.index === 'number' && a.index * 3 + 2 < xyz.length) {
          x = xyz[a.index * 3]
          y = xyz[a.index * 3 + 1]
          z = xyz[a.index * 3 + 2]
        }
        v.set(x, y, z).project(camera)
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) continue
        minX = Math.min(minX, v.x)
        maxX = Math.max(maxX, v.x)
        minY = Math.min(minY, v.y)
        maxY = Math.max(maxY, v.y)
      }
    }

    const aspect = 4 / 3
    let cw
    let ch
    let cx = source.width / 2
    let cy = source.height / 2
    minX = Math.max(-1, minX)
    maxX = Math.min(1, maxX)
    minY = Math.max(-1, minY)
    maxY = Math.min(1, maxY)
    if (maxX > minX && maxY > minY) {
      const w = ((maxX - minX) / 2) * source.width * 1.12
      const h = ((maxY - minY) / 2) * source.height * 1.12
      cw = Math.max(w, h * aspect)
      ch = cw / aspect
      cx = (((minX + maxX) / 2 + 1) / 2) * source.width
      cy = ((1 - (minY + maxY) / 2) / 2) * source.height
    } else {
      cw = Math.min(source.width, source.height * aspect)
      ch = cw / aspect
    }

    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 120
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    const draw = () => {
      ctx.drawImage(source, cx - cw / 2, cy - ch / 2, cw, ch, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/webp', 0.85)
    }
    if (transparent) return withTransparentRender(renderer, scene, camera, draw)
    const bg = scene.background
    ctx.fillStyle =
      bg && /** @type {any} */ (bg).isColor
        ? `#${/** @type {import('three').Color} */ (bg).getHexString()}`
        : '#0c0e12'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return draw()
  } catch (err) {
    console.warn('Could not capture the style preview', err)
    return undefined
  }
}
