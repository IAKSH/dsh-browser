import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')
const sessionId = `consolidation-${process.pid}`
const stateRoot = path.join(
  process.env.DSH_BROWSER_LIVE_STATE,
  'sessions',
  createHash('sha256').update(sessionId).digest('hex').slice(0, 24),
)
mkdirSync(stateRoot, { recursive: true })
writeFileSync(path.join(stateRoot, 'agent-tool.json'), '{"enabled":true}\n')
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
console.log('tool registered:', tool.name, '| routes:', [...routes.keys()].join(', '))

const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>Consolidation Test</title></head>
<body>
<h1 id="heading">Hello from the test page</h1>
<input id="name" placeholder="name">
<button id="go">Run</button>
<textarea id="notes"></textarea>
<div id="out"></div>
<a id="link" href="/next">Next page</a>
<script>
document.getElementById('go').addEventListener('click', () => {
  document.getElementById('out').textContent = 'clicked:' + document.getElementById('name').value;
});
</script>
</body></html>`

const server = createServer((req, res) => {
  if (req.url === '/next') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><title>Next</title><h1>Next page</h1>')
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(page)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
const base = `http://127.0.0.1:${address.port}`
const signal = new AbortController().signal

async function run(args) {
  const result = await tool.execute(args, { signal, agent })
  console.log(`\n> ${JSON.stringify(args)}\n${result}`)
  return result
}

try {
  const goto = await run({ action: 'goto', url: `${base}/` })
  if (!goto.includes('Consolidation Test')) throw new Error('goto title mismatch')
  const title = await run({ action: 'title' })
  if (title !== 'Consolidation Test') throw new Error('title mismatch')
  const text = await run({ action: 'text', max: 500 })
  if (!text.includes('Hello from the test page')) throw new Error('text mismatch')
  const html = await run({ action: 'html', max: 500 })
  if (!html.includes('Consolidation Test')) throw new Error('html mismatch')
  await run({ action: 'fill', selector: '#name', value: 'DeepSeek' })
  await run({ action: 'click', selector: '#go' })
  await run({ action: 'wait', selector: '#out', timeoutMs: 3000 })
  const out = await run({ action: 'eval', expression: "document.getElementById('out').textContent" })
  if (out !== 'clicked:DeepSeek') throw new Error(`click/fill mismatch: ${out}`)
  await run({ action: 'eval', expression: "document.getElementById('notes').focus()" })
  await run({ action: 'press', key: 'a' })
  await run({ action: 'press', key: 'b' })
  const notes = await run({ action: 'eval', expression: "document.getElementById('notes').value" })
  if (notes !== 'ab') throw new Error(`press mismatch: ${notes}`)
  const evalValue = await run({ action: 'eval', expression: '({ ok: true, n: 42 })' })
  if (!evalValue.includes('42')) throw new Error(`eval object mismatch: ${evalValue}`)
  const shot = await run({ action: 'shot' })
  const shotPath = shot.split('\n')[0]
  if (!existsSync(shotPath) || statSync(shotPath).size === 0) throw new Error(`screenshot missing: ${shotPath}`)
  await run({ action: 'newtab', url: `${base}/next` })
  const tabs = await run({ action: 'tabs' })
  if (!tabs.includes('/next') || !tabs.includes(base)) throw new Error(`tabs mismatch: ${tabs}`)
  console.log('\nALL CONSOLIDATION CHECKS PASSED')
} finally {
  try { server.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await new Promise((resolve) => setTimeout(resolve, 800))
}
