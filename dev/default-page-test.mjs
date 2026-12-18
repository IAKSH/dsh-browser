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

const sessionId = `default-page-${process.pid}`
const clientId = 'default-page-client'
const agent = {
  id: sessionId,
  ctx: { tools: { restrict() { return () => {} } } },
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

const pageServer = createServer((req, res) => {
  const isHome = req.url === '/home'
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><title>${isHome ? 'Default Home' : 'Other Page'}</title><h1>${isHome ? 'Default Home' : 'Other Page'}</h1>`)
})
await new Promise((resolve) => pageServer.listen(0, '127.0.0.1', resolve))
const pageBase = `http://127.0.0.1:${pageServer.address().port}`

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

async function postControl(body) {
  const response = await fetch(`${pluginBase}/browser-live/control?session=${encodeURIComponent(sessionId)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId, ...body }),
  })
  return { status: response.status, ...await response.json() }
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

  const lastState = () => messages.filter((message) => message.t === 'state').at(-1)
  await waitUntil(() => lastState()?.online === true, 30000, 'initial browser start')
  const initial = lastState()
  if (initial.url !== 'about:blank') throw new Error(`unexpected initial page: ${initial.url}`)
  console.log('unconfigured browser starts at about:blank')

  const invalid = await postControl({ op: 'set-default-page', url: 'ftp://example.com/' })
  if (invalid.status !== 400 || invalid.ok) throw new Error(`invalid default page was accepted: ${JSON.stringify(invalid)}`)

  const setPage = await postControl({ op: 'set-default-page', url: `${pageBase}/home` })
  if (!setPage.ok || setPage.defaultPage !== `${pageBase}/home`) {
    throw new Error(`setting default page failed: ${JSON.stringify(setPage)}`)
  }
  await waitUntil(() => lastState()?.defaultPage === `${pageBase}/home`, 2000, 'defaultPage state broadcast')
  if (lastState().url !== 'about:blank') throw new Error('saving default page navigated the current tab')
  console.log('default page setting is validated, persisted, and broadcast')

  const close = await postControl({ op: 'close-browser' })
  if (!close.ok || close.closed !== true) throw new Error(`close failed: ${JSON.stringify(close)}`)
  await waitUntil(() => lastState()?.online === false, 10000, 'offline after close')
  const start = await postControl({ op: 'start-browser' })
  if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`)
  await waitUntil(() => {
    const state = lastState()
    return state?.online === true && state?.url === `${pageBase}/home`
  }, 30000, 'default page after restart')
  console.log('browser startup uses the configured default page')

  console.log('DEFAULT PAGE PASSED')
} finally {
  try { stream?.destroy() } catch {}
  try { pageServer.close() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(800)
}
