# Migrating from circular-functions

`circular-functions` is now **revivify**, and 1.0 is a clean break: the old `_c`-based
API is gone rather than deprecated. In exchange, your model classes stop carrying
serializer bookkeeping entirely.

Old **save files** are not stranded — [`revivify/compat`](#converting-old-save-files)
reads them, so you convert once and never think about it again.

```bash
npm uninstall circular-functions
npm install revivify
```

---

## The code changes

Six mechanical edits. Nothing here requires thought about *how* your graph is shaped.

### 1. The import

```diff
- const circular = require('circular-functions')
+ const circular = require('revivify')
```

`require('revivify')` returns the shared instance, exactly as before.

### 2. Delete `_c` from your constructors

This is the point of the whole release. v1 tracks object identity internally, so nothing
is written to your objects.

```diff
  class TamingModel {
-     private _c: any
      constructor(game, being) {
-         this._c = circular.register('TamingModel')
          this.being = being
      }
  }
```

`circular.register('SomeString')` no longer exists, so anything you miss fails loudly at
construction rather than silently.

### 3. `registerClass` becomes `register`

```diff
- circular.registerClass('TamingModel', TamingModel)
+ circular.register(TamingModel, { name: 'TamingModel' })
```

**Keep passing the tag.** `register(TamingModel)` alone would default the tag to
`TamingModel.name`, which changes what lands in your save files if the old typeId
differed — and which a minifier can rewrite in production builds. Passing the same
string you used before makes the conversion provably neutral.

### 4. `transients` takes an array

```diff
- transients: { sprite: true, socket: true }
+ transients: ['sprite', 'socket']
```

In TypeScript these are now checked against the class's own fields, so a typo is a
compile error rather than a field that quietly stops being saved.

### 5. `reviver` becomes `revive`

```diff
- reviver(object, data) { ... }
+ revive(object, ctx) { ... }
```

Same signature. One real behavior change in your favour: revive hooks now run **after
the entire graph is rebuilt**, so reading across the graph from inside one is safe. They
used to run mid-construction, where a reference might still be half-populated.

### 6. Delete `setSafe` and untyped `registerClass`

```diff
- this.paintColor = { _c: circular.setSafe(), r, g, b }
+ this.paintColor = { r, g, b }
```

Plain objects need no registration at all now, so both of these disappear:

```diff
- circular.registerClass('Level.serializedItemsDictionary')
- circular.registerClass('Game', undefined, { transients: { ... } })
```

`registerClass` with no class existed to tag plain objects so the old cycle checker
would skip them. v1 handles every object structurally, so there is nothing to tag.

### Also renamed

| Pre-1.0 | v1 |
| ------- | -- |
| `circular.serialize(x)` | `circular.stringify(x)` |
| `circular.parse(json, data)` | `circular.parse(json, ctx)` — unchanged |
| `circular.classes` | `circular.registeredTags()` |
| `circular.currentId`, `showWarnings` | gone |

`prepare` is unchanged and still supported — it is a genuine serialization hook, not a
compatibility artifact. Its output still arrives as `__serialData` for `revive` to read.

---

## Converting old save files

`revivify/compat` exports one function. It converts a pre-1.0 document into the current
format, and it needs no knowledge of your classes — a pre-1.0 file is self-describing,
carrying each object's type tag in its own `_c` field.

```js
import circular from 'revivify'
import { readLegacy, isLegacyDocument } from 'revivify/compat'

function load(json) {
  const parsed = JSON.parse(json)
  const value = isLegacyDocument(parsed)
    ? circular.fromDocument(readLegacy(parsed), ctx, { unknownType: 'plain' })
    : circular.parse(json, ctx)

  save(value) // write it back, now in the current format
  return value
}
```

`{ unknownType: 'plain' }` matters here: pre-1.0 code often tagged plain objects that
you will no longer register, and this restores those as plain data instead of failing.
It is a blunt instrument — it also swallows a genuinely missing class — so use it for
the conversion and drop it afterwards.

Hand a pre-1.0 document to `circular.parse` directly and you get an error naming
`readLegacy`, not a confusing parse failure.

### If your users have save files

An offline script only converts files you can reach. Browser `localStorage`, mobile app
storage and cloud saves all live on your users' devices, so you need **one release that
ships `readLegacy`**, converting on load and writing back. Once your telemetry says the
old format is gone, delete the import and the code goes with it — `revivify/compat` is a
separate entry point, so it tree-shakes out completely.

### What conversion preserves

Verified against a real 32 MB save (82,311 objects, 45,698 references) by parsing it
with `circular-functions` 0.0.5 and with `readLegacy`, then comparing the two graphs
object by object:

- every field value
- **reference identity** — shared objects stay shared, cycles stay cycles
- type tags, so anything you register comes back as a real instance
- `prepare` output, already stored as a plain `__serialData` field

`_c` is the one thing deliberately dropped. It was the library's own bookkeeping;
reading it from application code was always reaching into internals.

The converted document is also about **36% smaller** than the original, since the old
format repeated `{type, uid}` metadata on every object.

---

## A full before/after

```js
// ---------- before ----------
var circular = require('circular-functions')

function Player(name, race) {
  this._c = circular.register('Player')
  this.name = name
  this.race = race
  this.sprite = null
}
Player.prototype.greet = function () { return this.name }

circular.registerClass('Player', Player, {
  transients: { sprite: true },
  reviver: function (player, engine) {
    player.sprite = engine.createSprite(player.race)
  },
})

var saved = circular.serialize(player)
var loaded = circular.parse(saved, spriteEngine)
```

```js
// ---------- after ----------
import circular from 'revivify'

class Player {
  constructor(name, race) {
    this.name = name
    this.race = race
    this.sprite = null
  }
  greet() { return this.name }
}

circular.register(Player, {
  name: 'Player',
  transients: ['sprite'],
  revive(player, engine) {
    player.sprite = engine.createSprite(player.race)
  },
})

const saved = circular.stringify(player)
const loaded = circular.parse(saved, spriteEngine)
```

---

## What you get for it

- TypeScript types, ESM + CJS, no dependencies
- `Map`, `Set`, `Date`, `RegExp`, `BigInt`, typed arrays, `undefined`, `NaN`/`±Infinity`/`-0`
- Errors that name the offending field: `<root>.player.inventory[3].icon`
- Deterministic output — the same graph always produces the same bytes
- Constructors no longer run on load, so classes with required arguments work and
  defaults stop overwriting saved state
- Smaller files

---

## Getting help

If a save file that used to load doesn't, please
[open an issue](https://github.com/slashman/circular/issues) with the error and, if you
can share it, the file. Reading pre-1.0 documents is a supported feature of
`revivify/compat`, and a failure there is a bug.
