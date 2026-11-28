/**
 * Validation for managed MCP server entries.
 *
 * The Host's MCP manager validates every entry at the write, so a broken entry
 * never reaches the document. This module performs the same checks *before* the
 * write, so the caller gets one precise message naming the offending field
 * instead of a rejection after the fact — and so an entry that would be
 * refused is never offered to the user in the first place.
 */

import {
  SERVER_NAME_PATTERN,
  TRANSPORTS,
  hasWellFormedTemplates,
} from './protocol.js'

/** Fields a stdio entry owns. */
const STDIO_FIELDS = ['command', 'args', 'env', 'cwd']

/** Fields a Streamable HTTP entry owns. */
const HTTP_FIELDS = ['url', 'headers']

/**
 * Whether a string is an absolute http(s) URL.
 * @param value - the candidate URL.
 * @returns true when the value parses as an absolute http or https URL.
 */
function isAbsoluteHttpUrl(value) {
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:'
}

/**
 * Read a string field, preferring the request over the stored entry.
 * @param value - the requested value.
 * @param fallback - the stored value.
 * @param empty - the value used when neither is present.
 * @returns the resolved string.
 */
function pickString(value, fallback, empty) {
  if (typeof value === 'string') return value
  if (typeof fallback === 'string') return fallback
  return empty
}

/**
 * Read a string list, preferring the request over the stored entry.
 * @param value - the requested list.
 * @param fallback - the stored list.
 * @returns the resolved list.
 */
function pickArray(value, fallback) {
  if (Array.isArray(value)) return value.map(arg => String(arg))
  if (Array.isArray(fallback)) return [...fallback]
  return []
}

/**
 * Read a string map, preferring the request over the stored entry.
 * @param value - the requested map.
 * @param fallback - the stored map.
 * @returns the resolved map.
 */
function pickRecord(value, fallback) {
  const source = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : fallback !== null && typeof fallback === 'object' && !Array.isArray(fallback)
      ? fallback
      : undefined
  if (source === undefined) return {}
  return Object.fromEntries(Object.entries(source).map(([key, item]) => [key, String(item)]))
}

/**
 * Build the entry a write should store.
 *
 * The stored entry is the base: the budgets and reconnect policy a user set
 * earlier survive an edit that only changes the endpoint. The fields of the
 * transport that is *not* selected are dropped, so switching a server from
 * HTTP to stdio cannot leave a stale `url` behind.
 * @param base - the stored entry, when the write edits one.
 * @param input - the requested fields.
 * @returns the entry to store.
 */
export function buildEntry(base, input) {
  const transport = input?.transport === 'stdio' || input?.transport === 'streamable-http'
    ? input.transport
    : base?.transport === 'streamable-http'
      ? 'streamable-http'
      : 'stdio'
  const entry = { ...(base ?? {}) }
  for (const field of transport === 'stdio' ? HTTP_FIELDS : STDIO_FIELDS) delete entry[field]
  entry.transport = transport
  if (transport === 'stdio') {
    entry.command = pickString(input?.command, base?.command, '')
    entry.args = pickArray(input?.args, base?.args)
    entry.env = pickRecord(input?.env, base?.env)
    entry.cwd = pickString(input?.cwd, base?.cwd, '')
  } else {
    entry.url = pickString(input?.url, base?.url, '')
    entry.headers = pickRecord(input?.headers, base?.headers)
  }
  if (input?.enabled !== undefined) entry.enabled = input.enabled === true
  else if (entry.enabled === undefined) entry.enabled = true
  return entry
}

/**
 * Validate the optional budgets and reconnect policy of an entry.
 *
 * The manager and the MCP client validate these when the instance mounts; a
 * configuration surface reports the same problem before the write, so a
 * workspace document never stores a value that cannot mount.
 * @param name - the server name.
 * @param entry - the normalized entry.
 * @returns `{ ok: true }` or `{ ok: false, error }`.
 */
function validateOptionalFields(name, entry) {
  if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
    return { ok: false, error: `${name}: "enabled" must be a boolean` }
  }
  for (const field of ['startupTimeoutMs', 'toolCallTimeoutMs', 'closeTimeoutMs']) {
    const value = entry[field]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return { ok: false, error: `${name}: "${field}" must be a positive finite number` }
    }
  }
  const reconnect = entry.reconnect
  if (reconnect !== undefined) {
    if (reconnect === null || typeof reconnect !== 'object' || Array.isArray(reconnect)) {
      return { ok: false, error: `${name}: "reconnect" must be an object` }
    }
    if (reconnect.enabled !== undefined && typeof reconnect.enabled !== 'boolean') {
      return { ok: false, error: `${name}: "reconnect.enabled" must be a boolean` }
    }
    for (const field of ['initialDelayMs', 'maxDelayMs']) {
      const value = reconnect[field]
      if (value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return { ok: false, error: `${name}: "reconnect.${field}" must be a positive finite number` }
      }
    }
    if (reconnect.maxAttempts !== undefined) {
      const value = reconnect.maxAttempts
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        return { ok: false, error: `${name}: "reconnect.maxAttempts" must be a positive integer` }
      }
    }
  }
  return { ok: true }
}

