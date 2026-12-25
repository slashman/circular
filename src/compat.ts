/**
 * One-time reader for the pre-1.0 `circular-functions` wire format.
 *
 * This is the whole of `revivify/compat`. It exists so a project holding save files
 * written before 1.0 can convert them once and never think about it again — import it,
 * migrate, then delete the import. Nothing in the main entry point references it, so
 * projects that never had old files never pay for it.
 *
 * ```ts
 * import circular from 'revivify'
 * import { readLegacy } from 'revivify/compat'
 *
 * const game = circular.fromDocument(readLegacy(oldSaveJson), ctx)
 * localStorage.setItem('save', circular.stringify(game))  // written in the v1 format
 * ```
 *
 * The conversion is purely structural and needs no knowledge of your classes: a pre-1.0
 * document is self-describing, carrying each object's type tag in its own `_c` field.
 * Transients were already dropped when the file was written, revivers never existed in
 * the file, and a `prepare` hook's output is already a plain field.
 */

import { CircularError } from './errors.js'
import {
  FORMAT_VERSION,
  SLOT_REF,
  TAG_ARRAY,
  TAG_OBJECT,
  type Document,
  type RefEntry,
  type Slot,
} from './format.js'

/** A pre-1.0 document: the root object plus a table of every referenced object. */
export interface LegacyDocument {
  object: unknown
  references: Record<string, unknown>
}

interface LegacyMetadata {
  type: string
  uid: number
}

/**
 * A `{ type, uid }` pointer to the reference table, as opposed to an inlined object.
 * Inlined objects carry `_c` themselves; pointers are the bare pair.
 */
function isPointer(value: unknown): value is LegacyMetadata {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.uid === 'number' &&
    candidate._c === undefined
  )
}

/** Pre-1.0 metadata attached to an object, if any. */
function metadataOf(value: object): { type?: string; isCircularSafe?: boolean } | undefined {
  const meta = (value as { _c?: unknown })._c
  if (typeof meta !== 'object' || meta === null) return undefined
  return meta as { type?: string; isCircularSafe?: boolean }
}

export function isLegacyDocument(parsed: unknown): parsed is LegacyDocument {
  return (
    typeof parsed === 'object' &&
    parsed !== null &&
    !('v' in parsed) &&
    'object' in parsed &&
    'references' in parsed
  )
}

/**
 * Converts a pre-1.0 document into a v1 {@link Document}, ready for
 * {@link Circular.fromDocument}.
 *
 * Type tags are preserved, so anything you have registered comes back as a real
 * instance. Tags you no longer register — in pre-1.0 code it was common to tag plain
 * objects purely to keep them out of the cycle checker — need
 * `{ unknownType: 'plain' }` on the parse, which restores them as plain objects.
 *
 * @param source The document, as a JSON string or an already-parsed object.
 */
export function readLegacy(source: string | LegacyDocument): Document {
  let doc: unknown = source
  if (typeof source === 'string') {
    try {
      doc = JSON.parse(source)
    } catch (cause) {
      throw new CircularError(
        `Input is not valid JSON: ${(cause as Error).message}`,
      )
    }
  }

  if (!isLegacyDocument(doc)) {
    throw new CircularError(
      'Not a pre-1.0 document: expected { object, references }. ' +
        'Documents in the current format are read by circular.parse() directly',
    )
  }

  const references = doc.references
  const refs: Record<string, RefEntry> = {}
  /** v0 uid -> v1 id, so each table entry is emitted once. */
  const idByUid = new Map<number, number>()
  let nextId = 1

  /** Reserves an id and emits the entry for a table object. */
  function idForUid(uid: number): number {
    const existing = idByUid.get(uid)
    if (existing !== undefined) return existing

    const node = references[`x${uid}`]
    if (node === undefined) {
      throw new CircularError(
        `Dangling reference to object #${uid}: the document is truncated or corrupt`,
      )
    }

    // Reserve before recursing so cycles back to this object resolve.
    const id = nextId++
    idByUid.set(uid, id)
    refs[String(id)] = buildEntry(node)
    return id
  }

  /** Emits an entry for a value that has no uid of its own (inline object or array). */
  function hoist(value: object): number {
    const id = nextId++
    refs[String(id)] = buildEntry(value)
    return id
  }

  function buildEntry(value: unknown): RefEntry {
    if (Array.isArray(value)) {
      return { t: TAG_ARRAY, d: value.map(slotFor) }
    }

    const object = value as Record<string, unknown>
    const fields: Record<string, Slot> = {}
    for (const key of Object.keys(object)) {
      // `_c` was the library's own bookkeeping and is not carried forward.
      if (key === '_c') continue
      fields[key] = slotFor(object[key])
    }

    // An object's own `_c.type` becomes its wire tag. Objects marked `setSafe()` were
    // never typed, and plain objects never had metadata at all; both become `@o`.
    const meta = metadataOf(object)
    const tag = meta && typeof meta.type === 'string' ? meta.type : TAG_OBJECT
    return { t: tag, d: fields }
  }

  function slotFor(value: unknown): Slot {
    // Pre-1.0 output is plain JSON, so the only primitives possible are these.
    if (value === null || typeof value !== 'object') {
      return value as Slot
    }

    if (isPointer(value)) {
      return [SLOT_REF, idForUid(value.uid)]
    }

    // An inlined object or array. Pre-1.0 wrote these out at each use site with no
    // shared identity, so hoisting each occurrence separately is faithful.
    return [SLOT_REF, hoist(value as object)]
  }

  const root = doc.object
  let rootSlot: Slot

  if (root !== null && typeof root === 'object' && !Array.isArray(root)) {
    // The root is duplicated: it appears as `object` and again in `references`.
    // Resolve through the table so both become the same object.
    const meta = metadataOf(root)
    const uid = (root as { _c?: { uid?: unknown } })._c?.uid
    if (meta && typeof uid === 'number' && references[`x${uid}`] !== undefined) {
      rootSlot = [SLOT_REF, idForUid(uid)]
    } else {
      rootSlot = slotFor(root)
    }
  } else {
    rootSlot = slotFor(root)
  }

  return { v: FORMAT_VERSION, root: rootSlot, refs }
}
