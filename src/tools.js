/**
 * Model-facing tools over the user- and project-level MCP files.
 *
 * A mutating tool asks the human first unless the deployment set the permission
 * mode to `allow-all`; the approval service fails closed.
 */

import { scopeKey } from './scopes.js'

export const LIST_TOOL = 'mcp_servers_list'
export const CONFIGURE_TOOL = 'mcp_servers_configure'
export const PROBE_TOOL = 'mcp_servers_probe'
export const IMPORT_TOOL = 'mcp_servers_import'

/**
 * The compiled schemas of the four tools.
 *
 * A tool registered directly on `ctx.tools` carries the *compiled* schema: the
 * enforced JSON Schema subset the Harness validates and sends to the model.
 * Required names live in the object's `required` list, and
 * `additionalProperties` is a boolean, so a map of strings is declared open.
 */
export const TOOL_SCHEMAS = {
  list: {
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['user', 'project'],
          description: 'Which file layer to list: the user-level file (every session) or a project file. Omit for the user level.',
        },
        project: {
          type: 'string',
          description: 'Project workspace path when scope is "project". Omit to list every project file entry.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['servers', 'count', 'projects'],
      properties: {
        servers: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'transport', 'target', 'enabled', 'source', 'status'],
            properties: {
              name: { type: 'string' },
              transport: { type: 'string' },
              target: { type: 'string' },
              enabled: { type: 'boolean' },
              source: { type: 'string' },
              status: { type: 'string' },
              scope: { type: 'string' },
              project: { type: 'string' },
              state: { type: 'string' },
              shared: { type: 'boolean' },
              hidden: { type: 'boolean' },
            },
          },
        },
        count: { type: 'integer' },
        projects: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['path', 'title', 'count'],
            properties: {
              path: { type: 'string' },
              title: { type: 'string' },
              count: { type: 'integer' },
              activeAgents: { type: 'integer' },
            },
          },
        },
        currentProject: {
          type: 'object',
          additionalProperties: false,
          required: ['path', 'title'],
          properties: {
            path: { type: 'string' },
            title: { type: 'string' },
          },
        },
      },
    },
  },
  configure: {
    parameters: {
      type: 'object',
      required: ['action', 'name'],
      properties: {
        action: {
          type: 'string',
          enum: ['add', 'update', 'remove', 'enable', 'disable'],
          description: 'What to do with the server. At project scope, "disable" on an inherited user server writes a tombstone; "remove" deletes the project override and restores inheritance.',
        },
        scope: {
          type: 'string',
          enum: ['user', 'project'],
          description: 'Which file owns the server. Omit for the user-level file.',
        },
        project: {
          type: 'string',
          description: 'Project workspace path; required when scope is "project".',
        },
        name: {
          type: 'string',
          description: 'Server name; it becomes the tool namespace mcp__<name>__<tool>, so rename it only with the user\'s agreement.',
        },
        transport: {
          type: 'string',
          enum: ['stdio', 'streamable-http'],
          description: 'Required when adding a server or when changing its transport.',
        },
        command: {
          type: 'string',
          description: 'stdio: the executable to run.',
        },
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'stdio: the arguments passed to the executable.',
        },
        env: {
          type: 'object',
          additionalProperties: true,
          description: 'stdio: extra environment variables for the child process.',
        },
        cwd: {
          type: 'string',
          description: 'stdio: the working directory for the child process.',
        },
        url: {
          type: 'string',
          description: 'streamable-http: the absolute endpoint URL.',
        },
        headers: {
          type: 'object',
          additionalProperties: true,
          description: 'streamable-http: extra request headers.',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'message'],
      properties: {
        ok: { type: 'boolean' },
        message: { type: 'string' },
      },
    },
  },
  probe: {
    parameters: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'The server to test.' },
        scope: {
          type: 'string',
          enum: ['user', 'project'],
          description: 'Which file owns the effective server. Omit for the user-level file.',
        },
        project: {
          type: 'string',
          description: 'Project workspace path; required when scope is "project".',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'message', 'toolNames'],
      properties: {
        ok: { type: 'boolean' },
        message: { type: 'string' },
        toolNames: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  import: {
    parameters: {
      type: 'object',
      required: ['document'],
      properties: {
        document: {
          type: 'string',
          description: 'The document text; either an "mcpServers" object or a bare map of server entries.',
        },
        scope: {
          type: 'string',
          enum: ['user', 'project'],
          description: 'Which file receives the servers. Omit for the user-level file.',
        },
        project: {
          type: 'string',
          description: 'Project workspace path; required when scope is "project".',
        },
      },
    },
    output: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'message', 'imported', 'rejected'],
      properties: {
        ok: { type: 'boolean' },
        message: { type: 'string' },
        imported: { type: 'array', items: { type: 'string' } },
        rejected: { type: 'array', items: { type: 'string' } },
      },
    },
  },
}

