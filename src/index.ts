import { Circular } from './circular.js'

export { Circular } from './circular.js'
export { CircularError, formatPath, type GraphPath } from './errors.js'
export type { Constructor, TypeOptions } from './registry.js'
export type { SerializeOptions } from './serialize.js'
export type { DeserializeOptions } from './deserialize.js'
export type { ParseOptions } from './circular.js'
export {
  FORMAT_VERSION,
  type Document,
  type RefEntry,
  type Slot,
} from './format.js'

/**
 * Shared instance. Import this unless you need isolated registries.
 *
 * ```ts
 * import circular from 'revivify'
 *
 * circular.register(Player)
 * const json = circular.stringify(game)
 * const restored = circular.parse<Game>(json)
 * ```
 */
export const circular = new Circular()

export default circular
