/**
 * Unit checks for the file-scope registry.
 *
 *   node test/registry.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { McpRegistry } from '../src/registry.js'
import { ScopeStore } from '../src/scopes.js'

let passed = 0

function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mcp-registry-'))
}

function writeJson(file, document) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function makeHarness(options = {}) {
  const root = tempDir()
  const home = path.join(root, 'home')
  const wsA = path.join(root, 'work-a')
  const wsB = path.join(root, 'work-b')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(wsA, { recursive: true })
  fs.mkdirSync(wsB, { recursive: true })
  const userFile = path.join(home, '.dsh', 'config.json')
  writeJson(userFile, options.userDocument ?? {
    mcpServers: {
      shared: { command: 'user-shared', env: { TOKEN: 'secret' } },
      common: { command: 'user-common' },
    },
  })
  writeJson(path.join(wsA, '.dsh', 'config.json'), options.projectDocument ?? {
    mcpServers: {
      shared: { command: 'project-shared' },
      common: { disabled: true },
      aOnly: { command: 'project-a' },
    },
  })
  const store = new ScopeStore({
    env: { DSH_HOME: path.join(home, '.dsh') },
    home,
    userConfigPath: userFile,
    workspaces: [
      { id: 'a', path: wsA, title: 'A' },
      { id: 'b', path: wsB, title: 'B' },
    ],
  })
  const manager = { servers: Object.fromEntries(store.userState.servers), extra: {} }
  for (const [name, entry] of Object.entries(options.managerExtra ?? {})) manager.servers[name] = entry
  const calls = { all: 0, projects: [], probes: [], restarts: [], sync: 0 }
  const fleet = {
    fail: false,
    status: () => (fleet.fail
      ? { ok: false, error: 'sync failed', initialized: true, syncedAt: 1, namespace: 'mcp-manager' }
      : { ok: true, error: null, initialized: true, syncedAt: 1, namespace: 'mcp-manager' }),
    statuses: () => new Map(Object.entries(manager.servers).map(([name, entry]) => [
      name,
      entry.enabled === false ? { state: 'disabled' } : { state: 'connected', toolCount: 1 },
    ])),
    readServers: () => manager.servers,
    sync: async () => {
      calls.sync += 1
      if (fleet.fail) return { ok: false, error: 'sync failed' }
      manager.servers = Object.fromEntries(store.userState.servers)
      for (const [name, entry] of Object.entries(manager.extra)) manager.servers[name] = entry
      return { ok: true }
    },
    probe: async name => {
      calls.probes.push(['user', name])
      return { ok: true, probe: { toolNames: ['one'] } }
    },
    restart: async name => {
      calls.restarts.push(['user', name])
      return { ok: true }
    },
  }
  const runtime = {
    availability: () => ({ ok: true }),
    statusForProject: value => {
      const servers = {}
      for (const name of store.projectOverlayServers(value).keys()) {
        servers[name] = { state: 'connected', toolCount: 1, activeAgents: 1, instances: [] }
      }
      return { activeAgents: 1, servers }
    },
    reconcileAll() { calls.all += 1; return Promise.resolve({ ok: true }) },
    reconcileProject(value) { calls.projects.push(value); return Promise.resolve({ ok: true }) },
    probe: async (scope, project, name) => {
      calls.probes.push([scope, project, name])
      return { ok: true, probe: { toolNames: ['one'] } }
    },
    restart: async (scope, project, name) => {
      calls.restarts.push([scope, project, name])
      return { ok: true }
    },
  }
  const ctx = {
    get(name) {
      if (name === 'agents') return { list: () => [{ id: 'one' }, { id: 'two' }] }
      return undefined
    },
    configEditor: {
      configuration: () => options.staticRows ?? [],
      entries: () => [],
    },
  }
  const config = {
    defaultPermissionMode: 'ask',
    fileScopesEnabled: options.fileScopesEnabled !== false,
    allowStreamableHttp: true,
    probeTimeoutMs: 1000,
    importMaxEntries: 20,
  }
  const registry = new McpRegistry(ctx, config, { scopeStore: store, scopeRuntime: runtime, userFleet: fleet })
  return { root, home, wsA, wsB, userFile, store, manager, calls, fleet, runtime, registry }
}

/* ── shared user view, project groups, external filtering ───────────────── */

