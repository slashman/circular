import { CircularError, type GraphPath } from './errors.js'
import { encodeTypedArray, typedArrayName, type TypedArray } from './builtins.js'
import type { Registry, TypeDef } from './registry.js'
import {
  FORMAT_VERSION,
  SLOT_BIGINT,
  SLOT_REF,
  SLOT_SPECIAL,
  SLOT_UNDEFINED,
  TAG_ARRAY,
  TAG_ARRAYBUFFER,
  TAG_ARRAY_EXTRA,
  TAG_DATE,
  TAG_MAP,
  TAG_NULL_PROTO,
  TAG_OBJECT,
  TAG_REGEXP,
  TAG_SET,
  TAG_TYPED_PREFIX,
  type ArrayExtraPayload,
  type Document,
  type RefEntry,
  type Slot,
} from './format.js'

export interface SerializeOptions {
  /**
   * What to do with a class instance whose type was never registered.
   *
   * `'throw'` (default) catches the typo or missing `register()` call up front.
   * `'plain'` writes it as a plain object, which parses back without its prototype —
   * convenient, but it silently strips behavior from your saved graph.
   */
  unregistered?: 'throw' | 'plain'

  /**
   * Function-valued properties. `'skip'` (default) omits them, matching pre-1.0
   * behavior — methods live on the prototype and are restored with it, so this only
   * affects per-instance callbacks, which a `revive` hook should reattach.
   */
  onFunction?: 'skip' | 'throw'
}

/** Internal marker: this value contributes no key at all. */
const OMIT = Symbol('omit')
type SlotOrOmit = Slot | typeof OMIT

/** Array own-keys that are not canonical indices, e.g. `arr.meta = 1`. */
function extraArrayKeys(value: unknown[]): string[] {
  return Object.keys(value).filter((key) => {
    const index = Number(key)
    return !Number.isInteger(index) || index < 0 || index >= value.length
  })
}

