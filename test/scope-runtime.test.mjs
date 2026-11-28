/**
 * Unit checks for the project-overlay runtime.
 *
 *   node test/scope-runtime.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ScopeStore } from '../src/scopes.js'
import { ScopeRuntime, toClientConfig } from '../src/scope-runtime.js'

let passed = 0

function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

function tick() {
  return new Promise(resolve => setTimeout(resolve, 0))
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mcp-overlay-'))
}

function writeJson(file, document) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
}

function createNamespace(options = {}) {
  return {
    name: 'mcp-client',
    inject: ['tools'],
    apply() {},
    Config: candidate => candidate,
    connectionStatusOf() {
      return { current: () => options.status ?? { state: 'connected', toolCount: 2 } }
    },
    probeServer: async () => ({
      ok: true,
      toolNames: ['one', 'two'],
      serverInfo: { name: 'fake-server', version: '1.0' },
    }),
  }
}

function createAgent(options) {
  return {
    id: options.id,
    session: { header: { cwd: options.cwd } },
    ctx: {
      plugin(_namespace, config) {
        const fiber = {
          config,
          disposed: false,
          dispose: async () => {
            fiber.disposed = true
            options.disposed.push(config.serverName)
          },
          ctx: { fiber: {} },
        }
        options.mounts.push(fiber)
        return fiber
      },
      tools: {
        restrict(filter) {
          const record = { deny: [...(filter?.deny ?? [])], disposed: false }
          options.restrictions.push(record)
          return () => { record.disposed = true }
        },
        guard(callback) {
          const record = { callback, disposed: false }
          options.guards.push(record)
          return () => { record.disposed = true }
        },
      },
    },
  }
}

function createCtx(options) {
  const listeners = new Map()
  return {
    logger: { warn() {}, error() {} },
    on(name, listener) {
      listeners.set(name, listener)
      return () => listeners.delete(name)
    },
    get(name) {
      if (name === 'loader') {
        return {
          import: async () => {
            if (options.loadError !== undefined) throw options.loadError
            return options.namespace
          },
          unwrapExports: value => value,
        }
      }
      if (name === 'configEditor') return { entries: () => [] }
      return undefined
    },
    agents: { list: () => options.agents() },
    tools: {
      definitions: () => options.definitions(),
    },
    emit(name, payload) {
      const listener = listeners.get(name)
      if (listener !== undefined) return listener(payload)
      return undefined
    },
    listeners,
  }
}

const root = tempDir()
const home = path.join(root, 'home')
const wsA = path.join(root, 'work-a')
const wsB = path.join(root, 'work-b')
const wsC = path.join(root, 'work-c')
fs.mkdirSync(home, { recursive: true })
for (const dir of [wsA, wsB, wsC]) fs.mkdirSync(dir, { recursive: true })
const userFile = path.join(home, '.dsh', 'config.json')
writeJson(userFile, {
  mcpServers: {
    shared: { command: 'user-shared' },
    common: { command: 'user-common' },
  },
})
writeJson(path.join(wsA, '.dsh', 'config.json'), {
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
    { id: 'c', path: wsC, title: 'C' },
  ],
})

const mountsA = []
const mountsB = []
const mountsC = []
const restrictionsA = []
const restrictionsB = []
const restrictionsC = []
const guardsA = []
const guardsB = []
const guardsC = []
const agentA = createAgent({ id: 'agent-a', cwd: wsA, mounts: mountsA, disposed: [], restrictions: restrictionsA, guards: guardsA })
const agentB = createAgent({ id: 'agent-b', cwd: wsB, mounts: mountsB, disposed: [], restrictions: restrictionsB, guards: guardsB })
const agentC = createAgent({ id: 'agent-c', cwd: path.join(root, 'elsewhere'), mounts: mountsC, disposed: [], restrictions: restrictionsC, guards: guardsC })
const agents = [agentA, agentB, agentC]
const namespace = createNamespace()
let definitions = [
  { name: 'mcp__shared__tool' },
  { name: 'mcp__common__tool' },
  { name: 'mcp__other__tool' },
]
const ctx = createCtx({ namespace, agents: () => agents, definitions: () => definitions })
const runtime = new ScopeRuntime(ctx, store, { enabled: true, startupTimeoutMs: 1000, sessionStartTimeoutMs: 1000, probeTimeoutMs: 1000 })

/* ── user servers are not mounted per agent; only project overlays are ──── */

