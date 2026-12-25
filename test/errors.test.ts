import { describe, expect, it } from 'vitest'
import { Circular, CircularError, formatPath } from '../src/index.js'

class Icon {
  constructor(public src = 'x.png') {}
}

describe('errors', () => {
  it('names the unregistered class and the path to it', () => {
    const c = new Circular()
    const game = { player: { inventory: [{ label: 'torch', icon: new Icon() }] } }

    try {
      c.stringify(game)
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(CircularError)
      const err = error as CircularError
      expect(err.message).toContain('Icon')
      expect(err.message).toContain('not registered')
      expect(err.path).toBe('<root>.player.inventory[0].icon')
    }
  })

  it('can downgrade unregistered instances to plain objects on request', () => {
    const c = new Circular()
    const restored = c.parse<{ icon: Icon }>(
      c.stringify({ icon: new Icon('sword.png') }, { unregistered: 'plain' }),
    )

    expect(restored.icon).not.toBeInstanceOf(Icon)
    expect(restored.icon.src).toBe('sword.png')
  })

  it('reports the path to a symbol value', () => {
    const c = new Circular()
    expect(() => c.stringify({ a: { b: Symbol('nope') } })).toThrow(
      /Cannot serialize a symbol at <root>\.a\.b/,
    )
  })

  it('can be told to reject functions instead of skipping them', () => {
    const c = new Circular()
    expect(() =>
      c.stringify({ onTick: () => {} }, { onFunction: 'throw' }),
    ).toThrow(/Cannot serialize a function at <root>\.onTick/)
  })

  it('quotes path steps that are not identifiers', () => {
    expect(formatPath(['a', 'weird key', 2, 'b'])).toBe('<root>.a["weird key"][2].b')
  })

  it('names the missing type when parsing an unknown tag', () => {
    const writer = new Circular()
    writer.register(Icon)
    const json = writer.stringify(new Icon())

    const reader = new Circular()
    expect(() => reader.parse(json)).toThrow(/Unknown type "Icon"/)
  })

  it('can load an unknown tag as a plain object', () => {
    const writer = new Circular()
    writer.register(Icon)
    const json = writer.stringify(new Icon('shield.png'))

    const reader = new Circular()
    const restored = reader.parse<Icon>(json, undefined, { unknownType: 'plain' })
    expect(restored).not.toBeInstanceOf(Icon)
    expect(restored.src).toBe('shield.png')
  })

  it('rejects malformed JSON with a clear message', () => {
    const c = new Circular()
    expect(() => c.parse('{ not json')).toThrow(/not valid JSON/)
  })

  it('rejects a document that is not ours', () => {
    const c = new Circular()
    expect(() => c.parse('{"hello":"world"}')).toThrow(/Unrecognized document/)
  })

  it('reports a dangling reference instead of returning a broken graph', () => {
    const c = new Circular()
    const doc = JSON.parse(c.stringify({ a: { b: 1 } }))
    delete doc.refs['2']

    expect(() => c.fromDocument(doc)).toThrow(/Dangling reference/)
  })

  it('refuses to register an anonymous class with no name', () => {
    const c = new Circular()
    expect(() => c.register(class {})).toThrow(/without a name/)
  })
})
