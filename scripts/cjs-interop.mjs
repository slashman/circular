/**
 * Post-build step: make `require('revivify')` return the shared instance.
 *
 * esbuild emits `exports.default = circular` alongside the named exports, so a plain
 * CJS `const circular = require('revivify')` would hand back a namespace object whose
 * `.stringify` is undefined — a confusing runtime failure, and a break from the
 * pre-1.0 shape where `require()` returned the instance directly.
 *
 * Reassigning `module.exports` to the default instance, with the named exports copied
 * onto it, makes every access pattern work:
 *
 *   const circular = require('revivify')          // the instance
 *   const { Circular } = require('revivify')      // the class
 *   require('revivify').default                   // the instance (esModuleInterop)
 */

import { readFileSync, writeFileSync } from 'node:fs'

const target = new URL('../dist/index.cjs', import.meta.url)
const MARKER = '/* revivify: cjs interop */'

const source = readFileSync(target, 'utf8')

if (source.includes(MARKER)) {
  console.log('cjs-interop: already applied')
} else if (!source.includes('exports.default')) {
  console.error('cjs-interop: no `exports.default` in dist/index.cjs — build changed?')
  process.exit(1)
} else {
  writeFileSync(
    target,
    `${source}\n${MARKER}\nif (module.exports && module.exports.default) {\n  module.exports = Object.assign(module.exports.default, module.exports)\n}\n`,
  )
  console.log('cjs-interop: applied to dist/index.cjs')
}
