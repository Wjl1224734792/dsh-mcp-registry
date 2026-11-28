/**
 * Unit checks for the user/project scope store.
 *
 *   node test/scopes.test.mjs
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MAX_SCOPE_FILE_BYTES,
  ScopeStore,
  canonicalScopePath,
  defaultUserConfigPath,
  scopeKey,
} from '../src/scopes.js'

let passed = 0

function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mcp-scopes-'))
}

function writeJson(file, document) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function makeStore(options = {}) {
  const root = tempDir()
  const home = path.join(root, 'home')
  const wsA = path.join(root, 'work-a')
  const wsB = path.join(root, 'work-b')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(wsA, { recursive: true })
  fs.mkdirSync(wsB, { recursive: true })
  const userFile = options.userFile ?? path.join(home, '.dsh', 'config.json')
  const store = new ScopeStore({
    env: { DSH_HOME: path.join(home, '.dsh') },
    home,
    userConfigPath: userFile,
    workspaces: options.workspaces ?? [
      { id: 'a', path: wsA, title: 'A' },
      { id: 'b', path: wsB, title: 'B' },
    ],
    allowStreamableHttp: true,
    maxServers: options.maxServers ?? 50,
    importMaxEntries: 20,
  })
  return { root, home, wsA, wsB, userFile, store }
}

function userFileOf(env, home) {
  return path.join(home, '.dsh', 'config.json')
}

function effectiveNames(store, project) {
  return [...store.effectiveFor(project).keys()].sort()
}

/* ── path helpers ───────────────────────────────────────────────────────── */

{
  const root = tempDir()
  check(defaultUserConfigPath({ DSH_HOME: root }, root) === path.join(root, 'config.json'), 'DSH_HOME decides the user file')
  check(defaultUserConfigPath({}, path.join(root, 'home')) === path.join(root, 'home', '.dsh', 'config.json'), 'the home fallback decides the user file')
  check(canonicalScopePath(`${root}${path.sep}`) === path.resolve(root), 'a trailing separator is removed')
  check(canonicalScopePath('') === '', 'an empty path stays empty')
  check(scopeKey(root) !== '', 'a workspace path produces a lookup key')
}

/* ── loading and precedence ─────────────────────────────────────────────── */

