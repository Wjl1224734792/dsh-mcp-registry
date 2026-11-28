/**
 * Unit checks for the pure parts of the registry: the import mapping, the
 * entry validation, and the entry merge. They run without the Harness.
 *
 *   node test/protocol.test.mjs
 */

import assert from 'node:assert/strict'
import {
  MCP_PROTOCOL_REVISION,
  mapImportedEntry,
  readServersMap,
  toImportDocument,
  usesCredentialTemplate,
} from '../src/protocol.js'
import { buildEntry, checkCrossTransportInput, describeTarget, validateEntry } from '../src/validate.js'

let passed = 0

/**
 * Assert one condition and count it.
 * @param {boolean} condition - the condition.
 * @param {string} label - what was checked.
 */
function check(condition, label) {
  assert.ok(condition, label)
  passed += 1
}

/* ── protocol facts ─────────────────────────────────────────────────────── */

check(MCP_PROTOCOL_REVISION === '2026-07-28', 'the protocol revision is 2026-07-28')
check(usesCredentialTemplate('${credential:TOKEN}'), 'a credential template is recognised')
check(!usesCredentialTemplate('Bearer secret'), 'a literal value is not a template')

/* ── reading the server map ─────────────────────────────────────────────── */

check(Object.keys(readServersMap({ mcpServers: { a: { command: 'x' } } })).length === 1, 'the wrapper is read')
check(Object.keys(readServersMap({ a: { command: 'x' } })).length === 1, 'a bare map is read')
check(readServersMap({ unrelated: 1 }) === undefined, 'a document without servers is refused')
check(readServersMap({ mcpServers: [] }) === undefined, 'a non-object wrapper is refused')

/* ── the import mapping ─────────────────────────────────────────────────── */

const stdio = mapImportedEntry('ctx7', { command: 'npx', args: ['-y', 'pkg'], env: { A: '1' } })
check(stdio.ok && stdio.entry.transport === 'stdio', 'a command maps to stdio')
check(stdio.entry.args.length === 2, 'the arguments survive')
check(stdio.entry.env.A === '1', 'the environment survives')

const http = mapImportedEntry('remote', { type: 'http', url: 'https://mcp.example.com/mcp' })
check(http.ok && http.entry.transport === 'streamable-http', 'a url maps to streamable-http')

const disabled = mapImportedEntry('off', { command: 'x', disabled: true })
check(disabled.ok && disabled.entry.enabled === false, 'disabled maps to enabled: false')

const sse = mapImportedEntry('old', { type: 'sse', url: 'https://example.com/sse' })
check(!sse.ok && /deprecated/i.test(sse.error), 'the deprecated SSE transport is refused')

const both = mapImportedEntry('both', { command: 'x', url: 'https://example.com' })
check(!both.ok, 'a server with both a command and a url is refused')

const neither = mapImportedEntry('none', {})
check(!neither.ok, 'a server with neither a command nor a url is refused')

/* ── validation ─────────────────────────────────────────────────────────── */

check(validateEntry('ok', { transport: 'stdio', command: 'npx', args: [], env: {}, cwd: '' }).ok, 'a stdio entry passes')
check(!validateEntry('bad name', { transport: 'stdio', command: 'npx', args: [], env: {}, cwd: '' }).ok, 'a bad name is refused')
check(!validateEntry('x'.repeat(33), { transport: 'stdio', command: 'npx', args: [], env: {}, cwd: '' }).ok, 'a long name is refused')
check(!validateEntry('a', { transport: 'stdio', command: '', args: [], env: {}, cwd: '' }).ok, 'an empty command is refused')
check(!validateEntry('a', { transport: 'stdio', command: 'npx', args: [], env: {}, cwd: '', url: 'https://x' }).ok, 'a cross-transport field is refused')
check(!validateEntry('a', { transport: 'streamable-http', url: '', headers: {} }).ok, 'an empty url is refused')
check(!validateEntry('a', { transport: 'streamable-http', url: 'not-a-url', headers: {} }).ok, 'a relative url is refused')
check(validateEntry('a', { transport: 'streamable-http', url: 'https://x.example/mcp', headers: {} }).ok, 'an https url passes')
check(!validateEntry('a', { transport: 'streamable-http', url: 'https://x.example/mcp', headers: {}, command: 'npx' }).ok, 'a command on an http entry is refused')
check(!validateEntry('a', { transport: 'stdio', command: '${credential:TOKEN', args: [], env: {}, cwd: '' }).ok, 'a malformed template is refused')
check(validateEntry('a', { transport: 'stdio', command: 'npx', args: ['${credential:TOKEN}'], env: {}, cwd: '' }).ok, 'a well-formed template passes')
check(!validateEntry('a', { transport: 'streamable-http', url: 'https://x/mcp', headers: {} }, { allowStreamableHttp: false }).ok, 'the http transport can be turned off')

