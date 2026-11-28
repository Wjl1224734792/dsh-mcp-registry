/**
 * Plugin-owned HTTP routes for the browser half.
 *
 * The browser reads and writes the user/project files through these routes, so
 * the Host stays the single owner of path resolution, validation, merge
 * precedence, and the revision-checked manager migration.
 */

/** The route prefix the browser half calls. */
export const ROUTE_PREFIX = '/plugins/dsh-mcp-registry'

/** The largest request body a route accepts, in bytes. */
const MAX_BODY_BYTES = 1024 * 1024

function isLoopback(address) {
  if (typeof address !== 'string' || address.length === 0) return false
  const normalised = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalised === '::1' || normalised === '127.0.0.1' || normalised.startsWith('127.')
}

function send(response, status, body) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  response.end(payload)
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('the request body is too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  return JSON.parse(text)
}

function readQuery(request) {
  const url = new URL(typeof request.url === 'string' ? request.url : '/', 'http://localhost')
  return url.searchParams
}

/** Register the plugin's routes. */
export function registerRoutes(ctx, registry) {
  ctx.inject(['webServer'], (webCtx) => {
    const guard = (request, response, method) => {
      if (request.method !== method) {
        send(response, 405, { error: `${method} only` })
        return false
      }
      if (!isLoopback(request.socket?.remoteAddress)) {
        send(response, 403, { error: 'loopback only' })
        return false
      }
      return true
    }

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/servers`,
      handler: async (request, response) => {
        if (!guard(request, response, 'GET')) return
        try {
          if (readQuery(request).get('reload') === '1') await registry.reloadFiles()
          else await registry.ensureUserFleet()
          send(response, 200, { ok: true, ...registry.view() })
        } catch (error) {
          send(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'mcp-registry: GET servers')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/configure`,
      handler: async (request, response) => {
        if (!guard(request, response, 'POST')) return
        let body
        try {
          body = await readJson(request)
        } catch (error) {
          send(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const result = await registry.configure(body)
        send(response, result.ok ? 200 : 400, result)
      },
    }), 'mcp-registry: POST configure')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/probe`,
      handler: async (request, response) => {
        if (!guard(request, response, 'POST')) return
        let body
        try {
          body = await readJson(request)
        } catch (error) {
          send(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const result = await registry.probe(typeof body?.name === 'string' ? body.name : '', body)
        send(response, 200, result)
      },
    }), 'mcp-registry: POST probe')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/restart`,
      handler: async (request, response) => {
        if (!guard(request, response, 'POST')) return
        let body
        try {
          body = await readJson(request)
        } catch (error) {
          send(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const result = await registry.restart(typeof body?.name === 'string' ? body.name : '', body)
        send(response, result.ok ? 200 : 400, result)
      },
    }), 'mcp-registry: POST restart')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/import`,
      handler: async (request, response) => {
        if (!guard(request, response, 'POST')) return
        let body
        try {
          body = await readJson(request)
        } catch (error) {
          send(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const result = body?.mode === 'replace'
          ? await registry.replaceDocument(body)
          : await registry.importDocument(typeof body?.document === 'string' ? body.document : body?.document, body)
        send(response, result.ok ? 200 : 400, result)
      },
    }), 'mcp-registry: POST import')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/reset`,
      handler: async (request, response) => {
        if (!guard(request, response, 'POST')) return
        let body
        try {
          body = await readJson(request)
        } catch (error) {
          send(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        const result = await registry.resetFile({
          scope: body?.scope === 'project' ? 'project' : 'user',
          project: body?.project,
        })
        send(response, result.ok ? 200 : 400, result)
      },
    }), 'mcp-registry: POST reset')

    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/export`,
      handler: async (request, response) => {
        if (!guard(request, response, 'GET')) return
        try {
          const query = readQuery(request)
          const scope = query.get('scope') === 'project' ? 'project' : 'user'
          const project = query.get('project') ?? ''
          const effective = query.get('effective') === '1'
          send(response, 200, registry.exportDocument({ scope, project, effective }))
        } catch (error) {
          send(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'mcp-registry: GET export')

  })
}
