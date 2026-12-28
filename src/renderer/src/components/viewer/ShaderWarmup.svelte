<script>
  /**
   * A hidden sample of each common representation, so the graphics driver
   * compiles their shaders in the background when the viewer opens. Otherwise
   * the first change to a representation waits for it.
   */
  import { onMount } from 'svelte'
  import { rawList } from '../../lib/viewer/rawList.js'
  import RepresentationLayer from './RepresentationLayer.svelte'
  import BallStick from './nxt/BallStick.svelte'
  import Cartoon from './nxt/Cartoon.svelte'
  import Licorice from './nxt/Licorice.svelte'
  import VdwSpheres from './nxt/VdwSpheres.svelte'

  /** Let the structure appear first. */
  const DELAY_MS = 250

  const RESIDUES = 6
  const NAMES = ['N', 'CA', 'C', 'O']

  const atoms = rawList(
    Array.from({ length: RESIDUES * NAMES.length }, (_, index) => {
      const r = Math.floor(index / NAMES.length)
      const k = index % NAMES.length
      return {
        index,
        name: NAMES[k],
        element: NAMES[k][0],
        res_name: 'ALA',
        res_id: r + 1,
        chain_id: 'A',
        x: r * 3.4 + Math.min(k, 2) * 1.2,
        y: (r % 2) * 0.8 + (k === 3 ? 1.2 : 0),
        z: k === 1 ? 0.5 : 0
      }
    })
  )
  const residues = rawList(
    Array.from({ length: RESIDUES }, (_, r) => ({
      chain: 'A',
      resname: 'ALA',
      number: r + 1,
      atom_indices: NAMES.map((_name, k) => r * NAMES.length + k),
      ca_index: r * NAMES.length + 1,
      sec: 'C'
    }))
  )
  const bonds = rawList(
    residues.flatMap(({ ca_index: ca }) => [
      [ca - 1, ca, 1],
      [ca, ca + 1, 1],
      [ca + 1, ca + 2, 2]
    ])
  )

  let ready = $state(false)

  onMount(() => {
    const timer = setTimeout(() => (ready = true), DELAY_MS)
    return () => clearTimeout(timer)
  })
</script>

{#if ready}
  <RepresentationLayer visible={false} fadesSoon>
    <VdwSpheres {atoms} />
    <BallStick {atoms} {bonds} />
    <Licorice {atoms} {bonds} />
    <Cartoon {atoms} {residues} />
  </RepresentationLayer>
{/if}
