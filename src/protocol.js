/**
 * MCP protocol facts and the `mcpServers.json` import mapping.
 *
 * The Host's MCP client negotiates the newest revision the server offers and
 * falls back to the older ones it still supports, so the plugin never has to
 * negotiate a version itself. What the plugin does own is the *configuration*
 * vocabulary: which transports are current, which are deprecated, and how the
 * widely used `mcpServers.json` shape maps onto a Host server entry.
 */

/** The protocol revision this plugin targets and reports. */
export const MCP_PROTOCOL_REVISION = '2026-07-28'

/** Revisions the Host's MCP client negotiates, newest first. */
export const SUPPORTED_PROTOCOL_REVISIONS = [
  '2026-07-28',
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
]

/** Server name pattern; the name is also the tool namespace `mcp__<server>__<tool>`. */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/** The credential template the Host resolves at runtime and redacts in diagnostics. */
export const CREDENTIAL_TEMPLATE = /\$\{credential:[^{}]*\}/g

/** Transports the Host's MCP client accepts. */
export const TRANSPORTS = ['stdio', 'streamable-http']

/**
 * Surfaces the 2026-07-28 revision deprecated or removed, with the guidance a
 * configuration surface should offer instead of accepting them.
 */
export const DEPRECATED_SURFACES = {
  'http+sse': 'The HTTP+SSE transport is deprecated since protocol 2025-03-26. Use a Streamable HTTP endpoint instead.',
  sse: 'The HTTP+SSE transport is deprecated since protocol 2025-03-26. Use a Streamable HTTP endpoint instead.',
  roots: 'The Roots feature is deprecated in protocol 2026-07-28. Pass directories or files through tool parameters or resource URIs instead.',
  sampling: 'The Sampling feature is deprecated in protocol 2026-07-28. Integrate directly with the LLM provider API instead.',
  logging: 'The Logging feature is deprecated in protocol 2026-07-28. Write to stderr or use OpenTelemetry instead.',
  'dynamic-client-registration': 'OAuth Dynamic Client Registration is deprecated in protocol 2026-07-28. Use Client ID Metadata Documents instead.',
}

/**
 * Whether a string carries a well-formed credential template.
 *
 * A malformed template (`${credential:` or `${credential:A}` with a stray brace)
 * is refused at the write, because the Host would resolve it to a literal
 * string and silently connect with the wrong credentials.
 * @param value - the string to inspect.
 * @returns true when every `${credential:…}` token is well formed.
 */
export function hasWellFormedTemplates(value) {
  if (typeof value !== 'string') return true
  const withoutTokens = value.replace(CREDENTIAL_TEMPLATE, '')
  return !withoutTokens.includes('${credential:')
}

/**
 * Whether a string uses a credential template at all.
 * @param value - the string to inspect.
 * @returns true when the string contains at least one credential template.
 */
export function usesCredentialTemplate(value) {
  return typeof value === 'string' && /\$\{credential:[^{}]*\}/.test(value)
}

/**
 * Read the servers map out of an `mcpServers.json` document.
 *
 * Accepts the `{ "mcpServers": { … } }` wrapper, a bare `{ name: entry }` map,
 * and a single `{ name: entry }` object. Unknown top-level keys are ignored.
 * @param document - the parsed document.
 * @returns the server map, or undefined when the document holds no map.
 */
export function readServersMap(document) {
  if (document === null || typeof document !== 'object' || Array.isArray(document)) return undefined
  const wrapped = document.mcpServers
  if (wrapped !== undefined) {
    if (wrapped === null || typeof wrapped !== 'object' || Array.isArray(wrapped)) return undefined
    return wrapped
  }
  // A bare map: every value must look like a server entry.
  const values = Object.values(document)
  if (values.length === 0) return undefined
  const looksLikeServer = values.every(value =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
    && (typeof value.command === 'string' || typeof value.url === 'string'))
  return looksLikeServer ? document : undefined
}

/** Optional per-server budget fields a document may carry. */
const OPTIONAL_BUDGET_FIELDS = ['startupTimeoutMs', 'toolCallTimeoutMs', 'closeTimeoutMs']

/**
 * Copy the optional budgets and reconnect policy of a document entry.
 *
 * These fields are part of the manager's entry vocabulary; a document that
 * names them should round-trip through the JSON surfaces instead of losing
 * them. Validation happens later, in `validateEntry`.
 * @param raw - the imported entry.
 * @param entry - the normalized entry being built.
 */
