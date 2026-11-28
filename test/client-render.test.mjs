/**
 * Render smoke checks for the Settings page.
 *
 * The browser bundle is a plain module that registers a component. These
 * checks evaluate the bundle against a small React stub, capture the component
 * from the slot registration, and render the new user/project tabs and groups
 * without a browser.
 *
 *   node test/client-render.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

let passed = 0

function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

function captureComponent() {
  let component
  let localeNamespace
  const registrations = []
  const ctx = {
    logger: { warn() {}, error() {} },
    effect(fn) {
      const disposer = fn()
      return () => { if (typeof disposer === 'function') void disposer() }
    },
    get() { return undefined },
    locale: {
      register(namespace) { localeNamespace = namespace; return () => {} },
      bind() { return key => key },
    },
    slots: {
      inject(key, callback) {
        const disposer = callback()
        return () => { if (typeof disposer === 'function') void disposer() }
      },
      register(options, view) {
        registrations.push(options)
        component = view
        return () => {}
      },
    },
  }

  const React = {
    createElement(type, props, ...children) {
      const resolved = { ...(props ?? {}) }
      if (children.length === 1) resolved.children = children[0]
      else if (children.length > 1) resolved.children = children
      return { type, props: resolved, children }
    },
    useState(initial) {
      return [initial, () => {}]
    },
    useEffect() {},
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot()
    },
  }

  const spec = { id: undefined, factory: undefined }
  const windowStub = {
    __ModuleLoader__: {
      load(registration) {
        spec.id = registration.id
        spec.factory = registration.factory
      },
    },
  }
  const requireStub = name => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  }
  const factory = new Function('require', 'window', 'module', 'exports', source)
  factory(requireStub, windowStub, {}, {})
  const exported = spec.factory(requireStub)
  const realSetInterval = globalThis.setInterval
  globalThis.setInterval = () => 0
  try {
    exported.apply(ctx)
  } finally {
    globalThis.setInterval = realSetInterval
  }
  return { component, localeNamespace, registrations }
}

function fakeStore(state) {
  const noop = () => {}
  return {
    subscribe: () => () => {},
    getSnapshot: () => state,
    refresh: noop,
    configure: async () => ({ ok: true }),
    probe: noop,
    restart: noop,
    importDocument: async () => ({ ok: true }),
    setScope: noop,
    setTab: noop,
    toggleGroup: noop,
    openJson: noop,
    setJsonText: noop,
    applyJson: async () => ({ ok: true }),
    resetFile: async () => ({ ok: true }),
    migrateManager: async () => ({ ok: true }),
    exportCurrent: async () => '{}',
    notify: noop,
    dismiss: noop,
    setImportOpen: noop,
    setExportOpen: noop,
  }
}

function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit)
    return
  }
  if (typeof node === 'string') {
    visit(node)
    return
  }
  if (typeof node === 'object') {
    visit(node)
    if (typeof node.type === 'function') {
      walk(node.type(node.props), visit)
      return
    }
    for (const child of node.children ?? []) walk(child, visit)
  }
}

function render(component, state) {
  return component({ t: key => key, store: fakeStore(state) })
}

function texts(tree) {
  const found = []
  walk(tree, node => {
    if (typeof node === 'string') found.push(node)
    else if (node && typeof node === 'object' && node.props && typeof node.props === 'object') {
      for (const value of Object.values(node.props)) {
        if (typeof value === 'string') found.push(value)
      }
    }
  })
  return found
}

function hasText(tree, text) {
  return texts(tree).some(value => String(value).includes(text))
}

function countTypes(tree, type) {
  let count = 0
  walk(tree, node => {
    if (node && typeof node === 'object' && node.type === type) count += 1
  })
  return count
}

const captured = captureComponent()
check(typeof captured.component === 'function', 'the bundle registers a component')
check(captured.localeNamespace === 'settings.mcp-registry', 'the component owns its locale namespace')
check(captured.registrations.length === 1, 'one slot registration is captured')

const userRow = {
  name: 'shared',
  transport: 'stdio',
  target: 'node user.js',
  command: 'node',
  args: ['user.js'],
  env: {},
  cwd: '',
  url: '',
  headers: {},
  enabled: true,
  source: 'user',
  scope: 'user',
  state: 'enabled',
  shared: true,
  status: { state: 'connected', toolCount: 2, activeAgents: 1, instances: [] },
}
const overrideRow = {
  ...userRow,
  name: 'shared',
  command: 'node project.js',
  target: 'node project.js',
  source: 'project',
  scope: 'project',
  project: 'E:\\work\\a',
  state: 'enabled',
  shared: false,
}
const tombstoneRow = {
  name: 'gone',
  transport: '',
  target: '',
  enabled: false,
  source: 'project',
  scope: 'project',
  project: 'E:\\work\\a',
  state: 'tombstone',
  status: { state: 'disabled' },
}
const inheritedRow = {
  ...userRow,
  name: 'onlyUser',
  scope: 'project',
  project: 'E:\\work\\a',
  state: 'inherited',
  shared: true,
}
const overriddenRow = {
  ...userRow,
  scope: 'project',
  project: 'E:\\work\\a',
  state: 'overridden',
  projectState: 'replaced',
  projectRow: overrideRow,
  hidden: true,
}
const view = {
  protocolRevision: '2026-07-28',
  permissionMode: 'allow-all',
  user: {
    path: 'C:\\home\\.dsh\\config.json',
    exists: true,
    error: null,
    errors: [],
    servers: [userRow],
    effective: [userRow],
    activeAgents: 2,
  },
  projects: [{
    id: 'a',
    path: 'E:\\work\\a',
    title: 'a',
    filePath: 'E:\\work\\a\\.dsh\\config.json',
    exists: true,
    missing: false,
    error: null,
    errors: [],
    servers: [overrideRow, tombstoneRow],
    inherited: [inheritedRow],
    overridden: [overriddenRow],
    effective: [overrideRow, inheritedRow],
    activeAgents: 1,
  }],
  external: {
    manager: [{ name: 'legacy', transport: 'stdio', target: 'node legacy.js', enabled: true, source: 'manager', unmirrored: true, status: { state: 'connected', toolCount: 1 } }],
    static: [],
  },
  support: { ok: true },
  runtime: { ok: true },
  userFleet: { ok: true, initialized: true, error: null, namespace: 'mcp-manager' },
  userPath: 'C:\\home\\.dsh\\config.json',
}

const base = {
  view,
  error: null,
  notice: null,
  busy: false,
  scope: 'user',
  tab: 'servers',
  collapsed: { external: true },
  json: { loadedScope: null, text: '', effectiveText: '', error: null, busy: false },
  importOpen: false,
  exportOpen: false,
}

const loading = render(captured.component, { ...base, view: null })
check(hasText(loading, 'state.loading'), 'the page renders before the first read')

const userTree = render(captured.component, base)
check(countTypes(userTree, 'style') === 1, 'the page ships exactly one stylesheet')
check(hasText(userTree, '.dshmcp-row'), 'the stylesheet covers the server rows')
check(hasText(userTree, 'group.user'), 'the user tab renders the user group')
check(hasText(userTree, 'shared'), 'the user tab renders a user server')
check(hasText(userTree, 'badge.user'), 'the user server carries its source badge')
check(hasText(userTree, 'badge.shared'), 'the user server carries its shared badge')
check(hasText(userTree, 'hint.userShared'), 'the user group explains the shared fleet')
check(hasText(userTree, 'scope.user'), 'the scope selector offers the user level')
check(hasText(userTree, 'E:\\work\\a'), 'the project option is rendered from the view')
check(!hasText(userTree, 'badge.manager'), 'a collapsed external group does not render its rows')
check(countTypes(userTree, 'select') >= 1, 'the scope selector is a select')

const projectState = { ...base, scope: 'E:\\work\\a' }
const projectTree = render(captured.component, projectState)
check(hasText(projectTree, 'group.project'), 'the project tab renders its own group')
check(hasText(projectTree, 'group.inherited'), 'the project tab renders the inherited group')
check(hasText(projectTree, 'group.overridden'), 'the project tab renders the overridden group')
check(hasText(projectTree, 'badge.override'), 'an override carries its badge')
check(hasText(projectTree, 'badge.tombstone'), 'a tombstone carries its badge')
check(hasText(projectTree, 'badge.inherited'), 'an inherited row carries its badge')
check(hasText(projectTree, 'badge.hidden'), 'an overridden user row is marked hidden')
check(hasText(projectTree, 'hint.projectOverlay'), 'the project group explains overlays')

const externalState = {
  ...base,
  collapsed: { external: false },
}
const externalTree = render(captured.component, externalState)
check(hasText(externalTree, 'group.external'), 'the expanded external group is rendered')
check(hasText(externalTree, 'badge.manager'), 'a manager row is marked DSH manager')
check(hasText(externalTree, 'badge.unmirrored'), 'an unmirrored manager row is marked')
check(!hasText(externalTree, 'migrate.button'), 'the old migration action is gone')

const jsonState = {
  ...base,
  tab: 'json',
  json: {
    loadedScope: 'user',
    text: JSON.stringify({ mcpServers: { one: { command: 'node' } } }, null, 2),
    effectiveText: JSON.stringify({ mcpServers: { one: { command: 'node' } } }, null, 2),
    error: null,
    busy: false,
  },
}
const jsonTree = render(captured.component, jsonState)
check(hasText(jsonTree, 'json.apply'), 'the JSON tab renders its apply action')
check(hasText(jsonTree, 'json.file'), 'the JSON tab names the selected file')
check(hasText(jsonTree, 'json.preview'), 'the JSON tab offers the effective preview')

const errorTree = render(captured.component, {
  ...base,
  view: {
    ...view,
    user: { ...view.user, error: 'invalid JSON' },
  },
})
check(hasText(errorTree, 'error.file'), 'a file-level error is rendered')
check(hasText(errorTree, 'reset'), 'a file-level error offers a reset')

const supportTree = render(captured.component, {
  ...base,
  view: { ...view, support: { ok: false, reason: 'disabled' }, runtime: { ok: false, reason: 'disabled' } },
})
check(hasText(supportTree, 'error.support'), 'a disabled support state is rendered')
check(hasText(supportTree, 'error.runtime'), 'a disabled runtime state is rendered')

console.log(`ok — ${passed} client render checks passed`)
