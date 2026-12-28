<script>
  import { onDestroy, tick } from 'svelte'
  import { appSettings, updateAppSettings } from '../lib/appSettings.svelte.js'
  import { STYLE_PRESETS, sceneForPreset } from '../lib/viewer/stylePresets.js'
  import {
    PREVIEW_BACKGROUNDS,
    removePreviewBackground,
    styleThumbnail,
    transparentStyleThumbnail
  } from '../lib/viewer/styleThumbnails.js'
  import { themeState } from '../lib/theme.svelte.js'
  import { themeBackgroundHex } from '../lib/viewerSettings.svelte.js'

  /**
   * @type {{
   *   disabled?: boolean,
   *   structureCount?: number,
   *   canUndo?: boolean,
   *   onApply: (preset: import('../lib/viewer/stylePresets.js').StylePreset, all: boolean, background?: import('../lib/viewer/styleThumbnails.js').PreviewBackground) => Promise<string | void>,
   *   onCapture: () => Pick<import('../lib/viewer/stylePresets.js').StylePreset, 'scene' | 'groups' | 'selections' | 'thumbnail' | 'thumbnailTransparent'> | null,
   *   onUndo: () => void
   * }}
   */
  let {
    disabled = false,
    structureCount = 0,
    canUndo = false,
    onApply,
    onCapture,
    onUndo
  } = $props()

  let open = $state(false)
  let applyAll = $state(false)
  let saving = $state(false)
  let name = $state('')
  /** @type {string | null} */
  let renaming = $state(null)
  let renameValue = $state('')
  let error = $state('')
  let message = $state('')
  let top = $state(0)
  let left = $state(0)
  /** @type {HTMLButtonElement | null} */
  let button = $state(null)
  /** @type {HTMLDivElement | null} */
  let menu = $state(null)
  /** @type {ReturnType<typeof setTimeout> | null} */
  let messageTimer = null

  const custom = $derived(appSettings.stylePresets ?? [])
  const sections = [
    { title: 'Classic', presets: STYLE_PRESETS.filter((p) => !p.category) },
    {
      title: 'Artistic',
      presets: STYLE_PRESETS.filter((p) => p.category === 'featured' || p.category === 'artistic')
    },
    { title: 'Studio materials', presets: STYLE_PRESETS.filter((p) => p.category === 'studio') },
    { title: 'Large structures', presets: STYLE_PRESETS.filter((p) => p.category === 'large') }
  ]
  let width = $state(600)

  /** @typedef {import('../lib/viewer/styleThumbnails.js').PreviewBackground} PreviewBackground */
  /** @type {PreviewBackground} */
  let previewBackground = $state('original')
  /** @type {Record<string, PreviewBackground>} */
  let previewOverrides = $state({})
  /** @type {Record<string, string>} */
  let extractedPreviews = $state({})

  /** @param {PreviewBackground} mode */
  function setAllPreviewBackgrounds(mode) {
    previewBackground = mode
    previewOverrides = {}
    if (mode !== 'original') for (const p of custom) extractPreview(p)
  }

  /** @param {import('../lib/viewer/stylePresets.js').StylePreset} preset */
  function originalIsDark(preset) {
    const scene = preset.custom ? preset.scene : sceneForPreset(preset)
    const hex =
      scene?.backgroundMode === 'custom' && typeof scene.customBackgroundHex === 'string'
        ? scene.customBackgroundHex
        : themeBackgroundHex(themeState.current)
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    if (!m) return true
    const n = parseInt(m[1], 16)
    const r = (n >> 16) & 255
    const g = (n >> 8) & 255
    const b = n & 255
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
  }

  /** @param {import('../lib/viewer/stylePresets.js').StylePreset} preset */
  function extractPreview(preset) {
    const url = preset.thumbnail
    if (!url || preset.thumbnailTransparent || extractedPreviews[url]) return
    removePreviewBackground(url)
      .then((result) => {
        extractedPreviews[url] = result
      })
      .catch((err) => console.warn('Could not change the style preview background', err))
  }

  /** @param {import('../lib/viewer/stylePresets.js').StylePreset} preset */
  function togglePreviewBackground(preset) {
    const mode = previewOverrides[preset.id] ?? previewBackground
    const dark = mode === 'original' ? originalIsDark(preset) : mode === 'dark'
    previewOverrides[preset.id] = dark ? 'light' : 'dark'
    extractPreview(preset)
  }

  /** @param {string} text */
  function showMessage(text) {
    message = text
    if (messageTimer) clearTimeout(messageTimer)
    messageTimer = text
      ? setTimeout(() => {
          message = ''
          messageTimer = null
        }, 4000)
      : null
  }

  function position() {
    if (!button) return
    const rect = button.getBoundingClientRect()
    width = Math.min(600, window.innerWidth - 16)
    top = rect.bottom + 6
    if (window.innerHeight - top < 360) {
      top = Math.max(8, window.innerHeight - 360 - 8)
    }
    left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
  }

  async function toggle() {
    open = !open
    saving = false
    renaming = null
    error = ''
    if (open) {
      position()
      await tick()
      menu?.querySelector('button')?.focus()
    }
  }

  /** @param {PointerEvent} e */
  function outside(e) {
    if (!open) return
    const target = /** @type {Node} */ (e.target)
    if (menu?.contains(target) || button?.contains(target)) return
    open = false
  }

  /** @param {KeyboardEvent} e */
  function keydown(e) {
    if (open && e.key === 'Escape') {
      e.stopPropagation()
      open = false
      button?.focus()
    }
  }

  /** @param {import('../lib/viewer/stylePresets.js').StylePreset} preset */
  async function apply(preset) {
    if (disabled) return
    open = false
    showMessage('')
    const background = previewOverrides[preset.id] ?? previewBackground
    const result = await onApply(preset, applyAll && structureCount > 1, background)
    if (result) {
      position()
      showMessage(result)
    }
  }

  async function startSave() {
    saving = true
    renaming = null
    error = ''
    name = `My style ${custom.length + 1}`
    await tick()
    const input = /** @type {HTMLInputElement | null} */ (menu?.querySelector('[data-save-name]'))
    input?.focus()
    input?.select()
  }

  function save() {
    const trimmed = name.trim()
    if (!trimmed) {
      error = 'Enter a name for this style.'
      return
    }
    const captured = onCapture()
    if (!captured) {
      error = 'Add a representation before saving a style.'
      return
    }
    updateAppSettings({
      stylePresets: [
        ...$state.snapshot(custom),
        {
          id: `custom-${crypto.randomUUID()}`,
          name: trimmed,
          description: 'Saved style.',
          custom: true,
          ...captured
        }
      ]
    })
    saving = false
    error = ''
  }

  function rename() {
    const trimmed = renameValue.trim()
    if (!trimmed) {
      error = 'Enter a name for this style.'
      return
    }
    updateAppSettings({
      stylePresets: $state
        .snapshot(custom)
        .map((p) => (p.id === renaming ? { ...p, name: trimmed } : p))
    })
    renaming = null
    error = ''
  }

  /** @param {string} id */
  function remove(id) {
    updateAppSettings({
      stylePresets: $state.snapshot(custom).filter((p) => p.id !== id)
    })
    if (renaming === id) renaming = null
  }

  function undo() {
    open = false
    showMessage('')
    onUndo()
  }

  onDestroy(() => {
    if (messageTimer) clearTimeout(messageTimer)
  })
