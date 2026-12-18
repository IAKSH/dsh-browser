import { createServer, get as httpGet } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')

const disposers = []
const routes = new Map()
const guards = []
const sessions = new Map()
let tool
function addAgent(id) {
  const restrictions = new Set()
  const agent = {
    id,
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
  sessions.set(id, agent)
  return agent
}
const sessionA = `isolation-a-${process.pid}`
const sessionB = `isolation-b-${process.pid}`
const agentA = addAgent(sessionA)
const agentB = addAgent(sessionB)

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
    guard(check) {
      guards.push(check)
      return () => { const index = guards.indexOf(check); if (index >= 0) guards.splice(index, 1) }
    },
  },
  agents: {
    list: () => [...sessions.values()],
    get: (id) => sessions.get(id),
  },
  on() { return () => {} },
}
apply(ctx)
if (tool === undefined) throw new Error('browser tool was not registered')
if (agentA.__restrictions.size === 0 || agentB.__restrictions.size === 0) {
  throw new Error('browser tool was not restricted by default')
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}

function processCommandLine(pid) {
  try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8') } catch { return '' }
}

const pageHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>Session Isolation</title></head>
<body><h1 id="heading">private browser</h1>
<script>
window.describeSession = () => JSON.stringify({
  cookie: document.cookie,
  storage: localStorage.getItem('who'),
  innerWidth,
  innerHeight,
});
</script></body></html>`
const pageServer = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(pageHtml)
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

function openViewer(sessionId, clientId) {
  const messages = []
  const req = httpGet(`${pluginBase}/browser-live/stream?session=${encodeURIComponent(sessionId)}&client=${encodeURIComponent(clientId)}`, (res) => {
    res.setEncoding('utf8')
    let buffer = ''
    res.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        for (const line of block.split('\n')) {
          if (!line.startsWith('data: ')) continue
          try { messages.push(JSON.parse(line.slice(6))) } catch {}
        }
      }
    })
  })
  req.on('error', () => {})
  return { req, messages }
}

async function postControl(sessionId, body) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(`${pluginBase}/browser-live/control?session=${encodeURIComponent(sessionId)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await response.json()
    if (json.error === 'unknown-client') { await sleep(80); continue }
    return { status: response.status, ...json }
  }
  throw new Error('viewer never became known to control endpoint')
}

const signal = new AbortController().signal
async function run(agent, args) {
  const result = await tool.execute(args, { signal, agent })
  return String(result)
}

