<script>
  import { T, useTask, useThrelte } from '@threlte/core'
  import {
    Color,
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
  import {
    createSpheres,
    createSticks,
    disposeShapes,
    setOpacity
  } from '../../../lib/viewer/instancedShapes.js'
  import {
    atomColors,
    gatherPositions,
    perElement,
    resizeSpheres,
    sticksFor,
    writeBallSticks,
    writeColors,
    writeSpheres
  } from '../../../lib/viewer/instanceLayout.js'
  import { collectAtomIndices } from '../../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../../lib/viewer/trajPlayClock.js'

  /** @typedef {{ x: number, y: number, z: number, element: string, name: string }} Atom */
  /** @typedef {(atom: Atom) => import('three').Color} ColorScheme */

  /** Covalent radii (Å); scaled for visible atom spheres. */
  const COVALENT = {
    H: 0.31,
    C: 0.76,
    N: 0.71,
    O: 0.66,
    F: 0.57,
    P: 1.07,
    S: 1.05,
    CL: 1.02,
    BR: 1.2,
    I: 1.39,
    FE: 1.52,
    ZN: 1.22,
    NA: 1.66,
    MG: 1.41,
    CA: 1.76,
    K: 2.03,
    SE: 1.2
  }
  const DEFAULT_COVALENT = 1.2

  /** Visual scale applied to covalent radii (Å → scene). */
  const BALL_STICK_ATOM_SCALE = 0.5

  const BOND_RADIUS = 0.1
  const STICK_GRAY = /** @type {[number, number, number]} */ ([0.72, 0.72, 0.74])

  /**
   * How far sticks dig into atom spheres (fraction of atom radius).
   * 0 = end flush at the surface; higher = more embedded (cleaner multi-bond caps).
   */
  const BOND_SPHERE_PENETRATION = 0.42

  /**
   * @param {string} el
   * @returns {string}
   */
  function elemKey(el) {
    return String(el || 'C')
      .trim()
      .toUpperCase()
      .slice(0, 2)
  }

  /**
   * @param {string} el
   * @returns {number}
   */
  function covalRadius(el) {
    const k = elemKey(el)
    if (COVALENT[k] !== undefined) return COVALENT[k]
    if (k.length >= 1 && COVALENT[k[0]] !== undefined) return COVALENT[k[0]]
    return DEFAULT_COVALENT
  }

  /**
   * @param {string} el
   * @returns {number} Radius (Å) for spheres and bond endpoint inset.
   */
  function atomBallRadius(el) {
    return Math.max(covalRadius(el) * BALL_STICK_ATOM_SCALE, 0.12)
  }

  /**
   * [sphere width, sphere height, cylinder radial] per quality 1–5.
   * Max used to be only 32 cylinder sides — that is what makes CPK/ball-stick
   * look “toothed” at the sphere–bond seam even at Quality 5.
   */
  const BS_QUALITY = /** @type {Record<number,[number,number,number]>} */ ({
    1: [16, 12, 12],
    2: [32, 24, 20],
    3: [48, 36, 32],
    4: [96, 64, 56],
    5: [160, 96, 96]
  })

  /**
   * @type {{
   *   atoms: Atom[],
   *   bonds?: Array<[number, number] | [number, number, number]>,
   *   getColor?: ColorScheme,
   *   quality?: number,
   *   atomScale?: number,
   *   bondScale?: number,
   *   metalness?: number,
   *   roughness?: number,
   *   emissiveIntensity?: number,
   *   goodsell?: boolean,
   *   outlinesEnabled?: boolean,
   *   outlineColor?: string,
   *   outlineWidth?: number,
   *   outlineWidth?: number,
   *   glowBulb?: boolean,
   *   opacity?: number,
   *   showMultipleBonds?: boolean,
   *   bondColorMode?: 'uniform' | 'atoms',
   *   bondColor?: string,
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
    /** Bumps when scheme color lerps so instance colors refresh during animation. */
    colorRevision = '',
    quality = 3,
    atomScale = 1.0,
    bondScale = 1.0,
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
    showMultipleBonds = true,
    bondColorMode = 'atoms',
    bondColor = '#b8b8bc'
  } = $props()

  /** Offset (Å) between parallel sticks for double/triple bonds. */
  const MULTI_BOND_SPACING = 0.22

  const HIGHLIGHT = new Color(0xffdd00)
  const NO_HIGHLIGHT = new Set()

  const { camera, invalidate } = useThrelte()

  const count = $derived(atoms.length)
  const exact = $derived(appSettings.exactShapes)
  // Exact shapes have no segments, so the quality setting does not rebuild them.
  const detail = $derived(exact ? BS_QUALITY[1] : (BS_QUALITY[quality] ?? BS_QUALITY[3]))
  const split = $derived(bondColorMode === 'atoms')
  const sticks = $derived(sticksFor(atoms, bonds, showMultipleBonds))
  /** Drawn cylinders: two halves per stick when each half takes its atom's color. */
  const stickCount = $derived(sticks.count * (split ? 2 : 1))
  const radii = $derived(perElement(atoms, (element) => atomBallRadius(element) * atomScale))
  const insets = $derived(radii.map((r) => r * (1 - BOND_SPHERE_PENETRATION)))

  let sphereMeshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))
  let bondMeshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))
  let sphereOutlineMeshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))
  let bondOutlineMeshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))

  /** @type {Float32Array | null} */
  let positions = null
  const _lastCamPos = new Vector3(NaN, NaN, NaN)
  const _lastCamQuat = new Quaternion(0, 0, 0, 1)

  function resolveBondUniformColor() {
    try {
      return new Color(bondColor || '#b8b8bc')
    } catch {
      return new Color().setRGB(...STICK_GRAY)
    }
  }

  /** @param {boolean} surfaceGlow glow in each instance's own color */
  function createMaterial(surfaceGlow) {
    if (goodsell) return new MeshToonMaterial({ gradientMap: getToonGradientMap() })
    const material = new MeshStandardMaterial({
      metalness,
      roughness,
      emissiveIntensity: glowBulb ? 0 : emissiveIntensity
    })
    if (glowBulb && emissiveIntensity > 0.001) {
      if (!surfaceGlow) material.color.copy(resolveBondUniformColor())
      applyGlowMaterial(material, emissiveIntensity, { useSurfaceColor: surfaceGlow })
    }
    return material
  }

  /** @param {Int32Array | null} [only] limits the update to some sticks */
  function placeSticks(only = null) {
    if (!bondMeshRef || !positions || bondMeshRef.count !== stickCount) return
    writeBallSticks(
      /** @type {Float32Array} */ (bondMeshRef.instanceMatrix.array),
      sticks,
      positions,
      insets,
      { split, spacing: MULTI_BOND_SPACING, camera: camera.current?.position, only }
    )
    bondMeshRef.instanceMatrix.needsUpdate = true
    invalidate()
  }

  /** @param {Float32Array | null | undefined} packed */
  function place(packed) {
    if (!sphereMeshRef || atoms.length !== sphereMeshRef.count) return
    positions = gatherPositions(atoms, packed, positions)
    const matrices = /** @type {Float32Array} */ (sphereMeshRef.instanceMatrix.array)
    writeSpheres(matrices, positions, radii)
    sphereMeshRef.instanceMatrix.needsUpdate = true
    if (sphereOutlineMeshRef) {
      resizeSpheres(
        /** @type {Float32Array} */ (sphereOutlineMeshRef.instanceMatrix.array),
        matrices,
        (r) => r * (1 + outlineWidth / Math.max(r, 0.5))
      )
      sphereOutlineMeshRef.instanceMatrix.needsUpdate = true
    }
    placeSticks()
    invalidate()
  }

  $effect(() => {
    if (count < 1) return
    const segments = /** @type {[number, number]} */ ([detail[0], detail[1]])
    const sides = detail[2]
    const radius = BOND_RADIUS * bondScale
    const showOutlines = goodsell && outlinesEnabled && outlineWidth > 0
    const spheres = createSpheres(createMaterial(true), count, { exact, segments, renderOrder: 1 })
    const bondsMesh =
      stickCount > 0
        ? createSticks(createMaterial(split), stickCount, {
            exact,
            radius,
            sides,
            colors: split,
            renderOrder: 1
          })
        : null
    const sphereOutline = showOutlines
      ? createSpheres(new MeshBasicMaterial({ color: outlineColor }), count, {
          exact,
          segments,
          colors: false
        })
      : null
    const bondOutline =
      showOutlines && bondsMesh
        ? createSticks(new MeshBasicMaterial({ color: outlineColor }), stickCount, {
            exact,
            radius: radius + outlineWidth,
            sides,
            colors: false
          })
        : null
    // Same sticks, only thicker.
    if (bondOutline && bondsMesh) bondOutline.instanceMatrix = bondsMesh.instanceMatrix

    sphereMeshRef = spheres
    bondMeshRef = bondsMesh
    sphereOutlineMeshRef = sphereOutline
    bondOutlineMeshRef = bondOutline
    untrack(() => place(xyz))
    return () => {
      disposeShapes([spheres, bondsMesh, sphereOutline, bondOutline])
      sphereMeshRef = null
      bondMeshRef = null
      sphereOutlineMeshRef = null
      bondOutlineMeshRef = null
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
    if (!cam || !bondMeshRef || !sticks.multiple.length) return
    if (
      cam.position.distanceToSquared(_lastCamPos) < 1e-12 &&
      cam.quaternion.angleTo(_lastCamQuat) < 1e-5
    ) {
      return
    }
    _lastCamPos.copy(cam.position)
    _lastCamQuat.copy(cam.quaternion)
    placeSticks(sticks.multiple)
  })

  $effect(() => {
    void colorRevision
    const spheres = sphereMeshRef?.instanceColor
    if (!spheres || atoms.length !== spheres.count) return
    spheres.array.set(atomColors(atoms, getColor, highlightIndices, HIGHLIGHT))
    spheres.needsUpdate = true
    const halves = bondMeshRef?.instanceColor
    if (halves && split && halves.count === stickCount) {
      const colors = highlightIndices.size
        ? atomColors(atoms, getColor, NO_HIGHLIGHT, HIGHLIGHT)
        : /** @type {Float32Array} */ (spheres.array)
      const into = /** @type {Float32Array} */ (halves.array)
      writeColors(into, colors, sticks.a, 2, 0)
      writeColors(into, colors, sticks.b, 2, 1)
      halves.needsUpdate = true
    }
    invalidate()
  })

  $effect(() => {
    if (split || !bondMeshRef) return
    const material = /** @type {MeshStandardMaterial} */ (bondMeshRef.material)
    material.color.copy(resolveBondUniformColor())
    invalidate()
  })

  $effect(() => {
    setOpacity([sphereMeshRef, bondMeshRef], opacity)
    // Outlines stay behind the atoms they belong to.
    setOpacity([sphereOutlineMeshRef, bondOutlineMeshRef], opacity, { depthWrite: false })
    invalidate()
  })
</script>

{#if sphereOutlineMeshRef}
  <T is={sphereOutlineMeshRef} />
{/if}
{#if bondOutlineMeshRef}
  <T is={bondOutlineMeshRef} />
{/if}
{#if sphereMeshRef}
  <T is={sphereMeshRef} />
{/if}
{#if bondMeshRef}
  <T is={bondMeshRef} />
{/if}