export function serialize(
  value: unknown,
  registry: Registry,
  options: SerializeOptions = {},
): Document {
  const unregistered = options.unregistered ?? 'throw'
  const onFunction = options.onFunction ?? 'skip'

  const ids = new Map<object, number>()
  const refs: Record<string, RefEntry> = {}
  let nextId = 1

  function idFor(object: object, path: GraphPath): number {
    const existing = ids.get(object)
    if (existing !== undefined) return existing

    // Reserve the id *before* recursing so a cycle back to this object resolves.
    const id = nextId++
    ids.set(object, id)
    refs[String(id)] = buildEntry(object, path)
    return id
  }

  function slotFor(value: unknown, path: GraphPath): SlotOrOmit {
    if (value === null) return null

    switch (typeof value) {
      case 'string':
      case 'boolean':
        return value
      case 'number':
        if (Number.isFinite(value)) {
          return Object.is(value, -0) ? [SLOT_SPECIAL, '-0'] : value
        }
        return [
          SLOT_SPECIAL,
          Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity',
        ]
      case 'undefined':
        return [SLOT_UNDEFINED]
      case 'bigint':
        return [SLOT_BIGINT, value.toString()]
      case 'symbol':
        throw new CircularError('Cannot serialize a symbol', path)
      case 'function':
        if (onFunction === 'throw') {
          throw new CircularError('Cannot serialize a function', path)
        }
        return OMIT
      default:
        return [SLOT_REF, idFor(value as object, path)]
    }
  }

  /** Slot for a position that cannot be omitted (array element, Map/Set member). */
  function denseSlot(value: unknown, path: GraphPath): Slot {
    const slot = slotFor(value, path)
    return slot === OMIT ? [SLOT_UNDEFINED] : slot
  }

  function resolveType(object: object, path: GraphPath): TypeDef | undefined {
    const ctor = (object as { constructor?: unknown }).constructor
    if (typeof ctor === 'function') {
      const def = registry.byConstructor(ctor as new (...args: any[]) => unknown)
      if (def) return def
    }

    if (unregistered === 'plain') return undefined

    const name = typeof ctor === 'function' && ctor.name ? ctor.name : undefined

    throw new CircularError(
      `Cannot serialize an instance of ${name ? `"${name}"` : 'an anonymous class'}: ` +
        `the type is not registered. Call register(${name ?? 'TheClass'}) first, ` +
        `or pass { unregistered: 'plain' } to store it as a plain object`,
      path,
    )
  }

  function objectFields(
    object: object,
    def: TypeDef | undefined,
    path: GraphPath,
  ): Record<string, Slot> {
    const fields: Record<string, Slot> = {}

    // The hook runs *before* the fields are captured, because a prepare hook is
    // allowed to assign fields as a side effect and those must be written too.
    // Running it afterwards silently drops them.
    const prepared = def?.prepare ? def.prepare(object) : undefined

    for (const key of Object.keys(object)) {
      if (def?.transients.has(key)) continue
      if (key === '__serialData' && def?.prepare) continue // replaced below

      const slot = slotFor((object as Record<string, unknown>)[key], [...path, key])
      if (slot !== OMIT) fields[key] = slot
    }

    if (def?.prepare) {
      const slot = slotFor(prepared, [...path, '__serialData'])
      if (slot !== OMIT) fields.__serialData = slot
    }

    return fields
  }

  function buildEntry(object: object, path: GraphPath): RefEntry {
    if (Array.isArray(object)) {
      const items = object.map((item, index) => denseSlot(item, [...path, index]))
      const extras = extraArrayKeys(object)
      if (extras.length === 0) return { t: TAG_ARRAY, d: items }

      const props: Record<string, Slot> = {}
      const indexed = object as unknown as Record<string, unknown>
      for (const key of extras) {
        const slot = slotFor(indexed[key], [...path, key])
        if (slot !== OMIT) props[key] = slot
      }
      return { t: TAG_ARRAY_EXTRA, d: { i: items, p: props } satisfies ArrayExtraPayload }
    }

    if (object instanceof Date) {
      const time = object.getTime()
      return { t: TAG_DATE, d: Number.isNaN(time) ? null : time }
    }

    if (object instanceof RegExp) {
      return { t: TAG_REGEXP, d: [object.source, object.flags] }
    }

    if (object instanceof Map) {
      const entries: [Slot, Slot][] = []
      let index = 0
      for (const [key, value] of object) {
        entries.push([
          denseSlot(key, [...path, `#${index}.key`]),
          denseSlot(value, [...path, `#${index}.value`]),
        ])
        index++
      }
      return { t: TAG_MAP, d: entries }
    }

    if (object instanceof Set) {
      const members: Slot[] = []
      let index = 0
      for (const member of object) {
        members.push(denseSlot(member, [...path, `#${index}`]))
        index++
      }
      return { t: TAG_SET, d: members }
    }

    const typed = typedArrayName(object)
    if (typed) {
      return {
        t: TAG_TYPED_PREFIX + typed,
        d: encodeTypedArray(object as TypedArray, typed),
      }
    }

    if (typeof ArrayBuffer !== 'undefined' && object instanceof ArrayBuffer) {
      return { t: TAG_ARRAYBUFFER, d: Array.from(new Uint8Array(object)) }
    }

    const prototype = Object.getPrototypeOf(object)

    if (prototype === null) {
      return { t: TAG_NULL_PROTO, d: objectFields(object, undefined, path) }
    }

    // `constructor.name === 'Object'` also catches plain objects from another realm,
    // whose prototype is a different Object.prototype.
    if (prototype === Object.prototype || prototype.constructor?.name === 'Object') {
      return { t: TAG_OBJECT, d: objectFields(object, undefined, path) }
    }

    const def = resolveType(object, path)
    if (!def) {
      return { t: TAG_OBJECT, d: objectFields(object, undefined, path) }
    }

    return { t: def.name, d: objectFields(object, def, path) }
  }

  const root = slotFor(value, [])
  return {
    v: FORMAT_VERSION,
    root: root === OMIT ? [SLOT_UNDEFINED] : root,
    refs,
  }
}
