/**
 * The MCP management surface for file scopes.
 *
 * The user-level file mirrors into the shared DSH MCP manager fleet; the
 * project-level file drives agent-scoped overlays and the shared-tool hide
 * list. This registry joins the file views, the shared manager statuses, and
 * the project overlay statuses into one page/tool shape.
 */

import { MCP_PROTOCOL_REVISION, usesCredentialTemplate } from './protocol.js'
import { buildEntry, describeTarget } from './validate.js'

const CLIENT_PACKAGE = '@deepseek-ai/dsh-mcp-client'

function messageOf(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

function readVolatile(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'object' && typeof value.get === 'function') return value.get()
  return value
}

function maskRecord(record) {
  const masked = {}
  let changed = false
  for (const [key, value] of Object.entries(record ?? {})) {
    if (usesCredentialTemplate(value)) {
      masked[key] = value
      continue
    }
    masked[key] = '[redacted]'
    changed = true
  }
  return { masked, changed }
}

/** The file-scope management surface. */
export class McpRegistry {
  constructor(ctx, config, options = {}) {
    this.ctx = ctx
    this.config = config
    this.scopeStore = options.scopeStore
    this.scopeRuntime = options.scopeRuntime
    this.userFleet = options.userFleet
  }

  permissionMode() {
    const mode = readVolatile(this.config.defaultPermissionMode, 'ask')
    return mode === 'allow-all' ? 'allow-all' : 'ask'
  }

  allowStreamableHttp() {
    return readVolatile(this.config.allowStreamableHttp, true) !== false
  }

  probeTimeoutMs() {
    const value = readVolatile(this.config.probeTimeoutMs, 15_000)
    return typeof value === 'number' && Number.isFinite(value) ? value : 15_000
  }

  importMaxEntries() {
    const value = readVolatile(this.config.importMaxEntries, 20)
    return typeof value === 'number' && Number.isFinite(value) ? value : 20
  }

  fileScopesEnabled() {
    return readVolatile(this.config.fileScopesEnabled, true) !== false
  }

  liveAgents() {
    try {
      const agents = this.ctx.get('agents')
      if (agents !== undefined && typeof agents.list === 'function') return agents.list()
    } catch {
      /* The agent service is optional for a settings-only composition. */
    }
    return []
  }

  liveAgentCount() {
    return this.liveAgents().length
  }

  staticServers() {
    const rows = []
    let entries
    try {
      entries = this.ctx.configEditor.configuration()
    } catch {
      return rows
    }
    for (const { entry } of entries) {
      if (entry?.options?.name !== CLIENT_PACKAGE) continue
      const config = entry.fiber?.effectiveConfig ?? entry.options.config ?? {}
      const name = typeof config.serverName === 'string' ? config.serverName : entry.options.id
      rows.push({
        name,
        transport: config.transport ?? 'stdio',
        target: config.transport === 'streamable-http'
          ? (config.url ?? '')
          : [config.command ?? '', ...(Array.isArray(config.args) ? config.args : [])].join(' ').trim(),
        rowId: entry.options.id,
        source: 'static',
        status: { state: 'enabled' },
      })
    }
    return rows
  }

  /**
   * Manager rows that are not part of the user file. After a successful sync
   * this is empty; entries that could not be adopted are surfaced read-only.
   */
  unmirroredManagerRows() {
    if (this.userFleet === undefined) return []
    const servers = this.userFleet.readServers()
    const statuses = this.userFleet.statuses()
    const userNames = this.scopeStore?.userRawNames() ?? new Set()
    const rows = []
    for (const [name, stored] of Object.entries(servers)) {
      if (userNames.has(name)) continue
      let entry
      try {
        entry = buildEntry(stored, {})
      } catch {
        entry = { transport: 'stdio', command: '', args: [], enabled: true }
      }
      rows.push({
        name,
        transport: entry.transport,
        target: describeTarget(entry),
        enabled: entry.enabled !== false,
        source: 'manager',
        unmirrored: true,
        status: statuses.get(name) ?? { state: 'connecting' },
      })
    }
    return rows
  }

