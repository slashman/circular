import { describe, expect, it } from 'vitest'
import { Circular } from '../src/index.js'

describe('graph structure', () => {
  it('round-trips a plain object with no registration at all', () => {
    const c = new Circular()
    const restored = c.parse<{ a: number; nested: { b: string } }>(
      c.stringify({ a: 1, nested: { b: 'two' } }),
    )
    expect(restored).toEqual({ a: 1, nested: { b: 'two' } })
  })

  it('restores a direct self-reference', () => {
    const c = new Circular()
    const node: Record<string, unknown> = { name: 'root' }
    node.self = node

    const restored = c.parse<Record<string, unknown>>(c.stringify(node))
    expect(restored.name).toBe('root')
    expect(restored.self).toBe(restored)
  })

  it('restores a mutual cycle between two objects', () => {
    const c = new Circular()
    const a: Record<string, unknown> = { name: 'a' }
    const b: Record<string, unknown> = { name: 'b', peer: a }
    a.peer = b

    const restored = c.parse<Record<string, any>>(c.stringify(a))
    expect(restored.peer.name).toBe('b')
    expect(restored.peer.peer).toBe(restored)
  })

  it('preserves shared identity rather than duplicating', () => {
    const c = new Circular()
    const shared = { value: 42 }
    const restored = c.parse<{ x: object; y: object }>(
      c.stringify({ x: shared, y: shared }),
    )

    expect(restored.x).toBe(restored.y)
    expect(restored.x).toEqual({ value: 42 })
  })

  it('handles cycles that pass through arrays', () => {
    const c = new Circular()
    const list: unknown[] = []
    const owner = { list }
    list.push(owner, 'tail')

    const restored = c.parse<{ list: any[] }>(c.stringify(owner))
    expect(restored.list[0]).toBe(restored)
    expect(restored.list[1]).toBe('tail')
  })

  it('supports an array as the root value', () => {
    const c = new Circular()
    const shared = { id: 1 }
    const restored = c.parse<any[]>(c.stringify([shared, shared, 'x']))

    expect(restored).toHaveLength(3)
    expect(restored[0]).toBe(restored[1])
    expect(restored[2]).toBe('x')
  })

  it('preserves extra non-index properties on an array', () => {
    const c = new Circular()
    const list = [1, 2, 3] as number[] & { cursor?: string }
    list.cursor = 'here'

    const restored = c.parse<number[] & { cursor: string }>(c.stringify(list))
    expect([...restored]).toEqual([1, 2, 3])
    expect(restored.cursor).toBe('here')
  })

  it('round-trips a null-prototype object', () => {
    const c = new Circular()
    const bare = Object.create(null) as Record<string, unknown>
    bare.key = 'value'

    const restored = c.parse<Record<string, unknown>>(c.stringify(bare))
    expect(Object.getPrototypeOf(restored)).toBeNull()
    expect(restored.key).toBe('value')
  })

  it('accepts primitives as the root value', () => {
    const c = new Circular()
    expect(c.parse(c.stringify('hello'))).toBe('hello')
    expect(c.parse(c.stringify(7))).toBe(7)
    expect(c.parse(c.stringify(null))).toBeNull()
    expect(c.parse(c.stringify(true))).toBe(true)
    expect(c.parse(c.stringify(undefined))).toBeUndefined()
  })

  it('skips function-valued properties by default', () => {
    const c = new Circular()
    const restored = c.parse<Record<string, unknown>>(
      c.stringify({ keep: 1, drop: () => 'nope' }),
    )
    expect(restored.keep).toBe(1)
    expect('drop' in restored).toBe(false)
  })

  it('exposes the document form for non-JSON storage', () => {
    const c = new Circular()
    const doc = c.toDocument({ a: { b: 1 } })

    expect(doc.v).toBe(1)
    expect(c.fromDocument<{ a: { b: number } }>(doc).a.b).toBe(1)
  })

  it('deduplicates a large shared graph instead of exploding', () => {
    const c = new Circular()
    const shared = { payload: 'x'.repeat(100) }
    const holders = Array.from({ length: 50 }, () => ({ shared }))

    const json = c.stringify(holders)
    // One copy of the payload, not fifty.
    expect(json.split('x'.repeat(100)).length - 1).toBe(1)

    const restored = c.parse<{ shared: object }[]>(json)
    expect(restored[0]!.shared).toBe(restored[49]!.shared)
  })
})