function copyOptionalFields(raw, entry) {
  for (const field of OPTIONAL_BUDGET_FIELDS) {
    if (typeof raw[field] === 'number') entry[field] = raw[field]
  }
  if (raw.reconnect !== null && typeof raw.reconnect === 'object' && !Array.isArray(raw.reconnect)) {
    entry.reconnect = { ...raw.reconnect }
  }
}

/**
 * Map one imported entry onto a Host server entry.
 *
 * The mapping follows the 2026-07-28 revision: a `command` is a stdio server,
 * a `url` is a Streamable HTTP server, and the deprecated HTTP+SSE transport is
 * refused with the migration guidance instead of being silently downgraded.
 * @param name - the server name as written in the document.
 * @param raw - the imported entry.
 * @returns `{ ok: true, entry }` or `{ ok: false, error }`.
 */
export function mapImportedEntry(name, raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `${name}: an MCP server entry must be an object` }
  }
  const type = typeof raw.type === 'string' ? raw.type.toLowerCase() : undefined
  if (type !== undefined && type !== 'stdio' && type !== 'http' && type !== 'streamable-http' && type !== 'sse') {
    return { ok: false, error: `${name}: unknown transport "${raw.type}"` }
  }
  if (type === 'sse') {
    return { ok: false, error: `${name}: ${DEPRECATED_SURFACES['http+sse']}` }
  }
  const command = typeof raw.command === 'string' ? raw.command : undefined
  const url = typeof raw.url === 'string' ? raw.url : undefined
  if (command !== undefined && command !== '' && url !== undefined && url !== '') {
    return { ok: false, error: `${name}: an MCP server is either a stdio command or an HTTP URL, not both` }
  }
  if (command !== undefined && command !== '') {
    const entry = {
      transport: 'stdio',
      command,
      args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    }
    if (raw.env !== undefined && raw.env !== null) {
      if (typeof raw.env !== 'object' || Array.isArray(raw.env)) {
        return { ok: false, error: `${name}: "env" must be an object of string values` }
      }
      entry.env = Object.fromEntries(Object.entries(raw.env).map(([key, value]) => [key, String(value)]))
    }
    if (typeof raw.cwd === 'string' && raw.cwd !== '') entry.cwd = raw.cwd
    if (raw.disabled === true) entry.enabled = false
    copyOptionalFields(raw, entry)
    return { ok: true, entry }
  }
  if (url !== undefined && url !== '') {
    const entry = { transport: 'streamable-http', url }
    if (raw.headers !== undefined && raw.headers !== null) {
      if (typeof raw.headers !== 'object' || Array.isArray(raw.headers)) {
        return { ok: false, error: `${name}: "headers" must be an object of string values` }
      }
      entry.headers = Object.fromEntries(Object.entries(raw.headers).map(([key, value]) => [key, String(value)]))
    }
    if (raw.disabled === true) entry.enabled = false
    copyOptionalFields(raw, entry)
    return { ok: true, entry }
  }
  return {
    ok: false,
    error: `${name}: an MCP server entry needs a "command" (stdio) or a "url" (Streamable HTTP)`,
  }
}

/**
 * Build the `mcpServers.json` document for a set of server entries.
 *
 * The result is the inverse of {@link mapImportedEntry}, so a round trip
 * through the import surface preserves every server.
 * @param servers - the server entries keyed by name.
 * @returns the document object.
 */
export function toImportDocument(servers) {
  const mcpServers = {}
  for (const [name, entry] of Object.entries(servers)) {
    const raw = entry.transport === 'stdio'
      ? { command: entry.command, args: [...(entry.args ?? [])] }
      : { type: 'http', url: entry.url }
    if (entry.transport === 'stdio') {
      if (entry.env !== undefined && Object.keys(entry.env).length > 0) raw.env = { ...entry.env }
      if (entry.cwd) raw.cwd = entry.cwd
    } else if (entry.headers !== undefined && Object.keys(entry.headers).length > 0) {
      raw.headers = { ...entry.headers }
    }
    for (const field of OPTIONAL_BUDGET_FIELDS) {
      if (typeof entry[field] === 'number') raw[field] = entry[field]
    }
    if (entry.reconnect !== null && typeof entry.reconnect === 'object' && !Array.isArray(entry.reconnect)) {
      raw.reconnect = { ...entry.reconnect }
    }
    if (entry.enabled === false) raw.disabled = true
    mcpServers[name] = raw
  }
  return { mcpServers }
}
