import { describe, expect, it } from 'vitest'
import { Circular } from '../src/index.js'

const round = <T>(value: T): T => {
  const c = new Circular()
  return c.parse<T>(c.stringify(value))
}

describe('built-in types', () => {
  it('round-trips a Map, including object keys', () => {
    const key = { id: 'k' }
    const map = new Map<unknown, unknown>([
      ['plain', 1],
      [key, 'object-keyed'],
    ])

    const restored = round(map)
    expect(restored).toBeInstanceOf(Map)
    expect(restored.get('plain')).toBe(1)
    expect([...restored.keys()][1]).toEqual({ id: 'k' })
    expect([...restored.values()][1]).toBe('object-keyed')
  })

  it('round-trips a Set', () => {
    const restored = round(new Set([1, 'two', { three: true }]))
    expect(restored).toBeInstanceOf(Set)
    expect(restored.size).toBe(3)
    expect([...restored][2]).toEqual({ three: true })
  })

  it('preserves cycles through a Map and a Set', () => {
    const c = new Circular()
    const hub: Record<string, unknown> = {}
    hub.byName = new Map([['self', hub]])
    hub.members = new Set([hub])

    const restored = c.parse<Record<string, any>>(c.stringify(hub))
    expect(restored.byName.get('self')).toBe(restored)
    expect(restored.members.has(restored)).toBe(true)
  })

  it('round-trips Date, including an invalid one', () => {
    const date = new Date('2024-03-01T12:34:56.789Z')
    const restored = round(date)
    expect(restored).toBeInstanceOf(Date)
    expect(restored.getTime()).toBe(date.getTime())

    const invalid = round(new Date(NaN))
    expect(invalid).toBeInstanceOf(Date)
    expect(Number.isNaN(invalid.getTime())).toBe(true)
  })

  it('round-trips RegExp with flags and lastIndex reset', () => {
    const restored = round(/ab+c/gi)
    expect(restored).toBeInstanceOf(RegExp)
    expect(restored.source).toBe('ab+c')
    expect(restored.flags).toBe('gi')
    expect(restored.test('xxABBBC')).toBe(true)
  })

  it('round-trips BigInt values', () => {
    const restored = round({ big: 9007199254740993n, negative: -42n })
    expect(restored.big).toBe(9007199254740993n)
    expect(restored.negative).toBe(-42n)
  })

  it('round-trips undefined as a real property value', () => {
    const restored = round({ present: undefined, other: 1 })
    expect('present' in restored).toBe(true)
    expect(restored.present).toBeUndefined()
    expect(restored.other).toBe(1)
  })

  it('round-trips the special numbers JSON cannot express', () => {
    const restored = round({
      nan: NaN,
      inf: Infinity,
      negInf: -Infinity,
      negZero: -0,
    })

    expect(Number.isNaN(restored.nan)).toBe(true)
    expect(restored.inf).toBe(Infinity)
    expect(restored.negInf).toBe(-Infinity)
    expect(Object.is(restored.negZero, -0)).toBe(true)
  })

  it('round-trips typed arrays', () => {
    const restored = round({
      i32: new Int32Array([1, -2, 3]),
      f64: new Float64Array([0.5, 1.25]),
      u8: new Uint8Array([255, 0]),
    })

    expect(restored.i32).toBeInstanceOf(Int32Array)
    expect([...restored.i32]).toEqual([1, -2, 3])
    expect(restored.f64).toBeInstanceOf(Float64Array)
    expect([...restored.f64]).toEqual([0.5, 1.25])
    expect([...restored.u8]).toEqual([255, 0])
  })

  it('round-trips BigInt-backed typed arrays', () => {
    const restored = round(new BigInt64Array([1n, -9007199254740993n]))
    expect(restored).toBeInstanceOf(BigInt64Array)
    expect([...restored]).toEqual([1n, -9007199254740993n])
  })

  it('round-trips an ArrayBuffer', () => {
    const restored = round(new Uint8Array([1, 2, 3]).buffer)
    expect(restored).toBeInstanceOf(ArrayBuffer)
    expect([...new Uint8Array(restored)]).toEqual([1, 2, 3])
  })

  it('preserves identity of a Date shared in two places', () => {
    const c = new Circular()
    const date = new Date(0)
    const restored = c.parse<{ a: Date; b: Date }>(c.stringify({ a: date, b: date }))
    expect(restored.a).toBe(restored.b)
  })
})
