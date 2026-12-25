import { describe, expect, it, vi } from 'vitest'
import { Circular } from '../src/index.js'

class Level {
  occupants: Player[] = []
  exit: Level | null = null
  constructor(public name: string) {}

  describe(): string {
    return `Level ${this.name}`
  }
}

class Player {
  currentLevel: Level | null = null
  sprite: string | null = null
  constructor(
    public name: string,
    public race: string,
  ) {}

  greet(): string {
    return `${this.name} the ${this.race}`
  }
}

function makeCircular() {
  const c = new Circular()
  c.register(Level)
  c.register(Player, { transients: ['sprite'] })
  return c
}

describe('class instances', () => {
  it('restores the prototype so methods and instanceof survive', () => {
    const c = makeCircular()
    const player = new Player('Slash', 'human')
    player.currentLevel = new Level('Dungeon')
    player.currentLevel.occupants.push(player)

    const restored = c.parse<Player>(c.stringify(player))

    expect(restored).toBeInstanceOf(Player)
    expect(restored.greet()).toBe('Slash the human')
    expect(restored.currentLevel).toBeInstanceOf(Level)
    expect(restored.currentLevel!.describe()).toBe('Level Dungeon')
    expect(restored.currentLevel!.occupants[0]).toBe(restored)
  })

  it('never writes metadata onto the objects it serializes', () => {
    const c = makeCircular()
    const player = new Player('Slash', 'human')

    c.stringify(player)

    expect(Object.keys(player).sort()).toEqual(
      ['currentLevel', 'name', 'race', 'sprite'].sort(),
    )
    expect('_c' in player).toBe(false)
  })

  it('restores classes whose constructor requires arguments', () => {
    class Weapon {
      constructor(public kind: string) {
        if (!kind) throw new Error('kind is required')
      }
    }

    const c = new Circular()
    c.register(Weapon)

    const restored = c.parse<Weapon>(c.stringify(new Weapon('sword')))
    expect(restored).toBeInstanceOf(Weapon)
    expect(restored.kind).toBe('sword')
  })

  it('does not run the constructor, so defaults never overwrite saved state', () => {
    const spy = vi.fn()
    class Counter {
      value = 0
      constructor() {
        spy()
        this.value = 999
      }
    }

    const c = new Circular()
    c.register(Counter)
    const counter = new Counter()
    counter.value = 5
    spy.mockClear()

    const restored = c.parse<Counter>(c.stringify(counter))
    expect(restored.value).toBe(5)
    expect(spy).not.toHaveBeenCalled()
  })

  it('honors a construct hook for classes that need real construction', () => {
    class Sword {
      readonly slug: string
      durability = 100
      constructor(public label: string) {
        this.slug = label.toLowerCase().replace(/\s+/g, '-')
      }
    }

    const c = new Circular()
    c.register(Sword, { construct: (raw) => new Sword(raw.label as string) })

    const sword = new Sword('Rusty Blade')
    sword.durability = 12

    const restored = c.parse<Sword>(c.stringify(sword))
    expect(restored).toBeInstanceOf(Sword)
    expect(restored.slug).toBe('rusty-blade')
    expect(restored.durability).toBe(12)
  })

  it('handles inheritance', () => {
    class Entity {
      constructor(public id: number) {}
      kind(): string {
        return 'entity'
      }
    }
    class Monster extends Entity {
      override kind(): string {
        return 'monster'
      }
    }

    const c = new Circular()
    c.register(Entity)
    c.register(Monster)

    const restored = c.parse<Monster>(c.stringify(new Monster(3)))
    expect(restored).toBeInstanceOf(Monster)
    expect(restored).toBeInstanceOf(Entity)
    expect(restored.kind()).toBe('monster')
    expect(restored.id).toBe(3)
  })

  it('omits transient fields and leaves them undefined on the way back', () => {
    const c = makeCircular()
    const player = new Player('Slash', 'human')
    player.sprite = 'a-huge-texture'

    const json = c.stringify(player)
    expect(json).not.toContain('a-huge-texture')

    const restored = c.parse<Player>(json)
    expect(restored.sprite).toBeUndefined()
    expect(restored.name).toBe('Slash')
  })

  it('runs revive hooks with the parse context, after the graph is complete', () => {
    const c = new Circular()
    c.register(Level)
    c.register(Player, {
      transients: ['sprite'],
      revive(player, ctx: { makeSprite(race: string): string }) {
        // The whole graph is already wired up by the time this runs.
        expect(player.currentLevel).toBeInstanceOf(Level)
        expect(player.currentLevel!.occupants).toContain(player)
        player.sprite = ctx.makeSprite(player.race)
      },
    })

    const level = new Level('Cave')
    const player = new Player('Slash', 'orc')
    player.currentLevel = level
    level.occupants.push(player)

    const restored = c.parse<Player>(c.stringify(player), {
      makeSprite: (race: string) => `sprite:${race}`,
    })

    expect(restored.sprite).toBe('sprite:orc')
  })

  it('revives every instance of a registered type exactly once', () => {
    const seen: Player[] = []
    const c = new Circular()
    c.register(Level)
    c.register(Player, { revive: (p) => void seen.push(p) })

    const level = new Level('Hub')
    const a = new Player('A', 'human')
    const b = new Player('B', 'elf')
    a.currentLevel = level
    b.currentLevel = level
    level.occupants.push(a, b)

    c.parse(c.stringify(level))

    expect(seen).toHaveLength(2)
    expect(new Set(seen).size).toBe(2)
  })

  it('uses an explicit name so minified class names cannot break saves', () => {
    class Original {
      constructor(public v = 1) {}
    }
    const writer = new Circular()
    writer.register(Original, { name: 'Stable' })
    const json = writer.stringify(new Original(9))

    // A different build, where the class got renamed by a minifier.
    class R {
      constructor(public v = 1) {}
    }
    const reader = new Circular()
    reader.register(R, { name: 'Stable' })

    const restored = reader.parse<R>(json)
    expect(restored).toBeInstanceOf(R)
    expect(restored.v).toBe(9)
  })

  it('keeps registries isolated between instances', () => {
    const a = new Circular()
    const b = new Circular()
    a.register(Player)

    expect(a.isRegistered(Player)).toBe(true)
    expect(b.isRegistered(Player)).toBe(false)
    expect(() => b.stringify(new Player('x', 'y'))).toThrow(/not registered/)
  })

  it('produces identical output from two independent instances', () => {
    const one = makeCircular()
    const two = makeCircular()
    const build = () => {
      const level = new Level('Same')
      const player = new Player('Slash', 'human')
      player.currentLevel = level
      level.occupants.push(player)
      return player
    }

    // Pre-1.0 uids were global and monotonic, so equivalent graphs serialized
    // differently depending on allocation history. Ids are now per-document.
    expect(one.stringify(build())).toBe(two.stringify(build()))
    expect(one.stringify(build())).toBe(one.stringify(build()))
  })
})
