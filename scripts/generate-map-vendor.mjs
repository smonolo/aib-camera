import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = dirname(require.resolve('leaflet/dist/leaflet.js'))

const js = readFileSync(join(dist, 'leaflet.js'), 'utf8').replace(
  /\n?\/\/# sourceMappingURL=.*\s*$/,
  ''
)
const css = readFileSync(join(dist, 'leaflet.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/url\((?:images\/|#default)[^)]*\)/g, 'none')
  .replace(/\s+/g, ' ')
  .trim()

if (/<\/script/i.test(js) || /<\/style/i.test(css)) {
  throw new Error('Leaflet bundle cannot be inlined safely')
}

writeFileSync(
  join(root, 'lib', 'leaflet-vendor.generated.ts'),
  `export const LEAFLET_CSS = ${JSON.stringify(css)}\n\nexport const LEAFLET_JS = ${JSON.stringify(js)}\n`
)
