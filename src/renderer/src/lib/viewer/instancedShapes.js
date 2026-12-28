/**
 * Instanced spheres, sticks, and pipe bends for the atom representations.
 *
 * `exact` draws spheres and sticks as impostors (see `impostors.js`). Without
 * it they are ordinary meshes, which remain available as a setting.
 */

import {
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  SphereGeometry
} from 'three'
import { createBendGeometry, createImpostorGeometry, makeBends, makeImpostor } from './impostors.js'
import { pipeBendRadius } from './licoricePipe.js'

/** Slightly fatter than the sticks, so a bend closes the seam with them. */
const BEND_TUBE_SCALE = 1.04

/**
 * @param {import('three').BufferGeometry} geometry
 * @param {import('three').Material} material
 * @param {number} count
 * @param {{ colors?: boolean, renderOrder?: number }} options
 */
function instanced(geometry, material, count, { colors = true, renderOrder = 0 }) {
  const mesh = new InstancedMesh(geometry, material, count)
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  if (colors) {
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3)
  }
  mesh.renderOrder = renderOrder
  // The geometry is one shape at the origin, not where the instances are.
  mesh.frustumCulled = false
  return mesh
}

/**
 * @param {import('three').Material} material
 * @param {number} count
 * @param {{ exact: boolean, segments: [number, number], colors?: boolean, renderOrder?: number }} options
 */
export function createSpheres(material, count, options) {
  const { exact, segments } = options
  const geometry = exact ? createImpostorGeometry() : new SphereGeometry(1, ...segments)
  const mesh = instanced(geometry, material, count, options)
  if (exact) makeImpostor(mesh, 'sphere')
  return mesh
}

/**
 * @param {import('three').Material} material
 * @param {number} count
 * @param {{ exact: boolean, radius: number, sides: number, colors?: boolean, renderOrder?: number }} options
 */
export function createSticks(material, count, options) {
  const { exact, radius, sides } = options
  const geometry = exact
    ? createImpostorGeometry(radius)
    : new CylinderGeometry(radius, radius, 1, sides, 1, false)
  const mesh = instanced(geometry, material, count, options)
  if (exact) makeImpostor(mesh, 'cylinder')
  return mesh
}

/**
 * Bends keep real geometry, so very large molecules get coarser ones. They are
 * then only a few pixels wide.
 * @param {import('three').Material} material
 * @param {number} count
 * @param {{ radius: number, sides: number, renderOrder?: number }} options
 */
export function createBends(material, count, options) {
  const { radius, sides } = options
  const detail = count > 20000 ? 0.4 : count > 5000 ? 0.6 : 1
  const around = Math.max(8, Math.round((sides / 2) * detail))
  const along = Math.max(4, Math.round((sides / 6) * detail))
  const geometry = createBendGeometry(
    pipeBendRadius(radius),
    radius * BEND_TUBE_SCALE,
    around,
    along
  )
  geometry.setAttribute(
    'instanceSweep',
    new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage)
  )
  const mesh = instanced(geometry, material, count, options)
  makeBends(mesh)
  return mesh
}

/**
 * @param {Array<InstancedMesh | null | undefined>} meshes
 * @param {number} opacity
 * @param {{ depthWrite?: boolean }} [options]
 */
export function setOpacity(meshes, opacity, { depthWrite = true } = {}) {
  for (const mesh of meshes) {
    const material = /** @type {import('three').Material | undefined} */ (mesh?.material)
    if (!material) continue
    const transparent = opacity < 1
    if (material.transparent !== transparent) material.needsUpdate = true
    material.opacity = opacity
    material.transparent = transparent
    material.depthWrite = depthWrite && !transparent
  }
}

/**
 * Free everything the meshes hold on the GPU.
 * @param {Array<InstancedMesh | null | undefined>} meshes
 */
export function disposeShapes(meshes) {
  for (const mesh of meshes) {
    if (!mesh) continue
    mesh.geometry.dispose()
    for (const material of [mesh.material].flat()) material.dispose()
    mesh.customDepthMaterial?.dispose()
    mesh.dispose()
  }
}