{
  const { wsA, wsB, userFile, store } = makeStore()
  writeJson(userFile, {
    version: 2,
    custom: { keep: true },
    mcpServers: {
      shared: { command: 'user-shared' },
      onlyUser: { command: 'user-only' },
      disabledUser: { command: 'user-disabled', disabled: true },
    },
  })
  writeJson(path.join(wsA, '.dsh', 'config.json'), {
    mcpServers: {
      shared: { command: 'project-shared', args: ['--project'] },
      onlyProject: { command: 'project-only' },
      disabledUser: { disabled: true },
    },
  })
  store.reload()

  check(store.userState.error === null, 'a valid user file loads')
  check(store.userState.servers.has('shared'), 'a user server loads')
  check(store.userState.servers.get('disabledUser').enabled === false, 'a disabled user entry stays disabled')
  check(store.workspaceFor(wsA).title === 'A', 'a project resolves to its workspace')
  check(store.resolveProject(wsA).path === store.workspaceFor(wsA).path, 'a cwd resolves to the exact project')
  check(store.resolveProject(path.join(wsA, 'nested')) === undefined, 'a nested directory does not inherit a project')

  const effectiveA = store.effectiveFor(wsA)
  check(effectiveA.get('shared').command === 'project-shared', 'a project entry overrides the user entry')
  check(effectiveA.get('onlyProject').command === 'project-only', 'a project-only entry is effective')
  check(effectiveA.get('onlyUser').command === 'user-only', 'an unmodified user entry is inherited')
  check(!effectiveA.has('disabledUser'), 'a project tombstone removes the user entry')
  check(effectiveNames(store, wsB).join(',') === 'onlyUser,shared', 'another project keeps the user precedence')
  check(!store.effectiveFor(undefined).has('disabledUser'), 'a disabled user entry is not effective')
  check(effectiveNames(store, undefined).join(',') === 'onlyUser,shared', 'the user layer applies without a project')

  const view = store.view()
  const projectA = view.projects.find(item => item.path === store.workspaceFor(wsA).path)
  const projectB = view.projects.find(item => item.path === store.workspaceFor(wsB).path)
  check(projectA.servers.some(row => row.name === 'shared' && row.state === 'enabled'), 'the project view lists its file rows')
  check(projectA.inherited.some(row => row.name === 'onlyUser'), 'the project view lists inherited user rows')
  check(projectA.overridden.find(row => row.name === 'shared').projectState === 'replaced', 'the project view marks a replacement')
  check(projectA.overridden.find(row => row.name === 'disabledUser').projectState === 'disabled', 'the project view marks a tombstone')
  check(projectB.servers.length === 0, 'a project without a file has no file rows')
  check(projectB.inherited.some(row => row.name === 'shared'), 'a project without a file inherits user rows')
  check(projectA.effective.some(row => row.name === 'shared' && row.source === 'project'), 'the effective view marks the project source')
  check(projectB.effective.some(row => row.name === 'shared' && row.source === 'user'), 'the effective view marks the user source')

  const exported = store.exportDocument({ scope: 'project', project: wsA })
  check(exported.ok === true, 'a project export succeeds')
  check(exported.document.mcpServers.shared.command === 'project-shared', 'the export is the project file, not the merge')
  check(exported.document.mcpServers.disabledUser.disabled === true, 'the export preserves a tombstone')
  const effectiveDoc = store.effectiveDocument(wsA)
  check(effectiveDoc.mcpServers.shared.command === 'project-shared', 'the effective document carries the override')
  check(effectiveDoc.mcpServers.disabledUser === undefined, 'the effective document omits a tombstone')
  check(effectiveDoc.mcpServers.onlyUser.command === 'user-only', 'the effective document carries the inherited user entry')

  const before = fs.readFileSync(userFile, 'utf8')
  const mutated = store.configure({ scope: 'user', action: 'add', name: 'added', transport: 'stdio', command: 'node' })
  check(mutated.ok === true, 'a user add succeeds')
  const after = readJson(userFile)
  check(after.custom.keep === true, 'unknown top-level keys are preserved')
  check(after.version === 2, 'the version key is preserved')
  check(after.mcpServers.added.command === 'node', 'the added entry is written')
  check(before.includes('onlyUser'), 'the previous document was present before the write')
}

/* ── project mutations, tombstones, and restoration ─────────────────────── */

{
  const { wsA, userFile, store } = makeStore()
  check(store.configure({ scope: 'user', action: 'add', name: 'ctx', transport: 'stdio', command: 'user-ctx' }).ok, 'the user server is added')
  check(store.configure({ scope: 'project', project: wsA, action: 'add', name: 'ctx', transport: 'stdio', command: 'project-ctx' }).ok, 'a project override is added')
  check(store.effectiveFor(wsA).get('ctx').command === 'project-ctx', 'the override is effective')
  check(store.configure({ scope: 'project', project: wsA, action: 'remove', name: 'ctx' }).ok, 'removing the project entry succeeds')
  check(store.effectiveFor(wsA).get('ctx').command === 'user-ctx', 'removing the project entry restores inheritance')
  check(store.configure({ scope: 'project', project: wsA, action: 'disable', name: 'ctx' }).ok, 'disabling an inherited user server succeeds')
  check(!store.effectiveFor(wsA).has('ctx'), 'the tombstone hides the inherited server')
  const projectFile = path.join(wsA, '.dsh', 'config.json')
  check(readJson(projectFile).mcpServers.ctx.disabled === true, 'the tombstone is written to the project file')
  check(store.configure({ scope: 'project', project: wsA, action: 'remove', name: 'ctx' }).ok, 'removing the tombstone succeeds')
  check(store.effectiveFor(wsA).has('ctx'), 'the inherited server returns')
  check(store.configure({ scope: 'user', action: 'disable', name: 'ctx' }).ok, 'a user disable succeeds')
  check(!store.effectiveFor(wsA).has('ctx'), 'the disabled user server is hidden')
  check(store.configure({ scope: 'user', action: 'enable', name: 'ctx' }).ok, 'a user enable succeeds')
  check(store.effectiveFor(wsA).has('ctx'), 'the user server returns')
  check(readJson(userFile).mcpServers.ctx.disabled === undefined, 'the enabled user entry has no disabled flag')
}

