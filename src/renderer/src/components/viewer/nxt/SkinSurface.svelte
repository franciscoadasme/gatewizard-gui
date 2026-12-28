<script>
  /**
   * Molecular skin from Geogram. Built in a worker; the previous skin stays
   * visible until the next one is ready. Colors only repaint the atoms.
   */
  import { onDestroy, untrack } from 'svelte'
  import { T, useTask, useThrelte } from '@threlte/core'
  import {
    Color,
    EqualDepth,
    FrontSide,
    LessEqualDepth,
    Mesh,
    MeshBasicMaterial,
    MeshDepthMaterial,
    MeshStandardMaterial,
    MeshToonMaterial
  } from 'three'
  import { defaultColorScheme } from '../../../lib/colorSchemes.js'
  import { getToonGradientMap } from '../../../lib/viewer/goodsellMaterial.js'
  import { applyGlowMaterial } from '../../../lib/viewer/glowMaterial.js'
  import { setSkinPrepass } from '../../../lib/viewer/finishMaterial.js'
  import { createLatestBuild } from '../../../lib/viewer/geometryQueue.js'
  import { skinQueue } from '../../../lib/viewer/skinQueue.js'
  import { geometryStore } from '../../../lib/viewer/geometryStore.js'
  import { collectAtomIndices } from '../../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../../lib/viewer/trajPlayClock.js'
  import {
    beginViewerBusy,
    endViewerBusy,
    trackViewerWork
  } from '../../../lib/viewer/viewerBusy.svelte.js'
  import {
    normalizeSkinShrink,
    normalizeSkinSource,
    packSkin,
    skinSeeds,
    skinSpheres
  } from '../../../lib/viewer/skinGeometry.js'
  import {
    bindSkinResources,
    createSkinResources,
    createSkinUniforms,
    patchSkinMaterial,
    updateSkinCamera
  } from '../../../lib/viewer/skinMaterial.js'

  const BUSY = 'Building skin…'
  const NO_RESIDUES = /** @type {any[]} */ ([])

  /**
   * @type {{
   *   atoms: any[],
   *   residues?: any[] | null,
   *   getColor?: (atom: any) => import('three').Color,
   *   colorRevision?: string | number,
   *   skinShrink?: number,
   *   skinSource?: 'atoms' | 'backbone',
   *   metalness?: number,
   *   roughness?: number,
   *   emissiveIntensity?: number,
   *   renderOrder?: number,
   *   depthTest?: boolean,
   *   opacity?: number,
   *   goodsell?: boolean,
   *   outlinesEnabled?: boolean,
   *   outlineColor?: string,
   *   outlineWidth?: number,
   *   glowBulb?: boolean,
   *   highlightIndices?: Set<number>,
   *   xyz?: Float32Array | null,
   *   xyzEpoch?: number | string,
   *   trajSmooth?: number,
   *   trajSmoothRestoreH?: boolean,
   *   live?: boolean,
   *   expand?: number
   * }}
   */
  let {
    atoms = [],
    residues = [],
    getColor = defaultColorScheme,
    colorRevision = '',
    skinShrink = 0.5,
    skinSource = 'atoms',
    metalness = 0.08,
    roughness = 0.52,
    emissiveIntensity = 0,
    renderOrder = 0,
    depthTest = true,
    opacity = 1,
    goodsell = false,
    outlinesEnabled = true,
    outlineColor = '#000000',
    outlineWidth = 0.12,
    glowBulb = false,
    highlightIndices = new Set(),
    xyz = null,
    xyzEpoch = 0,
    trajSmooth = 0,
    trajSmoothRestoreH = true,
    live = false,
    expand = 0
  } = $props()

  const { invalidate } = useThrelte()

  /**
   * @typedef {{
   *   atoms: any[], residues: any[], key: string, moving: boolean,
   *   seeds: import('../../../lib/viewer/skinGeometry.js').SkinSeeds,
   *   spheres: Float64Array,
   *   resources: import('../../../lib/viewer/skinMaterial.js').SkinResources
   * }} Skin
   */
  let skin = $state.raw(/** @type {Skin | null} */ (null))

  const mainUniforms = createSkinUniforms(false)
  const depthUniforms = createSkinUniforms(false)
  const outlineUniforms = createSkinUniforms(true)

  const mesh = new Mesh(undefined, new MeshStandardMaterial())
  const outlineMesh = new Mesh(undefined, new MeshBasicMaterial())
  mesh.frustumCulled = false
  outlineMesh.frustumCulled = false
  mesh.raycast = () => {}
  outlineMesh.raycast = () => {}

  const depthMaterial = new MeshDepthMaterial()
  patchSkinMaterial(depthMaterial, depthUniforms, { colored: false })
  mesh.customDepthMaterial = depthMaterial

  // Patches overlap. A translucent skin first records the nearest depth and
  // then blends only that layer, so objects inside it remain visible.
  const prepassMaterial = new MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    transparent: true,
    side: FrontSide
  })
  patchSkinMaterial(prepassMaterial, mainUniforms, { colored: false })
  const prepassMesh = new Mesh(mesh.geometry, prepassMaterial)
  prepassMesh.frustumCulled = false
  prepassMesh.raycast = () => {}
  prepassMesh.visible = false
  // The main mesh already casts the shadow.
  Object.defineProperty(prepassMesh, 'castShadow', {
    get: () => false,
    set: () => {},
    configurable: true
  })
  mesh.add(prepassMesh)

  const outlineMaterial = /** @type {MeshBasicMaterial} */ (outlineMesh.material)
  outlineMaterial.side = FrontSide
  outlineMaterial.depthWrite = false
  patchSkinMaterial(outlineMaterial, outlineUniforms, { colored: false })

  /** @param {Mesh} object @param {import('../../../lib/viewer/skinMaterial.js').SkinUniforms} uniforms */
  function trackCamera(object, uniforms) {
    object.onBeforeRender = (_renderer, _scene, camera) => {
      updateSkinCamera(uniforms, object, camera)
    }
  }
  trackCamera(mesh, mainUniforms)
  trackCamera(outlineMesh, outlineUniforms)
  prepassMesh.onBeforeRender = (_renderer, _scene, camera) => {
    updateSkinCamera(mainUniforms, prepassMesh, camera)
    const mat = /** @type {import('three').Material} */ (mesh.material)
    if (prepassMaterial.clippingPlanes !== mat.clippingPlanes) {
      const before = prepassMaterial.clippingPlanes?.length ?? 0
      const after = mat.clippingPlanes?.length ?? 0
      prepassMaterial.clippingPlanes = mat.clippingPlanes
      if (before !== after) prepassMaterial.needsUpdate = true
    }
    prepassMaterial.clipIntersection = mat.clipIntersection
    prepassMesh.geometry = mesh.geometry
  }
  mesh.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => {
    updateSkinCamera(depthUniforms, mesh, shadowCamera)
  }

  const showOutlines = $derived(
    goodsell && outlinesEnabled && outlineWidth > 0 && opacity >= 0.999 && expand === 0
  )

  const build = createLatestBuild(skinQueue, (work) => {
    // Live updates keep the previous skin on screen without covering the viewer.
    if (live && skin) return trackViewerWork(work)
    beginViewerBusy(BUSY)
    return work.finally(() => endViewerBusy(BUSY))
  })

  /** The newest request, shown or still being built. */
  /** @type {{ atoms: any[], residues: any[], key: string, seeds: import('../../../lib/viewer/skinGeometry.js').SkinSeeds, spheres: Float64Array | null } | null} */
  let requested = null
  let building = ''

  function store() {
    if (!skin) return
    const old = skin
    if (old.moving) {
      old.resources.dispose()
      return
    }
    geometryStore.put(old.atoms, old.residues, old.key, old, {
      bytes: old.resources.bytes,
      dispose: () => old.resources.dispose()
    })
  }

  /** @param {Skin | null} next */
  function show(next) {
    store()
    skin = next
    if (next) {
      mesh.geometry = next.resources.geometry
      outlineMesh.geometry = next.resources.geometry
      prepassMesh.geometry = next.resources.geometry
      bindSkinResources(mainUniforms, next.resources)
      bindSkinResources(depthUniforms, next.resources)
      bindSkinResources(outlineUniforms, next.resources)
    }
    invalidate()
  }

  /** @returns {Float32Array | null} */
  function currentXyz() {
    if (trajPlayClock.playing && live) {
      const played = blendPlayXyz(
        trajSmooth,
        collectAtomIndices(atoms),
        trajSmoothRestoreH !== false
      )
      if (played) return played
    }
    return xyz
  }

  /** @param {Float64Array} a @param {Float64Array} b */
  function sameSpheres(a, b) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  /** @type {Float64Array} */
  let scratch = new Float64Array()

  /**
   * @param {{ compare?: boolean }} [options]
   */
  function request({ compare = false } = {}) {
    const list = atoms
    const chain = residues || NO_RESIDUES
    const shrink = appliedShrink
    const source = appliedSource
    const key = `skin ${shrink} ${source}`

    if (!list?.length) {
      build.cancel()
      requested = null
      building = ''
      show(null)
      return
    }
    const seeds = skinSeeds(list, chain, source)
    if (!seeds.atoms.length) {
      build.cancel()
      requested = null
      building = ''
      show(null)
      return
    }

    const packed = currentXyz()
    const moving = packed !== null

    if (
      compare &&
      requested &&
      requested.atoms === list &&
      requested.key === key &&
      requested.seeds === seeds &&
      requested.spheres
    ) {
      if (scratch.length !== seeds.atoms.length * 4)
        scratch = new Float64Array(seeds.atoms.length * 4)
      skinSpheres(seeds, packed, scratch)
      if (sameSpheres(scratch, requested.spheres)) return
    }

    if (!moving) {
      const current =
        skin &&
        skin.atoms === list &&
        skin.residues === chain &&
        skin.key === key &&
        !skin.moving &&
        skin.seeds === seeds
      if (current && skin) {
        if (scratch.length !== seeds.atoms.length * 4)
          scratch = new Float64Array(seeds.atoms.length * 4)
        skinSpheres(seeds, null, scratch)
        if (sameSpheres(scratch, skin.spheres)) {
          build.cancel()
          requested = { atoms: list, residues: chain, key, seeds, spheres: skin.spheres }
          building = ''
          return
        }
      } else {
        const stored = /** @type {Skin | null} */ (geometryStore.take(list, chain, key))
        if (stored) {
          if (scratch.length !== seeds.atoms.length * 4) {
            scratch = new Float64Array(seeds.atoms.length * 4)
          }
          skinSpheres(seeds, null, scratch)
          if (stored.seeds === seeds && sameSpheres(scratch, stored.spheres)) {
            build.cancel()
            requested = { atoms: list, residues: chain, key, seeds, spheres: stored.spheres }
            building = ''
            show(stored)
            return
          }
          stored.resources.dispose()
        }
      }
    }

    const target = `${list.length} ${source}`
    const replace = building !== '' && target !== building && requested?.atoms !== list
    building = target
    const entry = {
      atoms: list,
      residues: chain,
      key,
      seeds,
      spheres: /** @type {Float64Array | null} */ (null)
    }
    requested = entry
    build.want(
      {
        pack: () => {
          // Pack when the build starts, so it uses the newest frame.
          const now = currentXyz()
          const job = packSkin(seeds, now, shrink)
          entry.spheres = job.spheres.slice()
          return job
        },
        show: (built) => {
          if (!built.cells.length) {
            show(null)
            return
          }
          show({
            atoms: list,
            residues: chain,
            key,
            moving,
            seeds,
            spheres: /** @type {Float64Array} */ (entry.spheres),
            resources: createSkinResources(built, /** @type {Float64Array} */ (entry.spheres))
          })
        }
      },
      { replace }
    )
  }

  /** Shrink factor and source, delayed while the user drags the slider. */
  let appliedShrink = $state(untrack(() => normalizeSkinShrink(skinShrink)))
  let appliedSource = $state(untrack(() => normalizeSkinSource(skinSource)))
  let debounceBusy = false

  /** @param {boolean} on */
  function setDebounceBusy(on) {
    if (on === debounceBusy) return
    debounceBusy = on
    if (on) beginViewerBusy(BUSY)
    else endViewerBusy(BUSY)
  }

  $effect(() => {
    const shrink = normalizeSkinShrink(skinShrink)
    const source = normalizeSkinSource(skinSource)
    const immediate = live
    untrack(() => {
      if (immediate || !skin || source !== appliedSource) {
        appliedShrink = shrink
        appliedSource = source
        setDebounceBusy(false)
        return
      }
      if (shrink !== appliedShrink) setDebounceBusy(true)
      else setDebounceBusy(false)
    })
    if (immediate) return
    const id = setTimeout(() => {
      appliedShrink = shrink
      appliedSource = source
      // The build effect below starts the work; keep the viewer busy until then.
      if (debounceBusy) {
        releaseAfterUpdate = true
      }
    }, 200)
    return () => clearTimeout(id)
  })

  let releaseAfterUpdate = false

  $effect(() => {
    void atoms
    void residues
    void xyz
    void xyzEpoch
    void appliedShrink
    void appliedSource
    void live
    untrack(() => {
      request({ compare: true })
      if (
        releaseAfterUpdate ||
        (debounceBusy && appliedShrink === normalizeSkinShrink(skinShrink))
      ) {
        releaseAfterUpdate = false
        setDebounceBusy(false)
      }
    })
  })

  let lastPlayhead = -1
  let lastGeneration = -1

  useTask(() => {
    if (!live || !trajPlayClock.playing) {
      lastPlayhead = -1
      return
    }
    if (trajPlayClock.playhead === lastPlayhead && trajPlayClock.generation === lastGeneration) {
      return
    }
    lastPlayhead = trajPlayClock.playhead
    lastGeneration = trajPlayClock.generation
    untrack(() => request({ compare: true }))
  })

  const highlight = new Color(0xffdd00)

  $effect(() => {
    void colorRevision
    const color = getColor
    const marked = highlightIndices
    const current = skin
    if (!current) return
    const data = /** @type {Float32Array} */ (current.resources.colors.image.data)
    const seeds = current.seeds.atoms
    for (let i = 0; i < seeds.length; i++) {
      const atom = seeds[i]
      const c =
        marked.size > 0 && typeof atom.index === 'number' && marked.has(atom.index)
          ? highlight
          : color(atom)
      data[i * 4] = c.r
      data[i * 4 + 1] = c.g
      data[i * 4 + 2] = c.b
      data[i * 4 + 3] = 1
    }
    current.resources.colors.needsUpdate = true
    invalidate()
  })

  let materialKind = ''

  $effect(() => {
    const bulb = !goodsell && glowBulb && emissiveIntensity > 0.001
    const kind = goodsell ? 'goodsell' : bulb ? `glow ${emissiveIntensity.toFixed(3)}` : 'standard'
    if (kind !== materialKind) {
      const old = /** @type {import('three').Material} */ (mesh.material)
      /** @type {import('three').Material} */
      let next
      if (goodsell) {
        next = new MeshToonMaterial({ gradientMap: getToonGradientMap() })
      } else {
        const standard = new MeshStandardMaterial()
        if (bulb) applyGlowMaterial(standard, emissiveIntensity, { useSurfaceColor: true })
        next = standard
      }
      next.side = FrontSide
      next.shadowSide = FrontSide
      next.clippingPlanes = old.clippingPlanes
      next.clipIntersection = old.clipIntersection
      patchSkinMaterial(next, mainUniforms)
      mesh.material = next
      old.dispose()
      materialKind = kind
    }

    const mat = /** @type {import('three').Material} */ (mesh.material)
    const op = Math.max(0, Math.min(1, typeof opacity === 'number' ? opacity : 1))
    const translucent = op < 0.999
    if (mat.transparent !== translucent) {
      mat.transparent = translucent
      mat.needsUpdate = true
    }
    mat.opacity = op
    mat.depthTest = depthTest
    mat.depthWrite = !translucent
    mesh.renderOrder = translucent ? renderOrder + 2 : renderOrder
    const singleLayer = translucent && depthTest
    setSkinPrepass(mat, { mesh, prepass: prepassMesh, order: renderOrder })
    mat.depthFunc = singleLayer ? EqualDepth : LessEqualDepth
    prepassMesh.visible = singleLayer
    prepassMesh.renderOrder = mesh.renderOrder - 0.25
    mainUniforms.skinExpand.value = expand
    depthUniforms.skinExpand.value = expand

    if (mat instanceof MeshStandardMaterial) {
      mat.metalness = metalness
      mat.roughness = roughness
      if (!bulb) {
        mat.emissiveIntensity = emissiveIntensity
      }
    }

    outlineMaterial.color.set(outlineColor)
    outlineMaterial.opacity = op
    outlineUniforms.skinExpand.value = Math.max(0.05, outlineWidth * 1.5)
    outlineMesh.renderOrder = renderOrder - 1
    invalidate()
  })

  onDestroy(() => {
    build.cancel()
    setDebounceBusy(false)
    store()
    skin = null
    const material = /** @type {import('three').Material} */ (mesh.material)
    material.dispose()
    outlineMaterial.dispose()
    depthMaterial.dispose()
    prepassMaterial.dispose()
  })
</script>

{#if skin && showOutlines}
  <T is={outlineMesh} dispose={false} />
{/if}
{#if skin}
  <T is={mesh} dispose={false} />
{/if}
