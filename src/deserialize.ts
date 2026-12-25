import { CircularError } from './errors.js'
import { decodeTypedArray } from './builtins.js'
import type { Registry, TypeDef } from './registry.js'
import {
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
  type SpecialNumber,
} from './format.js'

export interface DeserializeOptions {
  /** Value handed to every `revive` hook. */
  ctx?: unknown

  /**
   * What to do with a wire tag that no registered type claims — usually a class that
   * was renamed or removed since the document was written.
   *
   * `'throw'` (default) names the missing type. `'plain'` restores a plain object,
   * which loads the save but leaves those objects without their behavior.
   */
  unknownType?: 'throw' | 'plain'
}

function decodeSpecial(kind: SpecialNumber): number {
  switch (kind) {
    case 'NaN':
      return NaN
    case 'Infinity':
      return Infinity
    case '-Infinity':
      return -Infinity
    case '-0':
      return -0
  }
}

export function deserialize(
  doc: Document,
  registry: Registry,
  options: DeserializeOptions = {},
): unknown {
  const unknownType = options.unknownType ?? 'throw'
  const built = new Map<number, unknown>()
  const revivals: { def: TypeDef; instance: object }[] = []

  function entryFor(id: number): RefEntry {
    const entry = doc.refs[String(id)]
    if (!entry) {
      throw new CircularError(
        `Dangling reference to object #${id}: the document is truncated or corrupt`,
      )
    }
    return entry
  }

  function resolveSlot(slot: Slot): unknown {
    if (Array.isArray(slot)) {
      switch (slot[0]) {
        case SLOT_REF:
          return instantiate(slot[1])
        case SLOT_UNDEFINED:
          return undefined
        case SLOT_BIGINT:
          return BigInt(slot[1])
        case SLOT_SPECIAL:
          return decodeSpecial(slot[1])
      }
    }
    return slot
  }

  /** Fields whose slots need no reference resolution, for the `construct` hook. */
  function primitiveFields(fields: Record<string, Slot>): Record<string, unknown> {
    const raw: Record<string, unknown> = {}
    for (const key of Object.keys(fields)) {
      const slot = fields[key] as Slot
      if (Array.isArray(slot) && slot[0] === SLOT_REF) continue
      raw[key] = resolveSlot(slot)
    }
    return raw
  }

  function resolveType(tag: string): TypeDef | undefined {
    const def = registry.byTag(tag)
    if (def) return def
    if (unknownType === 'plain') return undefined

    throw new CircularError(
      `Unknown type "${tag}" in document: no registered type claims that tag. ` +
        'A renamed class, or a minifier rewriting class names, is the usual cause — ' +
        `pin the tag with register(TheClass, { name: '${tag}' }). ` +
        `Otherwise register it, or pass { unknownType: 'plain' } to load it as a plain ` +
        `object. Registered tags: ${registry.tags().join(', ') || '(none)'}`,
    )
  }

  /**
   * Creates the empty instance and returns it along with a filler. The instance is
   * recorded before filling so that references cycling back to it resolve.
   */
  function createShell(entry: RefEntry): { value: unknown; fill?: (value: any) => void } {
    const { t: tag, d: payload } = entry

    switch (tag) {
      case TAG_OBJECT:
      case TAG_NULL_PROTO: {
        const fields = payload as Record<string, Slot>
        return {
          value: tag === TAG_NULL_PROTO ? Object.create(null) : {},
          fill: (target) => {
            for (const key of Object.keys(fields)) {
              target[key] = resolveSlot(fields[key] as Slot)
            }
          },
        }
      }

      case TAG_ARRAY: {
        const items = payload as Slot[]
        return {
          value: [],
          fill: (target: unknown[]) => {
            for (const item of items) target.push(resolveSlot(item))
          },
        }
      }

      case TAG_ARRAY_EXTRA: {
        const { i: items, p: props } = payload as ArrayExtraPayload
        return {
          value: [],
          fill: (target: unknown[] & Record<string, unknown>) => {
            for (const item of items) target.push(resolveSlot(item))
            for (const key of Object.keys(props)) {
              target[key] = resolveSlot(props[key] as Slot)
            }
          },
        }
      }

      case TAG_MAP: {
        const entries = payload as [Slot, Slot][]
        return {
          value: new Map(),
          fill: (target: Map<unknown, unknown>) => {
            for (const [key, value] of entries) {
              target.set(resolveSlot(key), resolveSlot(value))
            }
          },
        }
      }

      case TAG_SET: {
        const members = payload as Slot[]
        return {
          value: new Set(),
          fill: (target: Set<unknown>) => {
            for (const member of members) target.add(resolveSlot(member))
          },
        }
      }

      case TAG_DATE:
        return { value: new Date(payload === null ? NaN : (payload as number)) }

      case TAG_REGEXP: {
        const [source, flags] = payload as [string, string]
        return { value: new RegExp(source, flags) }
      }

      case TAG_ARRAYBUFFER:
        return { value: Uint8Array.from(payload as number[]).buffer }
    }

    if (tag.startsWith(TAG_TYPED_PREFIX)) {
      const name = tag.slice(TAG_TYPED_PREFIX.length)
      const decoded = decodeTypedArray(payload as (number | string)[], name)
      if (!decoded) {
        throw new CircularError(`Unsupported typed array "${name}" in this environment`)
      }
      return { value: decoded }
    }

    // A registered class.
    const fields = payload as Record<string, Slot>
    const def = resolveType(tag)

    if (!def) {
      return {
        value: {},
        fill: (target) => {
          for (const key of Object.keys(fields)) {
            target[key] = resolveSlot(fields[key] as Slot)
          }
        },
      }
    }

    let instance: object
    if (def.construct) {
      instance = def.construct(primitiveFields(fields))
    } else {
      // Object.create rather than `new`: the constructor never runs, so classes with
      // required arguments restore fine and no defaults overwrite saved state.
      instance = Object.create(def.ctor.prototype)
    }

    if (def.revive) revivals.push({ def, instance })

    return {
      value: instance,
      fill: (target) => {
        for (const key of Object.keys(fields)) {
          target[key] = resolveSlot(fields[key] as Slot)
        }
      },
    }
  }

  function instantiate(id: number): unknown {
    if (built.has(id)) return built.get(id)

    const { value, fill } = createShell(entryFor(id))
    built.set(id, value)
    fill?.(value)
    return value
  }

  const root = resolveSlot(doc.root)

  for (const { def, instance } of revivals) {
    def.revive?.(instance, options.ctx)
  }

  return root
}
