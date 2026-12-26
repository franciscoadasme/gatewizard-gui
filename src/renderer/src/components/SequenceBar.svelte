<script>
  import {
    allResidueKeys,
    cellsForChain,
    clickResidueSelection,
    keysInRange,
    parseGapSequence,
    residueHoverLabel,
    rulerLabel,
    sequenceColumns,
    sequenceToText
  } from '../lib/viewer/sequenceBar.js'

  /**
   * @type {{
   *   chains: Array<{ chain: string, items: object[] }>,
   *   selected: Set<string>,
   *   busy?: boolean,
   *   note?: string,
   *   onSelect: (keys: Set<string>, opts?: { focus?: boolean }) => void,
   *   onContextMenu: (event: MouseEvent) => void,
   *   onFill: (gaps: Array<{ chain: string, after: number, before: number, sequence: string[] }>) => void,
   *   onClose: () => void
   * }}
   */
  let {
    chains = [],
    selected = new Set(),
    busy = false,
    note = '',
    onSelect,
    onContextMenu,
    onFill,
    onClose
  } = $props()

  let anchorKey = $state('')
  let dragging = $state(false)
  let dragMoved = $state(false)
  let shiftDrag = false
  /** @type {Set<string> | null} */
  let dragKeys = $state(null)
  /** @type {Set<string>} */
  let selectionAtDrag = new Set()
  /** @type {{ items: object[], centered: boolean, x: number, y: number } | null} */
  let gapEditor = $state(null)
  /** @type {Record<string, string>} */
  let gapDrafts = $state({})
  let gapError = $state('')

  const shortGaps = $derived(
    chains.flatMap((row) => row.items.filter((item) => item.kind === 'gap' && item.count >= 1 && item.count <= 6))
  )
  const tooLong = $derived(
    chains.reduce(
      (count, row) =>
        count + row.items.filter((item) => item.kind === 'gap' && item.count > 6).length,
      0
    )
  )
  const columns = $derived(sequenceColumns(chains))
  const chainCells = $derived(
    chains.map((row) => ({
      chain: row.chain,
      cells: cellsForChain(row, columns.min, columns.max)
    }))
  )

  /**
   * @param {PointerEvent} event
   * @param {string} key
   */
  function onLetterDown(event, key) {
    if (event.button !== 0) return
    dragging = true
    dragMoved = false
    dragKeys = null
    anchorKey = key
    shiftDrag = event.shiftKey
    selectionAtDrag = new Set(selected)
    if (event.shiftKey) {
      const next = keysInRange(chains, anchorKey, key, selectionAtDrag, true)
      dragKeys = next
      onSelect(next, { focus: true })
    }
  }

  /**
   * @param {string} key
   */
  function onLetterEnter(key) {
    if (!dragging || !anchorKey || key === anchorKey) return
    dragMoved = true
    const next = keysInRange(chains, anchorKey, key, selectionAtDrag, true)
    dragKeys = next
    onSelect(next, { focus: false })
  }

  function onPointerUp() {
    if (!dragging) return
    if (!dragMoved && !shiftDrag && anchorKey) {
      const next = clickResidueSelection(selectionAtDrag, anchorKey)
      onSelect(next, { focus: next.size > 0 })
    } else if (dragMoved && dragKeys) {
      onSelect(dragKeys, { focus: true })
    }
    dragging = false
    dragMoved = false
    dragKeys = null
  }

  /**
   * @param {object[]} items
   * @param {boolean} centered
   * @param {number} x
   * @param {number} y
   */
  function openGapEditor(items, centered, x, y) {
    /** @type {Record<string, string>} */
    const drafts = {}
    for (const item of items) drafts[item.key] = sequenceToText(item.sequence)
    gapDrafts = drafts
    gapError = ''
    gapEditor = { items, centered, x, y }
  }

  /**
   * @param {MouseEvent} event
   * @param {object} item
   */
  function openGapAt(event, item) {
    event.preventDefault()
    event.stopPropagation()
    if (item.count > 6) return
    openGapEditor([item], false, event.clientX, event.clientY)
  }

  function submitGapEditor() {
    if (!gapEditor) return
    /** @type {Array<{ chain: string, after: number, before: number, sequence: string[] }>} */
    const gaps = []
    for (const item of gapEditor.items) {
      const parsed = parseGapSequence(gapDrafts[item.key] || '', item.count)
      if ('error' in parsed) {
        gapError = `Chain ${item.chain} ${item.after}–${item.before}: ${parsed.error}`
        return
      }
      gaps.push({
        chain: item.chain,
        after: item.after,
        before: item.before,
        sequence: parsed.sequence
      })
    }
    gapEditor = null
    onFill(gaps)
  }

  /** @param {{ centered: boolean, x: number, y: number, items: object[] }} editor */
  function editorStyle(editor) {
    if (editor.centered) return ''
    const width = 300
    const left = Math.max(8, Math.min(editor.x, window.innerWidth - width - 8))
    const top = Math.max(8, Math.min(editor.y + 6, window.innerHeight - 220))
    return `left:${left}px;top:${top}px;width:${width}px`
  }
