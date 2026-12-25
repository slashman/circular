# Next steps

Where revivify 1.0 stands and what's left. Written to be readable cold, months later,
with no memory of the sessions that produced it.

> **Nothing is committed.** `git log -1` in this repo still shows `940916f` (0.0.5,
> 2022). Every change described below lives only in the working tree — here and in
> `~/git/emerald-woods`. See [Step 0](#step-0-protect-the-work) before anything else.

---

## Step 0: protect the work

The work is a few weeks of effort sitting in two uncommitted working trees. One
`git checkout .`, one disk problem, or one tidy-up and it's gone. A temp directory
holding the validation scripts has **already been wiped once** — they were rewritten
into `scripts/validate-legacy-save.mjs` so it can't happen again.

The original instruction was to hold commits until the migration was tested in a real
game. That's now largely satisfied (see [What's verified](#whats-verified)), and the
risk has flipped: uncommitted is now more dangerous than committed.

Suggested, on a branch so `master` is untouched:

```bash
cd ~/git/circular
git checkout -b revivify-1.0
git add -A && git commit -m "Rewrite as revivify 1.0"

cd ~/git/emerald-woods
git checkout -b revivify-migration
git add -A && git commit -m "Migrate to revivify 1.0"
```

Nothing is published by committing. npm is a separate, later step.

**Do not commit** `~/git/emerald-woods/ew_saveGame.b64` (1.5 MB, real save data) or the
`"revivify": "file:../circular"` line in that repo's `package.json`.

---

## Current state

### This repo (`~/git/circular`)

`circular-functions` 0.0.5 → **revivify 1.0.0**: a TypeScript rewrite, zero
dependencies, ESM + CJS + IIFE + types.

- `src/` — 939 lines of core plus `compat.ts` (191 lines) behind its own entry point
- `test/` — 64 tests across 6 files, ~96% coverage on `src/`
- `scripts/` — packaging checks, CJS interop, the legacy-save harness
- `examples/` — three runnable examples
- `README.md`, `TUTORIAL.md`, `API.md`, `MIGRATION.md` — all rewritten and current

Old files removed: `circular.js`, `test.js`, `tutorial.html`, `browser/`.

### Emerald Woods (`~/git/emerald-woods`)

Fully migrated: 38 call sites across 16 files, every wire tag preserved verbatim so
save bytes are unchanged. `tsc` clean, `webpack compiled successfully`. It depends on
`"revivify": "file:../circular"` (a symlink), so **rebuild this repo (`npm run build`)
before building the game**.

---

## The one thing left

**Run Emerald Woods and load a real save.** Everything else has been verified
mechanically; this is the only remaining unknown.

```bash
cd ~/git/circular && npm run build
cd ~/git/emerald-woods && npm run web
```

What only this can exercise: the five `prepare` hooks and the real revivers reaching
into `ItemsStore`, `racesStore` and `recipesStore`. Automated checks used stub classes,
so those code paths have never actually executed.

If it loads with the right world, items and creatures, the migration is done.

---

## The hardcore save file

A plan was in progress to build a save exercising the weird corners. It found one real
bug already (see [prepare ordering](#the-prepare-ordering-bug)), so it's worth
finishing.

### Dumping a save

In the game's devtools console. Downloads to `~/Downloads` as raw little-endian UTF-16
bytes, which `scripts/validate-legacy-save.mjs` reads directly:

```js
(() => {
  const s = localStorage.getItem('ew_saveGame');
  if (!s) return console.error('no save found');
  const u16 = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) u16[i] = s.charCodeAt(i);
  let bin = '';
  for (const b of new Uint8Array(u16.buffer)) bin += String.fromCharCode(b);
  const a = document.createElement('a');
  a.href = 'data:text/plain;base64,' + btoa(bin);
  a.download = 'ew_saveGame.b64';
  a.click();
})()
```

A pre-1.0 save must be written by the **unmigrated** game — stash the Emerald Woods
changes first, or reuse `~/git/emerald-woods/ew_saveGame.b64`, which is a genuine
0.0.5-era save already.

### Validating it

```bash
node --max-old-space-size=8192 scripts/validate-legacy-save.mjs ~/git/emerald-woods/ew_saveGame.b64
```

Parses with the real 0.0.5 release (pulled from git history) and with `readLegacy`, then
compares the graphs object-by-object including reference identity, round-trips through
the v1 format, and checks determinism.

### Coverage gaps in the existing save

Already covered: 512x512x2 nested `cellIds`, 5,336 `currentsMask` / 1,159 `dryMap` /
1,149 `flooring` entries rebuilt into `Map`s, 12 waypoints (`setSafe` objects inside a
Map), 26,215 `setSafe` objects, 236 Being/TamingModel cycles, 97 stacked items, 127
recipes via `__serialData`, 30 sectors, 6,600 items in `serializedItemsDictionary`.

Not covered — play these to fill the gaps, most valuable first:

| Gap | How | Why it matters |
| --- | --- | --- |
| Painted items and plants | Paint **two items with the same paint**, plus a plant | `paintColor` is a single shared object from the item store. 0.0.5 inlined `setSafe` objects separately at each site, so each item got its own copy on load; v1 preserves shared identity, so both now point at the *same* object. A genuine semantic change — if anything mutates a paintColor it would bleed across items. |
| Item with contained liquid | Fill a bottle | `Item.prepare` returns `containedLiquidId: containedLiquid?.id`; 0 of 6,713 items exercise the populated branch |
| A tamed creature | Tame something | 236 `TamingModel`s exist, none tamed |
| paintMask / damagedTiles / miningMask | Paint a wall, damage a tile, mine | 3 of the 7 Map-rebuilt dictionaries are empty |
| A second level | Enter a cave and return | `World.levels` has one entry; cross-level shared references are untested |

---

## What's verified

- **64 unit tests**, ~96% coverage on `src/`
- **37 packaging checks** (`npm run verify:dist`) — `exports` map, the `./compat`
  subpath, types, and that the legacy API is *absent* from the main entry
- **A real 32 MB save** (82,311 objects, 45,698 references) converts identically to what
  circular-functions 0.0.5 produced, including reference identity; round-trips
  losslessly; re-saves deterministically; 36% smaller
- **Consumer install** — packed tarball installed into scratch TS-ESM and CJS projects
- **Emerald Woods** typechecks and builds; the simulated `loadIntoGame` path restores
  every type with correct counts and 26,185 `__serialData` carriers

Run everything: `npm run verify`.

---

## Release, when ready

Each step is outward-facing. Do them one at a time.

1. `npm publish` (runs `verify` via `prepublishOnly`)
2. `npm deprecate circular-functions@"*" "renamed to revivify - see https://github.com/slashman/circular"`
   — this covers all four published versions and needs no new publish. It produces both
   an install-time warning and a banner on the npm page.
3. Rename the GitHub repo to `revivify` (GitHub keeps redirects), update `repository`
   and `homepage` in `package.json`
4. Change Emerald Woods from `file:../circular` to `"revivify": "^1.0.0"`

**No compatibility shim package.** One was built and deleted: `npm deprecate` already
does the job, and the decision was to change imports rather than avoid friction.

---

## Decisions worth remembering

**`_c` is gone, not deprecated.** It was the library's internal bookkeeping; code
outside the library reading it was reaching into internals, so v1 owes it nothing.
Identity now lives in an internal `Map` keyed by object reference. Nothing is ever
written to user objects.

**The legacy reader is a separate entry point, not core.** `revivify/compat` exports
only `readLegacy` and `isLegacyDocument`. The old *API* (`registerClass`,
`register('Tag')`, `setSafe`, `serialize`) is gone entirely. Core dropped from 1,253 to
939 lines. A subpath is safe where a separate package was not — the reader is a pure
stateless function, so there's no risk of two registries diverging.

**`prepare` stayed.** It is a real serialization hook, not a compatibility artifact, and
Emerald Woods has five of them. Removing it would have broken the game's ability to
*write* saves.

**Pin wire tags.** `register(Player)` defaults the tag to `Player.name`, which minifiers
rewrite. Emerald Woods has no terser config, so production builds could mangle names and
break every save. Every migrated call passes `{ name: 'Tag' }` explicitly.

**Constructors don't run on load.** Instances come from `Object.create(prototype)`, so
classes with required arguments work and constructor defaults can't overwrite saved
state. Use `construct` if you genuinely need the constructor.

### The prepare-ordering bug

Worth understanding, because it nearly shipped as silent data loss.

0.0.5 called `_prepareObject()` **before** walking an object's fields. The rewrite called
`prepare()` **after** capturing `Object.keys`. Emerald Woods' `Level.prepare()` calls
`prepareCircularData()`, which assigns `serializedItemsDictionary` as a side effect — and
since `items` is transient, that dictionary is the only record of every item on a level.
Under the wrong ordering the first save would have dropped all 6,600 items and later
saves would have written stale ones.

Fixed in `src/serialize.ts` (the hook now runs before capture), covered by six tests in
`test/prepare.test.ts`. No synthetic test had a `prepare` hook with side effects; only
the real model surfaced it. Worth remembering when adding hooks: **run user hooks before
snapshotting state, not after.**

---

## Known rough edges

- **Emerald Woods gets no type safety from revivify.** All 14 imports are
  `const circular = require('revivify')`, which TypeScript types as `any`. Switching to
  `import circular from 'revivify'` would give real checking, including `transients`
  validated against each class's fields. This is why a `register(undefined, ...)` typo
  slipped through the migration and had to be caught by reading the diff.
- **`Game` is registered twice** in Emerald Woods — module-level at `Game.ts:261` and
  again inside `init()` at `:138`. That mirrors the original (the init-time one won and
  had no class, which is why saved games used to restore as plain objects). Both now
  register the real class; the init-time one still wins. Harmless, worth collapsing.
- **`Item.prepare` emits `containedLiquidId: undefined`** for all 6,713 items. 0.0.5
  dropped undefined keys per JSON semantics; v1 preserves `undefined` faithfully.
  Correct but wasteful — returning `{}` when there's no liquid would shrink saves.
- **OpenArthurianX6 and Ananias are not migrated.** OAX6 is on 0.0.4 with 16 sites and
  a `src/js/circular-functions.d.ts` that must be **deleted**, not renamed, or its
  `declare module` shadows the real types. Ananias is on 0.0.3 with 20 sites, plain JS,
  and no root `package.json` (it lives in `src/js/`). The 0.0.3 and 0.0.5 wire formats
  are identical — only the `prepare` hook was added between them — so `readLegacy`
  handles both, though no 0.0.3 save has been tested.

---

## Blog posts

A draft exists for post 1 (the modernization and rename), ending on "old save files
still load" as deliberate setup. Post 2 would cover pulling compat out into a subpath,
migrating a real game, and the prepare-ordering bug.

Useful stat, from `npx how-many-days` in this repo: **10 days of work across 3,060
days**, 25 commits, longest streak 2 days. The "3 authors" figure is one person under
three email addresses.