const viewers = []
try {
  for (const agent of [agentA, agentB]) {
    const viewer = openViewer(agent.id, `viewer-${agent.id}`)
    viewers.push(viewer)
  }
  await waitUntil(
    () => viewers.every((viewer) => viewer.messages.some((message) => message.t === 'state')),
    10000,
    'session viewers',
  )
  for (const agent of [agentA, agentB]) {
    const enabled = await postControl(agent.id, { clientId: `viewer-${agent.id}`, op: 'agent-tool', enabled: true })
    if (!enabled.ok || enabled.enabled !== true) throw new Error(`enable failed for ${agent.id}: ${JSON.stringify(enabled)}`)
  }

  await waitUntil(async () => {
    const [a, b] = await Promise.all([
      run(agentA, { action: 'status' }),
      run(agentB, { action: 'status' }),
    ])
    return a.includes('state: running') && b.includes('state: running')
  }, 30000, 'private browsers to start')
  const statusA = await run(agentA, { action: 'status' })
  const statusB = await run(agentB, { action: 'status' })
  const pidA = /^pid: (\d+)$/m.exec(statusA)?.[1]
  const pidB = /^pid: (\d+)$/m.exec(statusB)?.[1]
  const profileA = /^profile: (.+)$/m.exec(statusA)?.[1]
  const profileB = /^profile: (.+)$/m.exec(statusB)?.[1]
  if (pidA === undefined || pidB === undefined || pidA === pidB) throw new Error(`browsers are not distinct: ${pidA}/${pidB}`)
  if (!statusA.includes('cdp: pipe') || !statusB.includes('cdp: pipe')) throw new Error('browsers are not using CDP pipes')
  if (!statusA.includes('sandbox: bwrap') || !statusB.includes('sandbox: bwrap')) throw new Error('browsers are not sandboxed')
  if (!processCommandLine(pidA).includes('--remote-debugging-pipe') || !processCommandLine(pidB).includes('--remote-debugging-pipe')) {
    throw new Error('browser process did not start with --remote-debugging-pipe')
  }
  if (!processCommandLine(pidA).includes('--unshare-pid') || !processCommandLine(pidB).includes('--unshare-pid')) {
    throw new Error('browser process did not start under bwrap')
  }
  if (processCommandLine(pidA).includes('--remote-debugging-port') || processCommandLine(pidB).includes('--remote-debugging-port')) {
    throw new Error('browser process still exposes a TCP CDP port')
  }
  if (profileA === undefined || profileB === undefined || profileA === profileB) {
    throw new Error(`profiles are not distinct: ${profileA}/${profileB}`)
  }
  console.log('per-session processes, CDP pipes and profiles are distinct')

  await run(agentA, { action: 'goto', url: pageBase })
  await run(agentB, { action: 'goto', url: pageBase })
  await run(agentA, { action: 'eval', expression: "document.cookie = 'who=A; path=/'; localStorage.setItem('who', 'A')" })
  await run(agentB, { action: 'eval', expression: "document.cookie = 'who=B; path=/'; localStorage.setItem('who', 'B')" })
  const describedA = JSON.parse(await run(agentA, { action: 'eval', expression: 'window.describeSession()' }))
  const describedB = JSON.parse(await run(agentB, { action: 'eval', expression: 'window.describeSession()' }))
  if (describedA.cookie !== 'who=A' || describedA.storage !== 'A') throw new Error(`session A leaked state: ${JSON.stringify(describedA)}`)
  if (describedB.cookie !== 'who=B' || describedB.storage !== 'B') throw new Error(`session B leaked state: ${JSON.stringify(describedB)}`)
  console.log('cookies and localStorage are isolated between sessions')

  const viewport = await postControl(sessionA, { clientId: `viewer-${sessionA}`, op: 'viewport', width: 500, height: 600 })
  if (!viewport.ok) throw new Error(`viewport failed: ${JSON.stringify(viewport)}`)
  await waitUntil(async () => {
    const value = JSON.parse(await run(agentA, { action: 'eval', expression: 'window.describeSession()' }))
    return value.innerWidth === 500 && value.innerHeight === 600
  }, 8000, 'session A viewport')
  const unaffectedB = JSON.parse(await run(agentB, { action: 'eval', expression: 'window.describeSession()' }))
  if (unaffectedB.innerWidth === 500 || unaffectedB.innerHeight === 600) {
    throw new Error(`session B inherited session A's viewport: ${JSON.stringify(unaffectedB)}`)
  }
  console.log('viewports are isolated between sessions')

  const closedA = await run(agentA, { action: 'close' })
  if (!closedA.includes('closed: yes')) throw new Error(`close A failed: ${closedA}`)
  await waitUntil(() => !existsSync(`/proc/${pidA}`), 6000, 'session A browser exit')
  const closedStatusA = await run(agentA, { action: 'status' })
  const runningStatusB = await run(agentB, { action: 'status' })
  if (!closedStatusA.includes('state: stopped')) throw new Error(`session A did not stop: ${closedStatusA}`)
  if (!runningStatusB.includes('state: running')) throw new Error(`session B stopped with session A: ${runningStatusB}`)
  if (!existsSync(`/proc/${pidB}`)) throw new Error('session B browser stopped when session A closed')
  console.log('close/restart lifecycle is isolated per session')

  console.log('SESSION ISOLATION PASSED')
} finally {
  for (const viewer of viewers) { try { viewer.req.destroy() } catch {} }
  try { pageServer.close() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(800)
}
