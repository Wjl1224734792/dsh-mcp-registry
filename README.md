# dsh-mcp-registry

Configure the MCP servers a DeepSeek Harness connects to — a shared user-level
fleet plus per-project overrides — from Settings or a conversation.

DeepSeek Harness itself supports MCP through `@deepseek-ai/dsh-mcp-manager` and
`@deepseek-ai/dsh-mcp-client`. This plugin adds the **file-scoped** configuration
surface on top of that runtime: a user-level file mirrored into the shared
manager fleet, a per-project file for overrides/disabled entries, and the
visibility rule that hides the shared copy inside a project.

## What it does

- **Settings → MCP servers** shows a scope dropdown (`用户级` plus every
  configured working directory), two tabs (**Servers**, **JSON**), and
  collapsible groups for the shared user file, the project file, inherited
  entries, hidden overridden/disabled entries, and DSH-native sources.
- **User-level servers are one shared fleet.** `$DSH_HOME/config.json` is
  mirrored into the DSH manager; each server runs once and every session
  inherits its tools. This is the mature sharing model: sessions do not spawn
  their own copy.
- **Project-level servers are overlays.** `<workspace>/.dsh/config.json` applies
  only to sessions whose recorded working directory is exactly that configured
  workspace. A project entry with the same name replaces the user entry; a
  `{ "disabled": true }` tombstone hides it. The shared user instance keeps
  running for other projects.
- **Visibility is enforced per agent.** A project entry that shadows a
  user-level server hides every shared `mcp__<name>__*` tool for that project's
  agents (`ctx.tools.restrict`) and guards the shared MCP resource tools for
  that server name. Project overlay tools are agent-scoped and stay visible.
- **The user file is the source.** The manager is a mirror; the first sync after
  the plugin starts adopts valid manager entries that are absent from the file,
  so an upgrade does not discard them. After that, user removals remove the
  shared entry.
- **Add/Edit** creates a stdio server (a local command) or a Streamable HTTP
  server (a URL), with environment variables, arguments, working directory, or
  request headers.
- **JSON** edits the selected file as an `mcpServers` document and replaces the
  complete set on apply. A read-only *effective merge preview* shows exactly
  what the selected project would mount. **Import** merges a document;
  **Export** copies the selected file.
- **Tools** — `mcp_servers_list`, `mcp_servers_configure`, `mcp_servers_probe`,
  and `mcp_servers_import` — accept `scope: "user" | "project"` and an optional
  `project` path.

## Protocol revision

The plugin targets the current MCP protocol revision, **2026-07-28**, which is
the revision the Harness MCP client negotiates. The deprecated surfaces of that
revision are refused rather than accepted:

| Refused | Why |
|---|---|
| `type: "sse"` | The HTTP+SSE transport is deprecated since 2025-03-26; use a Streamable HTTP endpoint. |
| Roots, Sampling, Logging | Deprecated in 2026-07-28; pass directories and files through tool parameters, and log to stderr. |
| OAuth Dynamic Client Registration | Deprecated in 2026-07-28; use Client ID Metadata Documents. |

## Where the configuration lives

| Layer | Path | Applies to |
|---|---|---|
| User | `$DSH_HOME/config.json` (default `~/.dsh/config.json`) | Every session; mirrored into the shared DSH manager fleet |
| Project | `<workspace.path>/.dsh/config.json` | Sessions whose recorded cwd is exactly that configured workspace; mounted as agent-scoped overlays |

Both files use the same shape:

```json
{
  "mcpServers": {
    "context7": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "@upstash/context7-mcp"]
    }
  }
}
```

Unknown top-level keys are preserved. An entry may carry the optional
`startupTimeoutMs`, `toolCallTimeoutMs`, `closeTimeoutMs`, and `reconnect`
fields. A project entry that is only `{ "disabled": true }` is a tombstone.

### Precedence and merge

Low → high: **user → project**.

- The user layer is the shared fleet; every enabled user entry is mirrored into
  the manager.
- A project entry with the same name replaces the user entry for that project.
- A project tombstone, or a project entry with `"disabled": true`, hides the
  user entry for that project.
- A project-only entry is added to that project.
- A user entry with `"disabled": true` is omitted from the shared fleet unless a
  project overrides it.
- A malformed project file contributes no project entries (the shared user
  layer still applies); a malformed user file leaves the shared fleet at its
  last synchronized state and is reported, rather than taking every MCP server
  down. Invalid individual entries are preserved, not mounted, and reported.

Project matching is **exact**: the plugin resolves `agent.session.header.cwd`
against the workspace registry paths. A nested directory does not inherit a
project, and a directory that is not a configured workspace gets the shared
user layer only.

### Shared fleet and project overlays

