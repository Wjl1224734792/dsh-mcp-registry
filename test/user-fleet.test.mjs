/**
 * Unit checks for the shared user-level fleet.
 *
 *   node test/user-fleet.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ScopeStore } from '../src/scopes.js'
import { UserFleet } from '../src/user-fleet.js'

let passed = 0

function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mcp-user-fleet-'))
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
  fs.mkdirSync(home, { recursive: true })
  const userFile = path.join(home, '.dsh', 'config.json')
  const store = new ScopeStore({
    env: { DSH_HOME: path.join(home, '.dsh') },
    home,
    userConfigPath: userFile,
    workspaces: [],
  })
  const manager = {
    ns: 'mcp-manager',
    servers: options.managerServers ?? {},
    revision: 0,
    conflictOnce: false,
  }
  const calls = { probe: [], restart: [] }
  const ctx = {
    settings: {
      describe: () => [{ ns: manager.ns, value: { servers: manager.servers }, revision: manager.revision }],
      mutate: async (_ns, ops, revision) => {
        if (manager.conflictOnce) {
          manager.conflictOnce = false
          const error = new Error('conflict')
          error.code = 'SETTINGS_CONFLICT'
          throw error
        }
        if (revision !== manager.revision) {
          const error = new Error('revision conflict')
          error.code = 'SETTINGS_CONFLICT'
          throw error
        }
        for (const op of ops) {
          if (op.path?.[0] !== 'servers') continue
          const name = op.path[1]
          if (op.op === 'set') manager.servers[name] = op.value
          if (op.op === 'unset') delete manager.servers[name]
        }
        manager.revision += 1
      },
    },
    mcpManager: {
      list: () => Object.entries(manager.servers).map(([name, entry]) => ({
        name,
        status: entry.enabled === false ? { state: 'disabled' } : { state: 'connected', toolCount: 1 },
      })),
      probe: async (name) => {
        calls.probe.push(name)
        return { ok: true, toolNames: ['one'], serverInfo: { name: 'fake' } }
      },
      restart: async (name) => { calls.restart.push(name) },
    },
    configEditor: { entries: () => [] },
  }
  const fleet = new UserFleet(ctx, store, { managerNamespace: 'mcp-manager', probeTimeoutMs: 1000 })
  return { root, home, userFile, store, manager, calls, ctx, fleet }
}

/* ── mirror the file into an empty manager ──────────────────────────────── */

{
  const harness = makeHarness()
  writeJson(harness.userFile, {
    mcpServers: {
      context7: { command: 'cmd', args: ['/c', 'npx', '-y', '@upstash/context7-mcp'] },
      disabled: { command: 'node', disabled: true },
    },
  })
  harness.store.reload()
  const result = await harness.fleet.sync({ adopt: true })
  check(result.ok === true, 'the first sync succeeds')
  check(result.set.includes('context7') && result.set.includes('disabled'), 'both user entries are mirrored')
  check(harness.manager.servers.context7.command === 'cmd', 'the manager stores the normalized command')
  check(harness.manager.servers.disabled.enabled === false, 'a disabled user entry is mirrored as disabled')
  check(harness.fleet.initialized === true, 'the fleet records a successful initial synchronization')
  check(harness.fleet.status().ok === true, 'the fleet status reports success')
  const statuses = harness.fleet.statuses()
  check(statuses.get('context7').state === 'connected', 'the manager status is exposed')
  check(statuses.get('disabled').state === 'disabled', 'the disabled entry has a disabled status')

  const second = await harness.fleet.sync()
  check(second.ok === true && second.changed === false, 'an unchanged sync issues no write')
}

/* ── removals and additions ─────────────────────────────────────────────── */

{
  const harness = makeHarness()
  writeJson(harness.userFile, { mcpServers: { one: { command: 'node' }, two: { command: 'node' } } })
  harness.store.reload()
  await harness.fleet.sync({ adopt: true })
  check(Object.keys(harness.manager.servers).sort().join(',') === 'one,two', 'both entries are mirrored')
  writeJson(harness.userFile, { mcpServers: { two: { command: 'node' }, three: { command: 'node' } } })
  harness.store.reload()
  const result = await harness.fleet.sync()
  check(result.set.includes('three'), 'a new entry is added')
  check(result.removed.includes('one'), 'a removed entry is unset')
  check(Object.keys(harness.manager.servers).sort().join(',') === 'three,two', 'the manager mirrors the new file')
}

/* ── first-sync adoption ────────────────────────────────────────────────── */

