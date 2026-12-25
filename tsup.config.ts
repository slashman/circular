import { defineConfig } from 'tsup'

const shared = {
  entry: { index: 'src/index.ts', compat: 'src/compat.ts' },
  sourcemap: true,
  treeshake: true,
  target: 'es2020',
} as const

export default defineConfig([
  {
    ...shared,
    format: ['esm'],
    dts: true,
    clean: true,
  },
  {
    ...shared,
    format: ['cjs'],
    dts: true,
    /**
     * Make `require('revivify')` return the shared instance itself, with the named
     * exports hung off it — so the pre-1.0 `const circular = require(...)` shape keeps
     * working, while `.Circular`, `.CircularError` etc. remain reachable.
     */
    // `require()` is reshaped to return the shared instance by
    // scripts/cjs-interop.mjs, which runs after this build.
  },
  {
    // Script-tag build, replaces the old browser/circular-browser.js bundle.
    ...shared,
    entry: { revivify: 'src/index.ts' },
    format: ['iife'],
    globalName: 'revivify',
    outExtension: () => ({ js: '.global.js' }),
    minify: true,
  },
])