  view(options = {}) {
    const mask = options.mask === true
    const store = this.scopeStore
    const runtime = this.scopeRuntime
    if (store === undefined) {
      return {
        protocolRevision: MCP_PROTOCOL_REVISION,
        permissionMode: this.permissionMode(),
        user: null,
        projects: [],
        external: { manager: [], static: [] },
        support: { ok: false, reason: 'file-scope configuration is not available in this deployment' },
        runtime: { ok: false, reason: 'project overlays are not available in this deployment' },
        userFleet: { ok: false, reason: 'the shared user-level fleet is not available' },
      }
    }
    if (!this.fileScopesEnabled()) {
      return {
        protocolRevision: MCP_PROTOCOL_REVISION,
        permissionMode: this.permissionMode(),
        user: null,
        projects: [],
        external: { manager: [], static: this.staticServers() },
        support: { ok: false, reason: 'file scoping is disabled in this deployment' },
        runtime: { ok: false, reason: 'file scoping is disabled in this deployment' },
        userFleet: { ok: false, reason: 'file scoping is disabled in this deployment' },
        userPath: store.userPath,
      }
    }
    store.refreshWorkspaces()
    const storeView = store.view()
    let runtimeView
    try {
      runtimeView = runtime?.availability() ?? { ok: false, reason: 'project overlays are not available in this deployment' }
    } catch {
      runtimeView = { ok: false, reason: 'the project overlay runtime is unavailable' }
    }
    const fleet = this.userFleet
    const fleetStatus = fleet?.status() ?? { ok: false, error: 'the shared user-level fleet is not available' }
    const statuses = fleet?.statuses() ?? new Map()
    const liveCount = this.liveAgentCount()
    const user = this.userView(storeView.user, statuses, fleetStatus, liveCount, mask)
    const projects = storeView.projects.map(project =>
      this.projectView(project, runtime, runtimeView, statuses, fleetStatus, liveCount, mask))
    return {
      protocolRevision: MCP_PROTOCOL_REVISION,
      permissionMode: this.permissionMode(),
      user,
      projects,
      external: {
        manager: this.unmirroredManagerRows(),
        static: this.staticServers(),
      },
      support: { ok: true },
      runtime: runtimeView,
      userFleet: fleetStatus,
      userPath: storeView.userPath,
      projectDir: storeView.projectDir,
      projectFile: storeView.projectFile,
    }
  }

  userView(user, statuses, fleetStatus, liveCount, mask) {
    return {
      path: user.path,
      exists: user.exists,
      error: user.error,
      errors: user.errors,
      servers: user.servers.map(row => this.withUserStatus(row, statuses, fleetStatus, liveCount, mask)),
      effective: user.effective.map(row => this.withUserStatus(row, statuses, fleetStatus, liveCount, mask)),
      activeAgents: liveCount,
      shared: true,
    }
  }

  projectView(project, runtime, runtimeView, statuses, fleetStatus, liveCount, mask) {
    let overlay = { activeAgents: 0, servers: {} }
    if (runtime !== undefined) {
      try {
        overlay = runtime.statusForProject(project.path)
      } catch {
        overlay = { activeAgents: 0, servers: {} }
      }
    }
    const projectRows = project.servers.map(row =>
      this.withOverlayStatus(row, overlay.servers, runtimeView, mask))
    const inherited = project.inherited.map(row =>
      this.withUserStatus(row, statuses, fleetStatus, liveCount, mask))
    const overridden = project.overridden.map(row => {
      const next = this.withUserStatus(row, statuses, fleetStatus, liveCount, mask)
      next.hidden = true
      if (row.projectRow !== undefined) {
        next.projectRow = this.withOverlayStatus(row.projectRow, overlay.servers, runtimeView, mask)
      }
      return next
    })
    return {
      id: project.id,
      path: project.path,
      title: project.title,
      filePath: project.filePath,
      exists: project.exists,
      missing: project.missing,
      error: project.error,
      errors: project.errors,
      servers: projectRows,
      inherited,
      overridden,
      effective: project.effective.map(row => row.source === 'user'
        ? this.withUserStatus(row, statuses, fleetStatus, liveCount, mask)
        : this.withOverlayStatus(row, overlay.servers, runtimeView, mask)),
      activeAgents: overlay.activeAgents,
    }
  }

