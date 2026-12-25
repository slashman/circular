/**
 * Validates revivify/compat against a real pre-1.0 save file.
 *
 * This is the harness that proved the Emerald Woods save converts losslessly. It uses
 * the actual circular-functions 0.0.5 release (pulled out of this repo's git history)
 * as ground truth, so it compares against what that code really did rather than a
 * reimplementation of it.
 *
 *   node scripts/validate-legacy-save.mjs <save-file> [--lz <path-to-lz-string>]
 *
 * <save-file> may be:
 *   *.json  an already-decoded pre-1.0 document ({ object, references })
 *   other   raw little-endian UTF-16 bytes of an LZString.compressToUTF16 payload,
 *           which is what the browser writes when you dump localStorage with the
 *           snippet in NEXT_STEPS.md
 *
 * Needs a lot of heap for big saves:
 *   node --max-old-space-size=8192 scripts/validate-legacy-save.mjs save.b64
 */

import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const savePath = args.find((a) => !a.startsWith('--'))
const lzFlag = args.indexOf('--lz')
const lzPath = lzFlag === -1 ? null : args[lzFlag + 1]

if (!savePath || !existsSync(savePath)) {
  console.error('usage: node scripts/validate-legacy-save.mjs <save-file> [--lz <path>]')
  process.exit(2)
}

// --- 1. Load and, if needed, decompress ------------------------------------

function decodeUtf16(bytes) {
  // Built by hand rather than via toString('utf16le'): LZString's UTF16 encoding can
  // emit lone surrogates, which a strict decoder replaces with U+FFFD and corrupts.
  const n = Math.floor(bytes.length / 2)
  let out = ''
  for (let i = 0; i < n; i += 8192) {
    const codes = []
    for (let j = i; j < Math.min(i + 8192, n); j++) codes.push(bytes.readUInt16LE(j * 2))
    out += String.fromCharCode(...codes)
  }
  return out
}

let json
if (savePath.endsWith('.json')) {
  json = readFileSync(savePath, 'utf8')
} else {
  const candidates = [
    lzPath,
    'lz-string',
    join(process.env.HOME ?? '', 'git/emerald-woods/node_modules/lz-string'),
  ].filter(Boolean)

  let LZString
  for (const c of candidates) {
    try { LZString = require(c); break } catch {}
  }
  if (!LZString) {
    console.error('Could not resolve lz-string. Pass --lz <path-to-lz-string>.')
    process.exit(2)
  }

  const raw = decodeUtf16(readFileSync(savePath))
  json = LZString.decompressFromUTF16(raw)
  if (!json) {
    console.error('Decompression produced nothing. Wrong compression scheme?')
    process.exit(1)
  }
}

const parsed = JSON.parse(json)
console.log('save:', (json.length / 1024 / 1024).toFixed(1), 'MB')

if (!('references' in parsed && 'object' in parsed)) {
  console.error('Not a pre-1.0 document ({ object, references }). Nothing to validate.')
  process.exit(2)
}

// --- 2. Ground truth: the real 0.0.5 release --------------------------------

const V0_COMMIT = '940916f' // "0.0.5 Fix correct version and publish to npm"
const tmp = mkdtempSync(join(tmpdir(), 'revivify-v0-'))
const v0File = join(tmp, 'circular005.cjs')
writeFileSync(v0File, execFileSync('git', ['show', `${V0_COMMIT}:circular.js`], {
  cwd: new URL('..', import.meta.url).pathname,
  maxBuffer: 64 * 1024 * 1024,
}))
const old = require(v0File)

const { Circular } = require('../dist/index.cjs')
const { readLegacy } = require('../dist/compat.cjs')

let t = Date.now()
const oldGraph = old.parse(json)
console.log('0.0.5 parse        :', Date.now() - t, 'ms')

t = Date.now()
const doc = readLegacy(parsed)
console.log('readLegacy convert :', Date.now() - t, 'ms ->',
  Object.keys(doc.refs).length.toLocaleString(), 'refs')

const circular = new Circular()
t = Date.now()
const newGraph = circular.fromDocument(doc, undefined, { unknownType: 'plain' })
console.log('fromDocument       :', Date.now() - t, 'ms')

// --- 3. Lockstep comparison, including reference identity -------------------

function compare(a0, b0, label) {
  const pairing = new Map()
  const reverse = new Map()
  const issues = []
  let nodes = 0

  function walk(a, b, path) {
    if (issues.length >= 30) return
    if (a === null || typeof a !== 'object') {
      if (!Object.is(a, b)) issues.push(`value ${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
      return
    }
    if (b === null || typeof b !== 'object') { issues.push(`type ${path}: new is ${typeof b}`); return }

    const seen = pairing.get(a)
    if (seen !== undefined) {
      if (seen !== b) issues.push(`identity ${path}: shared on one side only`)
      return
    }
    if (reverse.has(b) && reverse.get(b) !== a) { issues.push(`identity ${path}: sharing invented`); return }
    pairing.set(a, b); reverse.set(b, a); nodes++

    if (Array.isArray(a) !== Array.isArray(b)) { issues.push(`shape ${path}`); return }
    if (Array.isArray(a)) {
      if (a.length !== b.length) issues.push(`length ${path}: ${a.length} vs ${b.length}`)
      for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${path}[${i}]`)
      return
    }
    // 0.0.5 restores `_c`; revivify drops it deliberately.
    const ka = Object.keys(a).filter((k) => k !== '_c').sort()
    const kb = Object.keys(b).filter((k) => k !== '_c').sort()
    if (ka.join(' ') !== kb.join(' ')) {
      issues.push(`keys ${path}: missing=[${ka.filter((k) => !kb.includes(k)).slice(0, 4)}]` +
        ` extra=[${kb.filter((k) => !ka.includes(k)).slice(0, 4)}]`)
    }
    for (const k of ka) if (kb.includes(k)) walk(a[k], b[k], `${path}.${k}`)
  }

  walk(a0, b0, '<root>')
  console.log(`\n${label}: compared ${nodes.toLocaleString()} objects`)
  if (issues.length === 0) console.log('  PASS')
  else { console.log(`  FAIL - ${issues.length} difference(s):`); issues.forEach((i) => console.log('    ' + i)) }
  return issues.length === 0
}

const matchesV0 = compare(oldGraph, newGraph, 'readLegacy vs circular-functions 0.0.5')

// --- 4. Round trip through the current format -------------------------------

t = Date.now()
const v1json = circular.stringify(newGraph, { unregistered: 'plain' })
console.log('\nstringify v1       :', Date.now() - t, 'ms')
const reparsed = circular.parse(v1json, undefined, { unknownType: 'plain' })
const roundTrips = compare(newGraph, reparsed, 'v1 save/load round trip')

const deterministic = v1json === circular.stringify(reparsed, { unregistered: 'plain' })
console.log('\ndeterministic re-save:', deterministic ? 'yes' : 'NO')
console.log('size  v0=' + (json.length / 1024 / 1024).toFixed(2) + ' MB' +
  '  v1=' + (v1json.length / 1024 / 1024).toFixed(2) + ' MB' +
  '  (' + ((v1json.length / json.length - 1) * 100).toFixed(1) + '%)')

const ok = matchesV0 && roundTrips && deterministic
console.log('\n' + (ok ? 'PASS: the save converts losslessly' : 'FAIL'))
process.exit(ok ? 0 : 1)
