/**
 * Wire format v1.
 *
 * A document is `{ v: 1, root: Slot, refs: { [id]: RefEntry } }`.
 *
 * Every object, array and other reference-identity value lives in `refs` under a
 * numeric id. Anything that points at one stores a *slot* instead of the value.
 *
 * A slot is either a plain JSON primitive (string / finite number / boolean / null),
 * which is stored literally, or a small array acting as a sentinel. User arrays are
 * always hoisted into `refs`, so an inline array in a slot position is unambiguously
 * a sentinel and no key escaping is ever needed.
 */

export const FORMAT_VERSION = 1

/** Slot sentinel kinds. */
export const SLOT_REF = 0
export const SLOT_UNDEFINED = 1
export const SLOT_BIGINT = 2
export const SLOT_SPECIAL = 3

export type SpecialNumber = 'NaN' | 'Infinity' | '-Infinity' | '-0'

export type Slot =
  | string
  | number
  | boolean
  | null
  | [typeof SLOT_REF, number]
  | [typeof SLOT_UNDEFINED]
  | [typeof SLOT_BIGINT, string]
  | [typeof SLOT_SPECIAL, SpecialNumber]

/** Built-in type tags. Anything else in `RefEntry.t` is a registered class name. */
export const TAG_OBJECT = '@o'
export const TAG_NULL_PROTO = '@o0'
export const TAG_ARRAY = '@a'
/** Array carrying extra non-index own properties. */
export const TAG_ARRAY_EXTRA = '@ax'
export const TAG_MAP = '@m'
export const TAG_SET = '@s'
export const TAG_DATE = '@d'
export const TAG_REGEXP = '@re'
export const TAG_ARRAYBUFFER = '@ab'
/** Typed arrays are tagged `@ta:Int32Array` etc. */
export const TAG_TYPED_PREFIX = '@ta:'

export interface RefEntry {
  /** Type tag: a built-in tag above, or a registered class name. */
  t: string
  /** Payload; shape depends on the tag. */
  d: unknown
}

export interface Document {
  v: typeof FORMAT_VERSION
  root: Slot
  refs: Record<string, RefEntry>
}

/** Payload of an `@ax` entry: indexed items plus extra own string properties. */
export interface ArrayExtraPayload {
  i: Slot[]
  p: Record<string, Slot>
}

export function isSlotSentinel(value: unknown): value is Exclude<Slot, string | number | boolean | null> {
  return Array.isArray(value)
}

export function isDocument(parsed: unknown): parsed is Document {
  return (
    typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as Document).v === FORMAT_VERSION &&
    typeof (parsed as Document).refs === 'object'
  )
}
