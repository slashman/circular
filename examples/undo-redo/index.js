/**
 * Undo/redo via graph snapshots — the non-game case.
 *
 *   npm run build && node examples/undo-redo/index.js
 *
 * An editor document where shapes belong to a layer and the layer knows its shapes,
 * plus a selection pointing at live shape objects. Deep-cloning that by hand is
 * fiddly; snapshotting it is one call, and restoring gives back working instances
 * with the cross-references intact.
 */

import { Circular } from '../../dist/index.js'

class Shape {
  constructor(kind, x, y) {
    this.kind = kind
    this.x = x
    this.y = y
    this.layer = null
  }

  move(dx, dy) {
    this.x += dx
    this.y += dy
    return this
  }

  toString() {
    return `${this.kind}@${this.x},${this.y}`
  }
}

class Layer {
  constructor(name) {
    this.name = name
    this.shapes = []
  }

  add(shape) {
    shape.layer = this // the cycle: layer -> shape -> layer
    this.shapes.push(shape)
    return shape
  }
}

class Doc {
  constructor() {
    this.layers = []
    this.selection = new Set()
  }
}

const circular = new Circular()
circular.registerAll([Shape, Layer, Doc])

/** A snapshot stack. Each entry is a self-contained string. */
class History {
  constructor(doc) {
    this.past = []
    this.future = []
    this.doc = doc
  }

  commit() {
    this.past.push(circular.stringify(this.doc))
    this.future.length = 0
  }

  undo() {
    if (this.past.length === 0) return this.doc
    this.future.push(circular.stringify(this.doc))
    this.doc = circular.parse(this.past.pop())
    return this.doc
  }

  redo() {
    if (this.future.length === 0) return this.doc
    this.past.push(circular.stringify(this.doc))
    this.doc = circular.parse(this.future.pop())
    return this.doc
  }
}

const doc = new Doc()
const layer = new Layer('Background')
doc.layers.push(layer)
const box = layer.add(new Shape('box', 0, 0))
layer.add(new Shape('circle', 10, 10))
doc.selection.add(box)

const history = new History(doc)

history.commit() // snapshot the starting state
box.move(5, 5)
history.commit() // snapshot after the move
box.move(100, 100)

const describe = (d) => {
  const shapes = d.layers[0].shapes.map(String).join(', ')
  const selected = [...d.selection].map(String).join(', ')
  return `shapes: [${shapes}]  selection: [${selected}]`
}

console.log('now       ', describe(history.doc))
console.log('undo      ', describe(history.undo()))
console.log('undo      ', describe(history.undo()))
console.log('redo      ', describe(history.redo()))

const restored = history.doc
const firstShape = restored.layers[0].shapes[0]

console.log('\nStructure checks:')
const checks = [
  ['shapes are Shapes with methods', firstShape instanceof Shape],
  ['layer <-> shape cycle intact', firstShape.layer === restored.layers[0]],
  ['Set selection survived', restored.selection instanceof Set],
  [
    'selection points at the same object, not a copy',
    [...restored.selection][0] === firstShape,
  ],
  ['still mutable after restore', firstShape.move(1, 1).x === 6],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) failed++
  console.log(`  ${ok ? '✓' : '✗'} ${label}`)
}

process.exit(failed === 0 ? 0 : 1)
