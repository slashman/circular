# Next steps

Where revivify 1.0 stands and what's left. Written to be readable cold, months later,
with no memory of the sessions that produced it.

## Status

| | |
| --- | --- |
| npm | **Published.** [`revivify@1.0.0`](https://www.npmjs.com/package/revivify) is live and `latest` |
| `circular-functions` | **Deprecated**, all four versions, pointing at revivify |
| Library | Branch `revivify-1.0`, pushed to `origin` |
| `master` | Untouched, still `940916f` — the branch is not merged |
| Tests | `npm run verify` green — 64 tests, 37 packaging checks, both examples |
| Emerald Woods | Migration on its own `revivify` branch, 52+ commits behind `master` |

The library is safe. Everything below is optional.

---

## 1. Release leftovers

Publishing is done. What remains is tidy-up:

- **Merge `revivify-1.0` into `master`** — the branch is pushed but `master` still holds
  the 2022 code.
- **Rename the GitHub repo** to `revivify` (GitHub keeps redirects), then update
  `repository` and `homepage` in `package.json`. They still point at `slashman/circular`.
- **Revoke the publish token** if it is still live, and re-scope any replacement to just
  `revivify` — the broad scope was only needed to create the package.
- **Check your npm 2FA.** It was disabled during the 1.0.0 release and should be
  re-enrolled.

### Publishing again: read this first

Releasing 1.0.0 cost an hour, entirely on npm account plumbing. The cause is worth
recording:

**A security key cannot publish from the npm CLI.** npm 11.6.2 contains no WebAuthn code
at all — `npm publish` only accepts a typed TOTP string via `--otp`. Meanwhile npm's web
UI now offers security keys as the 2FA method. The two do not meet.

The supported bridge is the one named in npm's own 403: a **granular access token with
"bypass 2FA" enabled**. Create it on npmjs.com, put it in `~/.npmrc` as
`//registry.npmjs.org/:_authToken=`, and publish normally. For a brand-new package the
token must be scoped to **all packages**, since a package-scoped token cannot create one
that does not exist yet.

Things that do **not** work, all tried: `npm login` (a web session token does not satisfy
the write requirement), setting 2FA to `auth-only`, and disabling 2FA entirely — npm
requires 2FA-or-token for publishing regardless of account setting.

Also: a brand-new package first appears on the registry as a `0.0.0-stage` placeholder
while npm processes it. That is normal; it resolved in about 60 seconds.

## 2. Emerald Woods (optional, and getting harder)

The migration lives on the `revivify` branch at `dc7eb8d WIP: revivify migration`. It
forked at `a5d4848`, and **master is now 52 commits ahead** — it was 36 earlier the same
day, so the gap is widening in real time.

This is a **rebase, not a merge**. The mechanical parts re-apply cleanly; two things do
not:

- **`Persistence.js` became `Persistence.ts`** and grew by ~141 lines, with Electron
  `fs`/`zlib` save paths. That is exactly the file the `readLegacy` branch was added to,
  so that edit must be redone by hand against a very different file.
- **`BeingOnInventory`** is a new serializable class with its own `registerClass` and
  `_c` constructor line. It did not exist at migration time and is unmigrated.

Classes with registrations or `prepare` hooks that have changed since the fork:
`Player`, `Item`, `Level`, `TamingModel`, `Being`, `Game`.

Given the drift, the honest options are to rebase soon, or to treat the branch as a
reference and redo the migration from scratch when the time comes. It is roughly an
hour either way, most of it `Persistence`.

**The library does not depend on this.** The game was the proving ground, and it already
served that purpose — see [What's verified](#whats-verified).

If you do rebase, the game needs `"revivify": "file:../circular"` and a
`npm run build` in this repo first, since it resolves through a symlink. Do not commit
that dependency line.

---

## 3. The hardcore save file (optional)

A plan to build a save exercising the weird corners. It already paid for itself once by
finding the [prepare-ordering bug](#the-prepare-ordering-bug), so it may still be worth
finishing.

> **The original save file is gone.** `ew_saveGame.b64` (32 MB decoded, 45,698
> references) was deleted. The harness that consumed it survives as
> `scripts/validate-legacy-save.mjs`, but it has no input. Since Emerald Woods `master`
> is still on circular-functions 0.0.5, any save made today is a genuine pre-1.0 file.

### Dumping a save

Run in the game's devtools console. Downloads to `~/Downloads` as raw little-endian
UTF-16 bytes, which the harness reads directly:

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

### Validating it

```bash
node --max-old-space-size=8192 scripts/validate-legacy-save.mjs ~/Downloads/ew_saveGame.b64
```

Parses with the real 0.0.5 release (pulled from this repo's git history) and with
`readLegacy`, compares the graphs object-by-object including reference identity,
round-trips through the v1 format, and checks determinism.

### Coverage worth aiming for

The old save already exercised: 512x512x2 nested `cellIds`, thousands of `currentsMask`
/ `dryMap` / `flooring` entries rebuilt into `Map`s, waypoints (`setSafe` objects inside
a Map), 26,215 `setSafe` objects, 236 Being/TamingModel cycles, stacked items, recipes
via `__serialData`, and 6,600 items in `serializedItemsDictionary`.

It did **not** cover these — play them to fill the gaps, most valuable first:

| Gap | How | Why it matters |
| --- | --- | --- |
| Painted items and plants | Paint **two items with the same paint**, plus a plant | `paintColor` is a single shared object from the item store. 0.0.5 inlined `setSafe` objects separately at each site, so each item got its own copy on load; v1 preserves shared identity, so both now point at the *same* object. A genuine semantic change — if anything mutates a paintColor it would bleed across items. |
| Item with contained liquid | Fill a bottle | `Item.prepare` returns `containedLiquidId: containedLiquid?.id`; 0 of 6,713 items exercised the populated branch |
| A tamed creature | Tame something | 236 `TamingModel`s existed, none tamed |
| paintMask / damagedTiles / miningMask | Paint a wall, damage a tile, mine | 3 of the 7 Map-rebuilt dictionaries were empty |
| A second level | Enter a cave and return | `World.levels` had one entry; cross-level shared references untested |

---

## What's verified

- **64 unit tests**, ~96% coverage on `src/`
- **37 packaging checks** (`npm run verify:dist`) — `exports` map, the `./compat`
  subpath, types, CJS interop, and that the legacy API is *absent* from the main entry
- **A real 32 MB save** (82,311 objects, 45,698 references) converted identically to
  circular-functions 0.0.5, including reference identity; round-tripped losslessly;
  re-saved deterministically; 36% smaller
- **Consumer install** — packed tarball installed into scratch TS-ESM and CJS projects
- **Emerald Woods** typechecked and built against the migration; a simulated
  `loadIntoGame` restored every type with correct counts and 26,185 `__serialData`
  carriers
- **The published package**, installed clean from the registry into an empty project:
  ESM and CJS entries, named exports, prototype restoration, cycles, transients,
  revivers, `Map`/`Set`/`Date`, the `./compat` subpath, and all four type declarations

Never verified: the game actually **running** on revivify. That exercises the five
`prepare` hooks and the real revivers against `ItemsStore` / `racesStore` /
`recipesStore`. Automated checks used stub classes.

---

## Decisions worth remembering

**`_c` is gone, not deprecated.** It was the library's internal bookkeeping; code
outside the library reading it was reaching into internals. Identity now lives in an
internal `Map` keyed by object reference, and nothing is ever written to user objects.

**The legacy reader is a subpath, not core.** `revivify/compat` exports only
`readLegacy` and `isLegacyDocument` — 3.0 KB, contributing zero bytes to the main
bundle. The old *API* is gone entirely. Core is ~940 lines. Keeping it was reconsidered
and confirmed: it is already as separate as a separate package, costs new users nothing,
and the v0 format is frozen so it can never need maintenance.

**`prepare` stayed.** It is a real serialization hook, not a compatibility artifact, and
Emerald Woods has five. Removing it would break the game's ability to *write* saves.

**Pin wire tags.** `register(Player)` defaults the tag to `Player.name`, which minifiers
rewrite. Emerald Woods has no terser config, so production builds could mangle names and
break every save. Every migrated call passes `{ name: 'Tag' }` explicitly.

**Constructors don't run on load.** Instances come from `Object.create(prototype)`, so
classes with required arguments work and defaults can't overwrite saved state. Use
`construct` when you genuinely need the constructor.

### The prepare-ordering bug

Worth understanding, because it nearly shipped as silent data loss.

0.0.5 called `_prepareObject()` **before** walking an object's fields. The rewrite called
`prepare()` **after** capturing `Object.keys`. Emerald Woods' `Level.prepare()` calls
`prepareCircularData()`, which assigns `serializedItemsDictionary` as a side effect — and
since `items` is transient, that dictionary is the only record of every item on a level.
Under the wrong ordering, the first save would have dropped all 6,600 items and later
saves would have written stale ones.

Fixed in `src/serialize.ts`, covered by six tests in `test/prepare.test.ts`, and recorded
as an invariant in [AGENTS.md](./AGENTS.md). No synthetic test had a `prepare` hook with
side effects; only the real model surfaced it. The general lesson: **run user hooks
before snapshotting state, not after.**

---

## Known rough edges

- **Emerald Woods gets no type safety from revivify.** Its imports are
  `const circular = require('revivify')`, which TypeScript types as `any`. Switching to
  `import circular from 'revivify'` would give real checking, including `transients`
  validated against each class's fields. This is why a `register(undefined, ...)` typo
  slipped through the migration and had to be caught by reading the diff.
- **`Game` is registered twice** in the migrated branch — module-level and again inside
  `init()`. That mirrors the original (the init-time one won and had no class, which is
  why saved games used to restore as plain objects). Harmless, worth collapsing.
- **`Item.prepare` emits `containedLiquidId: undefined`** for every item. 0.0.5 dropped
  undefined keys per JSON semantics; v1 preserves `undefined` faithfully. Correct but
  wasteful — returning `{}` when there's no liquid would shrink saves.
- **OpenArthurianX6 and Ananias are not migrated.** OAX6 is on 0.0.4 with 16 sites and a
  `src/js/circular-functions.d.ts` that must be **deleted**, not renamed, or its
  `declare module` shadows the real types. Ananias is on 0.0.3 with 20 sites, plain JS,
  and no root `package.json` (it lives in `src/js/`). The 0.0.3 and 0.0.5 wire formats
  are identical — only the `prepare` hook was added between them — so `readLegacy`
  handles both, though no 0.0.3 save has been tested.

---

## Blog posts

Post 1 (the modernization and rename) has a full draft, ending on "old save files still
load" as deliberate setup. Post 2 would cover pulling compat out into a subpath,
migrating a real game, and the prepare-ordering bug.

Useful stat, from `npx how-many-days` in this repo: **10 days of work across 3,060
days**, 25 commits, longest streak 2 days. The "3 authors" figure is one person under
three email addresses.
