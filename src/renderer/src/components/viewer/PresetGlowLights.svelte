<script>
  /** Shared colored lights for style presets: at most eight for the whole scene. */
  import { onDestroy, untrack } from 'svelte'
  import { T, useTask, useThrelte } from '@threlte/core'
  // eslint-disable-next-line no-unused-vars -- Group is used in JSDoc types
  import { Group, PointLight } from 'three'
  import { distributePresetLights, MAX_PRESET_LIGHTS } from '../../lib/viewer/stylePresets.js'
  import { readAtomXyz } from '../../lib/viewer/trajectoryFrames.js'
  import { blendPlayXyz, trajPlayClock } from '../../lib/viewer/trajPlayClock.js'

  /**
   * @type {{
   *   views: any[],
   *   draw: (view: any) => { atoms: any[], xyz: Float32Array | null },
   *   epoch?: number | string,
   *   playing?: boolean,
   *   trajectoryStructureId?: string | null
   * }}
   */
  let { views = [], draw, epoch = 0, playing = false, trajectoryStructureId = null } = $props()

  const { invalidate } = useThrelte()
  let groupRef = $state(/** @type {Group | null} */ (null))
  /** @type {PointLight[]} */
  let lights = []
  /** @type {Array<{ view: any, atom: any }>} */
  let picked = []
  let indices = new Int32Array()
  let lastKey = ''

  /** @param {number} count */
  function resize(count) {
    if (!groupRef) return
    const n = Math.min(MAX_PRESET_LIGHTS, count)
    while (lights.length > n) {
      const light = /** @type {PointLight} */ (lights.pop())
      groupRef.remove(light)
      light.dispose()
    }
    while (lights.length < n) {
      const light = new PointLight(0xffffff, 0, 32, 1.6)
      groupRef.add(light)
      lights.push(light)
    }
  }

  function place() {
    const played = trajPlayClock.playing && indices.length ? blendPlayXyz(0, indices, true) : null
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i]
      const item = picked[i]
      if (!item) {
        light.intensity = 0
        continue
      }
      const { view, atom } = item
      const xyz = played && view.structureId === trajectoryStructureId ? played : draw(view).xyz
      const at = readAtomXyz(atom, xyz)
      light.position.set(at.x, at.y, at.z)
      const m = view.material ?? {}
      const opacity = view.visible === false ? 0 : Math.min(1, view.opacity ?? 1)
      light.intensity = (m.glowLightIntensity ?? 160) * Math.max(0, opacity)
      light.distance = m.glowLightDistance ?? 32
      light.decay = m.glowLightDecay ?? 1.6
      const color = view.colorScheme?.resolver?.(atom)
      if (color) light.color.copy(color)
    }
    invalidate()
  }

  $effect(() => {
    const group = groupRef
    const list = views
    void epoch
    if (!group) return
    // Recompute distribution only when the set of views or their atoms changes.
    const key = list.map((v) => `${v.id}:${v.atoms?.length ?? 0}`).join('|')
    const changedAtoms = picked.some((p) => {
      const v = list.find((x) => x.id === p.view.id)
      return !v || v.atoms !== p.view.atoms
    })
    if (key !== lastKey || changedAtoms || !picked.length) {
      lastKey = key
      picked = untrack(() =>
        distributePresetLights(list).map((p) => ({ view: list[p.view], atom: p.atom }))
      )
      indices = Int32Array.from(picked, (p) =>
        typeof p.atom.index === 'number' ? p.atom.index : 0
      )
    } else {
      const byId = new Map(list.map((v) => [v.id, v]))
      picked = picked.map((p) => ({ view: byId.get(p.view.id) ?? p.view, atom: p.atom }))
    }
    // Keep the light count during playback to avoid recompiling shaders.
    if (untrack(() => playing) && lights.length > 0) {
      if (picked.length > lights.length) resize(picked.length)
    } else {
      resize(picked.length)
    }
    place()
  })

  let lastPlay = -1
  useTask(() => {
    if (!trajPlayClock.playing) {
      lastPlay = -1
      return
    }
    if (trajPlayClock.playhead === lastPlay) return
    lastPlay = trajPlayClock.playhead
    untrack(place)
  })

  onDestroy(() => {
    resize(0)
  })
</script>

<T.Group bind:ref={groupRef} />
