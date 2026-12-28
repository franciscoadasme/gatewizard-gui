<script>
  import RibbonMesh from './RibbonMesh.svelte'

  /**
   * A round tube along the backbone. Other props go to `RibbonMesh`.
   * @type {Omit<import('svelte').ComponentProps<typeof RibbonMesh>, 'kind' | 'shape' | 'outlineShape'>
   *   & { tubeRadius?: number }}
   */
  let { tubeRadius = 0.9, ...rest } = $props()
</script>

<RibbonMesh
  {...rest}
  kind="tube"
  shape={{ tubeRadius }}
  outlineShape={{ tubeRadius: tubeRadius + (rest.outlineWidth ?? 0.12) }}
/>
