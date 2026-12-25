/** Typed array support, resolved lazily so the library still loads where some are absent. */

export type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array

type TypedArrayCtor = new (values: any) => TypedArray

const TYPED_ARRAY_NAMES = [
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
] as const

/** Element values of these are BigInt, so they travel as decimal strings. */
const BIGINT_TYPED_ARRAYS = new Set(['BigInt64Array', 'BigUint64Array'])

const typedArrayCtors = new Map<string, TypedArrayCtor>()
for (const name of TYPED_ARRAY_NAMES) {
  const ctor = (globalThis as Record<string, unknown>)[name]
  if (typeof ctor === 'function') typedArrayCtors.set(name, ctor as TypedArrayCtor)
}

export function typedArrayName(value: object): string | undefined {
  const name = value.constructor?.name
  return name && typedArrayCtors.has(name) ? name : undefined
}

export function typedArrayCtor(name: string): TypedArrayCtor | undefined {
  return typedArrayCtors.get(name)
}

export function isBigIntTypedArray(name: string): boolean {
  return BIGINT_TYPED_ARRAYS.has(name)
}

/** Encodes elements to JSON-safe values (BigInt elements become strings). */
export function encodeTypedArray(value: TypedArray, name: string): (number | string)[] {
  if (isBigIntTypedArray(name)) {
    return Array.from(value as BigInt64Array, (n) => n.toString())
  }
  return Array.from(value as Int8Array)
}

export function decodeTypedArray(
  values: (number | string)[],
  name: string,
): TypedArray | undefined {
  const ctor = typedArrayCtor(name)
  if (!ctor) return undefined
  if (isBigIntTypedArray(name)) {
    return new ctor(values.map((n) => BigInt(n)))
  }
  return new ctor(values)
}
