# Tutorial: building a save system

This walks through persisting a small game from nothing to a working save/load cycle,
including the parts that trip people up: cycles, runtime-only fields, and classes that
refuse to be constructed without arguments.

Everything here runs. The finished version is in
[`examples/save-game/index.js`](./examples/save-game/index.js).

1. [The problem](#1-the-problem)
2. [Saving the graph](#2-saving-the-graph)
3. [Fields that must not be saved](#3-fields-that-must-not-be-saved)
4. [Rebuilding them on load](#4-rebuilding-them-on-load)
5. [Saving something other than the field itself](#5-saving-something-other-than-the-field-itself)
6. [Constructors that need arguments](#6-constructors-that-need-arguments)
7. [Maps, Sets, Dates and friends](#7-maps-sets-dates-and-friends)
8. [Keeping saves loadable as your code changes](#8-keeping-saves-loadable-as-your-code-changes)

---

## 1. The problem

Here is a game object holding a level and a player. The player also knows which level
they're standing in.

```js
class Game {
  constructor() {
    this.currentLevel = null
    this.player = null
  }
}

class Level {
  constructor(name) {
    this.name = name
  }
}

class Player {
  constructor(name) {
    this.name = name
    this.currentLevel = null
  }
  greet() {
    return `${this.name} is in ${this.currentLevel.name}`
  }
}

const game = new Game()
game.currentLevel = new Level('Dungeon')
game.player = new Player('Slash')
game.player.currentLevel = game.currentLevel
```

Saving that ought to be one line:

```js
localStorage.setItem('game', JSON.stringify(game))
```

It isn't:

```
TypeError: Converting circular structure to JSON
```

`JSON.stringify` walks the object depth-first. It reaches `game.currentLevel`, then
`game.player`, then `game.player.currentLevel` — which is the level it has already
visited. It has no way to write "the thing I wrote earlier", so it refuses.

There's a second problem hiding behind the first. Even if you break the cycle, what
`JSON.parse` hands back is a plain object. `loaded.player.greet` is `undefined` — the
prototype is gone, and with it every method your model had.

## 2. Saving the graph

Register the classes once, then save and load:

```js
import circular from 'revivify'

circular.register(Game)
circular.register(Level)
circular.register(Player)

localStorage.setItem('game', circular.stringify(game))

const loaded = circular.parse(localStorage.getItem('game'))

loaded.player.greet() //  'Slash is in Dungeon'
loaded.player instanceof Player //  true
loaded.player.currentLevel === loaded.currentLevel //  true
```

That last line is the important one. The level was referenced from two places, and it
came back as **one** object referenced from two places — not two copies that drift apart
the moment you mutate one.

Your classes were not modified. `register` only records how to rebuild them, and each
call is independent, so you can register them wherever the classes are defined:

```js
// level.js
import circular from 'revivify'
export class Level { /* … */ }
circular.register(Level)
```

### How it works

revivify assigns every object an id at save time and writes a flat table:

```json
{
  "v": 1,
  "root": [0, 1],
  "refs": {
    "1": { "t": "Game", "d": { "currentLevel": [0, 2], "player": [0, 3] } },
    "2": { "t": "Level", "d": { "name": "Dungeon" } },
    "3": { "t": "Player", "d": { "name": "Slash", "currentLevel": [0, 2] } }
  }
}
```

Nothing is nested, so nothing can recurse forever. `[0, 2]` means "a reference to
object 2", and both the game and the player hold that same reference. On load, each
entry is turned into an instance of the class named by `t`, and then the references are
wired up — which is why cycles come back correctly.

The ids are assigned per document, so saving the same graph twice produces byte-identical
output.

## 3. Fields that must not be saved

Real objects hold things that make no sense on disk. Say the player has a `sprite`,
created by your rendering engine from the player's race:

```js
class Player {
  constructor(name, race) {
    this.name = name
    this.race = race
    this.currentLevel = null
    this.sprite = null // a texture, created at runtime
  }
}
```

Writing a texture into a save file is pointless at best. Mark it transient:

```js
circular.register(Player, {
  transients: ['sprite'],
})
```

Now `sprite` is never written. In TypeScript, `transients` is checked against the
class's fields, so a typo or a rename fails the build instead of quietly saving
something you meant to skip.

## 4. Rebuilding them on load

A skipped field is `undefined` after loading, which is rarely what you want. A `revive`
hook runs after loading and puts it back:

```js
circular.register(Player, {
  transients: ['sprite'],
  revive(player, engine) {
    player.sprite = engine.createSprite(player.race)
  },
})
```

The second argument is the **context** — whatever you pass as the second argument to
`parse`. It's how a reviver reaches runtime services without importing them:

```js
const game = circular.parse(saveFile, spriteEngine)
```

Pass an object when you need several:

```js
const game = circular.parse(saveFile, { sprites, audio, config })

circular.register(Player, {
  transients: ['sprite'],
  revive(player, { sprites }) {
    player.sprite = sprites.createSprite(player.race)
  },
})
```

**Revive hooks run after the entire graph is rebuilt.** By the time yours is called,
every reference is resolved, so you can safely read across the graph:

```js
circular.register(Player, {
  revive(player) {
    // both of these are fully populated already
    player.currentLevel.occupants.includes(player) // true
  },
})
```

## 5. Saving something other than the field itself

`transients` drops a field and `revive` puts it back. But sometimes what you need on
load can't be derived from the rest of the object — you have to save *something*, just
not the field as it stands.

A level holds a grid of tile objects, each one a shared definition from a store.
Serializing them writes thousands of copies of a handful of definitions; serializing
nothing leaves you unable to rebuild the grid at all.

`prepare` computes what actually goes on disk. Its return value is stored as the
instance's `__serialData` field, and a `revive` hook reads it back:

```js
class Level {
  constructor() {
    this.map = [] // rows of Tile objects, shared from the Tiles store
  }
}

circular.register(Level, {
  transients: ['map'],
  prepare: (level) => ({
    cellIds: level.map.map((row) => row.map((tile) => tile.id)),
  }),
  revive(level) {
    level.map = level.__serialData.cellIds.map((row) =>
      row.map((id) => Tiles.get(id)),
    )
    delete level.__serialData
  },
})
```

A grid of thousands of tile objects becomes a grid of short ids. Deleting
`__serialData` at the end of `revive` is the usual tidy-up — nothing requires it, but
it keeps the restored object clean.

Reach for `prepare` when the saved form differs from the live form. If a field is
simply rebuildable from scratch — a sprite, a socket — `transients` plus `revive` is
enough on its own.

### The hook runs before the fields are read

`prepare` is called *before* the instance's own fields are collected. That means a hook
which assigns fields as a side effect has those saved too:

```js
circular.register(Level, {
  transients: ['items'],
  prepare(level) {
    // Assigned here, and still captured in this same save.
    level.itemsByPosition = Object.fromEntries(level.items)
    return { count: level.items.size }
  },
})
```

The ordering is deliberate, and worth knowing if you write a hook this way: were
`prepare` to run *after* the fields were read, `itemsByPosition` would be silently
missing from the first save and stale in every later one.

## 6. Constructors that need arguments

By default the constructor is **not** called. Instances are created from the prototype
and their saved fields are assigned directly. This is deliberate:

```js
class Player {
  constructor(name) {
    this.name = name
    this.hp = 100 // a fresh player starts at full health
  }
}
```

If the constructor ran during loading, it would reset `hp` to 100 and throw away the
saved value. It also means classes that *demand* arguments load fine:

```js
class Weapon {
  constructor(kind) {
    if (!kind) throw new Error('kind is required')
    this.kind = kind
  }
}

circular.register(Weapon)
circular.parse(circular.stringify(new Weapon('sword'))) // works
```

Sometimes you genuinely need the constructor — it computes a derived field, or
registers the instance somewhere. Use `construct`, which receives the saved fields that
don't require reference resolution:

```js
class Sword {
  constructor(label) {
    this.label = label
    this.slug = label.toLowerCase().replace(/\s+/g, '-') // derived
  }
}

circular.register(Sword, {
  construct: (raw) => new Sword(raw.label),
})
```

The remaining fields are assigned afterwards, so anything the constructor sets is
overwritten by the saved values — and cycles still resolve correctly, because the
instance exists before its references are filled in.

## 7. Maps, Sets, Dates and friends

These survive a round trip as themselves, including when they take part in cycles:

```js
class Player {
  constructor(name) {
    this.name = name
    this.stats = new Map([['hp', 20]])
    this.visited = new Set()
    this.lastSaved = new Date()
  }
}

const loaded = circular.parse(circular.stringify(player))

loaded.stats instanceof Map //  true
loaded.stats.get('hp') //  20
loaded.lastSaved instanceof Date //  true
```

Also handled: `RegExp`, `BigInt`, typed arrays, `ArrayBuffer`, null-prototype objects,
`undefined` as an actual property value, and the numbers JSON can't represent (`NaN`,
`±Infinity`, `-0`).

Object keys in a `Map` work too, and keep their identity:

```js
const byOwner = new Map([[player, ['torch']]])
const loaded = circular.parse(circular.stringify({ player, byOwner }))

;[...loaded.byOwner.keys()][0] === loaded.player // true
```

## 8. Keeping saves loadable as your code changes

The tag written into the file is the class name. Rename `Player` to `Hero` and every
existing save stops loading, with an error naming the tag it couldn't find and how to
put it back:

```
CircularError: Unknown type "Player" in document: no registered type claims that tag.
A renamed class, or a minifier rewriting class names, is the usual cause — pin the tag
with register(TheClass, { name: 'Player' }). …
```

If your saves outlive your refactors — and in a game they will — pin the tag:

```js
circular.register(Hero, { name: 'Player' }) // the file keeps saying "Player"
```

This matters for a second reason: minifiers rewrite class names. If you bundle for
production without pinning tags, saves written by a development build may not load in
production. Pin the tag on anything you persist.

To load a file containing types you have deliberately removed:

```js
circular.parse(saveFile, ctx, { unknownType: 'plain' })
```

Those objects come back as plain data rather than failing the whole load.

### Adding and removing fields

Fields are matched by name, so the common cases just work: a field added since the save
was written is simply absent (`undefined`), and a field you removed from the class is
still assigned but harmless. For anything more involved, version your saves and fix
them up in a `revive` hook:

```js
class Player {
  constructor() {
    this.version = 2
  }
}

circular.register(Player, {
  revive(player) {
    if (player.version === 1) {
      player.stats = new Map([['hp', player.hp]]) // hp moved into stats
      delete player.hp
      player.version = 2
    }
  },
})
```

---

## Where to go next

- [API.md](./API.md) — every option, the wire format, and the limitations
- [examples/save-game](./examples/save-game/index.js) — the finished version of this tutorial
- [examples/undo-redo](./examples/undo-redo/index.js) — snapshots for an undo stack
