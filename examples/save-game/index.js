/**
 * Save-game round trip.
 *
 *   npm run build && node examples/save-game/index.js
 *
 * The graph here is deliberately nasty: levels point at each other, the player points
 * at a level that points back at the player, and a runtime-only sprite must not be
 * written to disk but must exist again after loading.
 */

import { Circular } from '../../dist/index.js'

// --- The game model. Nothing in here knows the serializer exists. -----------

class Level {
  constructor(name) {
    this.name = name
    this.occupants = []
    this.exit = null
  }

  describe() {
    return `${this.name} (${this.occupants.length} occupant(s))`
  }
}

class Player {
  constructor(name, race) {
    this.name = name
    this.race = race
    this.currentLevel = null
    this.inventory = []
    this.stats = new Map([
      ['hp', 20],
      ['mp', 5],
    ])
    this.lastSaved = null
    this.sprite = null // runtime-only, rebuilt on load
  }

  greet() {
    return `${this.name} the ${this.race}`
  }
}

class Item {
  constructor(label, weight) {
    this.label = label
    this.weight = weight
  }
}

class Game {
  constructor() {
    this.player = null
    this.levels = []
    this.currentLevel = null
  }
}

// --- Registration. One call per class you want back with its behavior. ------

const spriteEngine = {
  createSprite: (race) => ({ texture: `${race}.png`, frames: 8 }),
}

const circular = new Circular()
circular.register(Game)
circular.register(Level)
circular.register(Item)
circular.register(Player, {
  transients: ['sprite'],
  revive(player, engine) {
    // Runs after the whole graph is rebuilt, so references are already resolved.
    player.sprite = engine.createSprite(player.race)
  },
})

// --- Build a graph full of cycles. ------------------------------------------

const game = new Game()
const dungeon = new Level('Dungeon')
const surface = new Level('Surface')
const player = new Player('Slash', 'human')

game.player = player
game.levels = [dungeon, surface]
game.currentLevel = dungeon

dungeon.exit = surface // cycle:
surface.exit = dungeon //   the two levels reference each other

player.currentLevel = dungeon // cycle:
dungeon.occupants.push(player) //   and so do player and level

player.inventory.push(new Item('Torch', 1), new Item('Rusty Blade', 5))
player.lastSaved = new Date('2024-03-01T12:00:00.000Z')
player.sprite = spriteEngine.createSprite('human')

console.log('JSON.stringify on this graph:')
try {
  JSON.stringify(game)
} catch (error) {
  console.log(`  ✗ ${error.constructor.name}: ${error.message.split('\n')[0]}`)
}

// --- Save. -------------------------------------------------------------------

const saved = circular.stringify(game)
console.log(`\nSaved ${saved.length} bytes.`)
console.log(`  sprite written to disk? ${saved.includes('human.png') ? 'yes' : 'no'}`)

// --- Load. -------------------------------------------------------------------

const loaded = circular.parse(saved, spriteEngine)

console.log('\nAfter loading:')
console.log(`  ${loaded.player.greet()}`)
console.log(`  standing in ${loaded.currentLevel.describe()}`)
console.log(`  carrying ${loaded.player.inventory.map((i) => i.label).join(', ')}`)
console.log(`  hp = ${loaded.player.stats.get('hp')} (from a Map)`)
console.log(`  last saved ${loaded.player.lastSaved.toISOString()} (a real Date)`)
console.log(`  sprite rebuilt by the reviver: ${loaded.player.sprite.texture}`)

console.log('\nStructure checks:')
const checks = [
  ['methods work again', loaded.player.greet() === 'Slash the human'],
  ['instanceof holds', loaded.player instanceof Player],
  ['items are Items', loaded.player.inventory[0] instanceof Item],
  ['player <-> level cycle', loaded.currentLevel.occupants[0] === loaded.player],
  ['level <-> level cycle', loaded.levels[0].exit === loaded.levels[1]],
  ['shared level is one object', loaded.player.currentLevel === loaded.currentLevel],
  ['Map survived', loaded.player.stats instanceof Map],
  ['Date survived', loaded.player.lastSaved instanceof Date],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) failed++
  console.log(`  ${ok ? '✓' : '✗'} ${label}`)
}

process.exit(failed === 0 ? 0 : 1)
