<script>
  import { T, useTask, useThrelte } from '@threlte/core'
  import { BackSide, Color, MeshBasicMaterial, MeshStandardMaterial, MeshToonMaterial } from 'three'
  import { untrack } from 'svelte'
  import { appSettings } from '../../../lib/appSettings.svelte.js'
  import { defaultColorScheme } from '../../../lib/colorSchemes.js'
  import { getToonGradientMap } from '../../../lib/viewer/goodsellMaterial.js'
  import { applyGlowMaterial } from '../../../lib/viewer/glowMaterial.js'
  import { createSpheres, disposeShapes, setOpacity } from '../../../lib/viewer/instancedShapes.js'
  import {
    atomColors,
    gatherPositions,
    perElement,
    resizeSpheres,
    writeSpheres
  } from '../../../lib/viewer/instanceLayout.js'
  import { collectAtomIndices } from '../../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../../lib/viewer/trajPlayClock.js'

  /** @typedef {{ x: number, y: number, z: number, element: string, name: string }} Atom */
  /** @typedef {(atom: Atom) => import('three').Color} ColorScheme */

  /** Approximate van der Waals radii (Å). */
  const VDW = {
    H: 1.2,
    C: 1.7,
    N: 1.55,
    O: 1.52,
    F: 1.47,
    P: 1.8,
    S: 1.8,
    CL: 1.75,
    BR: 1.83,
    I: 1.98,
    FE: 1.94,
    ZN: 1.39,
    NA: 2.27,
    MG: 1.73,
    CA: 1.97,
    K: 2.75,
    SE: 1.9
  }
  const DEFAULT_VDW = 1.7

  /**
   * @param {string} el
   * @returns {number}
   */
  function vdwRadius(el) {
    const k = String(el || 'C')
      .trim()
      .toUpperCase()
      .slice(0, 2)
    if (VDW[k] !== undefined) return VDW[k]
    if (k.length >= 1 && VDW[k[0]] !== undefined) return VDW[k[0]]
    return DEFAULT_VDW
  }

  /** Sphere widthSegments × heightSegments per quality level (1–5). */
  const VDW_SPHERE_Q = {
    1: [16, 12],
    2: [32, 24],
    3: [48, 32],
    4: [96, 64],
    5: [160, 96]
  }

  /**
   * @type {{atoms: Atom[], xyz?: Float32Array | null, xyzEpoch?: number | string, trajSmooth?: number, trajSmoothRestoreH?: boolean, getColor?: ColorScheme, colorRevision?: string | number, quality?: number, atomScale?: number, metalness?: number, roughness?: number, emissiveIntensity?: number, renderOrder?: number, depthTest?: boolean, opacity?: number, outline?: boolean, goodsell?: boolean, outlinesEnabled?: boolean, outlineColor?: string, outlineWidth?: number, glowBulb?: boolean}}
   */
  let {
    atoms = [],
    xyz = null,
    xyzEpoch = 0,
    trajSmooth = 0,
    trajSmoothRestoreH = true,
    getColor = defaultColorScheme,
    colorRevision = '',
    quality = 3,
    atomScale = 1.0,
    metalness = 0.12,
    roughness = 0.45,
    emissiveIntensity = 0.0,
    renderOrder = 0,
    depthTest = true,
    opacity = 1.0,
    outline = false,
    goodsell = false,
    outlinesEnabled = true,
    outlineColor = '#000000',
    outlineWidth = 0.12,
    highlightIndices = new Set(),
    glowBulb = false
  } = $props()

  const { invalidate } = useThrelte()
  const HIGHLIGHT = new Color(0xffdd00)

  const count = $derived(atoms.length)
  const exact = $derived(appSettings.exactShapes)
  // Exact spheres have no segments, so the quality setting does not rebuild them.
  const segments = $derived(exact ? VDW_SPHERE_Q[1] : (VDW_SPHERE_Q[quality] ?? VDW_SPHERE_Q[3]))
  const radii = $derived(perElement(atoms, (element) => vdwRadius(element) * atomScale))

  let meshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))
  let outlineMeshRef = $state.raw(/** @type {import('three').InstancedMesh | null} */ (null))
  /** @type {Float32Array | null} */
  let positions = null

  /** @param {Float32Array | null | undefined} packed */
  function place(packed) {
    if (!meshRef || atoms.length !== meshRef.count) return
    positions = gatherPositions(atoms, packed, positions)
    const matrices = /** @type {Float32Array} */ (meshRef.instanceMatrix.array)
    writeSpheres(matrices, positions, radii)
    meshRef.instanceMatrix.needsUpdate = true
    if (outlineMeshRef) {
      resizeSpheres(
        /** @type {Float32Array} */ (outlineMeshRef.instanceMatrix.array),
        matrices,
        (r) => r * (1 + outlineWidth / Math.max(r, 0.5))
      )
      outlineMeshRef.instanceMatrix.needsUpdate = true
    }
    invalidate()
  }

  function createMaterial() {
    if (goodsell) return new MeshToonMaterial({ gradientMap: getToonGradientMap() })
    const material = new MeshStandardMaterial({
      metalness,
      roughness,
      emissiveIntensity: glowBulb ? 0 : emissiveIntensity,
      depthTest,
      ...(outline ? { side: BackSide } : {})
    })
    if (glowBulb && emissiveIntensity > 0.001) {
      applyGlowMaterial(material, emissiveIntensity, { useSurfaceColor: true })
    }
    return material
  }

  $effect(() => {
    if (count < 1) return
    const mesh = createSpheres(createMaterial(), count, { exact, segments, renderOrder })
    const outlineMesh =
      goodsell && outlinesEnabled && outlineWidth > 0
        ? createSpheres(new MeshBasicMaterial({ color: outlineColor }), count, {
            exact,
            segments,
            colors: false,
            renderOrder: renderOrder - 1
          })
        : null
    meshRef = mesh
    outlineMeshRef = outlineMesh
    untrack(() => place(xyz))
    return () => {
      disposeShapes([mesh, outlineMesh])
      meshRef = null
      outlineMeshRef = null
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

  $effect(() => {
    void colorRevision
    if (!meshRef?.instanceColor || atoms.length !== meshRef.count) return
    meshRef.instanceColor.array.set(atomColors(atoms, getColor, highlightIndices, HIGHLIGHT))
    meshRef.instanceColor.needsUpdate = true
    invalidate()
  })

  $effect(() => {
    setOpacity([meshRef], opacity)
    // Outlines stay behind the atoms they belong to.
    setOpacity([outlineMeshRef], opacity, { depthWrite: false })
    invalidate()
  })
</script>

{#if outlineMeshRef}
  <T is={outlineMeshRef} />
{/if}
{#if meshRef}
  <T is={meshRef} />
{/if}
