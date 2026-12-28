<script>
  import { onDestroy, untrack } from 'svelte'
  import { T, useThrelte } from '@threlte/core'
  import {
    BufferAttribute,
    BufferGeometry,
    Color,
    DoubleSide,
    FrontSide,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    MeshToonMaterial
  } from 'three'
  import { defaultColorScheme } from '../../../lib/colorSchemes.js'
  import { getToonGradientMap } from '../../../lib/viewer/goodsellMaterial.js'
  import { applyGlowMaterial, clearGlowMaterial } from '../../../lib/viewer/glowMaterial.js'
  import {
    paintSurface,
    SURFACE_SMOOTH_MAX,
    surfaceSeeds
  } from '../../../lib/viewer/organicSurface.js'
  import { packSurface } from '../../../lib/viewer/geometryJobs.js'
  import { createLatestBuild, geometryQueue } from '../../../lib/viewer/geometryQueue.js'
  import { geometryBytes, geometryStore } from '../../../lib/viewer/geometryStore.js'
  import { atomWithPackedXyz, readAtomXyz } from '../../../lib/viewer/trajectoryFrames.js'
  import { beginViewerBusy, endViewerBusy } from '../../../lib/viewer/viewerBusy.svelte.js'

  /** @typedef {{ x: number, y: number, z: number, element: string, name: string, index?: number }} Atom */
  /** @typedef {(atom: Atom) => import('three').Color} ColorScheme */

  /**
   * @type {{
   *   atoms: Atom[],
   *   residues?: any[],
   *   getColor?: ColorScheme,
   *   colorRevision?: string | number,
   *   quality?: number,
   *   surfaceInflate?: number,
   *   surfaceSource?: 'atoms' | 'backbone',
   *   surfaceSubdivision?: number,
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
   *   deferRemesh?: boolean
   * }}
   */
  let {
    atoms = [],
    xyz = null,
    xyzEpoch = 0,
    deferRemesh = false,
    residues = [],
    getColor = defaultColorScheme,
    colorRevision = '',
    quality = 3,
    surfaceInflate = 0.25,
    surfaceSource = 'atoms',
    surfaceSubdivision = 0,
    metalness = 0.08,
    roughness = 0.52,
    emissiveIntensity = 0.0,
    renderOrder = 0,
    depthTest = true,
    opacity = 1.0,
    goodsell = false,
    outlinesEnabled = true,
    outlineColor = '#000000',
    outlineWidth = 0.12,
    highlightIndices = new Set(),
    glowBulb = false
  } = $props()

  const { invalidate } = useThrelte()

  /**
   * @typedef {{
   *   atoms: Atom[], residues: any[], key: string, moving: boolean,
   *   geometry: BufferGeometry, owners: Int32Array, seeds: Atom[],
   *   built: { seeds: Float32Array, vertices: Float32Array } | null
   * }} Surface
   * `built`: where the seed atoms and the vertices were, for a moving surface.
   */
  let surface = $state.raw(/** @type {Surface | null} */ (null))

  const mesh = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ vertexColors: true }))
  const outlineMesh = new Mesh(
    mesh.geometry,
    new MeshBasicMaterial({ side: FrontSide, depthWrite: false })
  )

  /** Debounced tessellation params so Inflate / Quality / Smooth stay fluid while dragging. */
  let appliedQuality = $state(untrack(() => quality))
  let appliedInflate = $state(untrack(() => surfaceInflate))
  let appliedSource = $state(
    /** @type {'atoms' | 'backbone'} */ (
      untrack(() => (surfaceSource === 'backbone' ? 'backbone' : 'atoms'))
    )
  )
  let appliedSubdivision = $state(untrack(() => clampSmooth(surfaceSubdivision)))

  /** @param {unknown} value */
  function clampSmooth(value) {
    return Math.max(0, Math.min(SURFACE_SMOOTH_MAX, Number(value) || 0))
  }

  $effect(() => {
    const q = quality
    const inf = surfaceInflate
    const src = surfaceSource === 'backbone' ? 'backbone' : 'atoms'
    const sub = clampSmooth(surfaceSubdivision)
    if (
      q === appliedQuality &&
      inf === appliedInflate &&
      src === appliedSource &&
      sub === appliedSubdivision
    )
      return
    // Wait for the slider to rest: a surface takes too long to follow it.
    const id = setTimeout(() => {
      appliedQuality = q
      appliedInflate = inf
      appliedSource = src
      appliedSubdivision = sub
    }, 380)
    return () => clearTimeout(id)
  })

  /** Only on solid Goodsell surfaces. */
  const showOutlines = $derived(goodsell && outlinesEnabled && outlineWidth > 0 && opacity >= 0.999)

  const _tmp = new Color()

  /**
   * @param {Atom} atom
   * @returns {{ r: number, g: number, b: number }}
   */
  function colorRgb(atom) {
    const c = getColor(atom)
    if (highlightIndices.size > 0 && typeof atom.index === 'number' && highlightIndices.has(atom.index)) {
      _tmp.setHex(0xffdd00)
      return { r: _tmp.r, g: _tmp.g, b: _tmp.b }
    }
    return { r: c.r, g: c.g, b: c.b }
  }

  const build = createLatestBuild(geometryQueue, (work) => {
    beginViewerBusy('Building surface…')
    return work.finally(() => endViewerBusy('Building surface…'))
  })

  /** Settings and size of the newest build. */
  let building = ''

  /** Hand the surface back, so showing it again needs no build. */
  function store() {
    if (!surface) return
    const { geometry } = surface
    if (surface.moving) {
      // One trajectory frame. The next one looks different.
      geometry.dispose()
      return
    }
    geometryStore.put(surface.atoms, surface.residues, surface.key, surface, {
      bytes: geometryBytes(geometry),
      dispose: () => geometry.dispose()
    })
  }

  /** @param {Surface | null} next */
  function show(next) {
    store()
    surface = next
    if (next) {
      mesh.geometry = next.geometry
      outlineMesh.geometry = next.geometry
    }
    invalidate()
  }

  /**
   * Current positions of the atoms the surface was built from.
   * @param {Atom[]} seeds
   * @param {Float32Array} packed
   */
  function seedPositions(seeds, packed) {
    const out = new Float32Array(seeds.length * 3)
    for (let i = 0; i < seeds.length; i++) {
      const { x, y, z } = readAtomXyz(seeds[i], packed)
      out[i * 3] = x
      out[i * 3 + 1] = y
      out[i * 3 + 2] = z
    }
    return out
  }

  /**
   * Carry each vertex along with its atoms until the next build is ready, so a
   * surface does not trail behind the molecule it wraps.
   */
  function follow() {
    if (!surface?.built || !xyz) return
    const { owners, geometry, built } = surface
    const now = seedPositions(surface.seeds, xyz)
    const position = geometry.getAttribute('position')
    const vertices = /** @type {Float32Array} */ (position.array)
    for (let v = 0; v < owners.length / 2; v++) {
      const a = owners[v * 2] >= 0 ? owners[v * 2] : owners[v * 2 + 1]
      const b = owners[v * 2 + 1] >= 0 ? owners[v * 2 + 1] : a
      if (a < 0) continue
      for (let k = 0; k < 3; k++) {
        const moved = now[a * 3 + k] - built.seeds[a * 3 + k] + now[b * 3 + k] - built.seeds[b * 3 + k]
        vertices[v * 3 + k] = built.vertices[v * 3 + k] + moved * 0.5
      }
    }
    position.needsUpdate = true
    invalidate()
  }

  /**
   * Shape only. Color, opacity, glow, and the rest are applied further down and
   * never rebuild it.
   */
  $effect(() => {
    void xyzEpoch
    if (deferRemesh && untrack(() => surface)) return
    const list = atoms
    const chain = residues
    const packed = xyz
    const options = {
      quality: appliedQuality,
      surfaceInflate: appliedInflate,
      surfaceSource: appliedSource,
      surfaceSubdivision: appliedSubdivision
    }
    const key = `surface ${JSON.stringify(options)}`
    const moving = packed !== null

    untrack(() => {
      if (!list?.length) {
        build.cancel()
        show(null)
        return
      }
      if (!moving) {
        const current =
          surface?.atoms === list &&
          surface.residues === chain &&
          surface.key === key &&
          !surface.moving
        const stored = current
          ? null
          : /** @type {Surface | null} */ (geometryStore.take(list, chain, key))
        if (current || stored) {
          build.cancel()
          if (stored) show(stored)
          return
        }
      }
      /** @type {Atom[]} */
      let seeds = []
      /** @type {Float32Array | null} */
      let seedsAt = null
      follow()
      // A build for other settings or other atoms is no longer useful. One for
      // an earlier position still is: it keeps the surface moving.
      const target = `${key} ${list.length}`
      const replace = target !== building
      building = target
      build.want(
        {
          pack: () => {
            const placed = packed ? list.map((atom) => atomWithPackedXyz(atom, packed)) : list
            seeds = /** @type {Atom[]} */ (surfaceSeeds({ ...options, atoms: placed, residues: chain }))
            seedsAt = packed ? seedPositions(seeds, packed) : null
            return packSurface(seeds, options)
          },
          show: (built) => {
            if (!built.indices.length) {
              show(null)
              return
            }
            const geometry = new BufferGeometry()
            geometry.setAttribute('position', new BufferAttribute(built.positions, 3))
            geometry.setAttribute('normal', new BufferAttribute(built.normals, 3))
            geometry.setAttribute(
              'color',
              new BufferAttribute(new Float32Array(built.positions.length), 3)
            )
            geometry.setIndex(new BufferAttribute(built.indices, 1))
            show({
              atoms: list,
              residues: chain,
              key,
              moving,
              geometry,
              owners: built.owners,
              seeds,
              built: seedsAt && { seeds: seedsAt, vertices: built.positions.slice() }
            })
            follow()
          }
        },
        { replace }
      )
    })
  })

  $effect(() => {
    void getColor
    void colorRevision
    void highlightIndices
    if (!surface) return
    const color = surface.geometry.getAttribute('color')
    paintSurface(/** @type {Float32Array} */ (color.array), surface.owners, surface.seeds, colorRgb)
    color.needsUpdate = true
    invalidate()
  })

  onDestroy(() => {
    build.cancel()
    store()
    mesh.material.dispose()
    outlineMesh.material.dispose()
  })

  /**
   * Material / opacity / glow / Goodsell — cheap updates on the existing mesh.
   * Transparent surfaces use FrontSide (half the fill rate) so glowing neighbors
   * stay interactive; custom glow shader is skipped while translucent (still
   * uses emissive tint) to avoid shader+blend thrash on large meshes.
   */
  $effect(() => {
    const op = Math.max(0, Math.min(1, typeof opacity === 'number' ? opacity : 1))
    const useGoodsell = goodsell
    const translucent = op < 0.999
    // Keep DoubleSide when translucent so a thin shell does not vanish from grazing angles.
    const side = DoubleSide

    /** @type {import('three').Material} */
    let mat = /** @type {import('three').Material} */ (mesh.material)

    const needsToon = useGoodsell && !(mat instanceof MeshToonMaterial)
    const needsStd = !useGoodsell && !(mat instanceof MeshStandardMaterial)
    if (needsToon || needsStd) {
      const old = mat
      if (useGoodsell) {
        mat = new MeshToonMaterial({
          gradientMap: getToonGradientMap(),
          vertexColors: true
        })
      } else {
        mat = new MeshStandardMaterial({ vertexColors: true })
      }
      mesh.material = mat
      old.dispose()
    }

    mat.side = side
    mat.transparent = translucent
    mat.opacity = op
    mat.depthTest = depthTest
    if ('depthWrite' in mat) mat.depthWrite = !translucent
    mesh.renderOrder = translucent ? renderOrder + 2 : renderOrder

    if (mat instanceof MeshStandardMaterial) {
      mat.metalness = metalness
      mat.roughness = roughness
      if (glowBulb && emissiveIntensity > 0.001) {
        // Opaque: full vertex-tinted glow shader (same as vdW / licorice).
        // Translucent: keep emissive without onBeforeCompile — large transparent
        // double-pass + custom shader was freezing the GUI with glowing neighbors.
        if (!translucent) {
          applyGlowMaterial(mat, emissiveIntensity, { useSurfaceColor: true })
        } else {
          clearGlowMaterial(mat)
          mat.emissive.setHex(0xffffff)
          mat.emissiveIntensity = Math.min(emissiveIntensity, 1.2)
          mat.toneMapped = true
          mat.needsUpdate = true
        }
      } else {
        clearGlowMaterial(mat)
        mat.emissiveIntensity = emissiveIntensity
      }
    }

    mat.needsUpdate = true

    outlineMesh.material.color.set(outlineColor)
    outlineMesh.renderOrder = renderOrder - 1
    outlineMesh.scale.setScalar(1 + Math.min(0.08, outlineWidth * 0.35))

    invalidate()
  })
</script>

{#if surface && showOutlines}
  <T is={outlineMesh} dispose={false} />
{/if}
{#if surface}
  <T is={mesh} dispose={false} />
{/if}
