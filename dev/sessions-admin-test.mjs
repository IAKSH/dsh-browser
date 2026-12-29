import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const sessionA = `sessions-admin-a-${process.pid}`
const sessionB = `sessions-admin-b-${process.pid}`
const titles = new Map([[sessionA, 'Alpha session'], [sessionB, 'Beta session']])
const agents = new Map()
function addAgent(id) {
  const restrictions = new Set()
  const agent = {
    id,
    session: { title: titles.get(id) },
    __restrictions: restrictions,
    ctx: {
      tools: {
        restrict(filter) {
          const restriction = { filter }
          restrictions.add(restriction)
          return () => { restrictions.delete(restriction) }
        },
      },
    },
  }
  agents.set(id, agent)
  return agent
}
const agentA = addAgent(sessionA)
const agentB = addAgent(sessionB)

function preferenceFile(sessionId) {
  const root = path.join(
    process.env.DSH_BROWSER_LIVE_STATE,
    'sessions',
    createHash('sha256').update(sessionId).digest('hex').slice(0, 24),
  )
  return path.join(root, 'agent-tool.json')
}

function preference(sessionId) {
  return JSON.parse(readFileSync(preferenceFile(sessionId), 'utf8'))
}

const disposers = []
const routes = new Map()
let tool
const ctx = {
  effect(callback) {
    const dispose = callback()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  webServer: {
    register(route) {
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    },
  },
  tools: {
    register(definition) {
      tool = definition
      return () => { if (tool === definition) tool = undefined }
    },
    guard() { return () => {} },
  },
  agents: {
    list: () => [...agents.values()],
    get: (id) => agents.get(id),
  },
  get(name) {
    if (name !== 'sessionTitle') return undefined
    return { get: (session) => ({ title: session?.title ?? '' }) }
  },
  on() { return () => {} },
}

apply(ctx)
if (tool === undefined) throw new Error('browser tool was not registered')
if (agentA.__restrictions.size === 0 || agentB.__restrictions.size === 0) {
  throw new Error('browser tool should be denied by default')
}

const pageServer = createServer((req, res) => {
  res.statusCode = 200
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end('<!doctype html><title>Admin page</title><h1>Session admin</h1>')
})
await new Promise((resolve) => pageServer.listen(0, '127.0.0.1', resolve))
const pageBase = `http://127.0.0.1:${pageServer.address().port}/`

const pluginServer = createServer((req, res) => {
  const pathname = new URL(req.url || '/', 'http://localhost').pathname
  const route = routes.get(pathname)
  if (route === undefined) {
    res.statusCode = 404
    res.end('not found')
    return
  }
  Promise.resolve(route.handler(req, res)).catch((error) => {
    res.statusCode = 500
    res.end(String(error))
  })
})
await new Promise((resolve) => pluginServer.listen(0, '127.0.0.1', resolve))
const pluginBase = `http://127.0.0.1:${pluginServer.address().port}`

async function listResponse() {
  const response = await fetch(`${pluginBase}/browser-live/sessions`)
  const json = await response.json()
  if (!response.ok || json.ok !== true || !Array.isArray(json.sessions)) {
    throw new Error(`unexpected list response: ${response.status} ${JSON.stringify(json)}`)
  }
  return json
}

async function listSessions() {
  return (await listResponse()).sessions
}

async function post(body) {
  const response = await fetch(`${pluginBase}/browser-live/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, ...(await response.json()) }
}

const signal = new AbortController().signal
try {
  const initial = await listResponse()
  if (initial.sessions.length !== 0) throw new Error('empty session list expected')
  if (initial.settings?.sidebarEntry !== true) throw new Error('left sidebar entry should be enabled by default')

  let sidebarResult = await post({ op: 'set-sidebar-entry', enabled: false })
  if (!sidebarResult.ok || sidebarResult.enabled !== false) {
    throw new Error(`disable sidebar entry failed: ${JSON.stringify(sidebarResult)}`)
  }
  if ((await listResponse()).settings?.sidebarEntry !== false) throw new Error('sidebar preference was not returned')
  const storedSettings = JSON.parse(readFileSync(path.join(process.env.DSH_BROWSER_LIVE_STATE, 'settings.json'), 'utf8'))
  if (storedSettings.sidebarEntry !== false) throw new Error('sidebar preference was not persisted')
  sidebarResult = await post({ op: 'set-sidebar-entry', enabled: true })
  if (!sidebarResult.ok || sidebarResult.enabled !== true) {
    throw new Error(`enable sidebar entry failed: ${JSON.stringify(sidebarResult)}`)
  }

  for (const agent of [agentA, agentB]) {
    const result = await post({ op: 'set-agent-tool', sessionId: agent.id, enabled: true })
    if (!result.ok || result.enabled !== true) throw new Error(`enable failed: ${JSON.stringify(result)}`)
    if (agent.__restrictions.size !== 0) throw new Error('enabled agent still has a browser restriction')
    if (preference(agent.id).enabled !== true) throw new Error('enabled preference was not persisted')
  }

  const goto = await tool.execute({ action: 'goto', url: pageBase }, { agent: agentA, signal })
  if (!String(goto).includes('Admin page')) throw new Error(`goto failed: ${goto}`)

  await waitUntil(async () => (await listSessions()).length === 1, 10000, 'session A in list')
  const listed = (await listSessions())[0]
  if (listed.sessionId !== sessionA) throw new Error('listed the wrong session')
  if (listed.title !== 'Alpha session') throw new Error(`session title missing: ${JSON.stringify(listed)}`)
  if (listed.status !== 'running') throw new Error(`browser is not running: ${JSON.stringify(listed)}`)
  if (!listed.pageUrl.startsWith(pageBase)) {
    throw new Error(`page summary missing: ${JSON.stringify(listed)}`)
  }
  if (listed.agentTool !== true) throw new Error('listed session should allow the Agent')

  const status = String(await tool.execute({ action: 'status' }, { agent: agentA, signal }))
  const pid = /pid: (\d+)/.exec(status)?.[1]
  if (pid === undefined) throw new Error(`browser pid missing: ${status}`)

  let result = await post({ op: 'set-agent-tool', sessionId: sessionA, enabled: false })
  if (!result.ok || result.enabled !== false) throw new Error(`disable failed: ${JSON.stringify(result)}`)
  if (agentA.__restrictions.size === 0) throw new Error('disabled agent did not regain its browser restriction')
  if (agentB.__restrictions.size !== 0) throw new Error('disabling one session affected another')
  if ((await listSessions())[0].agentTool !== false) throw new Error('list did not refresh the Agent access state')
  await post({ op: 'set-agent-tool', sessionId: sessionA, enabled: true })

  result = await post({ op: 'disable-all-agent-tools' })
  if (!result.ok || result.disabled !== 2) throw new Error(`disable-all failed: ${JSON.stringify(result)}`)
  if (agentA.__restrictions.size === 0 || agentB.__restrictions.size === 0) {
    throw new Error('disable-all did not revoke both agent restrictions')
  }
  if (preference(sessionA).enabled !== false || preference(sessionB).enabled !== false) {
    throw new Error('disable-all did not persist both disabled preferences')
  }
  const stillRunning = (await listSessions())[0]
  if (stillRunning.agentTool !== false || stillRunning.status !== 'running') {
    throw new Error('disable-all should not close the browser or report stale access')
  }

  result = await post({ op: 'close-all' })
  if (!result.ok || result.closed !== 1 || result.failed !== 0) {
    throw new Error(`close-all failed: ${JSON.stringify(result)}`)
  }
  if ((await listSessions()).length !== 0) throw new Error('close-all left a session listed')
  await waitUntil(() => !existsSync(`/proc/${pid}`), 10000, 'closed browser process')

  console.log('browser session settings passed')
} finally {
  try { pageServer.close() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(500)
}