runtime.start()
await runtime.settle()

check(mountsA.length === 2, 'the project mounts its two overlay entries')
check(mountsA.map(fiber => fiber.config.serverName).sort().join(',') === 'aOnly,shared', 'the overlay set is project-only')
check(mountsA.find(fiber => fiber.config.serverName === 'shared').config.command === 'project-shared', 'the project override version is mounted')
check(mountsB.length === 0, 'a project without a file mounts no user-level client')
check(mountsC.length === 0, 'an unconfigured cwd mounts no user-level client')
check(restrictionsA.length === 1, 'the project applies one shared-tool restriction')
check(restrictionsA[0].deny.join(',') === 'mcp__common__tool,mcp__shared__tool', 'the restriction hides both overridden/disabled user tools')
check(restrictionsA[0].deny.includes('mcp__other__tool') === false, 'unrelated global tools stay visible')
check(restrictionsB.length === 0, 'a project without overrides applies no restriction')
check(restrictionsC.length === 0, 'an unconfigured cwd applies no restriction')
check(guardsA.length === 1, 'the project applies one resource guard')
check(guardsA[0].callback({ name: 'read_mcp_resource', arguments: { server: 'common' } }) !== undefined, 'the resource guard denies a tombstoned server')
check(guardsA[0].callback({ name: 'read_mcp_resource', arguments: { server: 'shared' } }) === undefined, 'a full project override keeps its own resource provider reachable')
check(guardsA[0].callback({ name: 'read_mcp_resource', arguments: { server: 'other' } }) === undefined, 'the resource guard admits a visible server')
check(guardsA[0].callback({ name: 'other_tool', arguments: { server: 'common' } }) === undefined, 'the resource guard ignores unrelated tools')
check(guardsB.length === 0, 'a project without overrides applies no resource guard')

/* ── status is overlay-only ─────────────────────────────────────────────── */

const statusA = runtime.statusForProject(wsA)
check(statusA.activeAgents === 1, 'the project status counts its one agent')
check(statusA.servers.shared.state === 'connected', 'the overlay server is connected')
check(statusA.servers.aOnly.state === 'connected', 'a project-only server is connected')
const statusB = runtime.statusForProject(wsB)
check(statusB.servers.shared === undefined, 'the shared user server is not an overlay status')

/* ── tool changes reapply restrictions ──────────────────────────────────── */

definitions = [
  { name: 'mcp__shared__tool' },
  { name: 'mcp__shared__late' },
  { name: 'mcp__common__tool' },
  { name: 'mcp__other__tool' },
]
ctx.emit('tools/change')
await tick()
const latestA = restrictionsA.at(-1)
check(latestA.deny.includes('mcp__shared__late'), 'a late shared tool is hidden after tools/change')
check(restrictionsA[0].disposed === true, 'the previous restriction was lifted')

/* ── project changes update overlays and visibility ─────────────────────── */

writeJson(path.join(wsA, '.dsh', 'config.json'), {
  mcpServers: {
    shared: { command: 'project-shared-v2' },
    aOnly: { command: 'project-a' },
    common: { command: 'project-common' },
  },
})
store.reload()
await runtime.reconcileProject(wsA)
check(mountsA.some(fiber => fiber.config.command === 'project-shared-v2'), 'a changed project entry is remounted')
check(mountsA.some(fiber => fiber.config.serverName === 'common'), 'a new project override is mounted')
check(!mountsA.some(fiber => fiber.config.serverName === 'common' && fiber.config.command === 'user-common'), 'the user version is never mounted as an overlay')
check(restrictionsA.at(-1).deny.includes('mcp__common__tool'), 'the new override still hides the user copy')

