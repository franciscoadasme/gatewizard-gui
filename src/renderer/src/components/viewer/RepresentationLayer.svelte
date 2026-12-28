<script>
  /**
   * Holds one representation of a view. Animations mount the next one hidden,
   * so its geometry and shaders are ready when it fades in.
   *
   * Like `ViewClipApply`, uses a stable group instead of binding it to state.
   */
  import { onDestroy } from 'svelte'
  import { T, useTask, useThrelte } from '@threlte/core'
  import { Group } from 'three'
  import { warmShaders } from '../../lib/viewer/warmShaders.js'
  import { registerFinishLayer, syncFinishLayer } from '../../lib/viewer/finishMaterial.js'

  /**
   * @type {{
   *   visible?: boolean,
   *   fadesSoon?: boolean,
   *   material?: { preset?: string, effectStrength?: number } | null,
   *   children?: import('svelte').Snippet
   * }}
   */
  let { visible = true, fadesSoon = false, material = null, children } = $props()

  const { camera, invalidate, renderer, scene } = useThrelte()

  const root = new Group()
  root.frustumCulled = false

  const finish = { root, settings: () => material }
  onDestroy(registerFinishLayer(scene, finish))

  $effect(() => {
    void material?.preset
    void material?.effectStrength
    invalidate()
  })

  $effect(() => {
    root.visible = visible
    invalidate()
  })

  /** Materials whose shaders were already requested. */
  let warmed = ''

  useTask(
    () => {
      if (!fadesSoon || !camera.current) return
      let key = `${material?.preset ?? ''}:`
      let count = 0
      root.traverse((object) => {
        const { material: own } = /** @type {import('three').Mesh} */ (object)
        for (const m of [own ?? []].flat()) {
          key += m.uuid
          count++
        }
      })
      if (key === warmed) return
      warmed = key
      if (count) {
        syncFinishLayer(finish)
        warmShaders(root, renderer, camera.current, scene)
      }
    },
    { autoInvalidate: false }
  )
</script>

<T is={root} dispose={false}>
  {@render children?.()}
</T>
