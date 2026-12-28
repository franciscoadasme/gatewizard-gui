<script>
  import RibbonMesh from './RibbonMesh.svelte'

  /**
   * Helices, sheets, and coils. Other props go to `RibbonMesh`.
   * @type {Omit<import('svelte').ComponentProps<typeof RibbonMesh>, 'kind' | 'shape' | 'outlineShape'>
   *   & { helixWidth?: number, sheetWidth?: number, coilWidth?: number }}
   */
  let { helixWidth = 1.0, sheetWidth = 0.875, coilWidth = 0.125, ...rest } = $props()

  /** Outlines are the same ribbon, slightly wider. */
  const grow = $derived((rest.outlineWidth ?? 0.12) * 0.9)
</script>

<RibbonMesh
  {...rest}
  kind="cartoon"
  shape={{ helixWidth, sheetWidth, coilWidth }}
  outlineShape={{
    helixWidth: helixWidth + grow,
    sheetWidth: sheetWidth + grow * (sheetWidth / helixWidth),
    coilWidth: coilWidth + grow * (coilWidth / helixWidth)
  }}
/>
