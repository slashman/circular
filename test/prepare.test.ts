/**
 * The `prepare` hook.
 *
 * Pre-1.0 assigned the hook's result to `object.__serialData` and *then* walked the
 * object's fields, so a hook that also set fields as a side effect had those captured
 * too. Real code relies on that: Emerald Woods' Level.prepare() calls
 * prepareCircularData(), which builds `serializedItemsDictionary` — the only record of
 * the level's items, since `items` itself is transient.
 */

import { describe, expect, it } from 'vitest'
import { Circular } from '../src/index.js'

describe('prepare', () => {
  it('stores the returned value as __serialData', () => {
    class Being {
      race = { id: 'orc', sprite: {} }
      constructor(public name = 'grunt') {}
    }

    const c = new Circular()
    c.register(Being, {
      transients: ['race'],
      prepare: (b) => ({ raceId: b.race.id }),
    })

    const restored = c.parse<any>(c.stringify(new Being()))
    expect(restored.__serialData).toEqual({ raceId: 'orc' })
    expect(restored.race).toBeUndefined()
  })

  it('captures fields the hook assigns as a side effect', () => {
    class Level {
      items = new Map([['0,0', { id: 'torch' }]])
      // Declared but never assigned outside prepare, exactly as in Emerald Woods.
      dictionary?: Record<string, unknown>

      buildDictionary() {
        this.dictionary = Object.fromEntries(this.items)
      }
    }

    const c = new Circular()
    c.register(Level, {
      transients: ['items'],
      prepare(level) {
        level.buildDictionary()
        return { count: level.items.size }
      },
    })

    const restored = c.parse<any>(c.stringify(new Level()))

    expect(restored.__serialData).toEqual({ count: 1 })
    // The side-effect field must survive. Dropping it silently loses the data.
    expect(restored.dictionary).toEqual({ '0,0': { id: 'torch' } })
  })

  it('sees a side-effect field even on the very first save', () => {
    class Doc {
      body = 'text'
      derived?: string
    }

    const c = new Circular()
    c.register(Doc, {
      prepare(doc) {
        doc.derived = doc.body.toUpperCase()
        return null
      },
    })

    const doc = new Doc()
    expect('derived' in doc).toBe(false) // nothing assigned it yet
    const restored = c.parse<any>(c.stringify(doc))
    expect(restored.derived).toBe('TEXT')
  })

  it('re-runs the hook on every save rather than reusing stale output', () => {
    class Counter {
      value = 1
      snapshot?: number
    }

    const c = new Circular()
    c.register(Counter, {
      prepare(counter) {
        counter.snapshot = counter.value
        return { at: counter.value }
      },
    })

    const counter = new Counter()
    const first = c.parse<any>(c.stringify(counter))
    expect(first.snapshot).toBe(1)

    counter.value = 2
    const second = c.parse<any>(c.stringify(counter))
    expect(second.snapshot).toBe(2)
    expect(second.__serialData).toEqual({ at: 2 })
  })

  it('honors transients declared over side-effect fields', () => {
    class Thing {
      keep = 'yes'
      scratch?: string
    }

    const c = new Circular()
    c.register(Thing, {
      transients: ['scratch'],
      prepare(thing) {
        thing.scratch = 'should not be written'
        return { ok: true }
      },
    })

    const json = c.stringify(new Thing())
    expect(json).not.toContain('should not be written')
    expect(c.parse<any>(json).keep).toBe('yes')
  })

  it('lets a revive hook consume __serialData', () => {
    const store = new Map([['orc', { id: 'orc', hp: 12 }]])

    class Being {
      race: any = store.get('orc')
      __serialData?: any
    }

    const c = new Circular()
    c.register(Being, {
      transients: ['race'],
      prepare: (b) => ({ raceId: b.race.id }),
      revive(being) {
        being.race = store.get(being.__serialData.raceId)
        delete being.__serialData
      },
    })

    const restored = c.parse<Being>(c.stringify(new Being()))
    expect(restored.race).toEqual({ id: 'orc', hp: 12 })
    expect(restored.__serialData).toBeUndefined()
  })
})