{
  const harness = makeHarness({
    managerExtra: { legacy: { transport: 'stdio', command: 'legacy', args: [], env: {}, cwd: '', enabled: true } },
    staticRows: [{
      entry: {
        options: { id: 'static-1', name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'static-one', transport: 'stdio', command: 'cmd' } },
        fiber: { effectiveConfig: { serverName: 'static-one', transport: 'stdio', command: 'cmd' } },
      },
    }],
  })
  const view = harness.registry.view()
  check(view.support.ok === true, 'the file scopes are supported')
  check(view.runtime.ok === true, 'the overlay runtime is available')
  check(view.userFleet.ok === true, 'the shared fleet is synchronized')
  check(view.user.servers.length === 2, 'the user view lists the user file entries')
  check(view.user.servers.every(row => row.shared === true), 'user rows are marked shared')
  check(view.user.servers.find(row => row.name === 'shared').status.state === 'connected', 'a user row uses the manager status')
  check(view.user.servers.find(row => row.name === 'shared').status.activeAgents === 2, 'the shared status counts every live session')
  check(view.user.activeAgents === 2, 'the user scope counts every live session')
  check(view.projects.length === 2, 'both configured projects are listed')
  const projectA = view.projects.find(item => item.path === harness.store.workspaceFor(harness.wsA).path)
  const projectB = view.projects.find(item => item.path === harness.store.workspaceFor(harness.wsB).path)
  check(projectA.servers.length === 3, 'the project view lists its file entries')
  check(projectA.servers.find(row => row.name === 'shared').status.state === 'connected', 'a project overlay uses the overlay status')
  check(projectA.servers.find(row => row.name === 'common').status.state === 'disabled', 'a tombstone is disabled')
  check(projectA.overridden.find(row => row.name === 'shared').projectState === 'replaced', 'a replacement is marked')
  check(projectA.overridden.find(row => row.name === 'shared').hidden === true, 'the overridden user row is hidden')
  check(projectA.overridden.find(row => row.name === 'shared').status.state === 'connected', 'the hidden shared instance remains connected')
  check(projectA.overridden.find(row => row.name === 'common').projectState === 'disabled', 'a tombstone override is marked disabled')
  check(projectA.inherited.length === 0, 'both user entries are overridden or disabled in A')
  check(projectA.activeAgents === 1, 'the project counts its overlay sessions')
  check(projectB.servers.length === 0, 'project B has no file entries')
  check(projectB.inherited.length === 2, 'project B inherits both user entries')
  check(projectB.inherited.every(row => row.shared === true), 'inherited rows are marked shared')
  check(projectB.inherited.find(row => row.name === 'shared').status.state === 'connected', 'inherited rows use the manager status')
  check(projectB.effective.every(row => row.shared === true), 'project B effective rows are shared')
  check(view.external.manager.length === 1, 'an unmirrored manager entry is shown read-only')
  check(view.external.manager[0].name === 'legacy', 'the unmirrored entry is the manager extra')
  check(view.external.manager[0].unmirrored === true, 'the external manager row is marked unmirrored')
  check(view.external.static.length === 1, 'static rows are still shown read-only')

  const masked = harness.registry.view({ mask: true })
  check(masked.user.servers.find(row => row.name === 'shared').env.TOKEN === '[redacted]', 'masking hides a literal environment value')
  check(harness.registry.view().user.servers.find(row => row.name === 'shared').env.TOKEN === 'secret', 'the page view keeps the value')
}

/* ── configure, sync, import, replace, and export ───────────────────────── */

{
  const harness = makeHarness()
  const added = await harness.registry.configure({
    scope: 'user',
    action: 'add',
    name: 'added',
    transport: 'stdio',
    command: 'node',
  })
  check(added.ok === true, 'a user add succeeds')
  check(harness.calls.sync === 1, 'a user change syncs the shared fleet')
  check(harness.calls.all === 1, 'a user change reconciles the project overlays')
  check(readJson(harness.userFile).mcpServers.added.command === 'node', 'the user file carries the entry')

  const overridden = await harness.registry.configure({
    scope: 'project',
    project: harness.wsA,
    action: 'add',
    name: 'added',
    transport: 'stdio',
    command: 'project-node',
  })
  check(overridden.ok === true, 'a project overlay add succeeds')
  check(harness.calls.projects.includes(harness.wsA), 'a project change reconciles that project')
  check(harness.store.projectOverlayServers(harness.wsA).get('added').command === 'project-node', 'the project overlay is effective')

  const disabled = await harness.registry.configure({
    scope: 'project',
    project: harness.wsA,
    action: 'disable',
    name: 'added',
  })
  check(disabled.ok === true, 'a project disable succeeds')
  check(!harness.store.projectOverlayServers(harness.wsA).has('added'), 'the project disable removes the overlay')
  check(harness.store.hiddenUserNames(harness.wsA).has('added'), 'the project disable hides the user copy')
  const restored = await harness.registry.configure({
    scope: 'project',
    project: harness.wsA,
    action: 'remove',
    name: 'added',
  })
  check(restored.ok === true, 'removing the project entry restores inheritance')
  check(harness.store.effectiveFor(harness.wsA).get('added').command === 'node', 'the user entry is effective again')

  const imported = await harness.registry.importDocument(
    JSON.stringify({ mcpServers: { imported: { command: 'node', args: ['--imported'] } } }),
    { scope: 'user' },
  )
  check(imported.ok === true, 'a user import succeeds')
  check(harness.store.userState.servers.has('imported'), 'the imported entry is stored')
  check(harness.calls.sync >= 2, 'the import syncs the shared fleet')
  const invalid = await harness.registry.importDocument('{ not json', { scope: 'user' })
  check(invalid.ok === false, 'invalid JSON is refused')

  const replaced = await harness.registry.replaceDocument({
    scope: 'project',
    project: harness.wsA,
    document: { mcpServers: { alpha: { command: 'node' }, gone: { disabled: true } } },
  })
  check(replaced.ok === true, 'a project replacement succeeds')
  check(harness.store.projectOverlayServers(harness.wsA).has('alpha'), 'the replacement overlay is effective')
  const rejected = await harness.registry.replaceDocument({
    scope: 'user',
    document: { mcpServers: { tomb: { disabled: true } } },
  })
  check(rejected.ok === false, 'a user tombstone replacement is refused')

  const exported = harness.registry.exportDocument({ scope: 'project', project: harness.wsA })
  check(exported.ok === true, 'a file export succeeds')
  check(exported.document.mcpServers.alpha.command === 'node', 'the file export is the project file')
  const effective = harness.registry.exportDocument({ scope: 'project', project: harness.wsA, effective: true })
  check(effective.ok === true, 'an effective export succeeds')
  check(effective.document.mcpServers.alpha.command === 'node', 'the effective export carries the project overlay')
  check(effective.document.mcpServers.gone === undefined, 'the effective export omits the tombstone')
  check(effective.document.mcpServers.added.command === 'node', 'the effective export carries the inherited user entry')
}

