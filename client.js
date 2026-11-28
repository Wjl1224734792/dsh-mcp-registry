/**
 * dsh-mcp-registry — browser half.
 *
 * A Settings page for the user- and project-level MCP files. The page talks to
 * the Host through this plugin's own routes; it holds no validation or merge
 * rule of its own. The user-level file applies to every session, the project
 * file overlays it, and a project tombstone disables the inherited entry.
 *
 * Built by hand, no bundler: this file is already inside the
 * `__ModuleLoader__.load` envelope.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mcp-registry',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'settings.mcp-registry'
    const BASE = '/plugins/dsh-mcp-registry'
    const POLL_MS = 3000
    const STORAGE_KEY = 'dsh-mcp-registry:ui'

    const en = {
      'nav.label': 'MCP servers',
      'title': 'MCP servers',
      'subtitle': 'The user-level file applies to every session. A project file applies only to sessions in that working directory and overrides same-name user entries.',
      'revision': 'Protocol revision',
      'permission': 'Model changes',
      'permission.ask': 'Ask the human first',
      'permission.allow-all': 'Apply directly',
      'scope.label': 'Scope',
      'scope.user': 'User level',
      'scope.project': 'Project',
      'scope.file': 'Config file',
      'scope.reload': 'Reload from disk',
      'scope.sessions': 'live sessions',
      'scope.missing': 'The workspace directory is missing.',
      'scope.missingHint': 'The project file can still be read; a write is refused until the directory exists.',
      'tab.servers': 'Servers',
      'tab.json': 'JSON',
      'group.user': 'User-level servers',
      'group.project': 'This project',
      'group.inherited': 'Inherited from user level',
      'group.overridden': 'Overridden or disabled',
      'group.external': 'DSH other sources',
      'group.externalHint': 'Static composition rows and any DSH manager entries that could not be mirrored from the user file. Read-only; they are outside the file precedence.',
      'group.effective': 'Effective',
      'badge.user': 'user',
      'badge.project': 'project',
      'badge.inherited': 'inherited',
      'badge.override': 'overrides user',
      'badge.disabled': 'disabled',
      'badge.tombstone': 'disabled for project',
      'badge.manager': 'DSH manager',
      'badge.static': 'static row',
      'badge.invalid': 'invalid',
      'badge.shared': 'shared',
      'badge.hidden': 'hidden in project',
      'badge.unmirrored': 'not mirrored',
      'empty.user': 'No user-level server is configured yet.',
      'empty.project': 'This project has no file of its own.',
      'empty.inherited': 'Every user-level server is overridden or disabled here.',
      'empty.overridden': 'No user-level server is overridden or disabled here.',
      'empty.external': 'No other DSH-managed MCP server is present.',
      'add': 'Add a server',
      'edit': 'Edit',
      'cancel': 'Cancel',
      'save': 'Save',
      'remove': 'Remove',
      'removeOverride': 'Restore inheritance',
      'restore': 'Restore inheritance',
      'probe': 'Test',
      'restart': 'Restart',
      'enable': 'Enable',
      'disable': 'Disable',
      'disableInherited': 'Disable in this project',
      'override': 'Override',
      'viewJson': 'Open JSON',
      'reload': 'Reload from disk',
      'import': 'Import',
      'export': 'Export',
      'apply': 'Apply',
      'close': 'Close',
      'reset': 'Reset file',
      'confirm.remove': 'Remove this server from the selected file?',
      'confirm.restore': 'Remove this project entry and restore the inherited user-level server?',
      'confirm.reset': 'Reset the selected configuration file? Every server in that file is removed.',
      'confirm.disableInherited': 'Disable this inherited user-level server for this project? A tombstone is written to the project file; other projects are unaffected.',
      'field.name': 'Name',
      'field.name.hint': 'Letters, digits, underscore and dash, up to 32 characters. It becomes the tool namespace, so a rename changes every tool name.',
      'field.transport': 'Transport',
      'field.transport.stdio': 'stdio',
      'field.transport.http': 'Streamable HTTP',
      'field.command': 'Command',
      'field.args': 'Arguments',
      'field.args.hint': 'One argument per line.',
      'field.env': 'Environment',
      'field.env.hint': 'One NAME=value per line. Use ${credential:NAME} to keep a secret out of the file.',
      'field.cwd': 'Working directory',
      'field.url': 'Endpoint URL',
      'field.headers': 'Headers',
      'field.headers.hint': 'One NAME=value per line. Use ${credential:NAME} to keep a secret out of the file.',
      'state.connecting': 'Connecting',
      'state.connected': 'Connected',
      'state.reconnecting': 'Reconnecting',
      'state.disabled': 'Disabled',
      'state.waiting-credentials': 'Waiting for a credential',
      'state.closed': 'Closed',
      'state.failed': 'Failed',
      'state.failed.load': 'the server could not be loaded',
      'state.failed.cleanup': 'the server could not be closed cleanly',
      'state.failed.gave-up': 'the server gave up reconnecting',
      'state.failed.reconnect-disabled': 'reconnection is disabled for this server',
      'state.failed.unclosed-generation': 'a previous connection could not be closed',
      'state.inactive': 'No live session',
      'state.loading': 'Loading',
      'state.unavailable': 'Unavailable',
      'state.sessions': 'sessions',
      'json.title': 'JSON configuration',
      'json.hint': 'Apply replaces the complete server set of the selected file. An invalid entry refuses the whole document. A project tombstone is { "disabled": true }.',
      'json.file': 'Selected file',
      'json.effective': 'Effective merge preview',
      'json.preview': 'Show effective preview',
      'json.effectiveHint': 'Read-only: the exact set this project mounts after applying user plus project precedence.',
      'json.apply': 'Apply JSON',
      'json.reset': 'Reset file',
      'json.reload': 'Reload',
      'json.invalid': 'The document is not valid JSON:',
      'json.removed': 'will be removed',
      'json.added': 'will be added',
      'notice.saved': 'The change was saved.',
      'notice.jsonSaved': 'The JSON document was applied.',
      'notice.reset': 'The configuration file was reset.',
      'notice.probe': 'Probe succeeded.',
      'notice.restart': 'Restarted.',
      'notice.imported': 'Imported.',
      'notice.exported': 'The document was copied to the clipboard.',
      'export.copied': 'The document was copied to the clipboard.',
      'export.failed': 'The clipboard refused the copy; the document is shown below.',
      'import.title': 'Import servers',
      'import.hint': 'Paste an mcpServers.json document. Each entry is checked on its own; a rejected entry is reported and skipped.',
      'import.run': 'Import',
      'error.file': 'The configuration file could not be loaded:',
      'error.load': 'The server list could not be read.',
      'error.support': 'File scopes are unavailable:',
      'error.runtime': 'The file runtime is unavailable:',
      'empty.none': 'No MCP server is configured for this selection.',
      'hint.userShared': 'One shared DSH manager instance per server; every session inherits its tools.',
      'hint.projectOverlay': 'Project entries override or hide the shared user-level tools for this project only.',
      'hint.inheritedShared': 'These user-level servers are shared; override or disable one to hide it in this project.',
      'hint.overridden': 'The shared instance keeps running for other projects; it is hidden in this project.',
      'error.userFleet': 'The shared user-level fleet was not synchronized:',
      'notice.syncWarning': 'The file was saved, but the shared fleet was not synchronized:',
    }

    const zh = {
      'nav.label': 'MCP 服务器',
      'title': 'MCP 服务器',
      'subtitle': '用户级文件对所有会话生效；项目级文件只对所在工作目录的会话生效，并覆盖同名用户级条目。',
      'revision': '协议版本',
      'permission': '模型改动',
      'permission.ask': '先询问用户',
      'permission.allow-all': '直接应用',
      'scope.label': '作用域',
      'scope.user': '用户级',
      'scope.project': '项目',
      'scope.file': '配置文件',
      'scope.reload': '从磁盘重新读取',
      'scope.sessions': '在线会话',
      'scope.missing': '工作目录不存在。',
      'scope.missingHint': '项目文件仍可读取；目录创建前拒绝写入。',
      'tab.servers': '服务器',
      'tab.json': 'JSON',
      'group.user': '用户级服务器',
      'group.project': '本项目',
      'group.inherited': '继承自用户级',
      'group.overridden': '被覆盖或禁用',
      'group.external': 'DSH 其他来源',
      'group.externalHint': '静态组合行，以及未能从用户文件镜像到 DSH 管理器的条目。只读，不参与文件优先级。',
      'group.effective': '生效',
      'badge.user': '用户级',
      'badge.project': '项目',
      'badge.inherited': '继承',
      'badge.override': '覆盖用户级',
      'badge.disabled': '已停用',
      'badge.tombstone': '项目内禁用',
      'badge.manager': 'DSH 管理器',
      'badge.static': '静态行',
      'badge.invalid': '非法',
      'badge.shared': '共享',
      'badge.hidden': '项目内隐藏',
      'badge.unmirrored': '未镜像',
      'empty.user': '尚未配置用户级服务器。',
      'empty.project': '本项目尚无自己的配置文件。',
      'empty.inherited': '用户级服务器都已被本项目覆盖或禁用。',
      'empty.overridden': '没有被本项目覆盖或禁用的用户级服务器。',
      'empty.external': '没有其他 DSH 管理的 MCP 服务器。',
      'add': '添加服务器',
      'edit': '编辑',
      'cancel': '取消',
      'save': '保存',
      'remove': '删除',
      'removeOverride': '恢复继承',
      'restore': '恢复继承',
      'probe': '测试',
      'restart': '重启',
      'enable': '启用',
      'disable': '停用',
      'disableInherited': '在本项目禁用',
      'override': '覆盖',
      'viewJson': '打开 JSON',
      'reload': '从磁盘重新读取',
      'import': '导入',
      'export': '导出',
      'apply': '应用',
      'close': '关闭',
      'reset': '重置文件',
      'confirm.remove': '从所选文件中删除这个服务器？',
      'confirm.restore': '删除这条项目条目并恢复继承的用户级服务器？',
      'confirm.reset': '重置所选配置文件？该文件中的所有服务器都会被移除。',
      'confirm.disableInherited': '为本项目禁用这个继承的用户级服务器？会在项目文件中写入墓碑；其他项目不受影响。',
      'field.name': '名称',
      'field.name.hint': '字母、数字、下划线和连字符，最多 32 个字符。它会成为工具命名空间，重命名会改变所有工具名。',
      'field.transport': '传输方式',
      'field.transport.stdio': 'stdio',
      'field.transport.http': 'Streamable HTTP',
      'field.command': '命令',
      'field.args': '参数',
      'field.args.hint': '每行一个参数。',
      'field.env': '环境变量',
      'field.env.hint': '每行一条 NAME=value。用 ${credential:NAME} 可让密钥不写入文件。',
      'field.cwd': '工作目录',
      'field.url': '服务端点 URL',
      'field.headers': '请求头',
      'field.headers.hint': '每行一条 NAME=value。用 ${credential:NAME} 可让密钥不写入文件。',
      'state.connecting': '连接中',
      'state.connected': '已连接',
      'state.reconnecting': '重连中',
      'state.disabled': '已停用',
      'state.waiting-credentials': '等待凭据',
      'state.closed': '已关闭',
      'state.failed': '失败',
      'state.failed.load': '服务器无法加载',
      'state.failed.cleanup': '服务器无法干净关闭',
      'state.failed.gave-up': '服务器已放弃重连',
      'state.failed.reconnect-disabled': '该服务器已禁用重连',
      'state.failed.unclosed-generation': '上一代连接无法关闭',
      'state.inactive': '无在线会话',
      'state.loading': '加载中',
      'state.unavailable': '不可用',
      'state.sessions': '会话',
      'json.title': 'JSON 配置',
      'json.hint': '应用会整体替换所选文件的服务器集合；任一条目非法则整份拒绝。项目墓碑写作 { "disabled": true }。',
      'json.file': '所选文件',
      'json.effective': '生效合并预览',
      'json.preview': '显示生效预览',
      'json.effectiveHint': '只读：应用用户级与项目级优先级后，本项目实际挂载的集合。',
      'json.apply': '应用 JSON',
      'json.reset': '重置文件',
      'json.reload': '重新读取',
      'json.invalid': '文档不是合法 JSON：',
      'json.removed': '将被移除',
      'json.added': '将被添加',
      'notice.saved': '已保存。',
      'notice.jsonSaved': 'JSON 文档已应用。',
      'notice.reset': '配置文件已重置。',
      'notice.probe': '测试成功。',
      'notice.restart': '已重启。',
      'notice.imported': '已导入。',
      'notice.exported': '文档已复制到剪贴板。',
      'export.copied': '文档已复制到剪贴板。',
      'export.failed': '剪贴板拒绝了复制，文档显示在下方。',
      'import.title': '导入服务器',
      'import.hint': '粘贴一份 mcpServers.json 文档。每条目单独校验，被拒绝的条目会被报告并跳过。',
      'import.run': '导入',
      'error.file': '配置文件无法读取：',
      'error.load': '服务器列表无法读取。',
      'error.support': '文件作用域不可用：',
      'error.runtime': '文件运行时不可用：',
      'empty.none': '当前选择没有配置任何 MCP 服务器。',
      'hint.userShared': '每台 server 由 DSH manager 持有一个共享实例，所有会话共用其工具。',
      'hint.projectOverlay': '项目条目只在本项目覆盖或隐藏共享的用户级工具。',
      'hint.inheritedShared': '这些用户级服务器是共享的；覆盖或禁用后会在本项目隐藏。',
      'hint.overridden': '共享实例仍为其他项目运行，只在本项目隐藏。',
      'error.userFleet': '共享用户级 fleet 未同步：',
      'notice.syncWarning': '文件已保存，但共享 fleet 未同步：',
    }

    async function getJson(url, init) {
      const response = await fetch(url, {
        ...init,
        headers: { accept: 'application/json', 'content-type': 'application/json', ...(init && init.headers ? init.headers : {}) },
      })
      const text = await response.text()
      try {
        return JSON.parse(text)
      } catch {
        return { ok: false, error: `HTTP ${response.status}: ${text.slice(0, 200)}` }
      }
    }

    async function postJson(url, body) {
      return getJson(url, { method: 'POST', body: JSON.stringify(body) })
    }

    function parseAssignments(text) {
      const record = {}
      for (const line of String(text ?? '').split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '' || trimmed.startsWith('#')) continue
        const index = trimmed.indexOf('=')
        if (index <= 0) continue
        record[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
      }
      return record
    }

    function formatAssignments(record) {
      return Object.entries(record ?? {}).map(([key, value]) => `${key}=${value}`).join('\n')
    }

    function parseArgs(text) {
      return String(text ?? '').split('\n').map(line => line.trim()).filter(line => line !== '')
    }

    function scopeTarget(scope) {
      return scope === 'user' ? { scope: 'user' } : { scope: 'project', project: scope }
    }

    /**
     * A confirm that degrades to "yes" in a non-browser test harness.
     * @param {string} message - the prompt.
     * @returns {boolean} the answer.
     */
    function confirmAction(message) {
      try {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') return window.confirm(message)
      } catch {
        /* The page still works without a confirm. */
      }
      return true
    }

    function readStorage() {
      try {
        if (typeof localStorage === 'undefined') return {}
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw === null) return {}
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }

    function writeStorage(value) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      } catch {
        /* Persisting the UI state is best-effort. */
      }
    }

    function createStore(t) {
      const persisted = readStorage()
      let snapshot = {
        view: null,
        error: null,
        notice: null,
        busy: false,
        scope: 'user',
        tab: persisted.tab === 'json' ? 'json' : 'servers',
        collapsed: {
          external: true,
          ...(persisted.collapsed !== null && typeof persisted.collapsed === 'object' ? persisted.collapsed : {}),
        },
        json: { loadedScope: null, text: '', effectiveText: '', error: null, busy: false },
        importOpen: false,
        exportOpen: false,
      }
      const listeners = new Set()

      const emit = (next) => {
        snapshot = { ...snapshot, ...next }
        for (const listener of [...listeners]) listener()
      }

      const persistUi = () => {
        writeStorage({
          tab: snapshot.tab,
          collapsed: snapshot.collapsed,
        })
      }

      const notify = (message, ok = true) => {
        emit({ notice: { ok, message }, error: ok ? null : message })
      }

      const warningSuffix = data => (data && data.warning ? `\n${t('notice.syncWarning')} ${data.warning}` : '')

      const normalizeScope = (scope, view) => {
        if (scope === 'user') return 'user'
        const projects = view && Array.isArray(view.projects) ? view.projects : []
        return projects.some(item => item.path === scope) ? scope : 'user'
      }

      const refresh = async (options = {}) => {
        try {
          const query = options.reload === true ? '?reload=1' : ''
          const data = await getJson(`${BASE}/servers${query}`)
          if (data && data.ok) {
            const scope = normalizeScope(snapshot.scope, data)
            const next = { view: data, scope }
            if (scope !== snapshot.scope) next.json = { loadedScope: null, text: '', effectiveText: '', error: null, busy: false }
            emit(next)
            return
          }
          emit({ error: (data && data.error) || t('error.load') })
        } catch (error) {
          emit({ error: error && error.message ? error.message : String(error) })
        }
      }

      const setScope = (scope) => {
        emit({
          scope: normalizeScope(scope, snapshot.view),
          json: { loadedScope: null, text: '', effectiveText: '', error: null, busy: false },
          importOpen: false,
          exportOpen: false,
          notice: null,
          error: null,
        })
      }

      const setTab = (tab) => {
        emit({ tab: tab === 'json' ? 'json' : 'servers' })
        persistUi()
      }

      const toggleGroup = (key) => {
        emit({ collapsed: { ...snapshot.collapsed, [key]: snapshot.collapsed[key] !== true } })
        persistUi()
      }

      const setJsonText = (text) => {
        emit({ json: { ...snapshot.json, text: String(text ?? '') } })
      }

      const openJson = async (force = false) => {
        const requestedScope = snapshot.scope
        if (!force && snapshot.json.loadedScope === requestedScope && snapshot.json.text !== '') return
        const target = scopeTarget(requestedScope)
        const query = new URLSearchParams(target).toString()
        emit({ json: { ...snapshot.json, busy: true, error: null } })
        try {
          const [file, effective] = await Promise.all([
            getJson(`${BASE}/export?${query}`),
            getJson(`${BASE}/export?${query}&effective=1`),
          ])
          if (snapshot.scope !== requestedScope) return
          if (file && file.ok) {
            const text = typeof file.text === 'string'
              ? file.text
              : JSON.stringify(file.document ?? { mcpServers: {} }, null, 2)
            const effectiveText = effective && effective.ok
              ? JSON.stringify(effective.document ?? { mcpServers: {} }, null, 2)
              : ''
            emit({
              json: {
                loadedScope: requestedScope,
                text,
                effectiveText,
                error: file.error ?? null,
                busy: false,
              },
            })
            return
          }
          emit({ json: { ...snapshot.json, loadedScope: requestedScope, busy: false, error: (file && file.error) || t('error.load') } })
        } catch (error) {
          if (snapshot.scope !== requestedScope) return
          emit({ json: { ...snapshot.json, busy: false, error: error && error.message ? error.message : String(error) } })
        }
      }

      const applyJson = async (text) => {
        const target = scopeTarget(snapshot.scope)
        emit({ json: { ...snapshot.json, busy: true, error: null } })
        try {
          const data = await postJson(`${BASE}/import`, { ...target, document: text, mode: 'replace' })
          if (data && data.ok) {
            await refresh()
            await openJson(true)
            emit({ busy: false, notice: { ok: true, message: `${t('notice.jsonSaved')}${warningSuffix(data)}` }, error: null })
            return { ok: true }
          }
          const rejected = (data && data.rejected ? data.rejected : []).map(item => item.error)
          const error = [((data && data.error) || 'the document was refused'), ...rejected].filter(Boolean).join('\n')
          emit({ json: { ...snapshot.json, busy: false, error } })
          return { ok: false, error }
        } catch (error) {
          const message = error && error.message ? error.message : String(error)
          emit({ json: { ...snapshot.json, busy: false, error: message } })
          return { ok: false, error: message }
        }
      }

      const configure = async (command) => {
        emit({ busy: true, notice: null, error: null })
        try {
          const data = await postJson(`${BASE}/configure`, command)
          if (data && data.ok) {
            await refresh()
            emit({ busy: false, notice: { ok: true, message: `${t('notice.saved')}${warningSuffix(data)}` }, error: null })
            return { ok: true }
          }
          const message = (data && data.error) || 'the change was refused'
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        } catch (error) {
          const message = error && error.message ? error.message : String(error)
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        }
      }

      const probe = async (name) => {
        emit({ busy: true, notice: null, error: null })
        try {
          const data = await postJson(`${BASE}/probe`, { ...scopeTarget(snapshot.scope), name })
          if (data && data.ok) {
            const probeResult = data.probe || {}
            const names = probeResult.toolNames || []
            const identity = (probeResult.serverInfo && probeResult.serverInfo.name) || 'the server'
            emit({ busy: false, notice: { ok: true, message: `${name}: ${String(names.length)} tools (${identity})` } })
            return
          }
          const detail = (data && (data.error || (data.probe && data.probe.message))) || 'the probe failed'
          emit({ busy: false, error: `${name}: ${detail}` })
        } catch (error) {
          emit({ busy: false, error: error && error.message ? error.message : String(error) })
        }
      }

      const restart = async (name) => {
        emit({ busy: true, notice: null, error: null })
        try {
          const data = await postJson(`${BASE}/restart`, { ...scopeTarget(snapshot.scope), name })
          if (data && data.ok) {
            await refresh()
            emit({ busy: false, notice: { ok: true, message: `${name}: ${t('notice.restart')}` } })
            return
          }
          emit({ busy: false, error: (data && data.error) || 'the server could not be restarted' })
        } catch (error) {
          emit({ busy: false, error: error && error.message ? error.message : String(error) })
        }
      }

      const importDocument = async (text) => {
        emit({ busy: true, notice: null, error: null })
        try {
          const data = await postJson(`${BASE}/import`, { ...scopeTarget(snapshot.scope), document: text, mode: 'merge' })
          if (data && data.ok) {
            await refresh()
            const rejected = (data.rejected || []).map(item => item.error).join('\n')
            emit({ busy: false, notice: { ok: true, message: `Imported: ${(data.imported || []).join(', ')}${rejected ? `\n${rejected}` : ''}${warningSuffix(data)}` }, importOpen: false })
            return { ok: true }
          }
          const rejected = (data && data.rejected ? data.rejected : []).map(item => item.error).join('\n')
          const message = [((data && data.error) || 'the import failed'), rejected].filter(Boolean).join('\n')
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        } catch (error) {
          const message = error && error.message ? error.message : String(error)
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        }
      }

      const resetFile = async () => {
        emit({ busy: true, notice: null, error: null })
        try {
          const data = await postJson(`${BASE}/reset`, scopeTarget(snapshot.scope))
          if (data && data.ok) {
            await refresh()
            if (snapshot.tab === 'json') await openJson(true)
            emit({ busy: false, notice: { ok: true, message: `${t('notice.reset')}${warningSuffix(data)}` }, error: null })
            return { ok: true }
          }
          const message = (data && data.error) || 'the configuration file could not be reset'
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        } catch (error) {
          const message = error && error.message ? error.message : String(error)
          emit({ busy: false, error: message })
          return { ok: false, error: message }
        }
      }

      const exportCurrent = async () => {
        const target = scopeTarget(snapshot.scope)
        const query = new URLSearchParams(target).toString()
        const data = await getJson(`${BASE}/export?${query}`)
        if (!data || !data.ok) throw new Error((data && data.error) || 'the document could not be read')
        return JSON.stringify(data.document ?? { mcpServers: {} }, null, 2)
      }

      const dismiss = () => emit({ notice: null, error: null })
      const setImportOpen = (open) => emit({ importOpen: open === true })
      const setExportOpen = (open) => emit({ exportOpen: open === true })

      return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        refresh,
        configure,
        probe,
        restart,
        importDocument,
        setScope,
        setTab,
        toggleGroup,
        openJson,
        setJsonText,
        applyJson,
        resetFile,
        exportCurrent,
        notify,
        dismiss,
        setImportOpen,
        setExportOpen,
      }
    }

    const CSS = `
.dshmcp {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 4px 0 28px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
  container-type: inline-size;
}
.dshmcp-head { display: flex; flex-direction: column; gap: 4px; }
.dshmcp-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; letter-spacing: -0.01em; }
.dshmcp-sub { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 13px; line-height: 20px; }
.dshmcp-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.dshmcp-meta > span {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 1px 8px;
  border: 0.5px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dshmcp-scopeBar {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px 12px;
  padding: 14px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, var(--dsw-alias-border-l2)));
  border-radius: var(--dsw-radius-xl, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
}
.dshmcp-scopeLabel { font-size: 13px; font-weight: 500; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.dshmcp-select { width: 100%; min-width: 0; max-width: none; }
.dshmcp-selectWrap { position: relative; display: flex; min-width: 0; }
.dshmcp-selectWrap > .dshmcp-input { appearance: none; width: 100%; padding-right: 28px; }
.dshmcp-selectWrap::after {
  content: '';
  position: absolute;
  right: 11px;
  top: 50%;
  width: 6px;
  height: 6px;
  margin-top: -5px;
  border-right: 1.5px solid var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  border-bottom: 1.5px solid var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  transform: rotate(45deg);
  pointer-events: none;
}
.dshmcp-file {
  grid-column: 1 / -1;
  justify-self: start;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dshmcp-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dshmcp-alerts { display: flex; flex-direction: column; gap: 8px; }
.dshmcp-tabs { display: flex; gap: 18px; align-items: flex-end; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshmcp-tab {
  appearance: none;
  margin: 0 0 -0.5px;
  padding: 8px 0;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
}
.dshmcp-tab[aria-selected="true"] { color: var(--dsw-alias-brand-primary); border-bottom-color: var(--dsw-alias-brand-primary); }
.dshmcp-tab:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; border-radius: 4px; }
.dshmcp-busyBar {
  position: relative;
  height: 2px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
}
.dshmcp-busyBar::after {
  content: '';
  position: absolute;
  inset: 0 55% 0 0;
  border-radius: inherit;
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
  animation: dshmcp-slide 1.1s ease-in-out infinite;
}
@keyframes dshmcp-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(280%); }
}
@media (prefers-reduced-motion: reduce) {
  .dshmcp-busyBar::after { animation-duration: 3s; }
}
.dshmcp-group {
  display: flex;
  flex-direction: column;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, var(--dsw-alias-border-l2)));
  border-radius: var(--dsw-radius-xl, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  overflow: hidden;
}
.dshmcp-groupHeader {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 14px;
  border: 0;
  background: var(--dsw-alias-menu-group-header-fill, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dshmcp-groupHeader[aria-expanded="true"] { border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshmcp-groupHeader:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: -2px; }
.dshmcp-chevron {
  width: 12px;
  flex: none;
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  font-size: 10px;
  line-height: 1;
  text-align: center;
}
.dshmcp-groupTitle { flex: 1; min-width: 0; font-size: 14px; line-height: 22px; font-weight: 500; }
.dshmcp-count {
  flex: none;
  min-width: 20px;
  padding: 0 7px;
  border: 0.5px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}
.dshmcp-groupBody { display: flex; flex-direction: column; gap: 8px; padding: 12px; }
.dshmcp-groupBody > .dshmcp-hint { padding: 0 2px 2px; }
.dshmcp-row {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr) fit-content(220px);
  grid-template-areas:
    "dot main status"
    ". actions actions";
  align-items: start;
  gap: 3px 10px;
  padding: 11px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
}
.dshmcp-dot { grid-area: dot; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; flex: none; }
.dshmcp-dot-success { background: var(--dsw-alias-state-success-primary); }
.dshmcp-dot-warn { background: var(--dsw-alias-state-warn-primary); }
.dshmcp-dot-error { background: var(--dsw-alias-state-error-primary); }
.dshmcp-dot-idle { background: var(--dsw-alias-state-idle-primary); }
.dshmcp-rowMain { grid-area: main; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dshmcp-name { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; line-height: 20px; font-weight: 600; }
.dshmcp-target {
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dshmcp-status {
  grid-area: status;
  align-self: start;
  max-width: none;
  padding: 1px 8px;
  border: 0.5px solid transparent;
  border-radius: 999px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.dshmcp-actions { grid-area: actions; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; padding-top: 2px; }
.dshmcp-actions .dshmcp-button { height: 28px; padding: 0 10px; font-size: 12px; }
.dshmcp-actions > .dshmcp-rowError { margin-right: auto; text-align: left; }
.dshmcp-rowError,
.dshmcp-rowReason {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dshmcp-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 5px;
  border: 0.5px solid transparent;
  border-radius: 4px;
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}
.dshmcp-badge-user,
.dshmcp-badge-shared {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent);
  color: var(--dsw-alias-brand-primary);
}
.dshmcp-badge-project {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.dshmcp-badge-hidden,
.dshmcp-badge-unmirrored {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.dshmcp-badge-invalid {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dshmcp-badge-disabled { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dshmcp-badge-inherited,
.dshmcp-badge-manager,
.dshmcp-badge-static { color: var(--dsw-alias-label-secondary); }
.dshmcp-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, var(--dsw-alias-border-l2)));
  border-radius: var(--dsw-radius-xl, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
}
.dshmcp-form > .dshmcp-label:first-child { font-size: 14px; line-height: 22px; font-weight: 600; }
.dshmcp-field { display: flex; flex-direction: column; gap: 6px; }
.dshmcp-field + .dshmcp-field {
  margin-top: 2px;
  padding-top: 12px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.dshmcp-label { font-size: 12px; line-height: 18px; font-weight: 600; }
.dshmcp-field > .dshmcp-label { color: var(--dsw-alias-label-secondary); font-weight: 500; }
.dshmcp-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  padding: 5px 10px;
  border: 0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  line-height: 20px;
}
.dshmcp-input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
  border-color: var(--dsw-alias-brand-primary);
}
.dshmcp-input:disabled {
  background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  cursor: not-allowed;
}
.dshmcp-textarea { min-height: 64px; height: auto; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.55; }
.dshmcp-importText { min-height: 160px; }
.dshmcp-jsonText { min-height: 300px; }
.dshmcp-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.dshmcp-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.dshmcp-button:disabled { opacity: 0.5; cursor: default; }
.dshmcp-buttonPrimary {
  border-color: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary));
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-label-on-color));
}
.dshmcp-buttonDanger { color: var(--dsw-alias-state-error-primary); }
.dshmcp-error,
.dshmcp-notice,
.dshmcp-warning {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
  padding: 10px 12px;
  border: 0.5px solid transparent;
  border-radius: var(--dsw-radius-md, 8px);
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dshmcp-error {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: var(--dsw-alias-state-error-primary);
}
.dshmcp-notice {
  flex-direction: row;
  align-items: flex-start;
  justify-content: space-between;
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.dshmcp-notice > span { flex: 1; min-width: 0; }
.dshmcp-noticeClose {
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 16px;
  line-height: 20px;
  cursor: pointer;
}
.dshmcp-noticeClose:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.dshmcp-warning {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.dshmcp-hint { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 12px; line-height: 18px; }
.dshmcp-json { display: flex; flex-direction: column; gap: 10px; }
.dshmcp-jsonToolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.dshmcp-readonly { background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dshmcp-footer { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.dshmcp-empty {
  padding: 28px 16px;
  border: 0.5px dashed var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-xl, 12px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  font-size: 13px;
  text-align: center;
}
@media (hover: hover) {
  .dshmcp-tab:hover { color: var(--dsw-alias-label-primary); }
  .dshmcp-groupHeader:hover { background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2)); }
  .dshmcp-button:hover:not(:disabled) {
    border-color: var(--dsw-alias-brand-primary);
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2));
  }
  .dshmcp-buttonPrimary:hover:not(:disabled) {
    border-color: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
    background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
  }
  .dshmcp-buttonDanger:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);
    background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  }
  .dshmcp-noticeClose:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
}
@container (max-width: 660px) {
  .dshmcp-scopeBar { grid-template-columns: minmax(0, 1fr) auto; }
  .dshmcp-scopeLabel { grid-column: 1 / -1; }
  .dshmcp-selectWrap { grid-column: 1; }
  .dshmcp-scopeBar > .dshmcp-button { grid-column: 2; }
  .dshmcp-row {
    grid-template-columns: 10px minmax(0, 1fr);
    grid-template-areas:
      "dot main"
      ". status"
      ". actions";
  }
  .dshmcp-status { justify-self: start; margin-top: 2px; }
  .dshmcp-actions { justify-content: flex-start; }
}
@media (pointer: coarse) {
  input.dshmcp-input,
  textarea.dshmcp-input { font-size: 16px; }
}

`

    function statusView(status, t) {
      const state = status && status.state ? status.state : 'unknown'
      const sessions = status && typeof status.activeAgents === 'number' && status.activeAgents > 0
        ? ` · ${String(status.activeAgents)} ${t('state.sessions')}`
        : ''
      if (state === 'connected') return { dot: 'dshmcp-dot-success', label: `${t('state.connected')} (${String(status.toolCount ?? 0)})${sessions}` }
      if (state === 'connecting') return { dot: 'dshmcp-dot-warn', label: `${t('state.connecting')}${sessions}` }
      if (state === 'reconnecting') return { dot: 'dshmcp-dot-warn', label: `${t('state.reconnecting')}${sessions}` }
      if (state === 'disabled') return { dot: 'dshmcp-dot-idle', label: t('state.disabled') }
      if (state === 'waiting-credentials') return { dot: 'dshmcp-dot-warn', label: `${t('state.waiting-credentials')}${sessions}`, reason: status.reason ?? '' }
      if (state === 'closed') return { dot: 'dshmcp-dot-idle', label: t('state.closed') }
      if (state === 'failed') {
        const reason = status.reason ? t(`state.failed.${status.reason}`) : ''
        return { dot: 'dshmcp-dot-error', label: t('state.failed'), reason }
      }
      if (state === 'inactive') return { dot: 'dshmcp-dot-idle', label: t('state.inactive') }
      if (state === 'loading') return { dot: 'dshmcp-dot-warn', label: t('state.loading') }
      if (state === 'unavailable') return { dot: 'dshmcp-dot-error', label: t('state.unavailable'), reason: status.reason ?? '' }
      return { dot: 'dshmcp-dot-idle', label: state }
    }

    const BADGE_CLASS = {
      user: 'user',
      project: 'project',
      override: 'project',
      invalid: 'invalid',
      disabled: 'disabled',
      tombstone: 'disabled',
      shared: 'shared',
      hidden: 'hidden',
      manager: 'manager',
      static: 'static',
      unmirrored: 'unmirrored',
      inherited: 'inherited',
    }

    function badgeClass(kind) {
      return `dshmcp-badge dshmcp-badge-${BADGE_CLASS[kind] ?? 'default'}`
    }

    function Group(props) {
      const { groupKey, title, count, collapsed, onToggle, children, hint } = props
      const open = collapsed !== true
      return h('div', { className: 'dshmcp-group' },
        h('button', {
          type: 'button',
          className: 'dshmcp-groupHeader',
          'aria-expanded': open,
          onClick: () => onToggle(groupKey),
        },
          h('span', { className: 'dshmcp-chevron' }, open ? '▾' : '▸'),
          h('span', { className: 'dshmcp-groupTitle' }, title),
          h('span', { className: 'dshmcp-count' }, String(count)),
        ),
        open ? h('div', { className: 'dshmcp-groupBody' },
          hint === undefined ? null : h('div', { className: 'dshmcp-hint' }, hint),
          children,
        ) : null,
      )
    }

    function Row(props) {
      const { row, kind, t, project, onEdit, onRemove, onProbe, onRestart, onToggle, onOverride, onDisableInherited, onRestore } = props
      const status = statusView(row.status, t)
      const busy = props.busy === true
      const action = (label, onClick, danger) => h('button', {
        type: 'button',
        className: `dshmcp-button${danger === true ? ' dshmcp-buttonDanger' : ''}`,
        disabled: busy,
        onClick,
      }, label)
      const badges = []
      if (row.source === 'user') badges.push(['user', t('badge.user')])
      if (row.source === 'project') badges.push(['project', t('badge.project')])
      if (row.source === 'manager') badges.push(['manager', t('badge.manager')])
      if (row.source === 'static') badges.push(['static', t('badge.static')])
      if (row.unmirrored === true) badges.push(['unmirrored', t('badge.unmirrored')])
      if (row.shared === true) badges.push(['shared', t('badge.shared')])
      if (row.hidden === true) badges.push(['hidden', t('badge.hidden')])
      if (kind === 'inherited') badges.push(['inherited', t('badge.inherited')])
      if (kind === 'overridden') {
        if (row.projectState === 'replaced') badges.push(['project', t('badge.override')])
        if (row.projectState === 'disabled') badges.push(['disabled', t('badge.disabled')])
        if (row.projectState === 'invalid') badges.push(['invalid', t('badge.invalid')])
      }
      if (kind === 'projectFile') {
        if (row.state === 'tombstone') badges.push(['tombstone', t('badge.tombstone')])
        else if (row.state === 'disabled') badges.push(['disabled', t('badge.disabled')])
        else if (row.state === 'invalid') badges.push(['invalid', t('badge.invalid')])
      }
      if (kind === 'user' && row.enabled === false) badges.push(['disabled', t('badge.disabled')])
      const actions = []
      if (row.source === 'manager' || row.source === 'static') {
        // read-only
      } else if (kind === 'user') {
        if (row.state === 'invalid' || row.state === 'tombstone') {
          actions.push(h('span', { className: 'dshmcp-rowError' }, row.error || t('badge.invalid')))
        } else {
          actions.push(action(t('edit'), () => onEdit(row)))
          actions.push(action(t('probe'), () => onProbe(row)))
          actions.push(action(t('restart'), () => onRestart(row)))
          actions.push(action(row.enabled === false ? t('enable') : t('disable'), () => onToggle(row, row.enabled === false)))
          actions.push(action(t('remove'), () => onRemove(row), true))
        }
      } else if (kind === 'projectFile') {
        if (row.state === 'invalid') {
          actions.push(h('span', { className: 'dshmcp-rowError' }, row.error || t('badge.invalid')))
        } else if (row.state === 'tombstone') {
          actions.push(action(t('restore'), () => onRestore(row)))
        } else {
          actions.push(action(t('edit'), () => onEdit(row)))
          actions.push(action(t('probe'), () => onProbe(row)))
          actions.push(action(t('restart'), () => onRestart(row)))
          actions.push(action(row.enabled === false ? t('enable') : t('disable'), () => onToggle(row, row.enabled === false)))
          actions.push(action(t('remove'), () => onRemove(row), true))
        }
      } else if (kind === 'inherited') {
        actions.push(action(t('override'), () => onOverride(row)))
        actions.push(action(t('disableInherited'), () => onDisableInherited(row)))
        actions.push(action(t('probe'), () => onProbe(row)))
        actions.push(action(t('restart'), () => onRestart(row)))
      } else if (kind === 'overridden') {
        if (row.projectState === 'invalid') {
          actions.push(h('span', { className: 'dshmcp-rowError' }, (row.projectRow && row.projectRow.error) || t('badge.invalid')))
        } else if (row.projectState === 'disabled') {
          actions.push(action(t('removeOverride'), () => onRestore(row)))
        } else {
          actions.push(action(t('edit'), () => onEdit(row.projectRow)))
          actions.push(action(t('probe'), () => onProbe(row)))
          actions.push(action(t('restart'), () => onRestart(row)))
          actions.push(action(t('removeOverride'), () => onRemove(row.projectRow ?? row), true))
        }
      }
      return h('div', { className: 'dshmcp-row' },
        h('span', { className: `dshmcp-dot ${status.dot}` }),
        h('div', { className: 'dshmcp-rowMain' },
          h('div', { className: 'dshmcp-name' },
            h('span', null, row.name),
            ...badges.map(([kindName, label]) => h('span', { key: `${row.name}-${kindName}`, className: badgeClass(kindName) }, label)),
          ),
          h('div', { className: 'dshmcp-target' }, row.target || (row.error || '')),
          status.reason ? h('div', { className: 'dshmcp-rowReason' }, status.reason) : null,
          row.error && row.state !== 'invalid' ? h('div', { className: 'dshmcp-rowError' }, row.error) : null,
        ),
        h('div', { className: 'dshmcp-status' }, status.label),
        actions.length > 0 ? h('div', { className: 'dshmcp-actions' }, ...actions) : null,
      )
    }

    function ServerForm(props) {
      const { form, setForm, store, t } = props
      const [state, setState] = React.useState({
        name: form.name ?? '',
        transport: form.transport ?? 'stdio',
        command: form.command ?? '',
        argsText: Array.isArray(form.args) ? form.args.join('\n') : (form.argsText ?? ''),
        envText: typeof form.env === 'object' ? formatAssignments(form.env) : (form.envText ?? ''),
        cwd: form.cwd ?? '',
        url: form.url ?? '',
        headersText: typeof form.headers === 'object' ? formatAssignments(form.headers) : (form.headersText ?? ''),
        busy: false,
        error: null,
      })
      const update = (next) => setState(previous => ({ ...previous, ...next }))
      const save = async () => {
        update({ busy: true, error: null })
        const stdio = state.transport === 'stdio'
        const command = {
          scope: form.scope,
          project: form.project,
          action: form.action,
          name: state.name,
          transport: state.transport,
          ...(stdio ? {
            command: state.command,
            args: parseArgs(state.argsText),
            env: parseAssignments(state.envText),
            cwd: state.cwd,
          } : {
            url: state.url,
            headers: parseAssignments(state.headersText),
          }),
        }
        const result = await store.configure(command)
        if (result.ok) setForm(null)
        else update({ busy: false, error: result.error })
      }
      return h('div', { className: 'dshmcp-form' },
        h('div', { className: 'dshmcp-label' }, form.title),
        h('div', { className: 'dshmcp-field' },
          h('label', { className: 'dshmcp-label' }, t('field.name')),
          h('input', {
            className: 'dshmcp-input',
            value: state.name,
            disabled: form.nameLocked === true,
            onChange: event => update({ name: event.target.value }),
          }),
          h('div', { className: 'dshmcp-hint' }, t('field.name.hint')),
        ),
        h('div', { className: 'dshmcp-field' },
          h('label', { className: 'dshmcp-label' }, t('field.transport')),
          h('div', { className: 'dshmcp-selectWrap' },
            h('select', {
              className: 'dshmcp-input dshmcp-select',
              value: state.transport,
              onChange: event => update({ transport: event.target.value }),
            },
              h('option', { value: 'stdio' }, t('field.transport.stdio')),
              h('option', { value: 'streamable-http' }, t('field.transport.http')),
            ),
          ),
        ),
        state.transport === 'stdio'
          ? [
            h('div', { key: 'command', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.command')),
              h('input', { className: 'dshmcp-input', value: state.command, onChange: event => update({ command: event.target.value }) }),
            ),
            h('div', { key: 'args', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.args')),
              h('textarea', { className: 'dshmcp-input dshmcp-textarea', value: state.argsText, onChange: event => update({ argsText: event.target.value }) }),
              h('div', { className: 'dshmcp-hint' }, t('field.args.hint')),
            ),
            h('div', { key: 'env', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.env')),
              h('textarea', { className: 'dshmcp-input dshmcp-textarea', value: state.envText, onChange: event => update({ envText: event.target.value }) }),
              h('div', { className: 'dshmcp-hint' }, t('field.env.hint')),
            ),
            h('div', { key: 'cwd', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.cwd')),
              h('input', { className: 'dshmcp-input', value: state.cwd, onChange: event => update({ cwd: event.target.value }) }),
            ),
          ]
          : [
            h('div', { key: 'url', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.url')),
              h('input', { className: 'dshmcp-input', value: state.url, onChange: event => update({ url: event.target.value }) }),
            ),
            h('div', { key: 'headers', className: 'dshmcp-field' },
              h('label', { className: 'dshmcp-label' }, t('field.headers')),
              h('textarea', { className: 'dshmcp-input dshmcp-textarea', value: state.headersText, onChange: event => update({ headersText: event.target.value }) }),
              h('div', { className: 'dshmcp-hint' }, t('field.headers.hint')),
            ),
          ],
        state.error ? h('div', { className: 'dshmcp-error' }, state.error) : null,
        h('div', { className: 'dshmcp-footer' },
          h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonPrimary', disabled: state.busy, onClick: save }, t('save')),
          h('button', { type: 'button', className: 'dshmcp-button', disabled: state.busy, onClick: () => setForm(null) }, t('cancel')),
        ),
      )
    }

    function JsonTab(props) {
      const { snapshot, store, t } = props
      const [preview, setPreview] = React.useState(false)
      const [error, setError] = React.useState(null)
      React.useEffect(() => {
        void store.openJson()
      }, [snapshot.scope, snapshot.tab])
      const apply = async () => {
        setError(null)
        const result = await store.applyJson(snapshot.json.text)
        if (!result.ok) setError(result.error)
      }
      return h('div', { className: 'dshmcp-json' },
        h('div', { className: 'dshmcp-jsonToolbar' },
          h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonPrimary', disabled: snapshot.json.busy, onClick: apply }, t('json.apply')),
          h('button', { type: 'button', className: 'dshmcp-button', disabled: snapshot.json.busy, onClick: () => void store.openJson(true) }, t('json.reload')),
          h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonDanger', disabled: snapshot.json.busy, onClick: () => { if (confirmAction(t('confirm.reset'))) void store.resetFile() } }, t('json.reset')),
          h('label', { className: 'dshmcp-hint' },
            h('input', { type: 'checkbox', checked: preview, onChange: event => setPreview(event.target.checked) }),
            t('json.preview'),
          ),
        ),
        h('div', { className: 'dshmcp-hint' }, t('json.hint')),
        h('label', { className: 'dshmcp-label' }, t('json.file')),
        h('textarea', {
          className: 'dshmcp-input dshmcp-textarea dshmcp-jsonText',
          value: snapshot.json.text,
          onChange: event => store.setJsonText(event.target.value),
          spellCheck: false,
        }),
        snapshot.json.error || error ? h('div', { className: 'dshmcp-error' }, [snapshot.json.error, error].filter(Boolean).join('\n')) : null,
        preview
          ? h('div', { className: 'dshmcp-field' },
            h('label', { className: 'dshmcp-label' }, t('json.effective')),
            h('div', { className: 'dshmcp-hint' }, t('json.effectiveHint')),
            h('textarea', {
              className: 'dshmcp-input dshmcp-textarea dshmcp-readonly',
              value: snapshot.json.effectiveText,
              readOnly: true,
              spellCheck: false,
            }),
          )
          : null,
      )
    }

    function McpServersPage(props) {
      const store = props.store
      const t = props.t
      const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const [form, setForm] = React.useState(null)
      const [importText, setImportText] = React.useState('')
      const [exportText, setExportText] = React.useState('')
      const [importError, setImportError] = React.useState(null)

      React.useEffect(() => {
        void store.refresh(true)
        const timer = setInterval(() => { void store.refresh() }, POLL_MS)
        return () => clearInterval(timer)
      }, [store])

      React.useEffect(() => {
        setForm(null)
        setImportText('')
        setExportText('')
        setImportError(null)
      }, [snapshot.scope])

      const view = snapshot.view
      if (view === null) {
        return h('div', { className: 'dshmcp' },
          h('style', { key: 'dshmcp-style' }, CSS),
          h('div', { className: 'dshmcp-empty' }, t('state.loading')),
          snapshot.error ? h('div', { className: 'dshmcp-error' }, snapshot.error) : null,
        )
      }

      const projects = Array.isArray(view.projects) ? view.projects : []
      const project = snapshot.scope === 'user' ? undefined : projects.find(item => item.path === snapshot.scope)
      const scope = project === undefined ? 'user' : project
      const file = scope === 'user' ? view.user : project
      const support = view.support || { ok: true }
      const runtime = view.runtime || { ok: true }

      const openUserAdd = () => setForm({ scope: 'user', action: 'add', title: t('add'), nameLocked: false, transport: 'stdio', command: '', args: [] })
      const openProjectAdd = () => setForm({ scope: 'project', project: scope.path, action: 'add', title: t('add'), nameLocked: false, transport: 'stdio', command: '', args: [] })
      const openEdit = row => setForm({
        scope: row.scope === 'user' ? 'user' : 'project',
        project: row.scope === 'user' ? undefined : (project?.path ?? row.project),
        action: 'update',
        title: t('edit'),
        nameLocked: true,
        name: row.name,
        transport: row.transport ?? 'stdio',
        command: row.command ?? '',
        args: row.args ?? [],
        env: row.env ?? {},
        cwd: row.cwd ?? '',
        url: row.url ?? '',
        headers: row.headers ?? {},
      })
      const openOverride = row => setForm({
        scope: 'project',
        project: project.path,
        action: 'add',
        title: `${t('override')}: ${row.name}`,
        nameLocked: true,
        name: row.name,
        transport: row.transport ?? 'stdio',
        command: row.command ?? '',
        args: row.args ?? [],
        env: row.env ?? {},
        cwd: row.cwd ?? '',
        url: row.url ?? '',
        headers: row.headers ?? {},
      })
      const commandTarget = () => (scope === 'user' ? { scope: 'user' } : { scope: 'project', project: scope.path })
      const remove = row => {
        if (!confirmAction(t('confirm.remove'))) return
        void store.configure({ ...commandTarget(), action: 'remove', name: row.name })
      }
      const restore = row => {
        if (!confirmAction(t('confirm.restore'))) return
        void store.configure({ ...commandTarget(), action: 'remove', name: row.name })
      }
      const toggle = (row, enable) => {
        void store.configure({ ...commandTarget(), action: enable ? 'enable' : 'disable', name: row.name })
      }
      const disableInherited = row => {
        if (!confirmAction(t('confirm.disableInherited'))) return
        void store.configure({ ...commandTarget(), action: 'disable', name: row.name })
      }
      const probe = row => { void store.probe(row.name) }
      const restart = row => { void store.restart(row.name) }
      const importRun = async () => {
        setImportError(null)
        const result = await store.importDocument(importText)
        if (!result.ok) setImportError(result.error)
        else setImportText('')
      }
      const exportRun = async () => {
        try {
          const text = await store.exportCurrent()
          setExportText(text)
          try {
            if (typeof navigator !== 'undefined' && navigator.clipboard) await navigator.clipboard.writeText(text)
          } catch {
            /* shown below */
          }
        } catch (error) {
          setExportText(error && error.message ? error.message : String(error))
        }
      }
      const reset = () => {
        if (!confirmAction(t('confirm.reset'))) return
        void store.resetFile()
      }
      const externalRows = [...(view.external?.manager ?? []), ...(view.external?.static ?? [])]
      const collapsed = snapshot.collapsed || {}
      const userRows = view.user?.servers ?? []
      const groups = []

      if (scope === 'user') {
        groups.push(h(Group, {
          key: 'user',
          groupKey: 'user',
          title: t('group.user'),
          count: userRows.length,
          collapsed: collapsed.user,
          onToggle: store.toggleGroup,
          hint: t('hint.userShared'),
        },
          userRows.length === 0
            ? h('div', { className: 'dshmcp-empty' }, t('empty.user'))
            : userRows.map(row => h(Row, {
              key: `user-${row.name}`,
              row,
              kind: 'user',
              t,
      busy: snapshot.busy,
              onEdit: openEdit,
              onRemove: remove,
              onProbe: probe,
              onRestart: restart,
              onToggle: toggle,
            }),
        )))
      } else {
        groups.push(h(Group, {
          key: 'project',
          groupKey: 'project',
          title: t('group.project'),
          count: project.servers.length,
          collapsed: collapsed.project,
          onToggle: store.toggleGroup,
          hint: t('hint.projectOverlay'),
        },
          project.servers.length === 0
            ? h('div', { className: 'dshmcp-empty' }, t('empty.project'))
            : project.servers.map(row => h(Row, {
              key: `project-${row.name}`,
              row,
              kind: 'projectFile',
              t,
      busy: snapshot.busy,
              onEdit: openEdit,
              onRemove: remove,
              onProbe: probe,
              onRestart: restart,
              onToggle: toggle,
              onRestore: restore,
            }),
        )))
        groups.push(h(Group, {
          key: 'inherited',
          groupKey: 'inherited',
          title: t('group.inherited'),
          count: project.inherited.length,
          collapsed: collapsed.inherited,
          onToggle: store.toggleGroup,
          hint: t('hint.inheritedShared'),
        },
          project.inherited.length === 0
            ? h('div', { className: 'dshmcp-empty' }, t('empty.inherited'))
            : project.inherited.map(row => h(Row, {
              key: `inherited-${row.name}`,
              row,
              kind: 'inherited',
              t,
      busy: snapshot.busy,
              onEdit: openOverride,
              onProbe: probe,
              onRestart: restart,
              onOverride: openOverride,
              onDisableInherited: disableInherited,
            }),
        )))
        groups.push(h(Group, {
          key: 'overridden',
          groupKey: 'overridden',
          title: t('group.overridden'),
          count: project.overridden.length,
          collapsed: collapsed.overridden,
          onToggle: store.toggleGroup,
          hint: t('hint.overridden'),
        },
          project.overridden.length === 0
            ? h('div', { className: 'dshmcp-empty' }, t('empty.overridden'))
            : project.overridden.map(row => h(Row, {
              key: `overridden-${row.name}`,
              row,
              kind: 'overridden',
              t,
      busy: snapshot.busy,
              onEdit: openEdit,
              onRemove: remove,
              onProbe: probe,
              onRestart: restart,
              onRestore: restore,
            }),
        )))
      }

      if (externalRows.length > 0) {
        groups.push(h(Group, {
          key: 'external',
          groupKey: 'external',
          title: t('group.external'),
          count: externalRows.length,
          collapsed: collapsed.external,
          onToggle: store.toggleGroup,
          hint: t('group.externalHint'),
        },
          externalRows.map(row => h(Row, {
            key: `external-${row.source}-${row.name}`,
            row,
            kind: 'external',
            t,
      busy: snapshot.busy,
          })),
        ))
      }

      if (groups.length === 0) {
        groups.push(h('div', { key: 'empty', className: 'dshmcp-empty' }, t('empty.none')))
      }

      const alerts = []
      if (snapshot.notice) {
        alerts.push(h('div', { key: 'notice', className: 'dshmcp-notice' },
          h('span', null, snapshot.notice.message),
          h('button', {
            type: 'button',
            className: 'dshmcp-noticeClose',
            'aria-label': t('close'),
            onClick: () => store.dismiss(),
          }, '×'),
        ))
      }
      if (snapshot.error) alerts.push(h('div', { key: 'error', className: 'dshmcp-error' }, snapshot.error))
      if (support.ok === false) alerts.push(h('div', { key: 'support', className: 'dshmcp-warning' }, `${t('error.support')} ${support.reason ?? ''}`))
      if (runtime.ok === false) alerts.push(h('div', { key: 'runtime', className: 'dshmcp-warning' }, `${t('error.runtime')} ${runtime.reason ?? ''}`))
      if (view.userFleet !== undefined && view.userFleet.ok === false) {
        alerts.push(h('div', { key: 'fleet', className: 'dshmcp-warning' }, `${t('error.userFleet')} ${view.userFleet.error ?? ''}`))
      }
      if (file?.error) {
        alerts.push(h('div', { key: 'file', className: 'dshmcp-error' },
          h('div', null, `${t('error.file')} ${file.error}`),
          h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonDanger', onClick: reset }, t('reset')),
        ))
      }
      if (scope !== 'user' && scope.missing) {
        alerts.push(h('div', { key: 'missing', className: 'dshmcp-warning' }, `${t('scope.missing')} ${t('scope.missingHint')}`))
      }
      const alertBlock = alerts.length > 0 ? h('div', { className: 'dshmcp-alerts' }, ...alerts) : null

      const scopeFile = scope === 'user' ? view.user?.path : scope.filePath
      return h('div', { className: 'dshmcp' },
        h('style', { key: 'dshmcp-style' }, CSS),
        h('div', { className: 'dshmcp-head' },
          h('div', { className: 'dshmcp-title' }, t('title')),
          h('div', { className: 'dshmcp-sub' }, t('subtitle')),
        ),
        h('div', { className: 'dshmcp-meta' },
          h('span', null, `${t('revision')}: ${view.protocolRevision ?? ''}`),
          h('span', null, `${t('permission')}: ${view.permissionMode === 'allow-all' ? t('permission.allow-all') : t('permission.ask')}`),
          h('span', null, `${t('scope.sessions')}: ${String(scope === 'user' ? (view.user?.activeAgents ?? 0) : (scope.activeAgents ?? 0))}`),
        ),
        h('div', { className: 'dshmcp-scopeBar' },
          h('span', { className: 'dshmcp-scopeLabel' }, t('scope.label')),
          h('div', { className: 'dshmcp-selectWrap' },
            h('select', {
              className: 'dshmcp-input dshmcp-select',
              value: scope === 'user' ? 'user' : scope.path,
              onChange: event => store.setScope(event.target.value),
            },
              h('option', { value: 'user' }, t('scope.user')),
              ...projects.map(item => h('option', { key: item.path, value: item.path }, item.title)),
            ),
          ),
          h('button', { type: 'button', className: 'dshmcp-button', onClick: () => void store.refresh({ reload: true }) }, t('scope.reload')),
          h('span', { className: 'dshmcp-file' }, `${t('scope.file')}: ${scopeFile ?? ''}`),
        ),
        alertBlock,
        h('div', { className: 'dshmcp-toolbar' },
          h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonPrimary', onClick: scope === 'user' ? openUserAdd : openProjectAdd }, t('add')),
          h('button', { type: 'button', className: 'dshmcp-button', onClick: () => store.setImportOpen(true) }, t('import')),
          h('button', { type: 'button', className: 'dshmcp-button', onClick: () => { void exportRun() } }, t('export')),
          h('button', { type: 'button', className: 'dshmcp-button', onClick: () => store.setTab('json') }, t('viewJson')),
        ),
        h('div', { className: 'dshmcp-tabs', role: 'tablist' },
          h('button', {
            type: 'button',
            role: 'tab',
            className: 'dshmcp-tab',
            'aria-selected': snapshot.tab === 'servers',
            onClick: () => store.setTab('servers'),
          }, t('tab.servers')),
          h('button', {
            type: 'button',
            role: 'tab',
            className: 'dshmcp-tab',
            'aria-selected': snapshot.tab === 'json',
            onClick: () => store.setTab('json'),
          }, t('tab.json')),
        ),
        snapshot.busy ? h('div', { className: 'dshmcp-busyBar', role: 'progressbar', 'aria-label': t('state.loading') }) : null,
        form !== null ? h(ServerForm, {
          key: `${form.scope}:${form.project ?? ''}:${form.action}:${form.name ?? ''}`,
          form,
          setForm,
          store,
          t,
        }) : null,
        snapshot.importOpen
          ? h('div', { className: 'dshmcp-form' },
            h('div', { className: 'dshmcp-label' }, t('import.title')),
            h('div', { className: 'dshmcp-hint' }, t('import.hint')),
            h('textarea', { className: 'dshmcp-input dshmcp-textarea dshmcp-importText', value: importText, onChange: event => setImportText(event.target.value) }),
            importError ? h('div', { className: 'dshmcp-error' }, importError) : null,
            h('div', { className: 'dshmcp-footer' },
              h('button', { type: 'button', className: 'dshmcp-button dshmcp-buttonPrimary', disabled: snapshot.busy, onClick: () => { void importRun() } }, t('import.run')),
              h('button', { type: 'button', className: 'dshmcp-button', onClick: () => store.setImportOpen(false) }, t('cancel')),
            ),
          )
          : null,
        snapshot.exportOpen || exportText !== ''
          ? h('div', { className: 'dshmcp-form' },
            h('div', { className: 'dshmcp-label' }, t('export')),
            h('textarea', { className: 'dshmcp-input dshmcp-textarea dshmcp-readonly', value: exportText, readOnly: true }),
            h('div', { className: 'dshmcp-footer' },
              h('button', {
                type: 'button',
                className: 'dshmcp-button',
                onClick: () => {
                  if (typeof navigator !== 'undefined' && navigator.clipboard) void navigator.clipboard.writeText(exportText)
                },
              }, t('export')),
              h('button', { type: 'button', className: 'dshmcp-button', onClick: () => { setExportText(''); store.setExportOpen(false) } }, t('close')),
            ),
          )
          : null,
        snapshot.tab === 'json'
          ? h(JsonTab, { snapshot, store, t })
          : groups,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'mcp-registry: dictionaries')
        const t = ctx.locale.bind(NS)
        const store = createStore(t)

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'mcp-servers',
          order: 470,
          label: () => t('nav.label'),
          locale: NS,
          inject: () => ({ store }),
        }, McpServersPage)), 'mcp-registry: settings page')
      },
    }
  },
})
