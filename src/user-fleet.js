/**
 * The shared user-level MCP fleet.
 *
 * The user file is the source of truth; this class mirrors it into the Host's
 * `dsh-mcp-manager` namespace, which owns one shared client per server. That is
 * the mature sharing model: user-level servers connect once and every session
 * inherits their tools. Project-level files never reach this class.
 *
 * On the first successful synchronization after the plugin starts, manager
 * entries that are absent from the user file are adopted into the file instead
 * of being discarded. After that the file is a strict source: user removals
 * remove the shared entry, and later external manager additions are overwritten
 * by the next sync. Manager entries that cannot be adopted are left untouched
 * and reported as external, never silently deleted.
 */

import { toImportDocument } from './protocol.js'

const MANAGER_PACKAGE = '@deepseek-ai/dsh-mcp-manager'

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

function stableJson(value) {
  return JSON.stringify(stableValue(value))
}

/** One shared user-level fleet backed by the DSH MCP manager. */
export class UserFleet {
  constructor(ctx, store, options = {}) {
    this.ctx = ctx
    this.store = store
    this.configuredNamespace = typeof options.managerNamespace === 'string' ? options.managerNamespace : ''
    this.probeTimeoutMs = typeof options.probeTimeoutMs === 'number' ? options.probeTimeoutMs : 15_000
    this.initialized = false
    this.error = null
    this.lastSyncedAt = null
    this.externalNames = new Set()
    this.chain = Promise.resolve()
  }

  available() {
    return this.ctx?.settings !== undefined && this.ctx?.mcpManager !== undefined
  }

  managerNamespace() {
    if (this.configuredNamespace !== '') return this.configuredNamespace
    try {
      const entry = this.ctx.configEditor.entries().find(row => row?.options?.name === MANAGER_PACKAGE)
      return entry?.options?.id ?? 'mcp-manager'
    } catch {
      return 'mcp-manager'
    }
  }

  readServers() {
    const namespace = this.managerNamespace()
    try {
      const descriptor = this.ctx.settings.describe().find(row => row.ns === namespace)
      const servers = descriptor?.value?.servers
      return servers !== null && typeof servers === 'object' && !Array.isArray(servers) ? servers : {}
    } catch {
      return {}
    }
  }

  revision() {
    const namespace = this.managerNamespace()
    try {
      const descriptor = this.ctx.settings.describe().find(row => row.ns === namespace)
      return descriptor?.revision ?? 0
    } catch {
      return 0
    }
  }

  async write(ops) {
    const namespace = this.managerNamespace()
    const settings = this.ctx.settings
    const revision = this.revision()
    try {
      await settings.mutate(namespace, ops, revision)
    } catch (error) {
      if (error?.code !== 'SETTINGS_CONFLICT') throw error
      await settings.mutate(namespace, ops, this.revision())
    }
  }

  /** The manager's live statuses keyed by server name. */
  statuses() {
    const statuses = new Map()
    try {
      for (const view of this.ctx.mcpManager.list()) statuses.set(view.name, view.status)
    } catch {
      /* The manager may be absent in a file-only deployment. */
    }
    return statuses
  }

  status() {
    return {
      ok: this.error === null,
      error: this.error,
      initialized: this.initialized,
      syncedAt: this.lastSyncedAt,
      namespace: this.managerNamespace(),
    }
  }

  /**
   * Mirror the user file into the manager.
   * @param options.adopt - adopt valid manager entries missing from the file
   *   (the first sync only).
   * @returns the sync report.
   */
  async sync(options = {}) {
    const task = this.chain.then(() => this.syncNow(options))
    this.chain = task.then(() => undefined, () => undefined)
    return await task
  }

  async syncNow() {
    if (!this.available()) {
      this.error = 'the DSH MCP manager is unavailable; the shared user-level fleet cannot be synchronized'
      return { ok: false, error: this.error }
    }
    if (this.store.userState.error !== null) {
      this.error = `the user-level file could not be loaded: ${this.store.userState.error}`
      return { ok: false, error: this.error }
    }
    if (this.store.userState.errors.length > 0) {
      this.error = 'the user-level file holds invalid entries; the shared fleet was left unchanged'
      return { ok: false, error: this.error }
    }
    try {
      const adopted = []
      const rejected = []
      if (!this.initialized) {
        const managerServers = this.readServers()
        const extras = {}
        for (const [name, stored] of Object.entries(managerServers)) {
          if (this.store.userState.rawServers.has(name)) continue
          extras[name] = stored
        }
        if (Object.keys(extras).length > 0) {
          const document = toImportDocument(extras)
          const result = this.store.migrateUserServers(document.mcpServers)
          if (!result.ok) {
            this.error = result.error
            return result
          }
          adopted.push(...result.migrated)
          rejected.push(...result.rejected)
          for (const name of result.rejected.map(item => item.name)) this.externalNames.add(name)
        }
      }

      const desired = this.store.userState.servers
      const managerServers = this.readServers()
      const ops = []
      const set = []
      const removed = []
      for (const [name, entry] of desired) {
        const stored = managerServers[name]
        if (stored === undefined || stableJson(stored) !== stableJson(entry)) {
          ops.push({ op: 'set', path: ['servers', name], value: entry })
          set.push(name)
        }
        this.externalNames.delete(name)
      }
      for (const name of Object.keys(managerServers)) {
        if (desired.has(name)) continue
        if (this.externalNames.has(name)) continue
        ops.push({ op: 'unset', path: ['servers', name] })
        removed.push(name)
      }
      if (ops.length > 0) await this.write(ops)
      this.initialized = true
      this.error = null
      this.lastSyncedAt = Date.now()
      return { ok: true, adopted, set, removed, rejected, changed: ops.length > 0 }
    } catch (error) {
      this.error = messageOf(error)
      return { ok: false, error: this.error }
    }
  }

  async probe(name) {
    if (!this.available()) return { ok: false, error: 'the DSH MCP manager is unavailable' }
    try {
      const result = await this.ctx.mcpManager.probe(name, { timeoutMs: this.probeTimeoutMs })
      return { ok: result?.ok === true, probe: result }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  async restart(name) {
    if (!this.available()) return { ok: false, error: 'the DSH MCP manager is unavailable' }
    try {
      await this.ctx.mcpManager.restart(name)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }
}
