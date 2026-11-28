/**
 * Client-half checks.
 *
 * The browser half is a plain-JavaScript module in the `__ModuleLoader__.load`
 * envelope. These checks run it against a simulated client context and assert
 * what it registers, without a browser.
 *
 *   node test/client.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

let passed = 0

/**
 * Assert one condition and count it.
 * @param {boolean} condition - the condition.
 * @param {string} label - what was checked.
 */
function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

/**
 * Run the client bundle against a simulated client context.
 *
 * @returns {object} the recorded registrations and the module's exports.
 */
function runClient(options = {}) {
  const registrations = []
  const effects = []
  let localeDictionary
  let boundNamespace
  const timers = []

  const slots = {
    inject(key, callback) {
      effects.push({ kind: 'slot-inject', key })
      const disposer = callback()
      return () => { void disposer }
    },
    register(options, component) {
      registrations.push({ options, component })
      return () => { registrations.pop() }
    },
  }

  const ctx = {
    logger: { warn() {}, error() {} },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') effects.push({ kind: 'effect-disposer' })
      return () => { void disposer }
    },
    get(name) {
      // The remote facade is absent in this simulation, so the page falls back
      // to polling; that path must not throw. The hostile variant models a
      // facade that refuses a namespaced property because the client plugin
      // did not declare it in `inject`.
      if (name === 'remote' && options.hostileRemote === true) {
        return new Proxy({}, { get() { throw new Error('cannot get property "remote.mcpManager" without inject') } })
      }
      return undefined
    },
    locale: {
      register(namespace, dictionaries) {
        localeDictionary = { namespace, dictionaries }
        return () => {}
      },
      bind(namespace) {
        boundNamespace = namespace
        return (key) => key
      },
    },
    slots,
  }

  const module_ = { exports: {} }
  const spec = { id: undefined, factory: undefined }
  const windowStub = {
    __ModuleLoader__: {
      load(registration) { spec.id = registration.id; spec.factory = registration.factory },
    },
  }
  const requireStub = (name) => {
    if (name === 'react') return { createElement: () => ({}), useState: () => [undefined, () => {}], useEffect: () => {}, useSyncExternalStore: () => ({}) }
    throw new Error(`unexpected require: ${name}`)
  }

  const factory = new Function('require', 'window', 'module', 'exports', source)
  factory(requireStub, windowStub, module_, module_.exports)

  const exports_ = spec.factory(requireStub)
  // Run apply with a stubbed timer so the fallback poll never keeps the
  // process alive.
  const realSetInterval = globalThis.setInterval
  globalThis.setInterval = () => 0
  try {
    exports_.apply(ctx)
  } finally {
    globalThis.setInterval = realSetInterval
  }
  void timers
  return { spec, exports_, registrations, localeDictionary, boundNamespace, effects }
}

const result = runClient()

check(result.spec.id === 'dsh-mcp-registry', 'the module registers under the package name')
check(typeof result.exports_.apply === 'function', 'the module exports an apply function')
check(Array.isArray(result.exports_.inject), 'the module declares its client inject list')
check(result.exports_.inject.includes('slots'), 'the module injects the slots service')
check(result.exports_.inject.includes('locale'), 'the module injects the locale service')

check(result.localeDictionary !== undefined, 'the module registers a locale dictionary')
check(result.localeDictionary.namespace === 'settings.mcp-registry', 'the dictionary namespace is the plugin own')
check(result.boundNamespace === 'settings.mcp-registry', 'the translate function binds the own namespace')

const en = result.localeDictionary.dictionaries.en
const zh = result.localeDictionary.dictionaries.zh
check(Object.keys(en).sort().join(',') === Object.keys(zh).sort().join(','), 'the two dictionaries carry the same keys')
check(Object.keys(en).length > 20, 'the dictionary carries the page copy')

check(result.registrations.length === 1, 'the module registers exactly one slot occupant')
const occupant = result.registrations[0]
check(occupant.options.name === 'settings.section', 'the occupant joins the settings.section slot')
check(occupant.options.id === 'mcp-servers', 'the occupant uses its own section id')
check(typeof occupant.options.order === 'number', 'the occupant declares an order')
check(typeof occupant.options.label === 'function', 'the occupant declares a label thunk')
check(occupant.options.locale === 'settings.mcp-registry', 'the occupant names its dictionary namespace')
check(typeof occupant.options.inject === 'function', 'the occupant declares an inject face')
check(typeof occupant.component === 'function', 'the occupant names a component')

// The label thunk reads the bound dictionary.
check(occupant.options.label() === 'nav.label', 'the label thunk reads the dictionary through the bound translator')

// The inject face hands the page its store.
const face = occupant.options.inject()
check(face !== undefined && face.store !== undefined, 'the inject face carries the page store')
check(typeof face.store.subscribe === 'function', 'the store exposes a subscribe')
check(typeof face.store.getSnapshot === 'function', 'the store exposes a snapshot reader')

// A remote facade that refuses the namespaced property must not stop the page.
const hostile = runClient({ hostileRemote: true })
check(hostile.registrations.length === 1, 'a refused remote namespace still leaves the page registered')
check(hostile.effects.some(effect => effect.kind === 'slot-inject'), 'a refused remote namespace falls back to polling')

console.log(`ok — ${passed} client checks passed`)
process.exit(0)