</script>

<svelte:window onpointerup={onPointerUp} />

<div
  class="pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex max-h-[42%] flex-col border-t border-neutral-200 bg-white/95 text-xs dark:border-neutral-800 dark:bg-neutral-950/95"
  role="region"
  aria-label="Protein sequence"
>
  <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
    <span class="font-medium text-neutral-700 dark:text-neutral-200">Sequence</span>
    <button
      type="button"
      class="rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      onclick={() => onSelect(allResidueKeys(chains), { focus: true })}
    >
      All
    </button>
    <button
      type="button"
      class="rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      onclick={() => onSelect(new Set(), { focus: false })}
    >
      None
    </button>
    <button
      type="button"
      class="rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      disabled={busy || shortGaps.length === 0}
      onclick={() => openGapEditor(shortGaps, true, 0, 0)}
    >
      {busy ? 'Filling gaps…' : `Fill short gaps (${shortGaps.length})`}
    </button>
    {#if tooLong > 0}
      <span class="text-[10px] text-amber-700 dark:text-amber-300">
        {tooLong} gap{tooLong === 1 ? '' : 's'} will not be completed.
      </span>
    {/if}
    {#if note}
      <span class="text-[10px] text-neutral-500">{note}</span>
    {/if}
    <button
      type="button"
      class="ml-auto rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      onclick={onClose}
    >
      Close
    </button>
  </div>
  {#if chains.length === 0}
    <p class="px-2 py-2 text-[11px] text-neutral-500">No protein residues in this structure.</p>
  {:else}
    <div class="min-h-0 flex-1 overflow-auto">
      <div class="inline-block min-w-full px-2 py-1">
        <div class="sticky top-0 z-10 flex items-end bg-white/95 pb-0.5 dark:bg-neutral-950/95">
          <span class="sticky left-0 z-20 w-8 shrink-0 bg-white/95 dark:bg-neutral-950/95"></span>
          <div class="flex font-mono text-[9px] leading-none text-neutral-500">
            {#each columns.columns as resid (resid)}
              {@const label = rulerLabel(resid, columns.min, columns.max)}
              <span class="relative h-3 w-4 shrink-0">
                {#if label}
                  <span class="absolute bottom-0 left-0 whitespace-nowrap">{label}</span>
                {:else if resid % 5 === 0}
                  <span class="absolute bottom-0 left-1/2 h-1 w-px -translate-x-1/2 bg-neutral-300 dark:bg-neutral-600"></span>
                {/if}
              </span>
            {/each}
          </div>
        </div>
        {#each chainCells as row (row.chain)}
          <div class="flex items-center">
            <span
              class="sticky left-0 z-10 w-8 shrink-0 bg-white/95 pr-1 font-mono text-[10px] text-neutral-500 dark:bg-neutral-950/95"
              title={`Chain ${row.chain}`}
            >
              {row.chain}
            </span>
            <div class="flex font-mono text-[11px] leading-none">
              {#each row.cells as cell (cell.key)}
                {#if cell.kind === 'gap-cell'}
                  <button
                    type="button"
                    class="h-4 w-4 shrink-0 rounded-sm {cell.count <= 6
                      ? 'text-sky-700 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-950'
                      : 'text-amber-700 dark:text-amber-300'}"
                    title={cell.count <= 6
                      ? `${cell.count} missing residues (${cell.after} to ${cell.before}). Click to fill this gap.`
                      : `${cell.count} missing residues (${cell.after} to ${cell.before}) will not be completed`}
                    onclick={(event) =>
                      openGapAt(event, {
                        kind: 'gap',
                        key: cell.gapKey,
                        chain: cell.chain,
                        count: cell.count,
                        after: cell.after,
                        before: cell.before,
                        sequence: cell.sequence
                      })}
                    oncontextmenu={(event) =>
                      openGapAt(event, {
                        kind: 'gap',
                        key: cell.gapKey,
                        chain: cell.chain,
                        count: cell.count,
                        after: cell.after,
                        before: cell.before,
                        sequence: cell.sequence
                      })}
                  >
                    -
                  </button>
                {:else if cell.kind === 'res'}
                  <button
                    type="button"
                    class="h-4 w-4 shrink-0 rounded-sm {selected.has(cell.key)
                      ? 'bg-sky-600 text-white'
                      : 'text-neutral-800 hover:bg-neutral-200 dark:text-neutral-200 dark:hover:bg-neutral-800'}"
                    title={residueHoverLabel(cell.resname, cell.resid)}
                    onpointerdown={(event) => onLetterDown(event, cell.key)}
                    onpointerenter={() => onLetterEnter(cell.key)}
                    oncontextmenu={(event) => {
                      event.preventDefault()
                      if (!selected.has(cell.key)) {
                        const next = new Set(selected)
                        next.add(cell.key)
                        anchorKey = cell.key
                        onSelect(next, { focus: true })
                      }
                      onContextMenu(event)
                    }}
                  >
                    {cell.letter}
                  </button>
                {:else}
                  <span class="h-4 w-4 shrink-0" aria-hidden="true"></span>
                {/if}
              {/each}
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

{#if gapEditor}
  <button
    type="button"
    class="fixed inset-0 z-40 cursor-default"
    aria-label="Close gap menu"
    onclick={() => (gapEditor = null)}
  ></button>
  <div
    class="fixed z-50 max-h-[70vh] overflow-auto rounded-md border border-neutral-200 bg-white p-2 text-xs shadow-md dark:border-neutral-700 dark:bg-neutral-950 {gapEditor.centered
      ? 'top-[14%] left-1/2 w-[22rem] -translate-x-1/2'
      : ''}"
    style={editorStyle(gapEditor)}
    role="dialog"
    aria-label="Fill gap"
  >
    <p class="mb-1 font-medium text-neutral-800 dark:text-neutral-100">
      {gapEditor.centered ? `Fill short gaps (${gapEditor.items.length})` : 'Fill this gap'}
    </p>
    <p class="mb-2 text-[10px] text-neutral-500">
      Keep SEQRES, or type another sequence. One letter per residue, or three-letter names.
    </p>
    <div class="space-y-1">
      {#each gapEditor.items as item (item.key)}
        <label class="flex items-center gap-2">
          <span class="w-28 shrink-0 font-mono text-[10px] text-neutral-600 dark:text-neutral-300">
            {item.chain} {item.after}–{item.before}
          </span>
          <input
            class="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-1 py-0.5 font-mono text-[11px] dark:border-neutral-600 dark:bg-neutral-900"
            value={gapDrafts[item.key] || ''}
            spellcheck="false"
            aria-label={`Sequence for chain ${item.chain} ${item.after} to ${item.before}`}
            oninput={(event) => {
              gapDrafts = { ...gapDrafts, [item.key]: event.currentTarget.value }
            }}
          />
          {#if item.sequence?.length}
            <button
              type="button"
              class="shrink-0 text-[10px] text-sky-700 hover:underline dark:text-sky-300"
              onclick={() => (gapDrafts = { ...gapDrafts, [item.key]: sequenceToText(item.sequence) })}
            >
              SEQRES
            </button>
          {/if}
        </label>
      {/each}
    </div>
    {#if gapError}
      <p class="mt-1 text-[10px] text-amber-700 dark:text-amber-300">{gapError}</p>
    {/if}
    <div class="mt-2 flex gap-2">
      <button
        type="button"
        class="rounded bg-sky-600 px-2 py-0.5 text-[10px] text-white disabled:opacity-40"
        disabled={busy}
        onclick={submitGapEditor}
      >
        Fill
      </button>
      <button
        type="button"
        class="rounded px-1.5 py-0.5 text-[10px] text-neutral-600 dark:text-neutral-300"
        onclick={() => (gapEditor = null)}
      >
        Cancel
      </button>
    </div>
  </div>
{/if}
