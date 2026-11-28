/**
 * Project-level MCP overlays and the agent-side visibility rule.
 *
 * User-level servers live in the shared DSH MCP manager fleet; this runtime
 * never mounts them. It owns the project layer:
 *
 *   - project file entries that override/add a server are mounted as
 *     agent-scoped `dsh-mcp-client` children;
 *   - a project entry that shadows a user-level server (override, tombstone,
 *     disabled, or invalid) hides that server's shared tools in the agent with
 *     `ctx.tools.restrict({ deny })`.
 *
 * The restriction is applied before the first prompt through the serial
 * `agent/created` event, and recomputed on `tools/change` when the shared fleet
 * registers or reconnects. Scoped overlay tools are never hidden by the
 * restriction; only the global user copy is.
 */

import { scopeKey } from './scopes.js'

/** The shared MCP resource tools whose `server` argument must respect a project hide. */
const RESOURCE_TOOLS = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])

function messageOf(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value !== null && typeof value === 'object') {
    const result = {}
    for (const key of Object.keys(value).sort()) result[key] = stableValue(value[key])
    return result
  }
  return value
}

function entryHash(entry) {
  return JSON.stringify(stableValue(entry))
}

/**
 * Resolve the MCP client plugin module through the Loader.
 * @param ctx - the plugin context.
 * @returns the plugin object.
 */
export async function loadClientNamespace(ctx) {
  let failure = null
  let loader
  try {
    loader = typeof ctx?.get === 'function' ? ctx.get('loader') : undefined
  } catch {
    loader = undefined
  }
  if (loader !== undefined && typeof loader.import === 'function') {
    try {
      const namespace = await loader.import('@deepseek-ai/dsh-mcp-client', () => [])
      const plugin = typeof loader.unwrapExports === 'function'
        ? loader.unwrapExports(namespace)
        : (namespace?.default ?? namespace)
      if (plugin !== null && typeof plugin?.apply === 'function') return plugin
      failure = new Error('the mcp-client module did not expose an apply function')
    } catch (error) {
      failure = error
    }
  }
  let configEditor
  try {
    configEditor = typeof ctx?.get === 'function' ? ctx.get('configEditor') : undefined
  } catch {
    configEditor = undefined
  }
  if (configEditor !== undefined && typeof configEditor.entries === 'function') {
    for (const entry of configEditor.entries()) {
      if (entry?.options?.name !== '@deepseek-ai/dsh-mcp-client') continue
      const namespace = entry.moduleNamespace
      if (namespace === undefined) continue
      const plugin = namespace.default ?? namespace
      if (plugin !== null && typeof plugin?.apply === 'function') return plugin
    }
  }
  throw new Error(`the mcp-client plugin is unavailable${failure === null ? '' : `: ${messageOf(failure)}`}`)
}

/** Build one project overlay client configuration. */
export function toClientConfig(namespace, name, entry, startupTimeoutMs) {
  const shared = {
    serverName: name,
    failOnStartupError: false,
    expandTemplates: true,
    startupTimeoutMs: typeof entry.startupTimeoutMs === 'number' ? entry.startupTimeoutMs : startupTimeoutMs,
  }
  if (typeof entry.toolCallTimeoutMs === 'number') shared.toolCallTimeoutMs = entry.toolCallTimeoutMs
  if (typeof entry.closeTimeoutMs === 'number') shared.closeTimeoutMs = entry.closeTimeoutMs
  if (entry.reconnect !== null && typeof entry.reconnect === 'object' && !Array.isArray(entry.reconnect)) {
    shared.reconnect = { ...entry.reconnect }
  }
  const candidate = entry.transport === 'stdio'
    ? {
      transport: 'stdio',
      command: entry.command,
      args: [...(entry.args ?? [])],
      env: { ...(entry.env ?? {}) },
      cwd: entry.cwd ?? '',
      ...shared,
    }
    : {
      transport: 'streamable-http',
      url: entry.url,
      headers: { ...(entry.headers ?? {}) },
      ...shared,
    }
  if (typeof namespace?.Config === 'function') return namespace.Config(candidate)
  return candidate
}

