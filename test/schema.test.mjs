/**
 * Schema checks for the model-facing tools.
 *
 * The Harness validates a tool's output schema against its own enforced JSON
 * Schema subset when the tool is registered, so the schemas are checked here
 * against that validator rather than against a copy of its rules.
 *
 *   set DSH_INSTALL_DIR=<the dsh installation> && node test/schema.test.mjs
 *
 * The check is skipped when DSH_INSTALL_DIR is not set.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { TOOL_SCHEMAS } from '../src/tools.js'

const install = process.env.DSH_INSTALL_DIR
if (install === undefined || install === '') {
  console.log('skip — DSH_INSTALL_DIR is not set')
  process.exit(0)
}

/**
 * Locate the Harness validator inside the installation.
 *
 * DSH_INSTALL_DIR names the CLI package directory, so the workspace packages
 * sit beside it; the nested layout is checked as well.
 * @returns {string} the validator path.
 */
function findValidator() {
  const candidates = [
    path.join(path.dirname(install), 'dsh-tools', 'lib', 'types', 'json-schema.js'),
    path.join(install, 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'types', 'json-schema.js'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error(`the Harness validator was not found under ${install}`)
}

const validatorPath = findValidator()
const { assertSupportedJsonSchema, validateJsonSchemaValue } = await import(pathToFileURL(validatorPath).href)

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

for (const [name, schemas] of Object.entries(TOOL_SCHEMAS)) {
  assertSupportedJsonSchema(schemas.parameters)
  assertSupportedJsonSchema(schemas.output)
  passed += 2
  check(schemas.parameters.type === 'object', `${name}: the parameters root is an object`)
}

// The list tool takes no required arguments, and its output matches what it returns.
assert.deepEqual(validateJsonSchemaValue(TOOL_SCHEMAS.list.parameters, {}), [])
assert.deepEqual(validateJsonSchemaValue(TOOL_SCHEMAS.list.parameters, { scope: 'project', project: 'E:\\work\\a' }), [])
assert.deepEqual(
  validateJsonSchemaValue(TOOL_SCHEMAS.list.output, { servers: [], count: 0, projects: [] }),
  [],
)
assert.deepEqual(
  validateJsonSchemaValue(TOOL_SCHEMAS.list.output, {
    servers: [{
      name: 'alpha',
      transport: 'stdio',
      target: 'npx -y pkg',
      enabled: true,
      source: 'project',
      status: 'connected (2 tools; 1 live session(s))',
      scope: 'project',
      project: 'E:\\work\\a',
      state: 'enabled',
    }],
    count: 1,
    projects: [{ path: 'E:\\work\\a', title: 'a', count: 1, activeAgents: 1 }],
    currentProject: { path: 'E:\\work\\a', title: 'a' },
  }),
  [],
)

// The configure tool rejects a call that names no server.
const configureViolations = validateJsonSchemaValue(TOOL_SCHEMAS.configure.parameters, { action: 'add' })
check(configureViolations.length > 0, 'configure: a call without a name is refused')
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.configure.parameters, { action: 'add', name: 'x' }).length === 0,
  'configure: a call with an action and a name passes',
)
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.configure.parameters, { action: 'add', name: 'x', scope: 'project', project: 'E:\\work\\a' }).length === 0,
  'configure: a project-scoped call passes',
)
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.configure.parameters, { action: 'add', name: 'x', scope: 'invalid' }).length > 0,
  'configure: an unknown scope is refused',
)

// The probe and import tools have their own required fields.
check(validateJsonSchemaValue(TOOL_SCHEMAS.probe.parameters, {}).length > 0, 'probe: a call without a name is refused')
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.probe.parameters, { name: 'x', scope: 'project', project: 'E:\\work\\a' }).length === 0,
  'probe: a project-scoped call passes',
)
check(validateJsonSchemaValue(TOOL_SCHEMAS.import.parameters, {}).length > 0, 'import: a call without a document is refused')
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.import.parameters, { document: '{}' }).length === 0,
  'import: a call with a document passes',
)
check(
  validateJsonSchemaValue(TOOL_SCHEMAS.import.parameters, { document: '{}', scope: 'project', project: 'E:\\work\\a' }).length === 0,
  'import: a project-scoped call passes',
)

// The output schemas describe what the tools actually return.
assert.deepEqual(
  validateJsonSchemaValue(TOOL_SCHEMAS.probe.output, { ok: true, message: 'fine', toolNames: ['a'] }),
  [],
)
assert.deepEqual(
  validateJsonSchemaValue(TOOL_SCHEMAS.import.output, { ok: true, message: 'fine', imported: ['a'], rejected: [] }),
  [],
)
assert.deepEqual(
  validateJsonSchemaValue(TOOL_SCHEMAS.configure.output, { ok: false, message: 'refused' }),
  [],
)
passed += 4

console.log(`ok — ${passed} schema checks passed`)
