<script>
  /**
   * Holds one representation of a view. Animations mount the next one hidden,
   * so its geometry and shaders are ready when it fades in.
   *
   * Like `ViewClipApply`, uses a stable group instead of binding it to state.
   */
  import { T, useTask, useThrelte } from '@threlte/core'
  import { Group } from 'three'
  import { warmShaders } from '../../lib/viewer/warmShaders.js'

  /**
   * @type {{
   *   visible?: boolean,
   *   fadesSoon?: boolean,
   *   children?: import('svelte').Snippet
   * }}
   */
  let { visible = true, fadesSoon = false, children } = $props()

  const { camera, invalidate, renderer, scene } = useThrelte()

  const root = new Group()
  root.frustumCulled = false

  $effect(() => {
    root.visible = visible
    invalidate()
  })

  /** Materials whose shaders were already requested. */
  let warmed = ''

  useTask(
    () => {
      if (!fadesSoon || !camera.current) return
      let key = ''
      root.traverse((object) => {
        const { material } = /** @type {import('three').Mesh} */ (object)
        for (const m of [material ?? []].flat()) key += m.uuid
      })
      if (key === warmed) return
      warmed = key
      if (key) warmShaders(root, renderer, camera.current, scene)
    },
    { autoInvalidate: false }
  )
</script>

<T is={root} dispose={false}>
  {@render children?.()}
</T>
