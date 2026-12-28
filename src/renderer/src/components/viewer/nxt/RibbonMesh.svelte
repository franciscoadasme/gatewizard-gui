<script>
  /**
   * Cartoon and tube ribbons. The geometry is built in a worker and the previous
   * ribbon stays until the new one is ready. Colors and movement are applied
   * here to the finished ribbon.
   */
  import { onDestroy, untrack } from 'svelte'
  import { T, useTask, useThrelte } from '@threlte/core'
  import { Color, DoubleSide, Mesh, MeshStandardMaterial } from 'three'
  import { recolorRibbonSkins, updateRibbonSkins } from '../../../lib/viewer/cartoon.js'
  import { packRibbons, unpackRibbons } from '../../../lib/viewer/geometryJobs.js'
  import { createLatestBuild, geometryQueue } from '../../../lib/viewer/geometryQueue.js'
  import { geometryBytes, geometryStore } from '../../../lib/viewer/geometryStore.js'
  import { collectAtomIndices } from '../../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../../lib/viewer/trajPlayClock.js'
  import { trackViewerWork } from '../../../lib/viewer/viewerBusy.svelte.js'
  import { perfTime } from '../../../lib/viewer/perf.js'
  import { defaultColorScheme } from '../../../lib/colorSchemes.js'
  import {
    createGoodsellSurfaceMaterial,
    createSilhouetteOutlineMaterial
  } from '../../../lib/viewer/goodsellMaterial.js'

  /** @typedef {import('../../../lib/viewer/cartoon.js').RibbonSkin} RibbonSkin */
  /** @typedef {{ x: number, y: number, z: number, name: string, index?: number }} Atom */
  /**
   * @typedef {{
   *   atoms: Atom[], residues: any[], key: string, moved: boolean,
   *   surface: RibbonSkin[], outline: RibbonSkin[]
   * }} Ribbon
   * `moved`: placed at trajectory coordinates instead of the atoms' own.
   */

  /**
   * @type {{
   *   kind: 'cartoon' | 'tube',
   *   shape: Record<string, number>,
   *   outlineShape: Record<string, number>,
   *   atoms: Atom[],
   *   residues: any[],
   *   quality?: number,
   *   getColor?: (atom: any) => import('three').Color,
   *   colorRevision?: string | number,
   *   metalness?: number,
   *   roughness?: number,
   *   emissiveIntensity?: number,
   *   goodsell?: boolean,
   *   outlinesEnabled?: boolean,
   *   outlineColor?: string,
   *   outlineWidth?: number,
   *   highlightIndices?: Set<number>,
   *   opacity?: number,
   *   xyz?: Float32Array | null,
   *   xyzEpoch?: number | string,
   *   trajSmooth?: number,
   *   trajSmoothRestoreH?: boolean
   * }}
   */
  let {
    kind,
    shape,
    outlineShape,
    atoms,
    residues = [],
    quality = 3,
    getColor = defaultColorScheme,
    colorRevision = '',
    metalness = 0.08,
    roughness = 0.48,
    emissiveIntensity = 0.0,
    goodsell = false,
    outlinesEnabled = true,
    outlineColor = '#000000',
    outlineWidth = 0.12,
    highlightIndices = new Set(),
    opacity = 1.0,
    xyz = null,
    xyzEpoch = 0,
    trajSmooth = 0,
    trajSmoothRestoreH = true
  } = $props()

  const { invalidate } = useThrelte()

  const standardMaterial = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide })
  const goodsellMaterial = createGoodsellSurfaceMaterial(true)
  goodsellMaterial.side = DoubleSide
  const outlineMaterial = createSilhouetteOutlineMaterial('#000000')

  const showOutlines = $derived(goodsell && outlinesEnabled && outlineWidth > 0)
  /** Everything besides the atoms that changes the geometry. */
  const key = $derived(
    JSON.stringify([kind, quality, shape, showOutlines ? outlineShape : null])
  )

  let ribbon = $state.raw(/** @type {Ribbon | null} */ (null))
  const build = createLatestBuild(geometryQueue, trackViewerWork)

  const meshes = $derived.by(() => {
    if (!ribbon) return []
    /** @param {RibbonSkin} skin @param {import('three').Material} material @param {number} order */
    const mesh = (skin, material, order) => {
      const m = new Mesh(skin.geometry, material)
      m.renderOrder = order
      m.frustumCulled = false
      return m
    }
    const surface = goodsell ? goodsellMaterial : standardMaterial
    return [
      ...ribbon.outline.map((skin) => mesh(skin, outlineMaterial, 0)),
      ...ribbon.surface.map((skin) => mesh(skin, surface, 1))
    ]
  })

  /** Hand the ribbon back, so showing it again needs no build. */
  function store() {
    if (!ribbon) return
    const skins = [...ribbon.surface, ...ribbon.outline]
    geometryStore.put(ribbon.atoms, ribbon.residues, ribbon.key, ribbon, {
      bytes: skins.reduce((sum, skin) => sum + geometryBytes(skin.geometry), 0),
      dispose: () => {
        for (const skin of skins) skin.geometry.dispose()
      }
    })
  }

  /** @param {Ribbon | null} next */
  function show(next) {
    store()
    ribbon = next
    invalidate()
  }

  /** @param {Float32Array | null} packed */
  function place(packed) {
    if (!ribbon) return
    ribbon.moved = packed !== null
    updateRibbonSkins(ribbon.surface, packed, ribbon.atoms)
    updateRibbonSkins(ribbon.outline, packed, ribbon.atoms)
    invalidate()
  }

  /** @param {Atom[]} a @param {Atom[]} b */
  function sameAtoms(a, b) {
    if (a === b) return true
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i].index !== b[i].index) return false
    return true
  }

  $effect(() => {
    const list = atoms
    const chain = residues
    const wanted = key
    untrack(() => {
      if (!list?.length || !chain?.length) {
        build.cancel()
        show(null)
        return
      }
      if (ribbon?.residues === chain && ribbon.key === wanted && sameAtoms(ribbon.atoms, list)) {
        build.cancel()
        if (ribbon.atoms === list) return
        // Same ribbon in a new place, as while dragging a molecule.
        ribbon.atoms = list
        place(xyz)
        return
      }
      const stored = /** @type {Ribbon | null} */ (geometryStore.take(list, chain, wanted))
      if (stored) {
        build.cancel()
        show(stored)
        if (xyz || stored.moved) place(xyz)
        return
      }
      const shapes = [{ ...shape, quality }]
      if (showOutlines) shapes.push({ ...outlineShape, quality })
      let epoch = 0
      let moved = false
      build.want({
        pack: () => {
          epoch = xyzEpoch
          moved = xyz !== null
          return perfTime(`${kind}: pack`, () => packRibbons(kind, list, chain, shapes, xyz))
        },
        show: (result) => {
          const [surface, outline = []] = unpackRibbons(result)
          show({ atoms: list, residues: chain, key: wanted, moved, surface, outline })
          if (xyzEpoch !== epoch || moved !== (xyz !== null)) place(xyz)
        }
      })
    })
  })

  const highlightColor = new Color(0xffdd00)

  $effect(() => {
    void colorRevision
    const color = getColor
    const marked = highlightIndices
    if (!ribbon) return
    recolorRibbonSkins(ribbon.surface, ribbon.atoms, (atom) =>
      marked.size > 0 && marked.has(/** @type {number} */ (atom.index)) ? highlightColor : color(atom)
    )
    invalidate()
  })

  $effect(() => {
    void xyzEpoch
    const packed = xyz
    if (trajPlayClock.playing) return
    untrack(() => {
      if (packed || ribbon?.moved) place(packed)
    })
  })

  /** @type {Atom[] | null} */
  let indexedAtoms = null
  /** @type {Int32Array | null} */
  let indices = null

  useTask(() => {
    if (!trajPlayClock.playing || !ribbon) return
    if (indexedAtoms !== ribbon.atoms) {
      indexedAtoms = ribbon.atoms
      indices = collectAtomIndices(ribbon.atoms)
    }
    place(blendPlayXyz(trajSmooth, indices, trajSmoothRestoreH !== false))
  })

  $effect(() => {
    standardMaterial.metalness = metalness
    standardMaterial.roughness = roughness
    standardMaterial.emissiveIntensity = emissiveIntensity
    invalidate()
  })

  $effect(() => {
    outlineMaterial.color.set(outlineColor)
    invalidate()
  })

  $effect(() => {
    for (const material of [standardMaterial, goodsellMaterial, outlineMaterial]) {
      const transparent = opacity < 1
      if (material.transparent !== transparent) material.needsUpdate = true
      material.opacity = opacity
      material.transparent = transparent
      material.depthWrite = !transparent
    }
    invalidate()
  })

  onDestroy(() => {
    build.cancel()
    store()
    standardMaterial.dispose()
    goodsellMaterial.dispose()
    outlineMaterial.dispose()
  })
</script>

{#each meshes as mesh (mesh.uuid)}
  <T is={mesh} dispose={false} />
{/each}