  withUserStatus(row, statuses, fleetStatus, liveCount, mask) {
    const next = { ...row, shared: true }
    if (mask && next.env !== undefined) next.env = maskRecord(next.env).masked
    if (mask && next.headers !== undefined) next.headers = maskRecord(next.headers).masked
    if (next.state === 'tombstone' || next.state === 'invalid') {
      next.status = { state: 'failed', reason: next.error ?? 'the user entry is invalid', activeAgents: liveCount }
      return next
    }
    if (next.enabled === false || next.state === 'disabled') {
      next.status = { state: 'disabled', activeAgents: liveCount }
      return next
    }
    const status = statuses.get(next.name)
    if (status !== undefined) {
      next.status = { ...status, activeAgents: liveCount }
      return next
    }
    if (fleetStatus.ok === false) {
      next.status = { state: 'unavailable', reason: fleetStatus.error, activeAgents: liveCount }
      return next
    }
    next.status = { state: 'connecting', activeAgents: liveCount }
    return next
  }

  withOverlayStatus(row, statuses, runtimeView, mask) {
    const next = { ...row, shared: false }
    if (mask && next.env !== undefined) next.env = maskRecord(next.env).masked
    if (mask && next.headers !== undefined) next.headers = maskRecord(next.headers).masked
    if (next.state === 'tombstone' || next.state === 'disabled' || next.enabled === false) {
      next.status = { state: 'disabled' }
      return next
    }
    if (next.state === 'invalid') {
      next.status = { state: 'failed', reason: next.error ?? 'the entry is invalid' }
      return next
    }
    const status = statuses[next.name]
    if (status !== undefined) {
      next.status = status
      return next
    }
    next.status = runtimeView.ok ? { state: 'inactive' } : { state: 'unavailable', reason: runtimeView.reason }
    return next
  }

  async configure(command) {
    if (this.scopeStore === undefined) {
      return { ok: false, error: 'file-scope configuration is not available in this deployment' }
    }
    const scope = command?.scope === 'project' ? 'project' : 'user'
    if (scope === 'project' && (typeof command?.project !== 'string' || command.project === '')) {
      return { ok: false, error: 'the project path is required for a project-level change' }
    }
    const result = this.scopeStore.configure({ ...command, scope })
    if (!result.ok) return result
    if (scope === 'user') {
      const sync = await this.syncUserFleet()
      this.scheduleAll()
      return sync.ok ? result : { ...result, warning: sync.error }
    }
    this.scheduleProject(command.project)
    return result
  }

  async importDocument(document, options = {}) {
    if (this.scopeStore === undefined) {
      return { ok: false, error: 'file-scope configuration is not available in this deployment' }
    }
    let parsed
    try {
      parsed = typeof document === 'string' ? JSON.parse(document) : document
    } catch (error) {
      return { ok: false, error: `the document is not valid JSON: ${messageOf(error)}` }
    }
    const scope = options?.scope === 'project' ? 'project' : 'user'
    if (scope === 'project' && (typeof options?.project !== 'string' || options.project === '')) {
      return { ok: false, error: 'the project path is required for a project-level change' }
    }
    const result = options?.mode === 'replace'
      ? this.scopeStore.replaceDocument({ scope, project: options.project, document: parsed })
      : this.scopeStore.importDocument({ scope, project: options.project, document: parsed })
    if (!result.ok) return result
    if (scope === 'user') {
      const sync = await this.syncUserFleet()
      this.scheduleAll()
      return sync.ok ? result : { ...result, warning: sync.error }
    }
    this.scheduleProject(options.project)
    return result
  }

  async replaceDocument(command) {
    return await this.importDocument(command?.document, {
      scope: command?.scope,
      project: command?.project,
      mode: 'replace',
    })
  }

  exportDocument(options = {}) {
    if (this.scopeStore === undefined) return { ok: false, error: 'file-scope configuration is not available in this deployment' }
    return this.scopeStore.exportDocument({
      scope: options.scope === 'project' ? 'project' : 'user',
      project: options.project,
      effective: options.effective === true,
    })
  }