/** The project overlay runtime. */
export class ScopeRuntime {
  constructor(ctx, store, options = {}) {
    this.ctx = ctx
    this.store = store
    this.enabled = options.enabled !== false
    this.startupTimeoutMs = typeof options.startupTimeoutMs === 'number' ? options.startupTimeoutMs : 30_000
    this.sessionStartTimeoutMs = typeof options.sessionStartTimeoutMs === 'number'
      ? options.sessionStartTimeoutMs
      : 10_000
    this.probeTimeoutMs = typeof options.probeTimeoutMs === 'number' ? options.probeTimeoutMs : 15_000
    this.loadClient = typeof options.loadClient === 'function' ? options.loadClient : () => loadClientNamespace(ctx)
    /** @type {Map<string, object>} agent id → live record. */
    this.agents = new Map()
    this.namespace = null
    this.namespaceError = null
    this.namespacePromise = null
    this.mountErrors = new Map()
    this.queue = Promise.resolve()
    this.listeners = []
    this.restrictionTimer = null
    this.disposed = false
  }

  start() {
    if (!this.enabled) return () => {}
    if (typeof this.ctx?.on === 'function') {
      this.listeners.push(this.ctx.on('agent/created', payload => {
        if (payload?.agent === undefined) return undefined
        return this.attach(payload.agent, { wait: true })
      }))
      this.listeners.push(this.ctx.on('agent/disposed', payload => {
        if (payload?.agent !== undefined) this.detach(payload.agent)
      }))
      this.listeners.push(this.ctx.on('tools/change', () => this.scheduleRestrictions()))
    }
    for (const agent of this.liveAgents()) this.attach(agent)
    void this.ensureNamespace().catch(() => {})
    return () => {
      void this.dispose()
    }
  }

  liveAgents() {
    try {
      const agents = this.ctx?.agents
      if (agents !== undefined && typeof agents.list === 'function') return agents.list()
    } catch {
      /* The agent service is optional for a settings-only composition. */
    }
    return []
  }

  availability() {
    if (!this.enabled) return { ok: false, reason: 'project overlays are disabled in this deployment' }
    if (this.namespace !== null) return { ok: true }
    return { ok: false, reason: this.namespaceError ?? 'the mcp-client package is still loading' }
  }

  ensureNamespace() {
    if (this.namespace !== null) return Promise.resolve(this.namespace)
    if (this.namespaceError !== null) return Promise.reject(new Error(this.namespaceError))
    if (this.namespacePromise !== null) return this.namespacePromise
    this.namespacePromise = Promise.resolve()
      .then(() => this.loadClient())
      .then(namespace => {
        if (namespace === null || namespace === undefined || typeof namespace.apply !== 'function') {
          throw new Error('the mcp-client module did not expose an apply function')
        }
        this.namespace = namespace
        this.namespaceError = null
        return namespace
      })
      .catch(error => {
        this.namespaceError = messageOf(error)
        this.log('warn', `project overlay runtime unavailable: ${this.namespaceError}`)
        throw error
      })
      .finally(() => {
        this.namespacePromise = null
      })
    return this.namespacePromise
  }

  log(level, message) {
    try {
      const logger = this.ctx?.logger
      if (logger !== undefined && typeof logger[level] === 'function') logger[level](message)
    } catch {
      /* Logging must never break a mount. */
    }
  }