</script>

<svelte:window onpointerdown={outside} onkeydown={keydown} onresize={() => open && position()} />

<button
  bind:this={button}
  type="button"
  class="flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors active:translate-y-0.5 disabled:pointer-events-none disabled:opacity-40
    {open
    ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
    : 'border-neutral-200 bg-neutral-100 text-neutral-800 hover:border-neutral-300 hover:bg-neutral-200 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-neutral-700 dark:hover:bg-neutral-800'}"
  title="Styles"
  aria-label="Styles"
  aria-haspopup="menu"
  aria-expanded={open}
  onclick={toggle}
  {disabled}
>
  Styles
  <svg
    viewBox="0 0 12 12"
    class="size-2.5"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    aria-hidden="true"
  >
    <path d="M2.5 4.5 6 8l3.5-3.5" />
  </svg>
</button>

{#snippet presetButton(preset)}
  {@const thumbnail = styleThumbnail(preset)}
  {@const mode = previewOverrides[preset.id] ?? previewBackground}
  {@const transparent =
    mode === 'original'
      ? undefined
      : (transparentStyleThumbnail(preset) ??
        (thumbnail ? extractedPreviews[thumbnail] : undefined))}
  {@const changed = mode !== 'original' && !!transparent}
  {@const dark = mode === 'original' ? originalIsDark(preset) : mode === 'dark'}
  <div class="relative h-full">
    <button
      type="button"
      role="menuitem"
      data-style-id={preset.id}
      title={preset.description}
      class="flex h-full w-full flex-col gap-1 rounded-md border border-transparent p-1.5 text-left hover:border-neutral-200 hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none disabled:opacity-40 dark:hover:border-neutral-700 dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
      onclick={() => apply(preset)}
      {disabled}
    >
      {#if thumbnail}
        <img
          src={changed ? transparent : thumbnail}
          alt=""
          width="240"
          height="180"
          loading="lazy"
          decoding="async"
          draggable="false"
          data-preview-background={changed ? mode : 'original'}
          style:background-color={changed && mode !== 'original'
            ? PREVIEW_BACKGROUNDS[mode]
            : undefined}
          class="aspect-[4/3] w-full rounded bg-neutral-100 object-cover dark:bg-neutral-950"
        />
      {:else}
        <span
          class="flex aspect-[4/3] w-full items-center justify-center rounded bg-neutral-100 text-[11px] text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400"
          aria-hidden="true">Custom style</span
        >
      {/if}
      <span class="block w-full truncate text-xs font-medium text-neutral-800 dark:text-neutral-100"
        >{preset.name}</span
      >
      <span class="block text-[11px] leading-snug text-neutral-500 dark:text-neutral-400"
        >{preset.description}</span
      >
    </button>
    {#if thumbnail}
      <button
        type="button"
        class="absolute top-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full border border-neutral-400/60 bg-white/90 text-neutral-800 shadow-sm hover:bg-white focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-neutral-500 dark:bg-neutral-800/90 dark:text-neutral-100 dark:hover:bg-neutral-700"
        title={dark ? 'Show on light background' : 'Show on dark background'}
        aria-label={`Show ${preset.name} on ${dark ? 'light' : 'dark'} background`}
        onclick={(e) => {
          e.stopPropagation()
          togglePreviewBackground(preset)
        }}
      >
        {#if dark}
          <svg
            viewBox="0 0 24 24"
            class="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path
              d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"
            />
          </svg>
        {:else}
          <svg
            viewBox="0 0 24 24"
            class="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          </svg>
        {/if}
      </button>
    {/if}
  </div>
{/snippet}

{#if open}
  <div
    bind:this={menu}
    role="menu"
    aria-label="Styles"
    class="fixed z-[100] flex flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white text-xs shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
    style="top: {top}px; left: {left}px; width: {width}px; max-height: calc(100vh - {top + 8}px);"
  >
    <div class="min-h-0 flex-1 overflow-y-auto p-1">
      {#if structureCount > 1}
        <label
          class="mb-1 flex cursor-pointer items-center gap-2 border-b border-neutral-200 px-2 py-1.5 text-neutral-700 dark:border-neutral-700 dark:text-neutral-200"
        >
          <input type="checkbox" bind:checked={applyAll} />
          Apply to all loaded structures
        </label>
      {/if}
      <div
        class="flex items-center justify-between gap-2 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800"
      >
        <span class="text-[11px] text-neutral-600 dark:text-neutral-300">Preview background</span>
        <div class="flex gap-1" role="group" aria-label="Preview background for all styles">
          {#each [{ id: 'original', label: 'Original' }, { id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }] as option (option.id)}
            {@const active =
              previewBackground === option.id && Object.keys(previewOverrides).length === 0}
            <button
              type="button"
              aria-pressed={active}
              class="rounded px-2 py-0.5 text-[11px] {active
                ? 'bg-sky-600 text-white'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700'}"
              onclick={() => setAllPreviewBackgrounds(/** @type {PreviewBackground} */ (option.id))}
              >{option.label}</button
            >
          {/each}
        </div>
      </div>
      {#each sections as section, i (section.title)}
        <p
          class="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-neutral-500 uppercase {i >
          0
            ? 'mt-1 border-t border-neutral-200 dark:border-neutral-700'
            : ''}"
        >
          {section.title}
        </p>
        <div
          class="grid gap-1"
          style="grid-template-columns: repeat(auto-fill, minmax(125px, 1fr));"
        >
          {#each section.presets as preset (preset.id)}
            {@render presetButton(preset)}
          {/each}
        </div>
      {/each}

      {#if custom.length}
        <p
          class="mt-1 border-t border-neutral-200 px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-neutral-500 uppercase dark:border-neutral-700"
        >
          Custom styles
        </p>
        <div
          class="grid gap-1"
          style="grid-template-columns: repeat(auto-fill, minmax(125px, 1fr));"
        >
          {#each custom as preset (preset.id)}
            {#if renaming === preset.id}
              <form
                class="col-span-full flex gap-1 px-2 py-1"
                onsubmit={(e) => {
                  e.preventDefault()
                  rename()
                }}
              >
                <input
                  class="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-1.5 py-1 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-950 dark:text-neutral-100"
                  aria-label="New style name"
                  bind:value={renameValue}
                  maxlength="80"
                />
                <button
                  type="submit"
                  class="rounded px-1.5 text-sky-600 hover:bg-neutral-100 dark:text-sky-300 dark:hover:bg-neutral-800"
                  >Save</button
                >
                <button
                  type="button"
                  class="rounded px-1.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onclick={() => {
                    renaming = null
                    error = ''
                  }}>Cancel</button
                >
              </form>
            {:else}
              <div class="flex min-w-0 flex-col gap-0.5">
                <div class="min-w-0 flex-1">{@render presetButton(preset)}</div>
                <div class="flex justify-end gap-1">
                  <button
                    type="button"
                    class="rounded px-1 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
                    aria-label={`Rename ${preset.name}`}
                    onclick={() => {
                      renaming = preset.id
                      renameValue = preset.name
                      saving = false
                      error = ''
                    }}>Rename</button
                  >
                  <button
                    type="button"
                    class="rounded px-1 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-red-600 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-red-400"
                    aria-label={`Delete ${preset.name}`}
                    onclick={() => remove(preset.id)}>Delete</button
                  >
                </div>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    </div>

    <div class="shrink-0 border-t border-neutral-200 p-1 dark:border-neutral-700">
      {#if saving}
        <form
          class="space-y-1 p-1"
          onsubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <input
            data-save-name
            class="w-full rounded border border-neutral-300 bg-white px-1.5 py-1 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-950 dark:text-neutral-100"
            aria-label="Style name"
            bind:value={name}
            maxlength="80"
          />
          <div class="flex justify-end gap-1">
            <button
              type="button"
              class="rounded px-2 py-1 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
              onclick={() => {
                saving = false
                error = ''
              }}>Cancel</button
            >
            <button type="submit" class="rounded bg-sky-600 px-2 py-1 text-white hover:bg-sky-500"
              >Save</button
            >
          </div>
        </form>
      {:else}
        <button
          type="button"
          role="menuitem"
          class="block w-full rounded-md px-2 py-1.5 text-left text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
          onclick={startSave}>Save current style…</button
        >
      {/if}
      {#if error}
        <p class="px-2 pb-1 text-[11px] text-red-600 dark:text-red-400" role="alert">{error}</p>
      {/if}
      <button
        type="button"
        role="menuitem"
        class="block w-full rounded-md px-2 py-1.5 text-left text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-neutral-800"
        onclick={undo}
        disabled={!canUndo || disabled}>Undo style</button
      >
    </div>
  </div>
{/if}

{#if message}
  <div
    role="status"
    class="fixed z-[100] w-72 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-700 shadow-xl dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
    style="top: {top}px; left: {left}px;"
  >
    {message}
  </div>
{/if}
