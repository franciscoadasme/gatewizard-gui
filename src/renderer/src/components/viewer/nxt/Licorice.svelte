<script>
  import { T, useTask, useThrelte } from '@threlte/core'
  import {
    Color,
    InstancedBufferAttribute,
    MeshBasicMaterial,
    MeshStandardMaterial,
    MeshToonMaterial,
    Quaternion,
    Vector3
  } from 'three'
  import { untrack } from 'svelte'
  import { appSettings } from '../../../lib/appSettings.svelte.js'
  import { defaultColorScheme } from '../../../lib/colorSchemes.js'
  import { getToonGradientMap } from '../../../lib/viewer/goodsellMaterial.js'
  import { applyGlowMaterial } from '../../../lib/viewer/glowMaterial.js'
  import { applySplitBondColors } from '../../../lib/viewer/splitBondMaterial.js'
  import {
    createBends,
    createSpheres,
    createSticks,
    disposeShapes,
    setOpacity
  } from '../../../lib/viewer/instancedShapes.js'
  import {
    atomColors,
    gatherPositions,
    resizeSpheres,
    sticksFor,
    writeColors,
    writeLicorice
  } from '../../../lib/viewer/instanceLayout.js'
  import { collectAtomIndices } from '../../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../../lib/viewer/trajPlayClock.js'

  /** @typedef {{ x: number, y: number, z: number, element: string, name: string, index?: number }} Atom */
  /** @typedef {(atom: Atom) => import('three').Color} ColorScheme */

  const BOND_RADIUS = 0.1
  /**
   * Branch joints (deg≥3): sphere slightly larger than the stick so it buries
   * cylinder–cylinder polygonal intersection teeth (same-radius sphere is not enough).
   */
  const BRANCH_SPHERE_SCALE = 1.12

  /**
   * Cylinder + joint-sphere radial segments per quality 1–5 (aligned with ball-stick density).
   * Joint spheres use the same count as sticks.
   */
  const LIC_QUALITY = /** @type {Record<number, number>} */ ({
    1: 16,
    2: 28,
    3: 48,
    4: 80,
    5: 128
  })

  /** @param {number} quality */
  function resolveCylinderSides(quality) {
    const q = Math.round(Number(quality))
    return LIC_QUALITY[q] ?? LIC_QUALITY[3]
  }

  /**
   * @type {{
   *   atoms: Atom[],
   *   bonds?: Array<[number, number] | [number, number, number]>,
   *   getColor?: ColorScheme,
   *   quality?: number,
   *   bondScale?: number,
   *   stickRoundness?: number,
   *   metalness?: number,
   *   roughness?: number,
   *   emissiveIntensity?: number,
   *   goodsell?: boolean,
   *   outlinesEnabled?: boolean,
   *   outlineColor?: string,
   *   outlineWidth?: number,
   *   glowBulb?: boolean,
   *   opacity?: number,
   *   showMultipleBonds?: boolean,
   *   highlightIndices?: Set<number>,
   *   xyzEpoch?: number | string
   *   trajSmooth?: number
   *   trajSmoothRestoreH?: boolean
   *   colorRevision?: string | number
   * }}
   */
  let {
    atoms = [],
    xyz = null,
    xyzEpoch = 0,
    trajSmooth = 0,
    trajSmoothRestoreH = true,
    bonds = [],
    getColor = defaultColorScheme,
    colorRevision = '',
    quality = 3,
    bondScale = 1.0,
    stickRoundness = 1.0,
    metalness = 0.1,
    roughness = 0.42,
    emissiveIntensity = 0.0,
    goodsell = false,
    outlinesEnabled = true,
    outlineColor = '#000000',
    outlineWidth = 0.12,
    highlightIndices = new Set(),
    glowBulb = false,
    opacity = 1.0,
    showMultipleBonds = true
  } = $props()

  const HIGHLIGHT = new Color(0xffdd00)

  const { camera, invalidate } = useThrelte()

  /** Applied a moment later, so the Quality slider stays fluid while shapes catch up. */
  let sides = $state(untrack(() => resolveCylinderSides(quality)))
  $effect(() => {
    const target = resolveCylinderSides(quality)
    if (target === sides) return
    const id = setTimeout(() => {
      sides = target
    }, 80)
    return () => clearTimeout(id)
  })

  const exact = $derived(appSettings.exactShapes)
  /** Round caps on chain ends. Without them the sticks end flat. */
  const roundEnds = $derived(!Number.isFinite(Number(stickRoundness)) || Number(stickRoundness) > 0.001)
  const radius = $derived(BOND_RADIUS * bondScale)
  const sticks = $derived(sticksFor(atoms, bonds, showMultipleBonds))
  const stickCount = $derived(sticks.count)
  const endCount = $derived(roundEnds ? sticks.pipe.ends.length : 0)
  const branchCount = $derived(sticks.pipe.branches.length)
  const bendCount = $derived(sticks.pipe.bends.length)

  /**
   * @typedef {import('three').InstancedMesh} InstancedMesh
   * @typedef {{
   *   sticks: InstancedMesh
   *   ends: InstancedMesh | null
   *   branches: InstancedMesh | null
   *   bends: InstancedMesh | null
   *   stickOutline: InstancedMesh | null
   *   endOutline: InstancedMesh | null
   *   branchOutline: InstancedMesh | null
   * }} LicoriceMeshes
   */
  let meshes = $state.raw(/** @type {LicoriceMeshes | null} */ (null))

  /** @type {Float32Array | null} */
  let positions = null
  const _lastCamPos = new Vector3(NaN, NaN, NaN)
  const _lastCamQuat = new Quaternion(0, 0, 0, 1)

  function createMaterial() {
    if (goodsell) return new MeshToonMaterial({ gradientMap: getToonGradientMap() })
    const material = new MeshStandardMaterial({
      metalness,
      roughness,
      emissiveIntensity: glowBulb ? 0 : emissiveIntensity
    })
    if (glowBulb && emissiveIntensity > 0.001) {
      applyGlowMaterial(material, emissiveIntensity, { useSurfaceColor: true })
    }
    return material
  }

  /** @returns {LicoriceMeshes} */
  function createMeshes() {
    const segments = /** @type {[number, number]} */ ([sides, Math.ceil(sides / 2)])
    const stickMaterial = createMaterial()
    applySplitBondColors(stickMaterial)
    // Keeps sticks from flickering where they meet branch spheres and bends.
    stickMaterial.polygonOffset = true
    stickMaterial.polygonOffsetFactor = 1
    stickMaterial.polygonOffsetUnits = 1
    const stickMesh = createSticks(stickMaterial, stickCount, { exact, radius, sides, renderOrder: 1 })
    stickMesh.geometry.setAttribute(
      'instanceColorEnd',
      new InstancedBufferAttribute(new Float32Array(stickCount * 3), 3)
    )
    /** @param {number} count */
    const joints = (count) =>
      count > 0 ? createSpheres(createMaterial(), count, { exact, segments, renderOrder: 2 }) : null

    const showOutlines = goodsell && outlinesEnabled && outlineWidth > 0
    const outlineMaterial = () => new MeshBasicMaterial({ color: outlineColor })
    /** @param {number} count */
    const jointOutlines = (count) =>
      showOutlines && count > 0
        ? createSpheres(outlineMaterial(), count, { exact, segments, colors: false })
        : null
    const stickOutline = showOutlines
      ? createSticks(outlineMaterial(), stickCount, {
          exact,
          radius: radius + outlineWidth,
          sides,
          colors: false
        })
      : null
    // Same sticks, only thicker.
    if (stickOutline) stickOutline.instanceMatrix = stickMesh.instanceMatrix

    return {
      sticks: stickMesh,
      ends: joints(endCount),
      branches: joints(branchCount),
      bends:
        bendCount > 0
          ? createBends(createMaterial(), bendCount, { radius, sides, renderOrder: 2 })
          : null,
      stickOutline,
      endOutline: jointOutlines(endCount),
      branchOutline: jointOutlines(branchCount)
    }
  }

  /** The meshes were made for these bonds (they lag one step behind a change). */
  function meshesFit() {
    return (
      meshes != null &&
      meshes.sticks.count === stickCount &&
      (meshes.ends?.count ?? 0) === endCount &&
      (meshes.branches?.count ?? 0) === branchCount &&
      (meshes.bends?.count ?? 0) === bendCount
    )
  }

  function placeShapes() {
    if (!meshes || !positions || !meshesFit()) return
    /** @param {InstancedMesh | null} mesh */
    const matrices = (mesh) =>
      mesh ? /** @type {Float32Array} */ (mesh.instanceMatrix.array) : null
    const { ends, branches, bends, endOutline, branchOutline } = meshes
    const sweeps = bends?.geometry.getAttribute('instanceSweep')
    writeLicorice(
      {
        sticks: /** @type {Float32Array} */ (meshes.sticks.instanceMatrix.array),
        ends: matrices(ends),
        branches: matrices(branches),
        bends: bends && sweeps ? { matrices: matrices(bends), sweeps: sweeps.array } : null
      },
      sticks,
      positions,
      { radius, branchRadius: radius * BRANCH_SPHERE_SCALE, camera: camera.current?.position }
    )
    for (const [outline, source] of [
      [endOutline, ends],
      [branchOutline, branches]
    ]) {
      if (outline && source) {
        resizeSpheres(matrices(outline), matrices(source), (r) => r + outlineWidth)
      }
    }
    for (const mesh of Object.values(meshes)) if (mesh) mesh.instanceMatrix.needsUpdate = true
    if (sweeps) sweeps.needsUpdate = true
    invalidate()
  }

  /** @param {Float32Array | null | undefined} packed */
  function place(packed) {
    positions = gatherPositions(atoms, packed, positions)
    placeShapes()
  }

  $effect(() => {
    if (stickCount < 1) return
    const built = createMeshes()
    meshes = built
    untrack(() => place(xyz))
    return () => {
      disposeShapes(Object.values(built))
      meshes = null
    }
  })

  $effect(() => {
    void xyzEpoch
    void xyz
    if (trajPlayClock.playing) return
    place(xyz)
  })

  useTask(() => {
    if (!trajPlayClock.playing) return
    place(blendPlayXyz(trajSmooth, collectAtomIndices(atoms), trajSmoothRestoreH !== false))
  })

  // Turn double and triple bonds toward the camera as it orbits.
  useTask(() => {
    const cam = camera.current
    if (!cam || !meshes || !sticks.multiple.length) return
    if (
      cam.position.distanceToSquared(_lastCamPos) < 1e-12 &&
      cam.quaternion.angleTo(_lastCamQuat) < 1e-5
    ) {
      return
    }
    _lastCamPos.copy(cam.position)
    _lastCamQuat.copy(cam.quaternion)
    placeShapes()
  })

  $effect(() => {
    void colorRevision
    if (!meshes || !meshesFit()) return
    const colors = atomColors(atoms, getColor, highlightIndices, HIGHLIGHT)
    const { pipe } = sticks
    for (const [attribute, atomOf] of [
      [meshes.sticks.instanceColor, sticks.a],
      [meshes.sticks.geometry.getAttribute('instanceColorEnd'), sticks.b],
      [meshes.ends?.instanceColor, pipe.ends],
      [meshes.branches?.instanceColor, pipe.branches],
      [meshes.bends?.instanceColor, pipe.bends]
    ]) {
      if (!attribute) continue
      writeColors(attribute.array, colors, atomOf)
      attribute.needsUpdate = true
    }
    invalidate()
  })

  $effect(() => {
    if (!meshes) return
    const { sticks, ends, branches, bends, stickOutline, endOutline, branchOutline } = meshes
    setOpacity([sticks, ends, branches, bends], opacity)
    // Outlines stay behind the sticks they belong to.
    setOpacity([stickOutline, endOutline, branchOutline], opacity, { depthWrite: false })
    invalidate()
  })
</script>

{#if meshes}
  {#each Object.values(meshes).filter((mesh) => mesh != null) as mesh (mesh.uuid)}
    <T is={mesh} />
  {/each}
{/if}