The user file is synchronized into `dsh-mcp-manager`, which owns one shared
client per user server. A new session inherits those already-connected tools;
it does not start a copy of each user server. The mirror starts on the first
settings read, tool call, or new session (it is deliberately kept out of the
plugin's HMR apply), and the page's **Reload from disk** re-synchronizes it.

Only project entries are mounted per project agent, as project overlays. A
project session with no project entries mounts nothing. A new session waits for
the initial **project overlay** settlement up to `sessionStartTimeoutMs` before
its first prompt; the shared user tools are already global.

The plugin reads the files at startup and on **Reload from disk**; there is no
background watcher. Writes are atomic, refuse a file that changed on disk since
the last read, and keep a per-file size limit.

### Visibility

- The project overlay's tools are agent-scoped and visible only to that
  project's sessions.
- For every project entry that shadows a user-level name (override, tombstone,
  disabled, or invalid), the runtime applies
  `agent.ctx.tools.restrict({ deny: [...mcp__<name>__*] })` so the shared tools
  are hidden in that project. The restriction is recomputed on `tools/change`.
- A full project override registers its own scoped MCP resource provider with
  the same server name, which shadows the shared provider.
- DSH's `mcpResources` service has no per-agent hide list. For a tombstone,
  disabled, or invalid project entry (no scoped provider), the resource-server
  name can still appear in the prompt, but the shared `list_mcp_resources`,
  `list_mcp_resource_templates`, and `read_mcp_resource` calls for that server
  are **blocked by an agent guard**. This is a documented DSH limitation, not a
  silent full hide.
- The shared manager's status stays visible in the user scope; a project's
  overridden row shows the shared instance as connected but hidden.

### DSH-native sources

Static `dsh-mcp-client` composition rows and any manager entries that could not
be mirrored from the user file are listed read-only under **DSH other sources**.
The manager is normally the shared user fleet, so its rows are not duplicated
there. Static rows are outside the file precedence.

Secrets belong in the credentials provider, not in either file. Reference one
from a command, an environment variable, a header, or a URL with a
`${credential:NAME}` template; the Harness resolves it at connection time and
redacts it from diagnostics. A literal value typed into the page is stored as
written, and the model-facing tools mask it in their output.

## Permissions for the agent

`defaultPermissionMode` decides whether a mutating tool asks the human first:

| Mode | Behaviour |
|---|---|
| `ask` (default) | The change goes through the approval service, which fails closed: a missing or unanswered approver refuses the change. |
| `allow-all` | The change is applied directly. |

## Limitations

- **Project overlays are per project session.** A project override/add starts
  one client per live session in that project. C — a connection pool/multiplexer
  shared across project sessions — is a future step. The user level is already
  shared.
- **Resource listing vs. resource access.** DSH's `mcpResources` cannot hide a
  single shared provider per agent, so a hidden server's name may still be
  listed in the prompt even though its resource calls are guarded and its tools
  are hidden.
- **No background file watching.** The files are read at startup and on an
  explicit reload; an external edit is not applied until then. A write against a
  file that changed on disk is refused, not merged.
- **The manager is a mirror.** The user file is the source. The first sync
  adopts valid manager entries missing from the file; after that, direct manager
  edits are overwritten by the next sync. Unmirrorable manager entries are left
  and shown read-only.
- **Static rows are read-only** in the file-scoped page. Renaming a server
  changes its tool namespace (`mcp__<server>__<tool>`), so keep the name stable
  once tools have been used.
- **No OAuth flow.** A server that answers with an authorization challenge
  surfaces as an ordinary connection failure.
- **A rebuild has a tool gap.** A changed shared server is rebuilt by the
  manager; a changed project overlay is disposed and remounted. Its tools are
  absent from the model's set until the new instance finishes its initial
  synchronisation.
- **Servers owned by an agent preset** are outside this plugin's scope.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `defaultPermissionMode` | `ask` | `ask` or `allow-all`; see above. |
| `managerNamespace` | `''` | The Loader entry id of the MCP manager row used for the shared fleet; empty means "find it by package name". |
| `fileScopesEnabled` | `true` | Whether the user/project file model is active. |
| `userConfigPath` | `''` | Absolute user-level file path; empty uses `$DSH_HOME/config.json`. |
| `projectConfigDir` | `.dsh` | The project configuration directory name. |
| `projectConfigFile` | `config.json` | The project configuration file name. |
| `maxServersPerFile` | `50` | The largest number of servers one file may hold. |
| `allowStreamableHttp` | `true` | Whether the Streamable HTTP transport may be configured. |
| `startupTimeoutMs` | `30000` | The startup budget of one project overlay client. |
| `sessionStartTimeoutMs` | `10000` | How long a new session waits for its project overlay mounts before the first prompt. |
| `probeTimeoutMs` | `15000` | The budget of one probe. |
| `importMaxEntries` | `20` | The largest number of entries one import may carry. |

## Tests

The checks are plain Node scripts:

```sh
node test/protocol.test.mjs
node test/client.test.mjs
node test/client-render.test.mjs
node test/scopes.test.mjs
node test/scope-runtime.test.mjs
node test/user-fleet.test.mjs
node test/registry.test.mjs
```

The schema check validates the tool schemas against the Harness's own enforced
subset, so it needs an ASAR-aware runtime when the installation is packaged:

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$env:DSH_INSTALL_DIR = '<the dsh installation>'
& '<the Electron executable>' test/schema.test.mjs
```

## Licence

MIT.
