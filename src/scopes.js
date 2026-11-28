/**
 * User- and project-level MCP configuration stored as JSON files.
 *
 * Two file layers feed one effective configuration:
 *
 *   user    `$DSH_HOME/config.json`              every session
 *   project `<workspace.path>/.dsh/config.json`  sessions whose cwd is that workspace
 *
 * The project layer overlays the user layer by server name. An overlay entry
 * replaces the user entry whole; an overlay entry that is only
 * `{ "disabled": true }` is a tombstone and removes the user entry for that
 * project. Invalid project entries shadow the user entry as well, so a broken
 * override is visible instead of silently falling back to the user version.
 *
 * The store owns reading, validation, merging, and atomic writes. It never
 * mounts anything; `scope-runtime.js` turns the effective map into live MCP
 * clients per agent.
 */

import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { mapImportedEntry, readServersMap, toImportDocument } from './protocol.js'
import { buildEntry, describeTarget, validateEntry } from './validate.js'

export const DEFAULT_PROJECT_DIR = '.dsh'
export const DEFAULT_PROJECT_FILE = 'config.json'
export const MAX_SCOPE_FILE_BYTES = 1024 * 1024

const CONFLICT_MESSAGE = 'the configuration file changed on disk; reload it and try again'
const INVALID_FILE_MESSAGE = 'the configuration file holds invalid entries; fix it in the JSON editor first'

/** Resolve the user-level configuration path. */
export function defaultUserConfigPath(env = process.env, home = os.homedir()) {
  const root = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
    ? env.DSH_HOME
    : path.join(home, '.dsh')
  return path.join(root, DEFAULT_PROJECT_FILE)
}

/** Canonicalize a workspace path for identity comparison. */
export function canonicalScopePath(value) {
  if (typeof value !== 'string' || value.trim() === '') return ''
  let resolved
  try {
    resolved = fs.realpathSync.native(value)
  } catch {
    try {
      resolved = fs.realpathSync(value)
    } catch {
      resolved = path.resolve(value)
    }
  }
  return path.normalize(resolved)
}