/* ── reload, sync failure, and reset ────────────────────────────────────── */

{
  const harness = makeHarness()
  const first = await harness.registry.reloadFiles()
  check(first.ok === true && first.userChanged === false, 'a reload of unchanged files reports no user change')
  writeJson(harness.userFile, { mcpServers: { external: { command: 'node' } } })
  const second = await harness.registry.reloadFiles()
  check(second.ok === true && second.userChanged === true, 'a reload detects an external user change')
  check(harness.calls.all >= 1, 'a reload reconciles the overlays')
  check(harness.calls.sync >= 1, 'a reload syncs the shared fleet')
  check(harness.registry.view().user.servers.some(row => row.name === 'external'), 'the reloaded entry appears in the view')

  writeJson(harness.userFile, { mcpServers: [] })
  harness.store.reload()
  const reset = await harness.registry.resetFile({ scope: 'user' })
  check(reset.ok === true, 'a reset succeeds')
  check(readJson(harness.userFile).mcpServers !== undefined, 'the reset file is a valid empty map')

  harness.fleet.fail = true
  const warned = await harness.registry.configure({ scope: 'user', action: 'add', name: 'warned', transport: 'stdio', command: 'node' })
  check(warned.ok === true, 'the file write still succeeds when the fleet sync fails')
  check(typeof warned.warning === 'string', 'the sync failure is returned as a warning')
  check(harness.registry.view().userFleet.ok === false, 'the view reports the fleet sync failure')
}

/* ── probe, restart, and current project routing ────────────────────────── */

{
  const harness = makeHarness()
  const userProbe = await harness.registry.probe('shared', { scope: 'user' })
  check(userProbe.ok === true, 'a user probe succeeds')
  check(harness.calls.probes.at(-1)[0] === 'user', 'the user probe reaches the shared fleet')

  const overlayProbe = await harness.registry.probe('shared', { scope: 'project', project: harness.wsA })
  check(overlayProbe.ok === true, 'a project override probe succeeds')
  check(harness.calls.probes.at(-1)[0] === 'project', 'the project override probe reaches the overlay runtime')

  const inheritedProbe = await harness.registry.probe('shared', { scope: 'project', project: harness.wsB })
  check(inheritedProbe.ok === true, 'an inherited user server probe succeeds')
  check(harness.calls.probes.at(-1)[0] === 'user', 'an inherited user probe delegates to the shared fleet')

  const tombstoneProbe = await harness.registry.probe('common', { scope: 'project', project: harness.wsA })
  check(tombstoneProbe.ok === false, 'a tombstoned server cannot be probed in that project')

  const userRestart = await harness.registry.restart('shared', { scope: 'user' })
  check(userRestart.ok === true, 'a user restart succeeds')
  check(harness.calls.restarts.at(-1)[0] === 'user', 'the user restart reaches the shared fleet')
  const overlayRestart = await harness.registry.restart('shared', { scope: 'project', project: harness.wsA })
  check(overlayRestart.ok === true, 'a project override restart succeeds')
  check(harness.calls.restarts.at(-1)[0] === 'project', 'the project override restart reaches the overlay runtime')

  const current = harness.registry.currentProject({ session: { header: { cwd: harness.wsA } } })
  check(current.path === harness.store.workspaceFor(harness.wsA).path, 'the current project resolves from the session cwd')
  check(harness.registry.currentProject({ session: { header: { cwd: path.join(harness.root, 'elsewhere') } } }) === undefined, 'an unconfigured cwd has no project')
}

/* ── disabled file scopes ───────────────────────────────────────────────── */

{
  const harness = makeHarness({ fileScopesEnabled: false })
  const view = harness.registry.view()
  check(view.support.ok === false, 'a disabled file-scope deployment reports so')
  check(view.runtime.ok === false, 'the overlay runtime support is reported separately')
  check(view.userFleet.ok === false, 'the shared fleet support is reported separately')
  check(view.user === null, 'no user view is offered when file scopes are disabled')
}

console.log(`ok — ${passed} registry checks passed`)
