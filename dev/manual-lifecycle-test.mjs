import { createServer, get as httpGet } from 'node:http'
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

const sessionId = `manual-lifecycle-${process.pid}`
const clientId = 'manual-lifecycle-client'
const restrictions = new Set()
const agent = {
  id: sessionId,
  ctx: {
    tools: {
      restrict() {
        const restriction = {}
        restrictions.add(restriction)
        return () => { restrictions.delete(restriction) }
      },
    },
  },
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
  agents: { list: () => [agent], get: (id) => (id === sessionId ? agent : undefined) },
  on() { return () => {} },
}
apply(ctx)
if (tool === undefined) throw new Error('browser tool was not registered')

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

const signal = new AbortController().signal
async function postControl(body) {
  const response = await fetch(`${pluginBase}/browser-live/control?session=${encodeURIComponent(sessionId)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId, ...body }),
  })
  return { status: response.status, ...await response.json() }
}

async function agentToolDenied() {
  try {
    await tool.execute({ action: 'status' }, { signal, agent })
    return false
  } catch {
    return true
  }
}

const messages = []
let stream
try {
  let streamReady
  const ready = new Promise((resolve) => { streamReady = resolve })
  stream = httpGet(`${pluginBase}/browser-live/stream?session=${encodeURIComponent(sessionId)}&client=${encodeURIComponent(clientId)}`, (res) => {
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
    streamReady()
  })
  stream.on('error', () => {})
  await ready

  const online = () => messages.filter((message) => message.t === 'state').at(-1)?.online === true
  await waitUntil(online, 30000, 'initial browser start')
  if (!(await agentToolDenied())) throw new Error('agent tool ran before being enabled')
  console.log('viewer started the browser while agent permission stayed off')

  const close = await postControl({ op: 'close-browser' })
  if (!close.ok || close.closed !== true) throw new Error(`manual close failed: ${JSON.stringify(close)}`)
  await waitUntil(() => messages.filter((message) => message.t === 'state').at(-1)?.online === false, 10000, 'SSE offline after manual close')
  if (messages.filter((message) => message.t === 'state').at(-1)?.closed !== 'user') {
    throw new Error('manual close did not publish the closed-by-user state')
  }
  await sleep(1200)
  if (online()) throw new Error('browser was auto-restarted after manual close')
  if (!(await agentToolDenied())) throw new Error('agent tool became available after manual close')
  const viewportClosed = await postControl({ op: 'viewport', width: 600, height: 700 })
  if (viewportClosed.status !== 503) throw new Error(`viewport restarted a manually closed browser: ${JSON.stringify(viewportClosed)}`)
  console.log('manual close stopped the browser and blocked live-view relaunch without agent permission')

  const start = await postControl({ op: 'start-browser' })
  if (!start.ok) throw new Error(`manual start failed: ${JSON.stringify(start)}`)
  await waitUntil(online, 30000, 'SSE online after manual start')
  if (messages.filter((message) => message.t === 'state').at(-1)?.closed != null) {
    throw new Error('manual start did not clear the closed state')
  }
  if (!(await agentToolDenied())) throw new Error('manual start enabled the agent tool')
  console.log('manual start worked while agent permission stayed off')

  console.log('MANUAL LIFECYCLE PASSED')
} finally {
  try { stream?.destroy() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(800)
}