function statusText(status) {
  if (status === undefined || status === null) return 'unknown'
  const sessions = typeof status.activeAgents === 'number' && status.activeAgents > 0
    ? `; ${String(status.activeAgents)} live session(s)`
    : ''
  switch (status.state) {
    case 'connected':
      return `connected (${String(status.toolCount ?? 0)} tools${sessions})`
    case 'connecting':
      return 'connecting'
    case 'reconnecting':
      return `reconnecting (attempt ${String(status.attempt)} of ${String(status.maxAttempts)})`
    case 'disabled':
      return 'disabled'
    case 'waiting-credentials':
      return 'waiting for a credential'
    case 'closed':
      return 'closed'
    case 'failed':
      return `failed (${status.reason ?? 'unknown'})`
    case 'inactive':
      return 'inactive (no live session)'
    case 'loading':
      return 'loading'
    case 'unavailable':
      return `unavailable (${status.reason ?? 'file runtime unavailable'})`
    default:
      return status.state ?? 'unknown'
  }
}

async function requestPermission(ctx, registry, exec, toolName, reason) {
  if (registry.permissionMode() === 'allow-all') return { allowed: true }
  const approval = ctx.get('approval')
  if (approval === undefined) {
    return { allowed: false, error: 'this deployment has no approval service, so the change was refused' }
  }
  const agent = exec.agent
  if (agent === undefined) {
    return { allowed: false, error: 'the change needs an owning agent session to ask for approval' }
  }
  let outcome
  try {
    outcome = await approval.request({
      agent,
      toolName,
      reason,
      displayReason: { en: reason, zh: reason },
      signal: exec.signal,
    })
  } catch (error) {
    return { allowed: false, error: `the approval request failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (outcome === 'allowed-once') return { allowed: true }
  const reasons = {
    rejected: 'the human refused the change',
    cancelled: 'the change was cancelled before it was answered',
    unavailable: 'no approver answered, so the change was refused',
  }
  return { allowed: false, error: reasons[outcome] ?? `the change was refused (${outcome})` }
}

function projectRows(project) {
  const effectiveNames = new Set(project.effective.map(row => row.name))
  const rows = [...project.effective]
  for (const row of project.servers) {
    if (!effectiveNames.has(row.name)) rows.push(row)
  }
  return rows
}

export function registerTools(ctx, registry) {
  ctx.effect(() => ctx.tools.register({
    name: LIST_TOOL,
    description: 'List the MCP servers configured in this DeepSeek Harness. The user-level file is a shared fleet visible to every session; a project file applies only to sessions in that configured workspace, and a project entry overrides or hides the same-name user entry. Omit scope for the user level, or pass scope "project" (optionally with a project path) to inspect a project.',
    parameters: TOOL_SCHEMAS.list.parameters,
    output: {
      schema: TOOL_SCHEMAS.list.output,
      render: (_args, value) => {
        const lines = []
        if (value.servers.length === 0) {
          lines.push('No MCP servers are configured for this selection.')
        } else {
          for (const server of value.servers) {
            const where = server.scope === 'project' ? ` [project ${server.project ?? '?'}]` : ''
            const state = server.state === undefined ? '' : `, ${server.state}`
            lines.push(`${server.name}${where} — ${server.transport}, ${server.target || '(no target)'}, ${server.enabled ? 'enabled' : 'disabled'}${state}, ${server.status}`)
          }
        }
        if (value.projects.length > 0) {
          lines.push('', 'Projects:')
          for (const item of value.projects) {
            lines.push(`${item.title} (${item.path}) — ${String(item.count)} file entr${item.count === 1 ? 'y' : 'ies'}, ${String(item.activeAgents ?? 0)} live session(s)`)
          }
        }
        if (value.currentProject !== undefined) {
          lines.push('', `Current project: ${value.currentProject.title} (${value.currentProject.path})`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: async (args, exec) => {
      await registry.ensureUserFleet()
      const view = registry.view({ mask: true })
      const scope = args?.scope === 'project' ? 'project' : 'user'
      const requested = typeof args?.project === 'string' ? args.project : ''
      const projects = view.projects.map(item => ({
        path: item.path,
        title: item.title,
        count: item.servers.length,
        activeAgents: item.activeAgents,
      }))
      let rows
      if (scope === 'user') {
        rows = view.user?.servers ?? []
      } else if (requested !== '') {
        const targetKey = scopeKey(requested)
        const project = view.projects.find(item => scopeKey(item.path) === targetKey)
        rows = project === undefined ? [] : projectRows(project)
      } else {
        rows = view.projects.flatMap(item => item.servers)
      }
      const currentProject = registry.currentProject(exec?.agent)
      return {
        servers: rows.map(server => ({
          name: server.name,
          transport: server.transport,
          target: server.target,
          enabled: server.enabled,
          source: server.source,
          status: statusText(server.status),
          scope: server.scope,
          ...(server.project === undefined ? {} : { project: server.project }),
          ...(server.state === undefined ? {} : { state: server.state }),
          ...(server.shared === undefined ? {} : { shared: server.shared }),
          ...(server.hidden === undefined ? {} : { hidden: server.hidden }),
        })),
        count: rows.length,
        projects,
        ...(currentProject === undefined ? {} : { currentProject: { path: currentProject.path, title: currentProject.title } }),
      }
    },
  }), 'mcp-registry: mcp_servers_list')

  ctx.effect(() => ctx.tools.register({
    name: CONFIGURE_TOOL,
    description: 'Add, update, enable, disable, or remove an MCP server in the user-level file or one project file. User-level servers are a shared fleet; a project entry with the same name overrides it and hides the shared copy in that project, while disabling an inherited user server writes a tombstone. Removing that project entry restores inheritance. A stdio server runs a local command; a streamable-http server is reached at a URL. Values that are not credential templates are masked in the output — reference the credentials provider with a ${credential:NAME} template instead.',
    parameters: TOOL_SCHEMAS.configure.parameters,
    output: {
      schema: TOOL_SCHEMAS.configure.output,
      render: (_args, value) => [{ type: 'text', text: value.message }],
    },
    execute: async (args, exec) => {
      const action = typeof args?.action === 'string' ? args.action : ''
      const scope = args?.scope === 'project' ? 'project' : 'user'
      const project = typeof args?.project === 'string' ? args.project : ''
      const where = scope === 'project' ? ` in project "${project}"` : ' at the user level'
      const label = `${action} the MCP server "${String(args?.name ?? '')}"${where}`
      const permission = await requestPermission(ctx, registry, exec, CONFIGURE_TOOL, `The agent wants to ${label}.`)
      if (!permission.allowed) return { ok: false, message: permission.error }
      const result = await registry.configure(args)
      if (!result.ok) return { ok: false, message: result.error }
      const done = {
        add: 'added',
        update: 'updated',
        remove: 'removed',
        enable: 'enabled',
        disable: 'disabled',
      }[action] ?? `${action}d`
      return { ok: true, message: `MCP server "${String(args.name)}" ${done}${where}.` }
    },
  }), 'mcp-registry: mcp_servers_configure')

  ctx.effect(() => ctx.tools.register({
    name: PROBE_TOOL,
    description: 'Test one effective MCP server. User-level servers are shared; a project-level test probes the project overlay, while an inherited user server delegates to the shared fleet.',
    parameters: TOOL_SCHEMAS.probe.parameters,
    output: {
      schema: TOOL_SCHEMAS.probe.output,
      render: (_args, value) => [{ type: 'text', text: value.message }],
    },
    execute: async (args) => {
      const name = typeof args?.name === 'string' ? args.name : ''
      const where = args?.scope === 'project' ? ` in project "${String(args?.project ?? '')}"` : ' at the user level'
      const result = await registry.probe(name, args)
      if (!result.ok) {
        const probe = result.probe
        const detail = probe?.stage === 'connect'
          ? 'the server could not be reached'
          : probe?.stage === 'list'
            ? 'the server connected but its tool list could not be read'
            : (probe?.message ?? result.error ?? 'the probe failed')
        return { ok: false, message: `Probe of "${name}"${where} failed: ${detail}`, toolNames: [] }
      }
      const toolNames = result.probe?.toolNames ?? []
      const serverInfo = result.probe?.serverInfo
      const identity = serverInfo?.name ? `${serverInfo.name}${serverInfo.version ? ` ${serverInfo.version}` : ''}` : 'the server'
      return {
        ok: true,
        message: `Probe of "${name}"${where} succeeded: ${identity} offers ${String(toolNames.length)} tools${result.probe?.truncated ? ' (list truncated)' : ''}.`,
        toolNames,
      }
    },
  }), 'mcp-registry: mcp_servers_probe')

  ctx.effect(() => ctx.tools.register({
    name: IMPORT_TOOL,
    description: 'Import MCP servers from an mcpServers.json document into the user-level file (the shared fleet) or one project file. Each entry is mapped and validated on its own: a rejected entry is reported and skipped, and the remaining entries are imported.',
    parameters: TOOL_SCHEMAS.import.parameters,
    output: {
      schema: TOOL_SCHEMAS.import.output,
      render: (_args, value) => [{ type: 'text', text: value.message }],
    },
    execute: async (args, exec) => {
      const document = typeof args?.document === 'string' ? args.document : ''
      const where = args?.scope === 'project' ? ` into project "${String(args?.project ?? '')}"` : ' at the user level'
      const permission = await requestPermission(ctx, registry, exec, IMPORT_TOOL, `The agent wants to import MCP servers from a document${where}.`)
      if (!permission.allowed) return { ok: false, message: permission.error, imported: [], rejected: [] }
      const result = await registry.importDocument(document, args)
      if (!result.ok) {
        const rejected = (result.rejected ?? []).map(item => item.error)
        return {
          ok: false,
          message: [result.error, ...rejected].join('\n'),
          imported: [],
          rejected: (result.rejected ?? []).map(item => item.name),
        }
      }
      const rejected = (result.rejected ?? []).map(item => item.error)
      return {
        ok: true,
        message: [`Imported ${String(result.imported.length)} MCP server(s)${where}: ${result.imported.join(', ')}.`, ...rejected].join('\n'),
        imported: result.imported,
        rejected: (result.rejected ?? []).map(item => item.name),
      }
    },
  }), 'mcp-registry: mcp_servers_import')
}
