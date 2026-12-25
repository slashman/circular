# revivify

**Save a whole object graph. Load it back with its behavior intact.**

`JSON.stringify` gives up the moment two of your objects point at each other, and even
when it doesn't, what comes back is inert data — plain objects where your class
instances used to be. revivify saves the graph *and* brings the objects back to life:
real instances, real prototypes, `instanceof` passing, methods callable.

```bash
npm install revivify
```

```js
import circular from 'revivify'

class Player {
  constructor(name) {
    this.name = name
    this.currentLevel = null
  }
  greet() {
    return `${this.name} is in ${this.currentLevel.name}`
  }
}

class Level {
  constructor(name) {
    this.name = name
    this.occupants = []
  }
}

circular.register(Player)
circular.register(Level)

const player = new Player('Slash')
const level = new Level('Dungeon')
player.currentLevel = level
level.occupants.push(player) //  ← player and level now point at each other

JSON.stringify(player) //  ✗ TypeError: Converting circular structure to JSON

const saved = circular.stringify(player) //  ✓
const loaded = circular.parse(saved)

loaded.greet() //  'Slash is in Dungeon'   ← the method still works
loaded instanceof Player //  true
loaded.currentLevel.occupants[0] === loaded //  true   ← the cycle survived
```

Nothing was added to `Player` or `Level`. You register the classes once; your model
code never has to know the serializer exists.

---

## Why this exists

Games, editors, and simulations keep their state as a live web of linked objects: the
player knows its level, the level knows its occupants, the item knows its owner. That
shape is the natural one to program against, and the worst one to persist.

The usual answers make you choose between two bad options — flatten your model into
DTOs and write mapping code by hand, or serialize it and get back data you have to
manually re-inflate into objects. revivify does the re-inflation for you, and gives you
hooks for the parts that can't be serialized at all.

**Transient fields** are skipped on the way out — the sprite, the socket, the DOM node,
the open file handle. **Revive hooks** rebuild them on the way in, with access to
whatever runtime services they need:

```js
circular.register(Player, {
  transients: ['sprite'], // never written to disk
  revive(player, engine) {
    // runs after the whole graph is rebuilt, so every reference already resolves
    player.sprite = engine.createSprite(player.race)
  },
})

const game = circular.parse(saveFile, spriteEngine) // ← passed to every revive hook
```

That combination — a graph of live instances, each able to rebuild its runtime-only
state on load — is what this library is for.

## How it compares

|                                     | revivify | flatted | devalue | superjson | `structuredClone` |
| ----------------------------------- | :------: | :-----: | :-----: | :-------: | :---------------: |
| Cyclic & shared references          |    ✅    |   ✅    |   ✅    |    ✅     |        ✅         |
| `Map` `Set` `Date` `RegExp` `BigInt`|    ✅    |   ❌    |   ✅    |    ✅     |        ✅         |
| Restores your class instances       |    ✅    |   ❌    |   ❌    |    ✅     |        ❌         |
| Transient (never-saved) fields      |    ✅    |   ❌    |   ❌    |    ❌     |        ❌         |
| Revive hooks, with a context object |    ✅    |   ❌    |   ❌    |    ❌     |        ❌         |
| Custom construction per class       |    ✅    |   ❌    |   ❌    |    ❌     |        ❌         |
| Output                              |   JSON   |  JSON   | JS/JSON |   JSON    |   in-memory only  |
| Dependencies                        |    0     |    0    |    0    |     1     |       built-in    |

**Use something else if:** you only need cycles in otherwise plain data (`flatted` is
smaller and faster), you're serializing framework state with no classes of your own
(`devalue`, `superjson`), or you just need an in-memory deep copy (`structuredClone` is
built in and needs no setup).

**Use revivify if** your objects have behavior and a lifecycle — things that must be
reconstructed, not merely decoded.

## What it handles