/**
 * Validate one managed server entry.
 *
 * The rules mirror the manager's own write-time validation: a name the tool
 * namespace cannot use, a missing or cross-transport field, a malformed
 * credential template, and a URL that is not an absolute endpoint are all
 * refused here with the offending field named.
 * @param name - the server name, which is also the tool namespace.
 * @param entry - the normalized entry.
 * @param options - `allowStreamableHttp` turns the HTTP transport off.
 * @returns `{ ok: true, entry }` or `{ ok: false, error }`.
 */
export function validateEntry(name, entry, options = {}) {
  if (typeof name !== 'string' || !SERVER_NAME_PATTERN.test(name)) {
    return { ok: false, error: `server name must match ${String(SERVER_NAME_PATTERN)} — it becomes the tool namespace mcp__<server>__<tool>` }
  }
  if (!TRANSPORTS.includes(entry.transport)) {
    return { ok: false, error: `${name}: transport must be one of ${TRANSPORTS.join(', ')}` }
  }
  if (entry.transport === 'stdio') {
    if (entry.command.trim() === '') {
      return { ok: false, error: `${name}: a stdio server requires "command"` }
    }
    for (const field of HTTP_FIELDS) {
      const value = entry[field]
      const empty = value === undefined
        || value === ''
        || (typeof value === 'object' && Object.keys(value).length === 0)
      if (!empty) {
        return { ok: false, error: `${name}: "${field}" is not a stdio field — remove it or use transport: streamable-http` }
      }
    }
  } else {
    if (options.allowStreamableHttp === false) {
      return { ok: false, error: `${name}: the streamable-http transport is disabled in this deployment` }
    }
    if (entry.url.trim() === '') {
      return { ok: false, error: `${name}: a streamable-http server requires "url"` }
    }
    if (!isAbsoluteHttpUrl(entry.url.trim())) {
      return { ok: false, error: `${name}: "url" must be an absolute http(s) endpoint` }
    }
    for (const field of STDIO_FIELDS) {
      const value = entry[field]
      const empty = value === undefined
        || value === ''
        || (Array.isArray(value) && value.length === 0)
        || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
      if (!empty) {
        return { ok: false, error: `${name}: "${field}" is not a streamable-http field — remove it or use transport: stdio` }
      }
    }
  }
  const templated = entry.transport === 'stdio'
    ? [entry.command, ...entry.args, ...Object.values(entry.env), entry.cwd]
    : [entry.url, ...Object.values(entry.headers)]
  for (const value of templated) {
    if (!hasWellFormedTemplates(value)) {
      return { ok: false, error: `${name}: a credential template is malformed — write it as \${credential:NAME}` }
    }
  }
  const optional = validateOptionalFields(name, entry)
  if (!optional.ok) return optional
  return { ok: true, entry }
}

/**
 * Refuse a request that carries a field of the transport it did not select.
 *
 * The manager refuses such an entry at the write, so this check refuses it
 * first — with the same guidance — instead of letting the merge drop the
 * field silently. The *stored* entry's fields of the other transport are not
 * a refusal: switching a server from one transport to the other is exactly
 * what drops them.
 * @param input - the requested fields.
 * @param transport - the transport the request selected.
 * @returns `{ ok: true }` or `{ ok: false, error }`.
 */
export function checkCrossTransportInput(input, transport) {
  if (input === null || typeof input !== 'object') return { ok: true }
  const foreign = transport === 'stdio' ? HTTP_FIELDS : STDIO_FIELDS
  const other = transport === 'stdio' ? 'streamable-http' : 'stdio'
  for (const field of foreign) {
    const value = input[field]
    const empty = value === undefined
      || value === ''
      || (Array.isArray(value) && value.length === 0)
      || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
    if (!empty) {
      return {
        ok: false,
        error: `"${field}" is not a ${transport} field — remove it or use transport: ${other}`,
      }
    }
  }
  return { ok: true }
}

/**
 * A short human summary of one entry's target.
 * @param entry - the server entry.
 * @returns the summary shown in a list row.
 */
export function describeTarget(entry) {
  if (entry.transport === 'stdio') {
    const args = Array.isArray(entry.args) ? entry.args : []
    return [entry.command, ...args].join(' ').trim()
  }
  return entry.url ?? ''
}
