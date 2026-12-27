<script>
  import { computeSafeAreaInCanvas } from '../../lib/animation/safeArea.js'
  import { themeState } from '../../lib/theme.svelte.js'

  /**
   * @type {{
   *   canvasWidth: number
   *   canvasHeight: number
   *   frameWidth: number
   *   frameHeight: number
   *   visible?: boolean
   * }}
   */
  let { canvasWidth, canvasHeight, frameWidth, frameHeight, visible = true } = $props()

  const rect = $derived(
    computeSafeAreaInCanvas(canvasWidth, canvasHeight, frameWidth, frameHeight)
  )
  // Black wash mutes a light UI; a light wash is needed to mute the dark UI.
  const shade = $derived(
    themeState.current === 'dark' ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.38)'
  )
</script>

{#if visible && canvasWidth > 0 && canvasHeight > 0}
  <!-- Clip the wash to the 3D view so it cannot cover the timeline or side panels. -->
  <div class="pointer-events-none absolute inset-0 z-[15] overflow-hidden" aria-hidden="true">
    <div
      class="absolute border border-dashed border-yellow-400/90"
      style="left:{rect.x}px;top:{rect.y}px;width:{rect.width}px;height:{rect.height}px;box-shadow:0 0 0 9999px {shade}"
    ></div>
    <div
      class="absolute rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-yellow-200/90 dark:bg-white/25 dark:text-yellow-100"
      style="left:{rect.x + 6}px;top:{rect.y + 6}px"
    >
      {frameWidth}×{frameHeight}
    </div>
  </div>
{/if}