/** Case-insensitive key on Windows, exact elsewhere. */
export function scopeKey(value) {
  const canonical = canonicalScopePath(value)
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hashText(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** A project tombstone: disabled with no transport of its own. */
function isTombstone(raw) {
  return isRecord(raw)
    && raw.disabled === true
    && raw.command === undefined
    && raw.url === undefined
}

function createState(kind, workspace) {
  return {
    kind,
    workspace,
    path: kind === 'user'
      ? ''
      : path.join(workspace.path, DEFAULT_PROJECT_DIR, DEFAULT_PROJECT_FILE),
    exists: false,
    text: null,
    hash: null,
    rawValue: {},
    rawServers: new Map(),
    servers: new Map(),
    tombs: new Map(),
    errors: [],
    error: null,
  }
}

/** One user- or project-level configuration file and its merged views. */
export class ScopeStore {
  /**
   * @param options.env - environment (tests)
   * @param options.home - home directory (tests)
   * @param options.userConfigPath - absolute override for the user file
   * @param options.projectDir - project configuration directory
   * @param options.projectFile - project configuration file
   * @param options.maxServers - per-file entry limit
   * @param options.importMaxEntries - per-import entry limit
   * @param options.allowStreamableHttp - permit streamable-http entries
   * @param options.workspaces - workspace list or provider
   */
  constructor(options = {}) {
    this.env = options.env ?? process.env
    this.home = options.home ?? os.homedir()
    this.projectDir = options.projectDir && options.projectDir.trim() !== ''
      ? options.projectDir
      : DEFAULT_PROJECT_DIR
    this.projectFile = options.projectFile && options.projectFile.trim() !== ''
      ? options.projectFile
      : DEFAULT_PROJECT_FILE
    this.maxServers = Number.isInteger(options.maxServers) && options.maxServers > 0
      ? options.maxServers
      : 50
    this.importMaxEntries = Number.isInteger(options.importMaxEntries) && options.importMaxEntries > 0
      ? options.importMaxEntries
      : 20
    this.allowStreamableHttp = options.allowStreamableHttp !== false
    this.workspacesProvider = typeof options.workspaces === 'function'
      ? options.workspaces
      : () => options.workspaces ?? []
    this.userPath = typeof options.userConfigPath === 'string'
      && options.userConfigPath.trim() !== ''
      && path.isAbsolute(options.userConfigPath)
      ? path.normalize(options.userConfigPath)
      : defaultUserConfigPath(this.env, this.home)
    this.workspaces = []
    this.workspaceSignature = ''
    this.projects = new Map()
    this.userState = createState('user')
    this.userState.path = this.userPath
    this.refreshWorkspaces()
    this.readState(this.userState)
  }

  /** Current configured workspaces, normalized and deduplicated. */
  workspaceList() {
    return this.workspaces
  }

  /** The project file path for one workspace. */
  projectFilePath(workspace) {
    return path.join(workspace.path, this.projectDir, this.projectFile)
  }

  /** Read/refresh the configured workspace list and new project files. */
  refreshWorkspaces() {
    let list
    try {
      list = this.workspacesProvider()
    } catch {
      list = []
    }
    if (!Array.isArray(list)) list = []
    const normalized = []
    const seen = new Set()
    for (const raw of list) {
      if (!isRecord(raw)) continue
      const value = typeof raw.path === 'string' ? raw.path : ''
      if (value.trim() === '' || !path.isAbsolute(value)) continue
      const canonical = canonicalScopePath(value)
      const key = scopeKey(canonical)
      if (seen.has(key)) continue
      seen.add(key)
      normalized.push({
        id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : canonical,
        path: canonical,
        title: typeof raw.title === 'string' && raw.title !== '' ? raw.title : path.basename(canonical),
      })
    }
    const signature = normalized.map(item => `${item.id}\u0000${item.path}\u0000${item.title}`).join('\n')
    if (signature === this.workspaceSignature && this.projects.size === normalized.length) {
      this.workspaces = normalized
      return false
    }
    const next = new Map()
    for (const workspace of normalized) {
      const key = scopeKey(workspace.path)
      const existing = this.projects.get(key)
      if (existing !== undefined && existing.workspace.path === workspace.path) {
        existing.workspace = workspace
        next.set(key, existing)
      } else {
        const state = createState('project', workspace)
        state.path = this.projectFilePath(workspace)
        this.readState(state)
        next.set(key, state)
      }
    }
    this.projects = next
    this.workspaces = normalized
    this.workspaceSignature = signature
    return true
  }

  /** Re-read every file; used by the page's explicit reload. */
  reload() {
    const beforeUser = this.userState.hash
    const beforeProjects = new Map([...this.projects].map(([key, state]) => [key, state.hash]))
    this.refreshWorkspaces()
    this.readState(this.userState)
    for (const state of this.projects.values()) this.readState(state)
    const projectsChanged = []
    for (const [key, state] of this.projects) {
      if (beforeProjects.get(key) !== state.hash) projectsChanged.push(state.workspace.path)
    }
    return {
      userChanged: beforeUser !== this.userState.hash,
      projectsChanged,
      changed: beforeUser !== this.userState.hash || projectsChanged.length > 0,
    }
  }

  /** Resolve an agent cwd to a configured workspace, if one matches exactly. */
  resolveProject(cwd) {
    if (typeof cwd !== 'string' || cwd.trim() === '') return undefined
    this.refreshWorkspaces()
    const key = scopeKey(cwd)
    const state = this.projects.get(key)
    return state?.workspace
  }

  /** Resolve a project path (already a workspace path) to its workspace. */
  workspaceFor(projectPath) {
    if (typeof projectPath !== 'string' || projectPath.trim() === '') return undefined
    this.refreshWorkspaces()
    const state = this.projects.get(scopeKey(projectPath))
    return state?.workspace
  }

  /** Read a project file even when it was not present at startup. */
  ensureProject(workspaceOrPath) {
    this.refreshWorkspaces()
    const value = typeof workspaceOrPath === 'string' ? workspaceOrPath : workspaceOrPath?.path
    if (typeof value !== 'string') return undefined
    return this.projects.get(scopeKey(value))
  }

  /** Effective servers for one project (or the user layer when no project). */
  effectiveFor(projectPath) {
    const effective = new Map()
    for (const [name, entry] of this.userState.servers) {
      if (entry.enabled !== false) effective.set(name, entry)
    }
    if (typeof projectPath !== 'string' || projectPath.trim() === '') return effective
    this.refreshWorkspaces()
    const project = this.projects.get(scopeKey(projectPath))
    if (project === undefined) return effective
    for (const [name, raw] of project.rawServers) {
      if (project.tombs.has(name) || !project.servers.has(name)) {
        effective.delete(name)
        continue
      }
      const entry = project.servers.get(name)
      if (entry.enabled === false) {
        effective.delete(name)
        continue
      }
      effective.set(name, entry)
    }
    return effective
  }

  /** Effective servers for sessions without a configured project. */
  userEffective() {
    const effective = new Map()
    for (const [name, entry] of this.userState.servers) {
      if (entry.enabled !== false) effective.set(name, entry)
    }
    return effective
  }

  /** Every raw user-level name, including disabled/tombstone/invalid entries. */
  userRawNames() {
    return new Set(this.userState.rawServers.keys())
  }

  /**
   * The project file's own enabled entries, exactly what a project overlay
   * mounts. Inherited user entries are deliberately absent.
   */
  projectOverlayServers(projectPath) {
    const overlay = new Map()
    if (typeof projectPath !== 'string' || projectPath.trim() === '') return overlay
    this.refreshWorkspaces()
    const state = this.projects.get(scopeKey(projectPath))
    if (state === undefined) return overlay
    for (const [name, raw] of state.rawServers) {
      if (isTombstone(raw)) continue
      const entry = state.servers.get(name)
      if (entry === undefined || entry.enabled === false) continue
      overlay.set(name, entry)
    }
    return overlay
  }

  /**
   * User-level names that a project hides.
   *
   * Any project raw name that also exists at the user level is hidden in that
   * project, including invalid/disabled overrides; a broken override must not
   * silently fall back to the shared user instance.
   */
  hiddenUserNames(projectPath) {
    const hidden = new Set()
    if (typeof projectPath !== 'string' || projectPath.trim() === '') return hidden
    this.refreshWorkspaces()
    const state = this.projects.get(scopeKey(projectPath))
    if (state === undefined) return hidden
    for (const name of state.rawServers.keys()) {
      if (this.userState.rawServers.has(name)) hidden.add(name)
    }
    return hidden
  }

  /**
   * One project raw entry, for probe/restart routing.
   * @returns `{ kind: 'tombstone' | 'disabled' | 'invalid' | 'entry', entry? }`
   *   or undefined when the project file has no entry of that name.
   */
  projectEntry(projectPath, name) {
    this.refreshWorkspaces()
    const state = this.projects.get(scopeKey(projectPath))
    if (state === undefined) return undefined
    if (state.tombs.has(name)) return { kind: 'tombstone' }
    if (state.servers.has(name)) {
      const entry = state.servers.get(name)
      return { kind: entry.enabled === false ? 'disabled' : 'entry', entry }
    }
    if (state.rawServers.has(name)) return { kind: 'invalid' }
    return undefined
  }

  /**
   * User-level names whose resource access must be denied in a project.
   *
   * A full enabled overlay registers its own scoped resource provider with the
   * same name, so the scoped provider shadows the shared one. Only a tombstone,
   * disabled, or invalid project entry needs the deny guard.
   */
  resourceHiddenUserNames(projectPath) {
    const guarded = new Set()
    if (typeof projectPath !== 'string' || projectPath.trim() === '') return guarded
    this.refreshWorkspaces()
    const state = this.projects.get(scopeKey(projectPath))
    if (state === undefined) return guarded
    const overlays = this.projectOverlayServers(projectPath)
    for (const name of state.rawServers.keys()) {
      if (!this.userState.rawServers.has(name)) continue
      if (overlays.has(name)) continue
      guarded.add(name)
    }
    return guarded
  }

  /** Whether the user file has a raw entry with this name. */
  userHas(name) {
    return this.userState.rawServers.has(name)
  }

  /** The user-level normalized entry, when present. */
  userEntry(name) {
    return this.userState.servers.get(name)
  }

  /** Effective document (the exact set a session would mount). */
  effectiveDocument(projectPath) {
    return toImportDocument(Object.fromEntries(this.effectiveFor(projectPath)))
  }

  /** File document for the selected scope, including tombstones and raw entries. */
  exportDocument(options = {}) {
    const scope = options.scope === 'project' ? 'project' : 'user'
    if (options.effective === true) {
      if (scope === 'project') {
        const workspace = this.workspaceFor(options.project)
        if (workspace === undefined) return { ok: false, error: 'that path is not a configured workspace' }
        return { ok: true, document: this.effectiveDocument(workspace.path) }
      }
      return { ok: true, document: toImportDocument(Object.fromEntries(this.userEffective())) }
    }
    const state = this.stateFor(scope, options.project)
    if (state.ok === false) return state
    return {
      ok: true,
      document: { mcpServers: Object.fromEntries(state.state.rawServers) },
      text: state.state.text,
      error: state.state.error,
      exists: state.state.exists,
      path: state.state.path,
    }
  }

  /** Read the whole store into a page-shaped view (statuses are added by the registry). */
  view() {
    this.refreshWorkspaces()
    const user = this.userView()
    const projects = [...this.projects.values()].map(state => this.projectView(state))
    return {
      user,
      projects,
      userPath: this.userPath,
      projectDir: this.projectDir,
      projectFile: this.projectFile,
    }
  }

  userView() {
    const state = this.userState
    return {
      path: state.path,
      exists: state.exists,
      error: state.error,
      errors: state.errors,
      servers: this.rawRows(state, 'user', 'user', undefined),
      effective: this.effectiveRows(undefined),
    }
  }

  projectView(state) {
    const workspace = state.workspace
    const projectPath = workspace.path
    const projectRows = this.rawRows(state, 'project', 'project', projectPath)
    const projectNames = new Set(state.rawServers.keys())
    const inherited = []
    const overridden = []
    for (const [name, entry] of this.userState.servers) {
      if (!projectNames.has(name)) {
        const row = this.entryRow(name, entry, 'user', 'project', projectPath)
        row.state = entry.enabled === false ? 'disabled' : 'inherited'
        inherited.push(row)
        continue
      }
      const row = this.entryRow(name, entry, 'user', 'project', projectPath)
      row.state = 'overridden'
      if (state.tombs.has(name)) row.projectState = 'disabled'
      else if (state.servers.has(name)) row.projectState = state.servers.get(name).enabled === false ? 'disabled' : 'replaced'
      else row.projectState = 'invalid'
      row.projectRow = projectRows.find(item => item.name === name)
      overridden.push(row)
    }
    return {
      id: workspace.id,
      path: projectPath,
      title: workspace.title,
      filePath: state.path,
      exists: state.exists,
      missing: !fs.existsSync(projectPath),
      error: state.error,
      errors: state.errors,
      servers: projectRows,
      inherited,
      overridden,
      effective: this.effectiveRows(projectPath),
    }
  }

  rawRows(state, source, scope, projectPath) {
    const rows = []
    for (const [name, raw] of state.rawServers) {
      if (isTombstone(raw)) {
        rows.push({
          name,
          transport: '',
          target: '',
          enabled: false,
          source,
          scope,
          project: projectPath,
          state: state.kind === 'project' ? 'tombstone' : 'invalid',
          error: state.kind === 'project' ? '' : this.errorFor(state, name),
        })
        continue
      }
      const entry = state.servers.get(name)
      if (entry === undefined) {
        rows.push({
          name,
          transport: '',
          target: '',
          enabled: false,
          source,
          scope,
          project: projectPath,
          state: 'invalid',
          error: this.errorFor(state, name),
        })
        continue
      }
      const row = this.entryRow(name, entry, source, scope, projectPath)
      row.state = entry.enabled === false ? 'disabled' : 'enabled'
      rows.push(row)
    }
    return rows
  }

  effectiveRows(projectPath) {
    const rows = []
    const project = typeof projectPath === 'string' ? this.projects.get(scopeKey(projectPath)) : undefined
    for (const [name, entry] of this.effectiveFor(projectPath)) {
      let source = 'user'
      if (project !== undefined) {
        const raw = project.rawServers.get(name)
        if (raw !== undefined && !isTombstone(raw) && project.servers.get(name) === entry) source = 'project'
      }
      const row = this.entryRow(name, entry, source, projectPath === undefined ? 'user' : 'project', projectPath)
      row.state = 'enabled'
      rows.push(row)
    }
    return rows
  }

  entryRow(name, entry, source, scope, projectPath) {
    return {
      name,
      transport: entry.transport,
      target: describeTarget(entry),
      enabled: entry.enabled !== false,
      command: entry.command,
      args: entry.args,
      env: entry.env,
      cwd: entry.cwd,
      url: entry.url,
      headers: entry.headers,
      startupTimeoutMs: entry.startupTimeoutMs,
      toolCallTimeoutMs: entry.toolCallTimeoutMs,
      closeTimeoutMs: entry.closeTimeoutMs,
      reconnect: entry.reconnect,
      source,
      scope,
      project: projectPath,
      state: entry.enabled === false ? 'disabled' : 'enabled',
      error: '',
    }
  }

  errorFor(state, name) {
    return state.errors.find(item => item.name === name)?.error ?? 'the entry is invalid'
  }

  /** Resolve a scope and project path to an internal file state. */
  stateFor(scope, projectPath) {
    if (scope === 'user') return { ok: true, state: this.userState }
    const workspace = this.workspaceFor(projectPath)
    if (workspace === undefined) {
      return { ok: false, error: 'the project must be one of the configured working directories' }
    }
    const state = this.ensureProject(workspace)
    if (state === undefined) {
      return { ok: false, error: 'the project configuration could not be loaded' }
    }
    return { ok: true, state, workspace }
  }

  /** Re-read one file from disk. */
  readState(state) {
    state.exists = false
    state.text = null
    state.hash = null
    state.rawValue = {}
    state.rawServers = new Map()
    state.servers = new Map()
    state.tombs = new Map()
    state.errors = []
    state.error = null
    let text
    try {
      const stat = fs.statSync(state.path)
      if (stat.size > MAX_SCOPE_FILE_BYTES) {
        state.exists = true
        state.error = `the configuration file is larger than ${MAX_SCOPE_FILE_BYTES} bytes`
        return
      }
      text = fs.readFileSync(state.path, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return
      state.error = `cannot read the configuration file: ${messageOf(error)}`
      return
    }
    state.exists = true
    state.text = text
    state.hash = hashText(text)
    let document
    try {
      document = JSON.parse(text)
    } catch (error) {
      state.error = `invalid JSON: ${messageOf(error)}`
      return
    }
    if (!isRecord(document)) {
      state.error = 'the configuration file must hold a JSON object'
      return
    }
    if (document.mcpServers === undefined) {
      if (Object.keys(document).length === 0) return
      state.error = 'the configuration file must hold an "mcpServers" object'
      return
    }
    if (!isRecord(document.mcpServers)) {
      state.error = 'the "mcpServers" value must be an object'
      return
    }
    state.rawValue = clone(document)
    const allowTombstones = state.kind === 'project'
    for (const [name, raw] of Object.entries(document.mcpServers)) {
      state.rawServers.set(name, clone(raw))
      if (isTombstone(raw)) {
        if (allowTombstones) state.tombs.set(name, { disabled: true })
        else state.errors.push({ name, error: 'a user-level entry needs a command or url' })
        continue
      }
      try {
        state.servers.set(name, this.buildImportedEntry(name, raw))
      } catch (error) {
        state.errors.push({ name, error: messageOf(error) })
      }
    }
  }

  /** Serialize one file state into its on-disk document. */
  serializeState(state) {
    const document = isRecord(state.rawValue) ? clone(state.rawValue) : {}
    document.mcpServers = Object.fromEntries(state.rawServers)
    return `${JSON.stringify(document, null, 2)}\n`
  }

  /** Write one file atomically, refusing a stale in-memory copy. */
  writeState(state, options = {}) {
    if (state.kind === 'project' && !fs.existsSync(state.workspace.path)) {
      throw new Error('the workspace directory does not exist')
    }
    let current = null
    try {
      current = fs.readFileSync(state.path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error(`cannot read the configuration file: ${messageOf(error)}`)
    }
    if (options.force !== true) {
      if (state.exists && current === null) {
        // The file disappeared; treat it as a concurrent change.
        throw new Error(CONFLICT_MESSAGE)
      }
      if (!state.exists && current !== null) throw new Error(CONFLICT_MESSAGE)
      if (state.exists && current !== null && hashText(current) !== state.hash) throw new Error(CONFLICT_MESSAGE)
    }
    const text = this.serializeState(state)
    if (Buffer.byteLength(text, 'utf8') > MAX_SCOPE_FILE_BYTES) {
      throw new Error(`the configuration file would exceed ${MAX_SCOPE_FILE_BYTES} bytes`)
    }
    fs.mkdirSync(path.dirname(state.path), { recursive: true, mode: 0o700 })
    const temporary = `${state.path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    fs.writeFileSync(temporary, text, { mode: 0o600 })
    fs.renameSync(temporary, state.path)
    state.exists = true
    state.text = text
    state.hash = hashText(text)
    state.error = null
    state.errors = []
    state.rawValue = JSON.parse(text)
  }

  /** Apply one form mutation to the selected file. */
  configure(command) {
    const scope = command.scope === 'project' ? 'project' : 'user'
    const resolved = this.stateFor(scope, command.project)
    if (resolved.ok === false) return resolved
    const state = resolved.state
    if (state.error !== null) return { ok: false, error: state.error }
    if (state.errors.length > 0) return { ok: false, error: INVALID_FILE_MESSAGE }
    const name = typeof command.name === 'string' ? command.name : ''
    const action = command.action
    if (name === '') return { ok: false, error: 'the server name is required' }
    try {
      if (scope === 'user') {
        if (action === 'add') {
          if (state.rawServers.has(name)) return { ok: false, error: `"${name}" already exists` }
          if (state.rawServers.size >= this.maxServers) return { ok: false, error: `this file already holds ${this.maxServers} servers` }
          this.setEntry(state, name, command)
        } else if (action === 'update') {
          if (!state.servers.has(name)) return { ok: false, error: `"${name}" does not exist` }
          this.setEntry(state, name, command, state.servers.get(name))
        } else if (action === 'remove') {
          if (!state.rawServers.has(name)) return { ok: false, error: `"${name}" does not exist` }
          state.rawServers.delete(name)
          state.servers.delete(name)
          state.tombs.delete(name)
        } else if (action === 'enable' || action === 'disable') {
          if (!state.servers.has(name)) return { ok: false, error: `"${name}" does not exist` }
          this.setEntry(state, name, { ...this.entryInput(state.servers.get(name)), enabled: action === 'enable' }, state.servers.get(name))
        } else {
          return { ok: false, error: `unknown action "${action}"` }
        }
      } else {
        const userHas = this.userState.servers.has(name)
        if (action === 'add') {
          if (state.servers.has(name)) return { ok: false, error: `"${name}" already exists in this project` }
          if (state.tombs.has(name)) {
            state.tombs.delete(name)
            state.rawServers.delete(name)
          }
          if (state.rawServers.size >= this.maxServers && !state.rawServers.has(name)) {
            return { ok: false, error: `this file already holds ${this.maxServers} servers` }
          }
          this.setEntry(state, name, command)
        } else if (action === 'update') {
          if (state.servers.has(name)) {
            this.setEntry(state, name, command, state.servers.get(name))
          } else if (state.tombs.has(name) && userHas) {
            state.tombs.delete(name)
            this.setEntry(state, name, command)
          } else {
            return { ok: false, error: `"${name}" has no project-level entry` }
          }
        } else if (action === 'remove') {
          if (!state.rawServers.has(name)) return { ok: false, error: `"${name}" has no project-level entry` }
          state.rawServers.delete(name)
          state.servers.delete(name)
          state.tombs.delete(name)
        } else if (action === 'disable') {
          if (state.servers.has(name)) {
            this.setEntry(state, name, { ...this.entryInput(state.servers.get(name)), enabled: false }, state.servers.get(name))
          } else if (state.tombs.has(name)) {
            // already a tombstone
          } else if (userHas) {
            state.rawServers.set(name, { disabled: true })
            state.tombs.set(name, { disabled: true })
          } else {
            return { ok: false, error: `"${name}" does not exist` }
          }
        } else if (action === 'enable') {
          if (!state.servers.has(name)) return { ok: false, error: `"${name}" has no project-level entry` }
          this.setEntry(state, name, { ...this.entryInput(state.servers.get(name)), enabled: true }, state.servers.get(name))
        } else {
          return { ok: false, error: `unknown action "${action}"` }
        }
      }
      this.writeState(state)
      return { ok: true, scope, project: scope === 'project' ? state.workspace.path : undefined, name }
    } catch (error) {
      this.readState(state)
      return { ok: false, error: messageOf(error) }
    }
  }

  entryInput(entry) {
    return {
      transport: entry.transport,
      command: entry.command,
      args: entry.args,
      env: entry.env,
      cwd: entry.cwd,
      url: entry.url,
      headers: entry.headers,
      enabled: entry.enabled,
      startupTimeoutMs: entry.startupTimeoutMs,
      toolCallTimeoutMs: entry.toolCallTimeoutMs,
      closeTimeoutMs: entry.closeTimeoutMs,
      reconnect: entry.reconnect,
    }
  }

  validateBuilt(name, entry) {
    const validation = validateEntry(name, entry, { allowStreamableHttp: this.allowStreamableHttp })
    if (!validation.ok) throw new Error(validation.error)
    return validation.entry
  }

  buildImportedEntry(name, raw) {
    const mapped = mapImportedEntry(name, raw)
    if (!mapped.ok) throw new Error(mapped.error)
    // Normalize the transport defaults, then carry the optional budgets that
    // `buildEntry` does not know about.
    const entry = buildEntry(undefined, mapped.entry)
    for (const field of ['startupTimeoutMs', 'toolCallTimeoutMs', 'closeTimeoutMs']) {
      if (typeof mapped.entry[field] === 'number') entry[field] = mapped.entry[field]
    }
    if (mapped.entry.reconnect !== undefined) entry.reconnect = { ...mapped.entry.reconnect }
    return this.validateBuilt(name, entry)
  }

  setEntry(state, name, input, base) {
    const accepted = this.validateBuilt(name, buildEntry(base, input))
    state.servers.set(name, accepted)
    state.tombs.delete(name)
    state.rawServers.set(name, toImportDocument({ [name]: accepted }).mcpServers[name])
  }

  /** Merge an imported document into one file. */
  importDocument(command) {
    const scope = command.scope === 'project' ? 'project' : 'user'
    const resolved = this.stateFor(scope, command.project)
    if (resolved.ok === false) return resolved
    const state = resolved.state
    if (state.error !== null) return { ok: false, error: state.error }
    if (state.errors.length > 0) return { ok: false, error: INVALID_FILE_MESSAGE }
    let servers
    try {
      servers = readServersMap(command.document)
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
    if (servers === undefined) return { ok: false, error: 'the document does not hold an MCP server map' }
    const names = Object.keys(servers)
    if (names.length > this.importMaxEntries) {
      return { ok: false, error: `an import may hold at most ${this.importMaxEntries} servers` }
    }
    if (state.rawServers.size + names.length > this.maxServers) {
      return { ok: false, error: `this file would exceed ${this.maxServers} servers` }
    }
    const imported = []
    const rejected = []
    try {
      for (const name of names) {
        const raw = servers[name]
        if (isTombstone(raw)) {
          if (scope === 'project') {
            state.rawServers.set(name, { disabled: true })
            state.tombs.set(name, { disabled: true })
            state.servers.delete(name)
            imported.push(name)
          } else {
            rejected.push({ name, error: 'a user-level entry needs a command or url' })
          }
          continue
        }
        try {
          const entry = this.buildImportedEntry(name, raw)
          state.servers.set(name, entry)
          state.tombs.delete(name)
          state.rawServers.set(name, toImportDocument({ [name]: entry }).mcpServers[name])
          imported.push(name)
        } catch (error) {
          rejected.push({ name, error: messageOf(error) })
        }
      }
      if (imported.length === 0) return { ok: false, error: 'no entry was importable', rejected }
      this.writeState(state)
      return { ok: true, imported, rejected }
    } catch (error) {
      this.readState(state)
      return { ok: false, error: messageOf(error), rejected }
    }
  }

  /** Replace one file's server map wholesale. */
  replaceDocument(command) {
    const scope = command.scope === 'project' ? 'project' : 'user'
    const resolved = this.stateFor(scope, command.project)
    if (resolved.ok === false) return resolved
    const state = resolved.state
    let servers
    try {
      servers = readServersMap(command.document)
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
    if (servers === undefined) return { ok: false, error: 'the document does not hold an MCP server map' }
    const names = Object.keys(servers)
    if (names.length > this.maxServers) {
      return { ok: false, error: `this file may hold at most ${this.maxServers} servers` }
    }
    const nextRaw = new Map()
    const nextServers = new Map()
    const nextTombs = new Map()
    const rejected = []
    for (const name of names) {
      const raw = servers[name]
      nextRaw.set(name, clone(raw))
      if (isTombstone(raw)) {
        if (scope === 'project') {
          nextTombs.set(name, { disabled: true })
        } else {
          rejected.push({ name, error: 'a user-level entry needs a command or url' })
        }
        continue
      }
      try {
        const entry = this.buildImportedEntry(name, raw)
        nextServers.set(name, entry)
      } catch (error) {
        rejected.push({ name, error: messageOf(error) })
      }
    }
    if (rejected.length > 0) {
      return { ok: false, error: 'the document holds invalid entries; nothing was saved', rejected }
    }
    state.rawServers = nextRaw
    state.servers = nextServers
    state.tombs = nextTombs
    try {
      this.writeState(state)
      return { ok: true }
    } catch (error) {
      this.readState(state)
      return { ok: false, error: messageOf(error) }
    }
  }

  /** Clear one file, including a malformed one. */
  resetFile(options = {}) {
    const scope = options.scope === 'project' ? 'project' : 'user'
    const resolved = this.stateFor(scope, options.project)
    if (resolved.ok === false) return resolved
    const state = resolved.state
    state.rawValue = {}
    state.rawServers = new Map()
    state.servers = new Map()
    state.tombs = new Map()
    state.errors = []
    state.error = null
    try {
      this.writeState(state, { force: true })
      return { ok: true }
    } catch (error) {
      this.readState(state)
      return { ok: false, error: messageOf(error) }
    }
  }

  /**
   * Move manager-owned entries into the user file. Existing user entries win;
   * a conflict is reported and the manager entry is left for the caller to keep.
   */
  migrateUserServers(entries) {
    if (!isRecord(entries)) return { ok: false, error: 'no manager servers to migrate' }
    if (this.userState.error !== null) return { ok: false, error: this.userState.error }
    if (this.userState.errors.length > 0) return { ok: false, error: INVALID_FILE_MESSAGE }
    const migrated = []
    const skipped = []
    const rejected = []
    try {
      for (const [name, raw] of Object.entries(entries)) {
        if (this.userState.rawServers.has(name)) {
          skipped.push(name)
          continue
        }
        if (isTombstone(raw)) {
          rejected.push({ name, error: 'a manager server cannot become a user-level tombstone' })
          continue
        }
        try {
          const entry = this.buildImportedEntry(name, raw)
          this.userState.servers.set(name, entry)
          this.userState.rawServers.set(name, toImportDocument({ [name]: entry }).mcpServers[name])
          migrated.push(name)
        } catch (error) {
          rejected.push({ name, error: messageOf(error) })
        }
      }
      if (migrated.length > 0) this.writeState(this.userState)
      return { ok: true, migrated, skipped, rejected }
    } catch (error) {
      this.readState(this.userState)
      return { ok: false, error: messageOf(error) }
    }
  }

  /** One-time migration of the legacy central workspace document. */
  migrateLegacyWorkspaces(document) {
    if (!isRecord(document) || !isRecord(document.workspaces)) {
      return { ok: false, error: 'the legacy document does not hold workspaces' }
    }
    const migrated = []
    const skipped = []
    const rejected = []
    for (const [rawPath, record] of Object.entries(document.workspaces)) {
      const workspace = this.workspaceFor(rawPath)
      if (workspace === undefined) {
        skipped.push(rawPath)
        continue
      }
      const state = this.ensureProject(workspace)
      if (state === undefined || state.error !== null) {
        rejected.push({ path: rawPath, error: state?.error ?? 'the project configuration could not be loaded' })
        continue
      }
      if (!isRecord(record) || !isRecord(record.mcpServers)) continue
      let changed = false
      try {
        for (const [name, raw] of Object.entries(record.mcpServers)) {
          if (state.rawServers.has(name)) continue
          const entry = this.buildImportedEntry(name, raw)
          state.servers.set(name, entry)
          state.rawServers.set(name, toImportDocument({ [name]: entry }).mcpServers[name])
          changed = true
        }
        if (changed) this.writeState(state)
        migrated.push(workspace.path)
      } catch (error) {
        this.readState(state)
        rejected.push({ path: rawPath, error: messageOf(error) })
      }
    }
    return { ok: true, migrated, skipped, rejected }
  }
}
