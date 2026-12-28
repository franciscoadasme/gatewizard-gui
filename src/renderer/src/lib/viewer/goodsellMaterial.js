import {
  ClampToEdgeWrapping,
  DataTexture,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  RedFormat,
  BackSide
} from 'three'

/** @type {DataTexture | null} */
let toonGradientMap = null

/** Two-step gradient → soft cel shading (Goodsell). */
export function getToonGradientMap() {
  if (toonGradientMap) return toonGradientMap
  const colors = new Uint8Array([0, 255])
  toonGradientMap = new DataTexture(colors, 2, 1, RedFormat)
  toonGradientMap.minFilter = NearestFilter
  toonGradientMap.magFilter = NearestFilter
  toonGradientMap.wrapS = ClampToEdgeWrapping
  toonGradientMap.needsUpdate = true
  return toonGradientMap
}

/** @param {boolean} [vertexColors] */
export function createGoodsellSurfaceMaterial(vertexColors = true) {
  return new MeshToonMaterial({
    vertexColors,
    gradientMap: getToonGradientMap()
  })
}

/**
 * Larger atom and bond shapes drawn from the far side. The colored shape covers
 * the middle, and the rim stays visible where one atom overlaps another.
 */
export function createInstancedOutlineMaterial(hex) {
  return new MeshBasicMaterial({
    color: hex,
    side: BackSide
  })
}

/** @param {string} hex — solid-color silhouette (tube outlines: render behind surface). */
export function createSilhouetteOutlineMaterial(hex) {
  return new MeshBasicMaterial({
    color: hex,
    depthWrite: true,
    depthTest: true
  })
}

/** @param {string} hex — expanded-hull outlines (cartoon ribbon). */
export function createOutlineMaterial(hex) {
  return new MeshBasicMaterial({
    color: hex,
    side: BackSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1
  })
}