/* ── validation, tombstones, and invalid files ──────────────────────────── */

{
  const { wsA, userFile, store } = makeStore()
  writeJson(userFile, { mcpServers: { bad: { command: 'x' } } })
  writeJson(path.join(wsA, '.dsh', 'config.json'), { mcpServers: { broken: { args: [] }, tomb: { disabled: true } } })
  store.reload()
  check(store.userState.errors.length === 0, 'a valid user entry has no error')
  check(store.workspaceFor(wsA) !== undefined, 'the project still resolves with an invalid entry')
  const state = store.ensureProject(store.workspaceFor(wsA))
  check(state.errors.some(item => item.name === 'broken'), 'an invalid project entry is reported')
  check(state.tombs.has('tomb'), 'a project tombstone is recognized')
  const refused = store.configure({ scope: 'project', project: wsA, action: 'add', name: 'new', transport: 'stdio', command: 'node' })
  check(refused.ok === false, 'a form write is refused while the file holds invalid entries')
  const replace = store.replaceDocument({ scope: 'project', project: wsA, document: { mcpServers: { good: { command: 'node' }, tomb: { disabled: true } } } })
  check(replace.ok === true, 'a JSON replace can repair invalid entries')
  check(store.effectiveFor(wsA).get('good').command === 'node', 'the replaced entry is effective')
  check(!store.effectiveFor(wsA).has('tomb'), 'the tombstone stays a tombstone after replacement')

  writeJson(path.join(wsA, '.dsh', 'config.json'), { mcpServers: { invalid: '{' } })
  fs.writeFileSync(path.join(wsA, '.dsh', 'config.json'), '{ not json', 'utf8')
  store.reload()
  const brokenState = store.ensureProject(store.workspaceFor(wsA))
  check(brokenState.error !== null, 'a malformed JSON file reports a file error')
  check(store.effectiveFor(wsA).has('bad'), 'the user layer remains effective when a project file is malformed')
  const reset = store.resetFile({ scope: 'project', project: wsA })
  check(reset.ok === true, 'resetting a malformed project file succeeds')
  check(readJson(path.join(wsA, '.dsh', 'config.json')).mcpServers !== undefined, 'the reset writes an empty server map')
}

/* ── JSON replacement and user tombstones ───────────────────────────────── */

{
  const { wsA, store } = makeStore()
  const replaced = store.replaceDocument({
    scope: 'project',
    project: wsA,
    document: {
      mcpServers: {
        alpha: { command: 'node', args: ['a'] },
        gone: { disabled: true },
      },
    },
  })
  check(replaced.ok === true, 'a project replacement succeeds')
  check(store.effectiveFor(wsA).get('alpha').args[0] === 'a', 'the replacement is effective')
  check(store.ensureProject(store.workspaceFor(wsA)).tombs.has('gone'), 'the replacement preserves a tombstone')
  const rejected = store.replaceDocument({ scope: 'user', document: { mcpServers: { tomb: { disabled: true } } } })
  check(rejected.ok === false, 'a user-level tombstone is refused')
  check(store.userState.servers.size === 0, 'the refused user replacement changed nothing')
}

/* ── conflicts and stale writes ─────────────────────────────────────────── */

{
  const { userFile, store } = makeStore()
  check(store.configure({ scope: 'user', action: 'add', name: 'one', transport: 'stdio', command: 'node' }).ok, 'the first user write succeeds')
  writeJson(userFile, { mcpServers: { external: { command: 'external' } } })
  const conflicted = store.configure({ scope: 'user', action: 'add', name: 'two', transport: 'stdio', command: 'node' })
  check(conflicted.ok === false, 'a stale write is refused')
  check(String(conflicted.error).includes('changed on disk'), 'the conflict names the on-disk change')
  check(readJson(userFile).mcpServers.external.command === 'external', 'the external change was not overwritten')
  store.reload()
  check(store.configure({ scope: 'user', action: 'add', name: 'two', transport: 'stdio', command: 'node' }).ok, 'the write succeeds after a reload')
}

