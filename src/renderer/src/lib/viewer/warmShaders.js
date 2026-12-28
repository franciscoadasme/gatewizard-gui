/**
 * Compile the shaders a representation needs, solid and see-through, before it
 * starts to fade. The driver compiles them in the background; asking for them on
 * the first faded frame would stop the animation instead.
 *
 * @param {import('three').Object3D} root
 * @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Camera} camera
 * @param {import('three').Scene} scene
 */
export function warmShaders(root, renderer, camera, scene) {
  /** @type {Set<import('three').Material>} */
  const materials = new Set()
  /** @type {Array<() => void>} */
  const settle = []
  root.traverse((object) => {
    const mesh = /** @type {import('three').Mesh} */ (object)
    if (!mesh.material) return
    for (const material of [mesh.material].flat()) materials.add(material)
    // Impostors adjust their material right before they are drawn.
    settle.push(() => /** @type {any} */ (mesh).onBeforeRender())
  })
  // Twice, so every material ends up as it was.
  for (let pass = 0; pass < 2; pass++) {
    for (const material of materials) {
      material.transparent = !material.transparent
      material.needsUpdate = true
    }
    for (const run of settle) run()
    renderer.compile(root, camera, scene)
  }
}