  async reloadFiles() {
    if (this.scopeStore === undefined) {
      return { ok: false, error: 'file-scope configuration is not available in this deployment' }
    }
    const result = this.scopeStore.reload()
    const sync = await this.syncUserFleet()
    this.scheduleAll()
    return {
      ok: true,
      ...result,
      ...(sync.ok ? {} : { warning: sync.error }),
    }
  }

  async resetFile(options = {}) {
    if (this.scopeStore === undefined) {
      return { ok: false, error: 'file-scope configuration is not available in this deployment' }
    }
    const scope = options.scope === 'project' ? 'project' : 'user'
    const result = this.scopeStore.resetFile({ scope, project: options.project })
    if (!result.ok) return result
    if (scope === 'user') {
      const sync = await this.syncUserFleet()
      this.scheduleAll()
      return sync.ok ? result : { ...result, warning: sync.error }
    }
    this.scheduleProject(options.project)
    return result
  }

  async syncUserFleet() {
    if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
    return await this.userFleet.sync()
  }

  /**
   * Lazily start the shared fleet from an HTTP/tool/agent event, outside the
   * HMR transaction in which the plugin itself is being applied.
   */
  async ensureUserFleet() {
    if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
    if (this.userFleet.initialized) return { ok: true, skipped: true }
    const result = await this.userFleet.sync({ adopt: true })
    if (result.ok) this.scheduleAll()
    return result
  }

  async probe(name, options = {}) {
    if (options?.scope !== 'project') {
      if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
      await this.ensureUserFleet()
      return await this.userFleet.probe(name)
    }
    if (this.scopeStore === undefined) return { ok: false, error: 'file-scope configuration is not available' }
    const project = options.project
    if (typeof project !== 'string' || project === '') return { ok: false, error: 'the project path is required' }
    const entry = this.scopeStore.projectEntry(project, name)
    if (entry === undefined) {
      if (this.scopeStore.userHas(name)) {
        if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
        return await this.userFleet.probe(name)
      }
      return { ok: false, error: `no server named "${String(name)}" in this project` }
    }
    if (entry.kind !== 'entry') {
      return { ok: false, error: `"${String(name)}" is not enabled in this project` }
    }
    if (this.scopeRuntime === undefined) return { ok: false, error: 'project overlays are not available' }
    return await this.scopeRuntime.probe('project', project, name)
  }

  async restart(name, options = {}) {
    if (options?.scope !== 'project') {
      if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
      await this.ensureUserFleet()
      return await this.userFleet.restart(name)
    }
    if (this.scopeStore === undefined) return { ok: false, error: 'file-scope configuration is not available' }
    const project = options.project
    if (typeof project !== 'string' || project === '') return { ok: false, error: 'the project path is required' }
    const entry = this.scopeStore.projectEntry(project, name)
    if (entry === undefined) {
      if (this.scopeStore.userHas(name)) {
        if (this.userFleet === undefined) return { ok: false, error: 'the shared user-level fleet is not available' }
        return await this.userFleet.restart(name)
      }
      return { ok: false, error: `no server named "${String(name)}" in this project` }
    }
    if (entry.kind !== 'entry') {
      return { ok: false, error: `"${String(name)}" is not enabled in this project` }
    }
    if (this.scopeRuntime === undefined) return { ok: false, error: 'project overlays are not available' }
    return await this.scopeRuntime.restart('project', project, name)
  }

  currentProject(agent) {
    let cwd
    try {
      cwd = agent?.session?.header?.cwd
    } catch {
      cwd = undefined
    }
    if (typeof cwd !== 'string' || cwd === '') return undefined
    const workspace = this.scopeStore?.resolveProject(cwd)
    if (workspace === undefined) return undefined
    return { id: workspace.id, path: workspace.path, title: workspace.title }
  }

  scheduleAll() {
    try {
      const result = this.scopeRuntime?.reconcileAll()
      if (result !== undefined && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      /* The files remain the source of truth for the next load. */
    }
  }

  scheduleProject(value) {
    try {
      const result = this.scopeRuntime?.reconcileProject(value)
      if (result !== undefined && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      /* The files remain the source of truth for the next load. */
    }
  }
}