/* ── merging an edit onto a stored entry ────────────────────────────────── */

const stored = { transport: 'stdio', command: 'npx', args: ['-y'], env: { A: '1' }, cwd: '', startupTimeoutMs: 45_000, reconnect: { enabled: true } }
const switched = buildEntry(stored, { transport: 'streamable-http', url: 'https://x.example/mcp' })
check(switched.transport === 'streamable-http', 'the transport switch is honoured')
check(switched.command === undefined && switched.env === undefined, 'the old transport fields are dropped')
check(switched.startupTimeoutMs === 45_000, 'the stored budgets survive an edit')
check(switched.reconnect.enabled === true, 'the stored reconnect policy survives an edit')

const edited = buildEntry(stored, { command: 'pnpm' })
check(edited.command === 'pnpm' && edited.args[0] === '-y', 'an edit changes only the field it names')

const toggled = buildEntry(stored, { enabled: false })
check(toggled.enabled === false && toggled.command === 'npx', 'a toggle keeps the rest of the entry')

/* ── a request that names the wrong transport's field ───────────────────── */

check(checkCrossTransportInput({ command: 'npx' }, 'stdio').ok, 'a stdio request with a command passes')
check(checkCrossTransportInput({}, 'stdio').ok, 'an empty stdio request passes')
check(!checkCrossTransportInput({ url: 'https://x/mcp' }, 'stdio').ok, 'a stdio request with a url is refused')
check(!checkCrossTransportInput({ headers: { A: '1' } }, 'stdio').ok, 'a stdio request with headers is refused')
check(!checkCrossTransportInput({ command: 'npx' }, 'streamable-http').ok, 'an http request with a command is refused')
check(!checkCrossTransportInput({ args: ['-y'] }, 'streamable-http').ok, 'an http request with arguments is refused')
check(!checkCrossTransportInput({ env: { A: '1' } }, 'streamable-http').ok, 'an http request with an environment is refused')
check(!checkCrossTransportInput({ cwd: '/tmp' }, 'streamable-http').ok, 'an http request with a working directory is refused')
check(checkCrossTransportInput({ url: 'https://x/mcp' }, 'streamable-http').ok, 'an http request with a url passes')

/* ── the export document ────────────────────────────────────────────────── */

const document = toImportDocument({
  one: { transport: 'stdio', command: 'npx', args: ['-y'], env: {}, cwd: '', enabled: true },
  two: { transport: 'streamable-http', url: 'https://x.example/mcp', headers: {}, enabled: false },
})
check(Object.keys(document.mcpServers).length === 2, 'the export carries every server')
check(document.mcpServers.two.disabled === true, 'a disabled server exports as disabled')
check(document.mcpServers.one.type === undefined, 'a stdio server exports without a type')

const roundTrip = mapImportedEntry('one', document.mcpServers.one)
check(roundTrip.ok && roundTrip.entry.command === 'npx', 'the export round-trips through the importer')

check(describeTarget({ transport: 'stdio', command: 'npx', args: ['-y', 'pkg'] }) === 'npx -y pkg', 'the stdio target reads as a command line')
check(describeTarget({ transport: 'streamable-http', url: 'https://x/mcp' }) === 'https://x/mcp', 'the http target reads as the url')

console.log(`ok — ${passed} checks passed`)
