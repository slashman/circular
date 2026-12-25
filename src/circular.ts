import { CircularError } from './errors.js'
import { Registry, type Constructor, type TypeOptions } from './registry.js'
import { serialize, type SerializeOptions } from './serialize.js'
import { deserialize } from './deserialize.js'
import { isDocument, type Document } from './format.js'

export interface ParseOptions {
  /** See {@link DeserializeOptions.unknownType}. */
  unknownType?: 'throw' | 'plain'
}

/** Cheap shape check, so a pre-1.0 document gets a useful error instead of a vague one. */
function looksLegacy(parsed: unknown): boolean {
  return (
    typeof parsed === 'object' &&
    parsed !== null &&
    !('v' in parsed) &&
    'object' in parsed &&
    'references' in parsed
  )
}

/**
 * A registry of serializable types plus the serializer that uses it.
 *
 * Use the shared default instance for most apps; create your own when you need two
 * independent registries (tests, plugins, multiple document kinds) that must not see
 * each other's type tags.
 */
export class Circular {
  private readonly registry = new Registry()

  /**
   * Registers a class so its instances are restored with their prototype, and so
   * `instanceof` still passes after a round trip.
   *
   * ```ts
   * circular.register(Player, { transients: ['sprite'], revive: (p, ctx) => { ... } })
   * ```
   */
  register<T>(ctor: Constructor<T>, options?: TypeOptions<T>): this {
    this.registry.add(ctor as Constructor, (options ?? {}) as TypeOptions)
    return this
  }

  /** Registers several classes at once, using each class's own name as its tag. */
  registerAll(classes: Iterable<Constructor>): this {
    for (const ctor of classes) this.register(ctor)
    return this
  }

  /** True if a class or wire tag is registered. */
  isRegistered(ctorOrName: Constructor | string): boolean {
    return typeof ctorOrName === 'string'
      ? this.registry.has(ctorOrName)
      : this.registry.byConstructor(ctorOrName) !== undefined
  }

  /** Every registered wire tag, for diagnostics. */
  registeredTags(): string[] {
    return this.registry.tags()
  }

  /** Serializes a value to a JSON string. */
  stringify(value: unknown, options?: SerializeOptions): string {
    return JSON.stringify(this.toDocument(value, options))
  }

  /**
   * Serializes to the plain-object document instead of a string — useful for
   * IndexedDB, `postMessage`, or writing your own encoding on top.
   */
  toDocument(value: unknown, options?: SerializeOptions): Document {
    return serialize(value, this.registry, options)
  }

  /**
   * Rebuilds a graph from a JSON string produced by {@link Circular.stringify}.
   *
   * @param ctx Passed to every `revive` hook.
   */
  parse<T = unknown>(json: string, ctx?: unknown, options?: ParseOptions): T {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch (cause) {
      throw new CircularError(`Input is not valid JSON: ${(cause as Error).message}`)
    }
    return this.fromDocument<T>(parsed, ctx, options)
  }

  /** Rebuilds a graph from an already-parsed document. */
  fromDocument<T = unknown>(parsed: unknown, ctx?: unknown, options?: ParseOptions): T {
    if (!isDocument(parsed)) {
      if (looksLegacy(parsed)) {
        throw new CircularError(
          'This is a pre-1.0 circular-functions document. Convert it once with ' +
            "readLegacy from 'revivify/compat':\n\n" +
            "  import { readLegacy } from 'revivify/compat'\n" +
            '  const value = circular.fromDocument(readLegacy(json), ctx)\n\n' +
            'then save it again to store it in the current format.',
        )
      }
      throw new CircularError(
        'Unrecognized document: expected a revivify document ({ v: 1, root, refs })',
      )
    }

    return deserialize(parsed, this.registry, {
      ctx,
      unknownType: options?.unknownType,
    }) as T
  }

  /** Forgets every registered type. */
  clear(): this {
    this.registry.clear()
    return this
  }
}
