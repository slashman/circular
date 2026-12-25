/**
 * Checks the built artifacts the way a consumer would use them.
 *
 * The unit tests import from `src/`, so they cannot catch packaging faults: a broken
 * `exports` map, a missing `./compat` subpath, absent types, or the CJS interop in
 * cjs-interop.mjs regressing so `require('revivify')` returns a namespace instead of
 * the shared instance.
 */

import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const distEsm = new URL('../dist/index.js', import.meta.url)
const compatEsm = new URL('../dist/compat.js', import.meta.url)

const checks = []
const check = (label, ok) => checks.push([label, Boolean(ok)])

for (const file of [
  'index.js', 'index.cjs', 'index.d.ts', 'index.d.cts',
  'compat.js', 'compat.cjs', 'compat.d.ts', 'compat.d.cts',
  'revivify.global.js',
]) {
  check(`dist/${file} exists`, existsSync(new URL(`../dist/${file}`, import.meta.url)))
}

// --- ESM -------------------------------------------------------------------

const esm = await import(distEsm.href)

class Level {
  constructor(name) {
    this.name = name
    this.occupants = []
  }
}
class Player {
  constructor(name) {
    this.name = name
    this.currentLevel = null
    this.sprite = null
  }
  greet() {
    return `hi ${this.name}`
  }
}

const buildGraph = () => {
  const level = new Level('Cave')
  const player = new Player('Slash')
  player.currentLevel = level
  level.occupants.push(player)
  return player
}

check('ESM default export is an instance', typeof esm.default?.stringify === 'function')
check('ESM named Circular export', typeof esm.Circular === 'function')
check('ESM named CircularError export', typeof esm.CircularError === 'function')

{
  const c = new esm.Circular()
  c.register(Level)
  c.register(Player, { transients: ['sprite'], revive: (p, ctx) => (p.sprite = ctx) })
  const loaded = c.parse(c.stringify(buildGraph()), 'sprite.png')

  check('ESM restores the prototype', loaded instanceof Player)
  check('ESM method works', loaded.greet() === 'hi Slash')
  check('ESM cycle intact', loaded.currentLevel.occupants[0] === loaded)
  check('ESM reviver ran', loaded.sprite === 'sprite.png')
  check('ESM prepare hook writes __serialData', (() => {
    const d = new esm.Circular()
    d.register(Level, { prepare: (l) => ({ n: l.name }) })
    return d.parse(d.stringify(new Level('X'))).__serialData.n === 'X'
  })())
}

// --- the main entry must NOT carry the legacy API --------------------------

{
  const c = new esm.Circular()
  check('no registerClass on the main API', typeof c.registerClass === 'undefined')
  check('no serialize alias', typeof c.serialize === 'undefined')
  check('no setSafe', typeof c.setSafe === 'undefined')
  check('no currentId', typeof c.currentId === 'undefined')
  check('index bundle has no legacy reader', !readFileSync(new URL(distEsm), 'utf8').includes('references['))
}

// --- ./compat subpath ------------------------------------------------------

const compat = await import(compatEsm.href)
check('compat exports readLegacy', typeof compat.readLegacy === 'function')
check('compat exports isLegacyDocument', typeof compat.isLegacyDocument === 'function')

{
  const v0 = readFileSync(new URL('../test/fixtures/v0-save.json', import.meta.url), 'utf8')
  const doc = compat.readLegacy(v0)
  check('readLegacy produces a v1 document', doc.v === 1 && typeof doc.refs === 'object')
  check('readLegacy drops _c', !JSON.stringify(doc).includes('_c'))

  class Game { constructor() { this.currentLevel = null; this.player = null; this.levels = [] } }
  class L { constructor() { this.name = ''; this.occupants = []; this.exit = null } }
  class P { constructor() { this.name = ''; this.nemesis = null; this.currentLevel = null } }
  const c = new esm.Circular()
  c.register(Game); c.register(L, { name: 'Level' }); c.register(P, { name: 'Player' })
  const game = c.fromDocument(doc, undefined, { unknownType: 'plain' })

  check('converted v0 save restores instances', game instanceof Game && game.player instanceof P)
  check('converted v0 save keeps shared refs', game.levels[0] === game.currentLevel)
  check('converted v0 save keeps cycles', game.player.nemesis === game.player)
  check('converted save re-saves cleanly', c.parse(c.stringify(game)).player.nemesis !== undefined)

  // Handing a v0 document straight to parse must point at compat.
  let msg = ''
  try { c.parse(v0) } catch (e) { msg = e.message }
  check('parse() points at revivify/compat', msg.includes('revivify/compat') && msg.includes('readLegacy'))
}

// --- CJS -------------------------------------------------------------------

const cjs = require('../dist/index.cjs')
check('require() returns the shared instance', typeof cjs.stringify === 'function')
check('require().Circular is the class', typeof cjs.Circular === 'function')
check('require().default is the same instance', cjs.default === cjs)

{
  const c = new cjs.Circular()
  c.register(Level)
  c.register(Player, { transients: ['sprite'] })
  const loaded = c.parse(c.stringify(buildGraph()))
  check('CJS restores the prototype', loaded instanceof Player)
  check('CJS cycle intact', loaded.currentLevel.occupants[0] === loaded)
}

const compatCjs = require('../dist/compat.cjs')
check('CJS compat exports readLegacy', typeof compatCjs.readLegacy === 'function')

// --- Report ----------------------------------------------------------------

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) failed++
  console.log(`  ${ok ? '✓' : '✗'} ${label}`)
}
console.log(
  failed === 0
    ? `\nverify-dist: ${checks.length} checks passed`
    : `\nverify-dist: ${failed} of ${checks.length} checks FAILED`,
)
process.exit(failed === 0 ? 0 : 1)
