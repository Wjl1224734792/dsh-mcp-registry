/**
 * dsh-mcp-registry — MCP server management for DeepSeek Harness.
 *
 * DSH natively supports MCP through `dsh-mcp-manager` + `dsh-mcp-client`. This
 * plugin adds the file-scoped configuration surface: the user-level
 * `$DSH_HOME/config.json`, the project-level `<workspace>/.dsh/config.json`,
 * the project-over-user precedence rule, a Settings page, and model-facing
 * tools. Every live session mounts its effective set as agent-scoped
 * `dsh-mcp-client` children, so a project override or tombstone is exact.
 *
 * The Host half is a service (`ctx.mcpRegistry`); the browser half is the
 * `settings.section` page in this package's `client.js`.
 */

import z from '@deepseek-ai/schemastery'
import { McpRegistry } from './src/registry.js'
import { registerTools } from './src/tools.js'
import { registerRoutes } from './src/routes.js'
import { MCP_PROTOCOL_REVISION } from './src/protocol.js'
import { ScopeStore } from './src/scopes.js'
import { ScopeRuntime } from './src/scope-runtime.js'
import { UserFleet } from './src/user-fleet.js'

function makeVolatile(schema) {
  if (typeof schema?.volatile === 'function') return schema.volatile()
  schema.meta.volatile = true
  return schema
}

/** Plugin configuration. */
export const Config = z.object({
  /** `ask` routes a mutating tool through the approval service; `allow-all` applies directly. */
  defaultPermissionMode: makeVolatile(
    z.union([z.const('ask'), z.const('allow-all')]).default('ask'),
  ),
  /** The Loader entry id of the MCP manager row used by the one-shot migration. */
  managerNamespace: z.string().default(''),
  /** Whether the file-scope model is active. */
  fileScopesEnabled: z.boolean().default(true),
  /** Absolute user-level file path; empty uses `$DSH_HOME/config.json`. */
  userConfigPath: z.string().default(''),
  /** The project configuration directory name. */
  projectConfigDir: z.string().default('.dsh'),
  /** The project configuration file name. */
  projectConfigFile: z.string().default('config.json'),
  /** The largest number of servers one file may hold. */
  maxServersPerFile: z.number().min(1).max(500).default(50),
  /** Whether the Streamable HTTP transport may be configured. */
  allowStreamableHttp: z.boolean().default(true),
  /** The startup budget of one client, in milliseconds. */
  startupTimeoutMs: z.number().min(1000).max(120000).default(30000),
  /** How long a new session waits for its initial MCP mounts, in milliseconds. */
  sessionStartTimeoutMs: z.number().min(0).max(120000).default(10000),
  /** The budget of one probe, in milliseconds. */
  probeTimeoutMs: z.number().min(1000).max(120000).default(15000),
  /** The largest number of entries one import may carry. */
  importMaxEntries: z.number().min(1).max(200).default(20),
})

/**
 * The configured working directories, normalized for the scope store.
 * @param ctx - the plugin context.
 * @returns the workspace list, or an empty list.
 */
function workspacesOf(ctx) {
  try {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || typeof registry.list !== 'function') return []
    return registry.list().map(entity => ({
      id: entity.id,
      path: entity.path,
      title: entity.title,
    }))
  } catch {
    return []
  }
}

/**
 * Mount the store, runtime, registry, tools, routes, and prompt section.
 * @param ctx - the plugin context.
 * @param config - the resolved plugin configuration.
 */
export function apply(ctx, config) {
  const enabled = config.fileScopesEnabled !== false
  const store = new ScopeStore({
    userConfigPath: typeof config.userConfigPath === 'string' ? config.userConfigPath : '',
    projectDir: typeof config.projectConfigDir === 'string' ? config.projectConfigDir : '.dsh',
    projectFile: typeof config.projectConfigFile === 'string' ? config.projectConfigFile : 'config.json',
    maxServers: typeof config.maxServersPerFile === 'number' ? config.maxServersPerFile : 50,
    importMaxEntries: typeof config.importMaxEntries === 'number' ? config.importMaxEntries : 20,
    allowStreamableHttp: config.allowStreamableHttp !== false,
    workspaces: () => workspacesOf(ctx),
  })
  const userFleet = new UserFleet(ctx, store, {
    managerNamespace: typeof config.managerNamespace === 'string' ? config.managerNamespace : '',
    probeTimeoutMs: typeof config.probeTimeoutMs === 'number' ? config.probeTimeoutMs : 15_000,
  })
  const runtime = new ScopeRuntime(ctx, store, {
    enabled,
    startupTimeoutMs: typeof config.startupTimeoutMs === 'number' ? config.startupTimeoutMs : 30_000,
    sessionStartTimeoutMs: typeof config.sessionStartTimeoutMs === 'number' ? config.sessionStartTimeoutMs : 10_000,
    probeTimeoutMs: typeof config.probeTimeoutMs === 'number' ? config.probeTimeoutMs : 15_000,
  })
  const registry = new McpRegistry(ctx, config, { scopeStore: store, scopeRuntime: runtime, userFleet })

  if (enabled) {
    // Start the shared fleet from a serial agent event, which runs outside the
    // HMR transaction that applies the plugin. The HTTP route and the list tool
    // also ensure it, so a page refresh covers existing sessions.
    ctx.effect(() => {
      if (typeof ctx.on !== 'function') return undefined
      return ctx.on('agent/created', async () => {
        if (userFleet.initialized) return
        const result = await userFleet.sync({ adopt: true })
        if (result.ok) runtime.reconcileAll()
      })
    }, 'mcp-registry: shared fleet on session')
  }
  ctx.effect(() => runtime.start(), 'mcp-registry: project overlay runtime')

  ctx.effect(() => {
    if (ctx.get('mcpRegistry') !== undefined) {
      ctx.logger.warn('mcp-registry: another plugin already provides "mcpRegistry"; this plugin did not register its own')
      return undefined
    }
    return ctx.provide('mcpRegistry', registry)
  }, 'mcp-registry: service')

  registerTools(ctx, registry)
  registerRoutes(ctx, registry)

  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt !== undefined) {
    ctx.effect(() => systemPrompt.section({
      name: 'mcp-registry:protocol',
      order: 20,
      text: `MCP protocol revision ${MCP_PROTOCOL_REVISION} is in force. Its deprecated surfaces — the HTTP+SSE transport, Roots, Sampling, and Logging — are not offered by this harness's MCP client. MCP servers are configured in the user-level <DSH_HOME>/config.json (a shared fleet) and in <workspace>/.dsh/config.json (project overlays); a project entry overrides the same-name user entry, and a project { "disabled": true } tombstone hides it for that project.`,
    }), 'mcp-registry: prompt section')
  }
}