writeJson(path.join(wsA, '.dsh', 'config.json'), { mcpServers: {} })
store.reload()
await runtime.reconcileProject(wsA)
check(mountsA.every(fiber => fiber.disposed === true), 'all overlays were removed')
check(restrictionsA.at(-1).disposed === true, 'removing the project entries lifts the restriction')
check(guardsA.at(-1).disposed === true, 'removing the project entries lifts the resource guard')

/* ── probe/restart routing ──────────────────────────────────────────────── */

writeJson(path.join(wsA, '.dsh', 'config.json'), { mcpServers: { aOnly: { command: 'project-a' } } })
store.reload()
await runtime.reconcileProject(wsA)
const probeOverlay = await runtime.probe('project', wsA, 'aOnly')
check(probeOverlay.ok === true, 'a project overlay can be probed')
check(probeOverlay.probe.toolNames.length === 2, 'the probe reports its tools')
const probeShared = await runtime.probe('project', wsA, 'shared')
check(probeShared.ok === false, 'an inherited shared server is not probed by the overlay runtime')
const probeUser = await runtime.probe('user', wsA, 'shared')
check(probeUser.ok === false, 'the runtime refuses user-level probes')
const restartOverlay = await runtime.restart('project', wsA, 'aOnly')
check(restartOverlay.ok === true, 'a project overlay can be restarted')

/* ── new agent: no overlay, no wait ─────────────────────────────────────── */

const mountsD = []
const restrictionsD = []
const guardsD = []
const agentD = createAgent({ id: 'agent-d', cwd: wsB, mounts: mountsD, disposed: [], restrictions: restrictionsD, guards: guardsD })
agents.push(agentD)
const attachResult = ctx.emit('agent/created', { agent: agentD })
check(attachResult === undefined, 'an agent without overlays does not hold the serial creation')
await runtime.settle()
check(mountsD.length === 0, 'the new agent mounts no user-level client')
check(restrictionsD.length === 0, 'the new agent has no restriction')

/* ── new agent with an overlay waits and gets hidden user tools ─────────── */

writeJson(path.join(wsA, '.dsh', 'config.json'), {
  mcpServers: {
    aOnly: { command: 'project-a' },
    shared: { disabled: true },
  },
})
store.reload()
await runtime.reconcileProject(wsA)
const mountsE = []
const restrictionsE = []
const guardsE = []
const agentE = createAgent({ id: 'agent-e', cwd: wsA, mounts: mountsE, disposed: [], restrictions: restrictionsE, guards: guardsE })
agents.push(agentE)
const attachPromise = ctx.emit('agent/created', { agent: agentE })
check(attachPromise !== undefined && typeof attachPromise.then === 'function', 'an overlay agent holds the serial creation for its mounts')
await attachPromise
await runtime.settle()
check(mountsE.some(fiber => fiber.config.serverName === 'aOnly'), 'the overlay agent mounts its project entry')
check(restrictionsE.length === 1 && restrictionsE[0].deny.includes('mcp__shared__tool'), 'the overlay agent hides the shared user tools')
check(guardsE.length === 1 && guardsE[0].callback({ name: 'list_mcp_resources', arguments: { server: 'shared' } }) !== undefined, 'the overlay agent guards the shared resources')

/* ── disposal ──────────────────────────────────────────────────────────── */

ctx.emit('agent/disposed', { agent: agentE })
await tick()
check(restrictionsE.length === 1 && restrictionsE[0].disposed === true, 'disposing an agent lifts its restriction')
check(guardsE.length === 1 && guardsE[0].disposed === true, 'disposing an agent lifts its resource guard')
await runtime.dispose()
check(restrictionsA.every(record => record.disposed === true), 'disposing the runtime lifts every restriction')

/* ── config mapping ────────────────────────────────────────────────────── */

const config = toClientConfig(namespace, 'x', { transport: 'stdio', command: 'node', args: [], env: { A: '1' }, cwd: '/tmp', enabled: true }, 1234)
check(config.serverName === 'x', 'the overlay config names the server')
check(config.transport === 'stdio', 'the overlay config keeps the transport')
check(config.startupTimeoutMs === 1234, 'the overlay config carries the startup budget')
check(config.env.A === '1', 'the overlay config carries the environment')

console.log(`ok — ${passed} overlay runtime checks passed`)
