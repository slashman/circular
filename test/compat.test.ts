/**
 * `revivify/compat` — the one-time reader for pre-1.0 documents.
 *
 * The fixture was produced by the real circular-functions 0.0.5 release, not by a
 * reimplementation of it, so these tests check against what that code actually wrote.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Circular, CircularError } from '../src/index.js'
import { isLegacyDocument, readLegacy } from '../src/compat.js'

const v0Save = readFileSync(
  fileURLToPath(new URL('./fixtures/v0-save.json', import.meta.url)),
  'utf8',
)

class Game {
  currentLevel: Level | null = null
  player: Player | null = null
  levels: Level[] = []
}
class Level {
  name = ''
  occupants: Player[] = []
  exit: Level | null = null
}
class Player {
  name = ''
  race = ''
  currentLevel: Level | null = null
  sprite: string | null = null
  nemesis: Player | null = null
  pos: { x: number; y: number } | null = null
  greet() {
    return `${this.name} the ${this.race}`
  }
}

function reader() {
  const c = new Circular()
  c.register(Game)
  c.register(Level)
  c.register(Player, { transients: ['sprite'] })
  return c
}

describe('readLegacy', () => {
  it('converts a 0.0.5 document into a current one', () => {
    const doc = readLegacy(v0Save)

    expect(doc.v).toBe(1)
    expect(typeof doc.refs).toBe('object')
    expect(Object.keys(doc.refs).length).toBeGreaterThan(0)
    // Tags carried over from the old `_c.type` markers.
    const tags = Object.values(doc.refs).map((e) => e.t)
    expect(tags).toContain('Game')
    expect(tags).toContain('Level')
    expect(tags).toContain('Player')
    // The old bookkeeping field is not carried forward.
    expect(JSON.stringify(doc)).not.toContain('_c')
  })

  it('restores the graph, cycles and all', () => {
    const game = reader().fromDocument<Game>(readLegacy(v0Save), undefined, {
      unknownType: 'plain',
    })

    expect(game).toBeInstanceOf(Game)
    expect(game.player).toBeInstanceOf(Player)
    expect(game.player!.greet()).toBe('Slash the human')
    expect(game.currentLevel!.name).toBe('Dungeon')

    // Shared references collapse back to one object.
    expect(game.levels[0]).toBe(game.currentLevel)
    expect(game.player!.currentLevel).toBe(game.currentLevel)
    expect(game.currentLevel!.occupants[0]).toBe(game.player)

    // Cycles survive, including the self-reference.
    expect(game.levels[1]!.exit).toBe(game.levels[0])
    expect(game.levels[0]!.exit).toBe(game.levels[1])
    expect(game.player!.nemesis).toBe(game.player)

    // A `setSafe()` object comes back as plain data, with no metadata on it.
    expect(game.player!.pos).toEqual({ x: 3, y: 9 })

    // The transient was never in the old file either.
    expect(game.player!.sprite).toBeUndefined()
  })

  it('runs revive hooks on the converted document', () => {
    const c = new Circular()
    const revived: Player[] = []
    c.register(Game)
    c.register(Level)
    c.register(Player, {
      transients: ['sprite'],
      revive: (p, ctx: string) => {
        p.sprite = `${ctx}:${p.race}`
        revived.push(p)
      },
    })

    const game = c.fromDocument<Game>(readLegacy(v0Save), 'sprite', {
      unknownType: 'plain',
    })
    expect(revived).toHaveLength(1)
    expect(game.player!.sprite).toBe('sprite:human')
  })

  it('produces a document that saves and reloads unchanged', () => {
    const c = reader()
    const once = c.fromDocument<Game>(readLegacy(v0Save), undefined, { unknownType: 'plain' })
    const twice = c.parse<Game>(c.stringify(once))

    expect(twice.player!.name).toBe('Slash')
    expect(twice.levels[0]).toBe(twice.currentLevel)
    expect(twice.player!.nemesis).toBe(twice.player)
    expect(twice.levels[0]!.exit).toBe(twice.levels[1])
    expect(twice.player!.pos).toEqual({ x: 3, y: 9 })
  })

  it('accepts an already-parsed document as well as a string', () => {
    const fromString = readLegacy(v0Save)
    const fromObject = readLegacy(JSON.parse(v0Save))
    expect(fromObject).toEqual(fromString)
  })

  it('is deterministic', () => {
    expect(JSON.stringify(readLegacy(v0Save))).toBe(JSON.stringify(readLegacy(v0Save)))
  })

  it('recognizes pre-1.0 documents', () => {
    expect(isLegacyDocument(JSON.parse(v0Save))).toBe(true)
    expect(isLegacyDocument({ v: 1, root: null, refs: {} })).toBe(false)
    expect(isLegacyDocument(null)).toBe(false)
  })

  it('rejects a document that is already current', () => {
    const c = new Circular()
    expect(() => readLegacy(c.stringify({ a: 1 }))).toThrow(/Not a pre-1\.0 document/)
  })

  it('rejects malformed JSON', () => {
    expect(() => readLegacy('{ not json')).toThrow(/not valid JSON/)
  })

  it('reports a dangling reference in a corrupt document', () => {
    const doc = JSON.parse(v0Save)
    delete doc.references.x2
    expect(() => readLegacy(doc)).toThrow(/Dangling reference to object #2/)
  })
})

describe('the main entry point points at compat', () => {
  it('tells you what to do when handed a pre-1.0 document', () => {
    const c = reader()
    try {
      c.parse(v0Save)
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(CircularError)
      const message = (error as CircularError).message
      expect(message).toContain('pre-1.0')
      expect(message).toContain("revivify/compat")
      expect(message).toContain('readLegacy')
    }
  })
})