  enqueue(operation) {
    const run = this.queue.then(operation, operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  async settle() {
    if (this.namespacePromise !== null) await this.namespacePromise.catch(() => {})
    await this.queue
  }

  cwdOf(agent) {
    try {
      const cwd = agent?.session?.header?.cwd
      return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
    } catch {
      return undefined
    }
  }

  projectPathOf(agent) {
    const cwd = this.cwdOf(agent)
    if (cwd === undefined) return null
    return this.store.resolveProject(cwd)?.path ?? null
  }

  /** The shared user-level names this project hides. */
  hiddenNamesFor(record) {
    if (record.projectPath === null) return new Set()
    try {
      return this.store.hiddenUserNames(record.projectPath)
    } catch {
      return new Set()
    }
  }

  /**
   * Exact global tool names belonging to the hidden user-level servers.
   * @param hidden - the hidden user server names.
   * @returns the sorted tool names.
   */
  globalToolNames(hidden) {
    if (hidden.size === 0) return []
    let definitions = []
    try {
      definitions = this.ctx.tools.definitions() ?? []
    } catch {
      return []
    }
    const names = new Set()
    for (const definition of definitions) {
      const name = definition?.name
      if (typeof name !== 'string') continue
      for (const server of hidden) {
        if (name.startsWith(`mcp__${server}__`)) {
          names.add(name)
          break
        }
      }
    }
    return [...names].sort()
  }

  /** Apply or lift one agent's shared-tool hide list. */
  applyRestrictions(record) {
    if (this.disposed) return
    const desired = this.globalToolNames(this.hiddenNamesFor(record))
    const current = record.restriction?.names ?? []
    if (desired.length === current.length && desired.every((name, index) => name === current[index])) return
    this.disposeRestriction(record)
    if (desired.length === 0) return
    try {
      const dispose = record.agent.ctx.tools.restrict({ deny: desired })
      record.restriction = { names: desired, dispose }
    } catch (error) {
      this.log('warn', `mcp-registry(${record.projectPath ?? 'user'}): shared tools could not be hidden: ${messageOf(error)}`)
    }
  }

  disposeRestriction(record) {
    if (record.restriction === undefined || record.restriction === null) return
    const disposer = record.restriction.dispose
    record.restriction = null
    try {
      if (typeof disposer === 'function') disposer()
    } catch {
      /* The agent scope may already be unwinding. */
    }
  }

  /**
   * Deny the shared MCP resource tools for hidden servers.
   *
   * DSH's `mcpResources` has no per-agent hide list, so the resource-server
   * name can remain in the prompt; the guard at least blocks access to that
   * server through `list_mcp_resources`, `list_mcp_resource_templates`, and
   * `read_mcp_resource`.
   */
  applyResourceGuard(record) {
    if (this.disposed) return
    let desired = []
    if (record.projectPath !== null) {
      try {
        desired = [...this.store.resourceHiddenUserNames(record.projectPath)].sort()
      } catch {
        desired = []
      }
    }
    const current = record.resourceGuard?.names ?? []
    if (desired.length === current.length && desired.every((name, index) => name === current[index])) return
    this.disposeResourceGuard(record)
    if (desired.length === 0) return
    try {
      const names = new Set(desired)
      const dispose = record.agent.ctx.tools.guard(exec => {
        if (!RESOURCE_TOOLS.has(exec?.name)) return undefined
        const server = exec?.arguments?.server
        if (typeof server === 'string' && names.has(server)) {
          return 'that MCP server is disabled for this project'
        }
        return undefined
      })
      record.resourceGuard = { names: desired, dispose }
    } catch (error) {
      this.log('warn', `mcp-registry(${record.projectPath ?? 'user'}): shared resources could not be guarded: ${messageOf(error)}`)
    }
  }

  disposeResourceGuard(record) {
    if (record.resourceGuard === undefined || record.resourceGuard === null) return
    const disposer = record.resourceGuard.dispose
    record.resourceGuard = null
    try {
      if (typeof disposer === 'function') disposer()
    } catch {
      /* The agent scope may already be unwinding. */
    }
  }

  scheduleRestrictions() {
    if (this.disposed || this.restrictionTimer !== null) return
    this.restrictionTimer = setTimeout(() => {
      this.restrictionTimer = null
      for (const record of [...this.agents.values()]) this.applyRestrictions(record)
    }, 0)
    if (typeof this.restrictionTimer?.unref === 'function') this.restrictionTimer.unref()
  }

  /**
   * Record one agent, apply its visibility, and mount its project overlays.
   * @param agent - the live agent.
   * @param options.wait - wait for the initial overlay mounts (serial
   *   `agent/created`). An agent with no overlay returns immediately.
   */
  attach(agent, options = {}) {
    if (!this.enabled || this.disposed) return undefined
    const id = agent?.id
    if (typeof id !== 'string' || id === '') return undefined
    if (this.agents.has(id)) return undefined
    const record = {
      id,
      agent,
      projectPath: this.projectPathOf(agent),
      clients: new Map(),
      restriction: null,
      resourceGuard: null,
    }
    this.agents.set(id, record)
    this.applyRestrictions(record)
    this.applyResourceGuard(record)
    let overlays = new Map()
    try {
      overlays = record.projectPath === null
        ? new Map()
        : this.store.projectOverlayServers(record.projectPath)
    } catch {
      overlays = new Map()
    }
    if (overlays.size === 0) {
      void this.ensureNamespace().catch(() => {})
      return undefined
    }
    const task = this.enqueue(async () => {
      try {
        if (this.disposed || this.agents.get(id) !== record) return
        await this.ensureNamespace()
        if (this.disposed || this.agents.get(id) !== record) return
        const pending = await this.mountOverlays(record)
        if (options.wait === true) await waitForMounts(pending, this.sessionStartTimeoutMs)
      } catch (error) {
        this.log('warn', `project overlay mount failed: ${messageOf(error)}`)
      }
    })
    if (options.wait === true) return task
    void task.catch(error => this.log('warn', `project overlay queue failed: ${messageOf(error)}`))
    return undefined
  }

  detach(agent) {
    const record = this.agents.get(agent?.id)
    if (record === undefined) return
    this.agents.delete(record.id)
    this.disposeRestriction(record)
    this.disposeResourceGuard(record)
    for (const client of record.clients.values()) {
      void this.disposeClient(client.fiber)
    }
    record.clients.clear()
  }

  /** Mount project overlay clients and remove ones that no longer belong. */
  async mountOverlays(record) {
    const pending = []
    if (this.namespace === null || this.disposed) return pending
    if (this.agents.get(record.id) !== record) return pending
    record.projectPath = this.projectPathOf(record.agent)
    this.applyRestrictions(record)
    let desired = new Map()
    try {
      desired = record.projectPath === null ? new Map() : this.store.projectOverlayServers(record.projectPath)
    } catch {
      desired = new Map()
    }
    for (const [name, client] of [...record.clients]) {
      const next = desired.get(name)
      if (next !== undefined && next.enabled !== false && entryHash(next) === client.hash) continue
      record.clients.delete(name)
      await this.disposeClient(client.fiber)
    }
    for (const [name, entry] of desired) {
      if (entry.enabled === false) continue
      if (record.clients.has(name)) continue
      const fiber = this.mountOne(record, name, entry)
      if (fiber !== undefined) pending.push(fiber)
    }
    return pending
  }

  mountOne(record, name, entry) {
    const key = `${record.id}:${name}`
    let config
    try {
      config = toClientConfig(this.namespace, name, entry, this.startupTimeoutMs)
    } catch (error) {
      this.mountErrors.set(key, messageOf(error))
      this.log('warn', `mcp-registry(${record.projectPath ?? 'user'}): overlay "${name}" could not be configured: ${messageOf(error)}`)
      return undefined
    }
    let fiber
    try {
      fiber = record.agent.ctx.plugin(this.namespace, config)
    } catch (error) {
      this.mountErrors.set(key, messageOf(error))
      this.log('warn', `mcp-registry(${record.projectPath ?? 'user'}): overlay "${name}" could not be mounted: ${messageOf(error)}`)
      return undefined
    }
    record.clients.set(name, { fiber, hash: entryHash(entry) })
    this.mountErrors.delete(key)
    try {
      void Promise.resolve(fiber).catch(error => {
        this.mountErrors.set(key, messageOf(error))
        this.log('warn', `mcp-registry(${record.projectPath ?? 'user'}): overlay "${name}" failed to start: ${messageOf(error)}`)
      })
    } catch (error) {
      this.mountErrors.set(key, messageOf(error))
    }
    return fiber
  }

  async disposeClient(fiber) {
    try {
      if (fiber !== undefined && fiber !== null && typeof fiber.dispose === 'function') {
        await Promise.resolve(fiber.dispose())
      }
    } catch (error) {
      this.log('warn', `project overlay cleanup failed: ${messageOf(error)}`)
    }
  }

  reconcileAgent(record) {
    return this.enqueue(() => this.reconcileAgentNow(record))
  }

  async reconcileAgentNow(record) {
    if (this.disposed || this.agents.get(record.id) !== record) return
    record.projectPath = this.projectPathOf(record.agent)
    this.applyRestrictions(record)
    this.applyResourceGuard(record)
    await this.mountOverlays(record)
  }

  /** Recompute visibility and overlays for every agent (user file changed). */
  reconcileAll() {
    if (!this.enabled || this.disposed) return Promise.resolve({ ok: false, reason: 'project overlays are disabled' })
    return this.enqueue(async () => {
      for (const record of [...this.agents.values()]) await this.reconcileAgentNow(record)
      return { ok: true }
    })
  }

  reconcileProject(value) {
    if (!this.enabled || this.disposed) return Promise.resolve({ ok: false, reason: 'project overlays are disabled' })
    const target = scopeKey(value)
    return this.enqueue(async () => {
      for (const record of [...this.agents.values()]) {
        if (record.projectPath !== null && scopeKey(record.projectPath) === target) {
          await this.reconcileAgentNow(record)
        }
      }
      return { ok: true }
    })
  }

  /** Restart one project overlay. User-level servers are handled by the manager. */
  restart(scope, projectPath, name) {
    if (!this.enabled || this.disposed) return Promise.resolve({ ok: false, error: 'project overlays are disabled' })
    if (scope !== 'project') return Promise.resolve({ ok: false, error: 'user-level servers are shared; restart via the DSH manager' })
    return this.enqueue(async () => {
      const entry = this.store.projectOverlayServers(projectPath).get(name)
      if (entry === undefined) return { ok: false, error: `"${name}" is not a project overlay` }
      if (this.namespace === null) {
        try {
          await this.ensureNamespace()
        } catch (error) {
          return { ok: false, error: messageOf(error) }
        }
      }
      const target = scopeKey(projectPath)
      let restarted = 0
      for (const record of [...this.agents.values()]) {
        if (record.projectPath === null || scopeKey(record.projectPath) !== target) continue
        const client = record.clients.get(name)
        if (client !== undefined) {
          record.clients.delete(name)
          await this.disposeClient(client.fiber)
        }
        const current = this.store.projectOverlayServers(projectPath).get(name)
        if (current !== undefined) this.mountOne(record, name, current)
        restarted += 1
      }
      return { ok: true, restarted }
    })
  }

  /** Probe one project overlay. User-level servers are handled by the manager. */
  async probe(scope, projectPath, name) {
    if (scope !== 'project') return { ok: false, error: 'user-level servers are shared; probe via the DSH manager' }
    const entry = this.store.projectOverlayServers(projectPath).get(name)
    if (entry === undefined) return { ok: false, error: `"${name}" is not a project overlay` }
    try {
      await this.ensureNamespace()
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
    try {
      if (typeof this.namespace.probeServer !== 'function') {
        return { ok: false, error: 'this mcp-client version cannot probe a server' }
      }
      const config = toClientConfig(this.namespace, name, entry, this.startupTimeoutMs)
      const result = await this.namespace.probeServer(this.ctx, config, { timeoutMs: this.probeTimeoutMs })
      return { ok: result?.ok === true, probe: result }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /** Live status of the project overlay instances of one project. */
  statusForProject(value) {
    const target = scopeKey(value)
    const active = [...this.agents.values()].filter(record =>
      record.projectPath !== null && scopeKey(record.projectPath) === target)
    let overlay = new Map()
    try {
      overlay = this.store.projectOverlayServers(value)
    } catch {
      overlay = new Map()
    }
    const servers = {}
    for (const [name] of overlay) {
      if (!this.enabled) {
        servers[name] = { state: 'unavailable', reason: 'project overlays are disabled in this deployment', activeAgents: active.length, instances: [] }
        continue
      }
      if (this.namespaceError !== null) {
        servers[name] = { state: 'unavailable', reason: this.namespaceError, activeAgents: active.length, instances: [] }
        continue
      }
      if (this.namespace === null) {
        servers[name] = { state: 'loading', activeAgents: active.length, instances: [] }
        continue
      }
      const instances = active.map(record => this.instanceStatus(record, name))
      servers[name] = { ...aggregate(instances), activeAgents: active.length, instances }
    }
    return { activeAgents: active.length, servers }
  }

  instanceStatus(record, name) {
    const failure = this.mountErrors.get(`${record.id}:${name}`)
    if (failure !== undefined) return { agentId: record.id, state: 'failed', reason: failure }
    const client = record.clients.get(name)
    if (client === undefined) return { agentId: record.id, state: 'connecting' }
    let status = { state: 'connecting' }
    try {
      const handle = typeof this.namespace?.connectionStatusOf === 'function'
        ? this.namespace.connectionStatusOf(client.fiber)
        : undefined
      if (handle !== undefined && typeof handle.current === 'function') status = handle.current()
    } catch {
      /* A status read must never break the settings page. */
    }
    return {
      agentId: record.id,
      state: status?.state ?? 'unknown',
      ...(status?.toolCount === undefined ? {} : { toolCount: status.toolCount }),
      ...(status?.reason === undefined ? {} : { reason: status.reason }),
    }
  }

  async dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.restrictionTimer !== null) {
      clearTimeout(this.restrictionTimer)
      this.restrictionTimer = null
    }
    for (const listener of this.listeners.splice(0)) {
      try {
        listener()
      } catch {
        /* The owning context may already be unwinding. */
      }
    }
    const records = [...this.agents.values()]
    this.agents.clear()
    for (const record of records) {
      this.disposeRestriction(record)
      this.disposeResourceGuard(record)
      for (const client of record.clients.values()) await this.disposeClient(client.fiber)
      record.clients.clear()
    }
  }
}

async function waitForMounts(pending, timeoutMs) {
  if (pending.length === 0) return
  let timer
  const budget = new Promise(resolve => {
    timer = setTimeout(resolve, Math.max(0, timeoutMs))
    if (typeof timer?.unref === 'function') timer.unref()
  })
  try {
    await Promise.race([Promise.allSettled(pending), budget])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function aggregate(instances) {
  if (instances.length === 0) return { state: 'inactive' }
  const failed = instances.find(item => item.state === 'failed')
  if (failed !== undefined) return { state: 'failed', reason: failed.reason }
  const waiting = instances.find(item => item.state === 'waiting-credentials')
  if (waiting !== undefined) return { state: 'waiting-credentials' }
  const reconnecting = instances.find(item => item.state === 'reconnecting')
  if (reconnecting !== undefined) return { state: 'reconnecting' }
  const connected = instances.find(item => item.state === 'connected')
  if (connected !== undefined) return { state: 'connected', toolCount: connected.toolCount ?? 0 }
  const connecting = instances.find(item => item.state === 'connecting')
  if (connecting !== undefined) return { state: 'connecting' }
  const closed = instances.find(item => item.state === 'closed')
  if (closed !== undefined) return { state: 'closed' }
  return { state: instances[0].state ?? 'unknown' }
}
