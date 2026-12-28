/** Lets Node unit tests import Svelte rune modules. */
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { compileModule } from 'svelte/compiler'

let registered = false

export function enableSvelteModules() {
  if (registered) return
  registered = true
  registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith('file:') && url.endsWith('.svelte.js')) {
        const filename = fileURLToPath(url)
        const source = fs.readFileSync(filename, 'utf8')
        const { js } = compileModule(source, { filename, generate: 'client' })
        return { format: 'module', source: js.code, shortCircuit: true }
      }
      if (url.startsWith('file:') && /\.(png|jpe?g|svg|webp|gif|css)(\?.*)?$/.test(url)) {
        return {
          format: 'module',
          source: `export default ${JSON.stringify(url)}`,
          shortCircuit: true
        }
      }
      if (url.startsWith('file:') && url.endsWith('.svelte')) {
        const source = fs.readFileSync(fileURLToPath(url), 'utf8')
        const names = new Set()
        for (const m of source.matchAll(
          /export\s+(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g
        )) {
          names.add(m[1])
        }
        const exports = [...names].map((n) => `export const ${n} = {}`).join('\n')
        return { format: 'module', source: `${exports}\nexport default {}`, shortCircuit: true }
      }
      return nextLoad(url, context)
    }
  })
}