- Cyclic references, self-references, and shared references (an object referenced twice
  is stored once and comes back as one object, not two copies)
- Class instances, including inheritance, with prototypes restored
- `Map`, `Set`, `Date`, `RegExp`, `BigInt`, typed arrays, `ArrayBuffer`
- `undefined` as a real value, plus `NaN`, `±Infinity` and `-0`
- Null-prototype objects, and arrays carrying extra properties
- Classes whose constructors require arguments — the constructor is not called, so
  nothing overwrites your saved state (or supply a `construct` hook if you want it to)
- Reading save files written by `circular-functions` 0.0.x, via `revivify/compat`

## Documentation

- **[TUTORIAL.md](./TUTORIAL.md)** — build a save system from scratch, start to finish
- **[API.md](./API.md)** — full reference, wire format, and the known limitations
- **[MIGRATION.md](./MIGRATION.md)** — upgrading from `circular-functions`
- **[examples/](./examples)** — runnable: a save game, an undo/redo stack, a browser page

## TypeScript

Types ship with the package; there is nothing to install. `parse` takes the type you
expect:

```ts
import circular, { Circular, type TypeOptions } from 'revivify'

const game = circular.parse<Game>(saveFile)
//    ^? Game
```

`transients` is checked against the class's own fields, so a renamed or misspelled
field is a compile error rather than a silently unsaved one.

## Isolated registries

The default export is a shared instance, which is what most apps want. Create your own
when two parts of a program need separate type tables — plugins, tests, or two
different document formats:

```ts
import { Circular } from 'revivify'

const saves = new Circular()
const clipboard = new Circular()
```

## A note on renaming classes

The wire tag defaults to the class name, so renaming a class — or shipping a minifier
that mangles it — will stop old saves from loading. Pin the tag when that matters:

```js
circular.register(Player, { name: 'Player' })
```

## Migrating from circular-functions

This package was `circular-functions`. 1.0 is a clean break — the `_c` fields come out
of your constructors and the old API is gone rather than deprecated — but **old save
files are not stranded**:

```js
import circular from 'revivify'
import { readLegacy } from 'revivify/compat'

const game = circular.fromDocument(readLegacy(oldSaveJson), ctx, { unknownType: 'plain' })
```

`revivify/compat` converts a pre-1.0 document once, needing no knowledge of your
classes. It is a separate entry point, so projects that never had old files never pay
for it. The code changes are six mechanical edits — see
[MIGRATION.md](./MIGRATION.md).

## If 1.0 gives you trouble

The ideas here have been running in shipped games since 2014, but the **engine is a
fresh rewrite** and 1.0.0 is its first release. It is well covered — 64 tests, plus a
real 32 MB save file verified object-for-object against the old implementation — but
new code is new code, and the surface is still stabilising.

If you hit something, [open an issue](https://github.com/slashman/circular/issues). A
reproduction, or the document that fails to parse, is enormously helpful.

Meanwhile the previous implementation is still there and still works:

```bash
npm install circular-functions@0.0.5
```

It is deprecated — it will print a notice pointing here — but it is not unpublished and
will not be. Its source lives on the
[`circular-legacy`](https://github.com/slashman/circular/tree/circular-legacy) branch,
frozen at the 2022 release.

Two things worth knowing if you fall back:

- **Documents are not interchangeable.** revivify reads the old format through
  `revivify/compat`, but `circular-functions` cannot read anything revivify writes. If
  you have already saved in the new format, convert back before downgrading — or keep a
  copy of the originals until you are confident.
- **The APIs differ.** Going back means restoring the `_c` fields and `registerClass`
  calls described in [MIGRATION.md](./MIGRATION.md).

## Contributing

```bash
npm install
npm run verify    # typecheck + tests + build + packaging checks + examples
```

[AGENTS.md](./AGENTS.md) covers the layout and the invariants that aren't obvious from
reading one file.

## License

MIT © [Santiago Zapata](http://slashie.net)