/* ── imports, budgets, and entry limits ─────────────────────────────────── */

{
  const { wsA, store } = makeStore({ maxServers: 2 })
  const imported = store.importDocument({
    scope: 'user',
    document: { mcpServers: { one: { command: 'node' }, two: { command: 'node', startupTimeoutMs: 5000 } } },
  })
  check(imported.ok === true, 'a user import succeeds')
  check(imported.imported.length === 2, 'both entries are imported')
  check(store.userState.servers.get('two').startupTimeoutMs === 5000, 'the import preserves optional budgets')
  const tooMany = store.importDocument({ scope: 'user', document: { mcpServers: { three: { command: 'node' } } } })
  check(tooMany.ok === false, 'the per-file entry limit is enforced')
  const projectImport = store.importDocument({ scope: 'project', project: wsA, document: { mcpServers: { one: { command: 'project-node' } } } })
  check(projectImport.ok === true, 'a project import succeeds')
  check(store.effectiveFor(wsA).get('one').command === 'project-node', 'the project import overrides the user entry')
  const projectTomb = store.importDocument({ scope: 'project', project: wsA, document: { mcpServers: { two: { disabled: true } } } })
  check(projectTomb.ok === true, 'a project tombstone imports')
  check(!store.effectiveFor(wsA).has('two'), 'the imported tombstone hides the user entry')
}

/* ── migration ──────────────────────────────────────────────────────────── */

{
  const { wsA, userFile, store } = makeStore()
  check(store.configure({ scope: 'user', action: 'add', name: 'duplicate', transport: 'stdio', command: 'user-duplicate' }).ok, 'the colliding user entry is prepared')
  const migrated = store.migrateUserServers({
    context7: { command: 'cmd', args: ['/c', 'npx', '-y', '@upstash/context7-mcp'] },
    duplicate: { command: 'manager-duplicate' },
  })
  check(migrated.ok === true, 'the manager migration succeeds')
  check(migrated.migrated.includes('context7'), 'the manager server is migrated')
  check(migrated.skipped.includes('duplicate'), 'a collision is reported as skipped')
  check(readJson(userFile).mcpServers.context7.command === 'cmd', 'the migrated entry lands in the user file')
  check(store.userState.servers.get('duplicate').command === 'user-duplicate', 'the colliding user entry was not overwritten')
  const again = store.migrateUserServers({ duplicate: { command: 'manager-duplicate' } })
  check(again.skipped.includes('duplicate'), 'a duplicate is reported as skipped on a retry')
  const legacy = store.migrateLegacyWorkspaces({
    workspaces: {
      [wsA]: { mcpServers: { legacy: { command: 'legacy-node' } } },
    },
  })
  check(legacy.ok === true, 'the legacy migration runs')
  check(store.effectiveFor(wsA).get('legacy').command === 'legacy-node', 'the legacy entry lands in the project file')
}

/* ── size and shape guards ──────────────────────────────────────────────── */

{
  const { userFile, store } = makeStore()
  fs.mkdirSync(path.dirname(userFile), { recursive: true })
  fs.writeFileSync(userFile, 'x'.repeat(MAX_SCOPE_FILE_BYTES + 1), 'utf8')
  store.reload()
  check(store.userState.error !== null, 'an oversized file is refused')
  const refused = store.configure({ scope: 'user', action: 'add', name: 'x', transport: 'stdio', command: 'node' })
  check(refused.ok === false, 'a write to an oversized file is refused')
  fs.writeFileSync(userFile, JSON.stringify({ mcpServers: [] }), 'utf8')
  store.reload()
  check(store.userState.error !== null, 'a non-object mcpServers value is refused')
}

console.log(`ok — ${passed} scope checks passed`)
