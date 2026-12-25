# API reference

- [Quick reference](#quick-reference)
- [Getting an instance](#getting-an-instance)
- [Registering types](#registering-types)
- [Saving](#saving)
- [Loading](#loading)
- [Errors](#errors)
- [Wire format](#wire-format)
- [Limitations](#limitations)
- [revivify/compat](#revivifycompat)

## Quick reference

```ts
import circular, { Circular, CircularError, formatPath } from 'revivify'
import { readLegacy, isLegacyDocument } from 'revivify/compat'
```

| Member | Signature | What it does |
| ------ | --------- | ------------ |
| `circular` | `Circular` | Shared instance; the default export |
| `new Circular()` | `() => Circular` | An isolated type registry |
| `.register` | `(Class, options?) => this` | Record how to save and rebuild a class |
| `.registerAll` | `(Iterable<Class>) => this` | Register several, each tagged by its own name |
| `.isRegistered` | `(Class \| string) => boolean` | Is this class or tag known? |
| `.registeredTags` | `() => string[]` | Every registered tag; useful when debugging |
| `.stringify` | `(value, options?) => string` | Serialize to JSON |
| `.toDocument` | `(value, options?) => Document` | Serialize to a plain object instead of a string |
| `.parse` | `<T>(json, ctx?, options?) => T` | Rebuild from JSON; `ctx` reaches every `revive` |
| `.fromDocument` | `<T>(doc, ctx?, options?) => T` | Rebuild from an already-parsed document |
| `.clear` | `() => this` | Forget every registered type |
| `CircularError` | `extends Error` | Every failure; carries `.path` where applicable |
| `formatPath` | `(path, root?) => string` | Render a graph path as `a.b[0].c` |
| `readLegacy` | `(string \| object) => Document` | Convert one pre-1.0 document |
| `isLegacyDocument` | `(parsed) => boolean` | Is this a pre-1.0 document? |

**`register` options** — all optional:

| Option | Type | Purpose |
| ------ | ---- | ------- |
| `name` | `string` | Wire tag. Defaults to `Class.name`; **pin it** if you minify |
| `transients` | `string[]` | Fields never written |
| `revive` | `(obj, ctx) => void` | Runs after the *whole* graph is rebuilt |
| `construct` | `(raw) => obj` | Build the instance yourself; `raw` holds its primitive fields |
| `prepare` | `(obj) => unknown` | Derived data, saved as `__serialData`. Runs **before** fields are read |

**`stringify`/`toDocument` options:** `unregistered: 'throw' | 'plain'` (default `throw`),
`onFunction: 'skip' | 'throw'` (default `skip`).

**`parse`/`fromDocument` options:** `unknownType: 'throw' | 'plain'` (default `throw`).

Things that surprise people: constructors do **not** run on load; a transient reads as
`undefined` unless `revive` sets it; plain objects need no registration at all; private
`#fields` cannot be saved. See [Limitations](#limitations).

## Getting an instance

```ts
import circular, { Circular } from 'revivify'
```

The default export is a shared `Circular` instance. Construct your own when you need an
isolated type registry:

```ts
const saves = new Circular()
```

Registries never merge. A type registered on one instance is invisible to another.

### Module formats

| How you load it | What you get |
| --------------- | ------------ |
| `import circular from 'revivify'` | the shared instance |
| `import { Circular } from 'revivify'` | the class |
| `const circular = require('revivify')` | the shared instance, with the named exports attached (`circular.Circular`, `circular.CircularError`, …) |
| `const { Circular } = require('revivify')` | the class |
| `<script src="dist/revivify.global.js">` | global `revivify`; use `revivify.Circular` or `revivify.default` |

The CJS entry returns the instance itself rather than a namespace object, matching the
shape `circular-functions` had. One consequence: in **TypeScript** with `require()`, the inferred type is the
namespace rather than the instance — use `import circular from 'revivify'` instead,
which is correct in both type and runtime.

---

## Registering types

### `register(Class, options?): this`

Records how to save and rebuild instances of `Class`. Returns the instance, so calls
chain.

```ts
circular
  .register(Level)
  .register(Player, { transients: ['sprite'] })
```

#### `options.name`

`string` — the tag written to the wire. Defaults to `Class.name`.

Pin it for anything you persist. Renaming the class, or minifying it in a production
build, otherwise changes the tag and old documents stop loading.

```ts
circular.register(Hero, { name: 'Player' })
```

#### `options.transients`

`string[]` — fields never written. In TypeScript these are checked against the class's
own field names.

```ts
circular.register(Player, { transients: ['sprite', 'socket'] })
```

On load a transient field is absent, so it reads as `undefined` unless a `revive` hook
sets it.

#### `options.revive`

`(instance, ctx) => void` — called once per restored instance, **after the whole graph
is rebuilt**, so every reference is already resolved. `ctx` is the second argument
passed to [`parse`](#parsejson-ctx-options-t).

```ts
circular.register(Player, {
  transients: ['sprite'],
  revive(player, engine) {
    player.sprite = engine.createSprite(player.race)
  },
})
```

Hooks run in the order objects appear in the document. Use it to rebuild transients,
re-subscribe to events, or migrate old field layouts.

#### `options.construct`

`(raw) => instance` — builds the instance yourself. `raw` holds the saved fields that
need no reference resolution (primitives, `undefined`, `BigInt`, and the special
numbers); reference-valued fields are assigned afterwards, which is what keeps cycles
working.

```ts
circular.register(Sword, { construct: (raw) => new Sword(raw.label) })
```

Without it, instances are created with `Object.create(Class.prototype)` and the
constructor never runs — which is usually what you want, since a constructor would
overwrite saved state with fresh defaults.

#### `options.prepare`

`(instance) => unknown` — computes extra data to store alongside the instance, written
as the `__serialData` field. Use it for derived state that is cheaper to recompute than
to keep live; a `revive` hook reads it back off the restored object.

```ts
circular.register(Level, {
  transients: ['cells'],
  prepare: (level) => ({ cellIds: level.cells.map((c) => c.id) }),
  revive(level, world) {
    level.cells = level.__serialData.cellIds.map((id) => world.cell(id))
    delete level.__serialData
  },
})
```

### `registerAll(classes): this`

```ts
circular.registerAll([Game, Level, Player, Item])
```

### `isRegistered(ClassOrName): boolean`

### `registeredTags(): string[]`

Every registered wire tag. Useful when debugging an `Unknown type` error.

### `clear(): this`

Forgets every registered type.

---

## Saving

### `stringify(value, options?): string`

Serializes any value — object, array, primitive — to a JSON string.

```ts
const json = circular.stringify(game)
```

#### `options.unregistered`

`'throw' | 'plain'`, default `'throw'`.

What to do with a class instance whose type was never registered. The default catches
the missing `register` call up front; `'plain'` writes it as a plain object, which loads
without its prototype.

#### `options.onFunction`

`'skip' | 'throw'`, default `'skip'`.

Function-valued *properties*. Skipping matches pre-1.0 behavior and is almost always
right: methods live on the prototype and are restored with it, so this only affects
per-instance callbacks, which a `revive` hook should reattach. `'throw'` is useful for
auditing what your graph actually contains.

### `toDocument(value, options?): Document`

The plain-object document instead of a string — for IndexedDB, `postMessage`, or your
own encoding (MessagePack, CBOR) on top.

```ts
await store.put(circular.toDocument(game), 'save-1')
```

---

## Loading

### `parse(json, ctx?, options?): T`

Rebuilds a graph from a string produced by `stringify`. Pre-1.0 documents are not read
here — convert them first with [`revivify/compat`](#revivifycompat); passing one to
`parse` produces an error saying so.

```ts
const game = circular.parse<Game>(saveFile, spriteEngine)
```

- `ctx` — passed to every `revive` hook. Use an object when you need to pass several
  things.
- Returns `unknown` unless you supply a type argument.

#### `options.unknownType`

`'throw' | 'plain'`, default `'throw'`.

What to do with a wire tag no registered type claims — usually a class renamed or
removed since the document was written. The error names the missing tag and lists the
registered ones. `'plain'` loads those objects as plain data instead of failing.

### `fromDocument(document, ctx?, options?): T`

Same, from an already-parsed document.

---

## Errors

Every failure throws `CircularError`, which extends `Error`. Where a failure is tied to
a specific value, the message and the `path` property say where it is:

```ts
import { CircularError } from 'revivify'

try {
  circular.stringify(game)
} catch (error) {
  if (error instanceof CircularError) {
    error.message // 'Cannot serialize an instance of "Icon": … at <root>.player.inventory[0].icon'
    error.path //  '<root>.player.inventory[0].icon'
  }
}
```

`formatPath(path, root?)` is exported if you want to render a path yourself.

---

## Wire format

A document is:

```jsonc
{
  "v": 1,
  "root": <slot>,
  "refs": { "1": { "t": "Player", "d": { "name": "Slash", "level": [0, 2] } } }
}
```

Every object, array, `Map`, `Set` and other reference-identity value is hoisted into
`refs` under a numeric id. Anything pointing at one stores a **slot** instead.

A slot is either a JSON primitive, stored literally, or a short array acting as a
sentinel. Because user arrays always live in `refs`, an inline array in a slot position
is unambiguously a sentinel — no key escaping is ever needed.

| Slot            | Meaning                                        |
| --------------- | ---------------------------------------------- |
| `"x"` `1` `true` `null` | the value itself                       |
| `[0, id]`       | reference to `refs[id]`                        |
| `[1]`           | `undefined`                                    |
| `[2, "123"]`    | `BigInt`                                       |
| `[3, "NaN"]`    | `NaN`, `Infinity`, `-Infinity`, or `-0`        |

Ref entries are `{ t, d }`, where `t` is a built-in tag or a registered class name:

| Tag             | `d` payload                          |
| --------------- | ------------------------------------ |
| `@o`            | `{ [key]: slot }` — plain object      |
| `@o0`           | same, null prototype                 |
| `@a`            | `slot[]`                             |
| `@ax`           | `{ i: slot[], p: { [key]: slot } }` — array with extra properties |
| `@m`            | `[slot, slot][]`                     |
| `@s`            | `slot[]`                             |
| `@d`            | epoch ms, or `null` for an invalid date |
| `@re`           | `[source, flags]`                    |
| `@ta:Int32Array`| element array                        |
| `@ab`           | byte array                           |
| *class name*    | `{ [key]: slot }`                    |

Ids are assigned per document in traversal order, so serializing the same graph twice
produces byte-identical output.

The format is versioned by `v`. v1 always writes v1 and reads both v1 and the pre-1.0
format.

---

## Limitations

**Not serialized.** Function properties and symbol-keyed properties are skipped (a
symbol *value* throws). Private class fields (`#x`) are neither enumerable nor settable
from outside, so they cannot be saved or restored — use a normal field, or rebuild them
in `revive`. `WeakMap`, `WeakSet`, `Promise`, DOM nodes and similar host objects are not
supported; mark them `transient`.

**Own enumerable properties only.** Prototype getters and setters are not saved, which
is usually right — they're derived. An accessor defined on the *instance* is read once
and saved as plain data, and restores as a plain field, losing the accessor.

**Sparse arrays.** Holes become `undefined`. `[1, , 3]` restores as `[1, undefined, 3]`,
with the same length.

**`RegExp.lastIndex`** is not preserved; a restored regex starts at 0.

**Proxies** are traversed as their target and restore as ordinary objects.

**Constructors do not run** unless you supply `construct`. Field initializers and
constructor side effects don't happen on load.

**Class name tags.** The default tag is `Class.name`, which minifiers rewrite. Pin
`name` for anything you persist.

---

## revivify/compat

A separate entry point holding the one-time reader for pre-1.0 `circular-functions`
documents. Nothing in the main entry point references it, so it tree-shakes away
completely for projects that never had old files.

### `readLegacy(source): Document`

Converts a pre-1.0 document — a JSON string or an already-parsed object — into a current
{@link Document}, ready for `fromDocument`.

```js
import circular from 'revivify'
import { readLegacy } from 'revivify/compat'

const value = circular.fromDocument(readLegacy(json), ctx, { unknownType: 'plain' })
```

The conversion is purely structural and needs no knowledge of your classes: a pre-1.0
document carries each object's type tag in its own `_c` field. Type tags are preserved,
so anything you register comes back as a real instance.

`{ unknownType: 'plain' }` is usually wanted, because pre-1.0 code often tagged plain
objects that you no longer register.

`_c` is not carried forward. It was the library's internal bookkeeping.

### `isLegacyDocument(parsed): boolean`

True for a parsed pre-1.0 document. Use it to branch between old and new saves during a
migration release.

### The old API

`register('TypeString')`, `registerClass`, `serialize`, `setSafe`, `currentId` and
`showWarnings` were removed in 1.0. See [MIGRATION.md](./MIGRATION.md) for the
replacements. Passing a pre-1.0 document to `parse` produces an error naming
`readLegacy` rather than a confusing parse failure.
