/** A path through the object graph, e.g. `['player', 'inventory', 3, 'icon']`. */
export type GraphPath = ReadonlyArray<string | number>

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Renders a path as readable JS access syntax: `game.player.inventory[3].icon`. */
export function formatPath(path: GraphPath, root = '<root>'): string {
  let out = root
  for (const step of path) {
    if (typeof step === 'number') out += `[${step}]`
    else if (IDENTIFIER.test(step)) out += `.${step}`
    else out += `[${JSON.stringify(step)}]`
  }
  return out
}

/**
 * Thrown for every failure in this library.
 *
 * The pre-1.0 code threw bare strings with no indication of *where* in the graph the
 * problem was; every error here carries the path to the offending value.
 */
export class CircularError extends Error {
  override readonly name = 'CircularError'
  /** Path to the offending value, when the failure is tied to one. */
  readonly path?: string

  constructor(message: string, path?: GraphPath) {
    const rendered = path ? formatPath(path) : undefined
    super(rendered ? `${message} at ${rendered}` : message)
    this.path = rendered
  }
}