{
  const harness = makeHarness({
    managerServers: {
      adopted: { transport: 'stdio', command: 'manager-adopted', args: [], env: {}, cwd: '', enabled: true },
      duplicate: { transport: 'stdio', command: 'manager-duplicate', args: [], env: {}, cwd: '', enabled: true },
    },
  })
  writeJson(harness.userFile, { mcpServers: { duplicate: { command: 'user-duplicate' } } })
  harness.store.reload()
  const result = await harness.fleet.sync({ adopt: true })
  check(result.ok === true, 'the adoption sync succeeds')
  check(result.adopted.includes('adopted'), 'an unmatched manager entry is adopted')
  check(readJson(harness.userFile).mcpServers.adopted.command === 'manager-adopted', 'the adopted entry lands in the user file')
  check(harness.store.userState.servers.get('duplicate').command === 'user-duplicate', 'the user file wins a collision')
  check(harness.manager.servers.duplicate.command === 'user-duplicate', 'the manager is corrected to the user version')
  check(harness.manager.servers.adopted.command === 'manager-adopted', 'the adopted entry is present in the manager')
}

/* ── invalid user file leaves the fleet unchanged ───────────────────────── */

{
  const harness = makeHarness()
  writeJson(harness.userFile, { mcpServers: { one: { command: 'node' } } })
  harness.store.reload()
  await harness.fleet.sync({ adopt: true })
  const before = JSON.stringify(harness.manager.servers)
  fs.writeFileSync(harness.userFile, '{ not json', 'utf8')
  harness.store.reload()
  const result = await harness.fleet.sync()
  check(result.ok === false, 'an invalid user file refuses synchronization')
  check(JSON.stringify(harness.manager.servers) === before, 'the shared fleet is left unchanged')
  check(harness.fleet.status().ok === false, 'the fleet status reports the failure')
}

/* ── invalid manager extra is left external, not deleted ────────────────── */

{
  const harness = makeHarness({
    managerServers: {
      bad: { transport: 'stdio', args: [] },
    },
  })
  writeJson(harness.userFile, { mcpServers: { good: { command: 'node' } } })
  harness.store.reload()
  const result = await harness.fleet.sync({ adopt: true })
  check(result.ok === true, 'the sync still succeeds with an unadoptable extra')
  check(result.rejected.some(item => item.name === 'bad'), 'the unadoptable manager entry is reported')
  check(harness.manager.servers.bad !== undefined, 'the unadoptable entry is not deleted')
  check(harness.manager.servers.good.command === 'node', 'the user entry is mirrored')
  const again = await harness.fleet.sync()
  check(again.ok === true, 'a later sync succeeds')
  check(harness.manager.servers.bad !== undefined, 'a later sync still leaves the external entry alone')
}

/* ── revision conflict retry ────────────────────────────────────────────── */

{
  const harness = makeHarness()
  writeJson(harness.userFile, { mcpServers: { one: { command: 'node' } } })
  harness.store.reload()
  await harness.fleet.sync({ adopt: true })
  harness.manager.conflictOnce = true
  writeJson(harness.userFile, { mcpServers: { one: { command: 'node' }, two: { command: 'node' } } })
  harness.store.reload()
  const result = await harness.fleet.sync()
  check(result.ok === true, 'a settings conflict is retried')
  check(harness.manager.servers.two !== undefined, 'the retried write is applied')
}

/* ── probe and restart delegation ───────────────────────────────────────── */

{
  const harness = makeHarness()
  writeJson(harness.userFile, { mcpServers: { one: { command: 'node' } } })
  harness.store.reload()
  await harness.fleet.sync({ adopt: true })
  const probe = await harness.fleet.probe('one')
  check(probe.ok === true, 'the fleet probes through the manager')
  check(harness.calls.probe.includes('one'), 'the probe reaches the manager')
  const restart = await harness.fleet.restart('one')
  check(restart.ok === true, 'the fleet restarts through the manager')
  check(harness.calls.restart.includes('one'), 'the restart reaches the manager')
}

/* ── unavailable manager ────────────────────────────────────────────────── */

{
  const harness = makeHarness()
  const bare = new UserFleet({ configEditor: { entries: () => [] } }, harness.store, {})
  const result = await bare.sync()
  check(result.ok === false, 'an absent manager refuses the sync')
  check(String(result.error).includes('unavailable'), 'the error names the unavailable manager')
}

console.log(`ok — ${passed} user fleet checks passed`)
