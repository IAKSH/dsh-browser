// Dev harness: run the plugin's routes on a plain HTTP server, without DSH.
//   node dev/harness.mjs [port]
import http from 'node:http'
import { apply } from '../index.js'

const port = Number(process.argv[2] || 9333)
const routes = new Map()
const sessionId = 'dev-session'
const agent = {
  id: sessionId,
  ctx: { tools: { restrict() { return () => {} } } },
}

const ctx = {
  webServer: {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
  tools: {
    register() { return () => {} },
    guard() { return () => {} },
  },
  agents: { list: () => [agent], get: (id) => (id === sessionId ? agent : undefined) },
  on() { return () => {} },
  effect(fn) { return fn() },
}

apply(ctx)

const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  const route = routes.get(path)
  if (route === undefined) {
    res.statusCode = 404
    res.end('no route')
    return
  }
  try {
    route.handler(req, res, { principal: { kind: 'owner' } })
  } catch (error) {
    res.statusCode = 500
    res.end(String(error))
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`harness on http://127.0.0.1:${port}/browser-live?session=${sessionId}`)
})
