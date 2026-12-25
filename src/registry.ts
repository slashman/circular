import { CircularError } from './errors.js'

export type Constructor<T = any> = new (...args: any[]) => T

/** Options describing how one class is serialized and restored. */
export interface TypeOptions<T = any> {
  /**
   * Tag written to the wire and used to find this type on parse.
   * Defaults to the constructor's `name`.
   *
   * Set it explicitly if your build minifies class names, or the tag will change
   * between builds and old saves will stop resolving.
   */
  name?: string

  /**
   * Fields that are never serialized — runtime-only things like sprites, sockets or
   * DOM nodes.
   */
  transients?: ReadonlyArray<Extract<keyof T, string>>

  /**
   * Called once per restored instance after the *entire* graph is rebuilt, so every
   * reference is already resolved by the time it runs. Use it to rebuild whatever
   * `transients` left out.
   */
  revive?: (obj: T, ctx?: any) => void

  /**
   * Builds the empty instance. Receives the entry's primitive-valued fields, already
   * decoded, so `(raw) => new Player(raw.name)` works. Reference-valued fields are
   * assigned afterwards, which is what keeps cycles intact.
   *
   * Without this, instances are created with `Object.create(Class.prototype)` and the
   * constructor never runs.
   */
  construct?: (raw: Record<string, unknown>) => T

  /**
   * Computes extra data to store alongside the instance, written as the `__serialData`
   * field. Use it for derived state that is cheaper to rebuild than to keep live — a
   * `revive` hook reads it back off the restored object.
   */
  prepare?: (obj: T) => unknown
}

export interface TypeDef {
  name: string
  ctor: Constructor
  transients: Set<string>
  revive?: (obj: any, ctx?: any) => void
  construct?: (raw: Record<string, unknown>) => any
  prepare?: (obj: any) => unknown
}

/** Maps constructors and wire tags to their {@link TypeDef}. */
export class Registry {
  private readonly byName = new Map<string, TypeDef>()
  private readonly byCtor = new Map<Constructor, TypeDef>()

  add(ctor: Constructor, options: TypeOptions = {}): TypeDef {
    if (typeof ctor !== 'function') {
      throw new CircularError(
        'register() takes a class. To store plain objects, just serialize them — ' +
          'they need no registration',
      )
    }

    const name = options.name ?? ctor.name
    if (!name) {
      throw new CircularError(
        'Cannot register a type without a name: pass a named class, or set options.name',
      )
    }

    const def: TypeDef = {
      name,
      ctor,
      transients: new Set(options.transients ?? []),
      revive: options.revive,
      construct: options.construct,
      prepare: options.prepare,
    }

    this.byName.set(name, def)
    this.byCtor.set(ctor, def)
    return def
  }

  byConstructor(ctor: Constructor): TypeDef | undefined {
    return this.byCtor.get(ctor)
  }

  byTag(name: string): TypeDef | undefined {
    return this.byName.get(name)
  }

  has(name: string): boolean {
    return this.byName.has(name)
  }

  clear(): void {
    this.byName.clear()
    this.byCtor.clear()
  }

  /** Registered wire tags, for diagnostics. */
  tags(): string[] {
    return [...this.byName.keys()]
  }
}
