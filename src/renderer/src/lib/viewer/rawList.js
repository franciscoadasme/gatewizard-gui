/**
 * Array for atoms, bonds, and residues.
 *
 * Svelte's `$state` wraps plain arrays and objects in proxies, one per atom,
 * which makes every loop over a large structure many times slower. It leaves
 * class instances alone, so a list of this type stays plain inside `$state`.
 *
 * Because the contents are not tracked, replace the list to show a change.
 * Editing an item in place does not update the viewer.
 *
 * `filter`, `map`, and `slice` keep this type. Spreads and array literals do
 * not, so wrap those with `rawList(...)`.
 */
export class RawList extends Array {}

/**
 * @template T
 * @param {ArrayLike<T> | null | undefined} items
 * @returns {T[]}
 */
export function rawList(items) {
  if (items instanceof RawList) return /** @type {T[]} */ (items)
  const length = items?.length ?? 0
  const out = /** @type {T[]} */ (/** @type {unknown} */ (new RawList(length)))
  for (let i = 0; i < length; i++) out[i] = /** @type {ArrayLike<T>} */ (items)[i]
  return out
}
