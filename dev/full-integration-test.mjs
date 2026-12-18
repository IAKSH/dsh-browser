import { createServer, get as httpGet } from 'node:http'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')

const disposers = []
const routes = new Map()
let tool
const guards = []
const agentListeners = new Map()
const sessions = new Map()
const testSession = `test-session-${process.pid}`
const otherSession = `other-session-${process.pid}`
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
const agent = addAgent(testSession)
const otherAgent = addAgent(otherSession)
const outsideMarker = path.join(process.env.DSH_BROWSER_LIVE_STATE, 'outside-marker.html')
writeFileSync(outsideMarker, '<!doctype html><title>OUTSIDE SECRET</title><h1>outside</h1>')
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
  on(event, listener) {
    if (!agentListeners.has(event)) agentListeners.set(event, new Set())
    agentListeners.get(event).add(listener)
    return () => { agentListeners.get(event)?.delete(listener) }
  },
}
apply(ctx)
if (tool === undefined) throw new Error('browser tool was not registered')
if (agent.__restrictions.size === 0 || otherAgent.__restrictions.size === 0) {
  throw new Error('browser tool was not restricted for the default-off sessions')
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

function jpegDimensions(base64) {
  const buf = Buffer.from(base64, 'base64')
  let i = 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue }
    const marker = buf[i + 1]
    if (marker === 0xD8 || marker === 0xD9) { i += 2; continue }
    const length = buf.readUInt16BE(i + 2)
    if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    }
    i += 2 + length
  }
  return undefined
}

function processCommandLine(pid) {
  try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8') } catch { return '' }
}

const pageHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>Integration Test</title>
<style>
  body { font: 16px sans-serif; margin: 12px; }
  #mode { font-weight: bold; color: rgb(0, 100, 0); }
  #mode.compact { color: rgb(200, 0, 0); }
  #scroller { height: 70px; overflow: auto; border: 1px solid #999; }
  #scroller .tall { height: 500px; }
</style></head>
<body>
<h1 id="heading">Hello from the integration page</h1>
<div id="mode">wide</div>
<input id="name" placeholder="name">
<button id="go">Run</button>
<textarea id="notes"></textarea>
<div id="out"></div>
<div id="scroller"><div class="tall">scrolling content</div></div>
<script>
  window.__clicks = 0;
  const mode = document.getElementById('mode');
  function syncMode() {
    const compact = innerWidth <= 650;
    mode.textContent = compact ? 'compact' : 'wide';
    mode.className = compact ? 'compact' : '';
  }
  addEventListener('resize', syncMode);
  syncMode();
  document.getElementById('go').addEventListener('click', () => {
    window.__clicks++;
    document.getElementById('out').textContent = 'clicked:' + document.getElementById('name').value;
  });
</script>
</body></html>`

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

const signal = new AbortController().signal
async function run(args) {
  const result = await tool.execute(args, { signal, agent })
  console.log(`> ${JSON.stringify(args)} => ${String(result).split('\n')[0].slice(0, 140)}`)
  return String(result)
}

async function postControl(body) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch(`${pluginBase}/browser-live/control?session=${encodeURIComponent(testSession)}`, {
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

function openViewer(clientId) {
  const messages = []
  let buffer = ''
  let finished = false
  const req = httpGet(`${pluginBase}/browser-live/stream?session=${encodeURIComponent(testSession)}&client=${encodeURIComponent(clientId)}`, (res) => {
    res.setEncoding('utf8')
    res.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        for (const line of block.split('\n')) {
          if (!line.startsWith('data: ')) continue
          try {
            const msg = JSON.parse(line.slice(6))
            if (msg.t === 'frame') {
              const dims = jpegDimensions(msg.d)
              const seen = messages.filter((m) => m.t === 'frame')
              if (seen.length < 12) console.log('  [sse frame]', dims, 'bytes', msg.d.length)
              messages.push({ t: 'frame', ...dims })
            }
            else messages.push(msg)
          } catch {}
        }
      }
    })
    res.on('end', () => { finished = true })
    res.on('close', () => { finished = true })
    res.on('aborted', () => { finished = true })
  })
  req.on('error', () => { finished = true })
  return { req, messages, isFinished: () => finished }
}

let viewer
try {
  console.log('tool registered:', tool.name, '| routes:', [...routes.keys()].join(', '))

  const defaultGuard = guards.find((check) => check({ name: 'browser', agent, arguments: { action: 'status' } }) !== undefined)
  if (defaultGuard === undefined) throw new Error('browser guard did not deny the default-off session')
  let denied = false
  try {
    await tool.execute({ action: 'status' }, { signal, agent })
  } catch {
    denied = true
  }
  if (!denied) throw new Error('browser tool ran while the session was disabled')

  viewer = openViewer('integration-viewer')
  await waitUntil(() => viewer.messages.length > 0, 5000, 'viewer connection')
  const enabled = await postControl({ clientId: 'integration-viewer', op: 'agent-tool', enabled: true })
  if (!enabled.ok || enabled.enabled !== true) throw new Error(`agent-tool enable failed: ${JSON.stringify(enabled)}`)
  if (agent.__restrictions.size !== 0) throw new Error('enabled session still has a browser restriction')
  if (otherAgent.__restrictions.size === 0) throw new Error('other session lost its browser restriction')
  const ownGuardResult = guards.map((check) => check({ name: 'browser', agent, arguments: { action: 'status' } }))
  if (ownGuardResult.some((result) => typeof result === 'string')) throw new Error('enabled session is still guard-denied')

  const goto = await run({ action: 'goto', url: pageBase })
  if (!goto.includes('Integration Test')) throw new Error('goto title mismatch')
  if ((await run({ action: 'title' })) !== 'Integration Test') throw new Error('title mismatch')
  if (!(await run({ action: 'text', max: 400 })).includes('Hello from the integration page')) throw new Error('text mismatch')

  await run({ action: 'fill', selector: '#name', value: 'DeepSeek' })
  await run({ action: 'click', selector: '#go' })
  await run({ action: 'wait', selector: '#out', timeoutMs: 3000 })
  if ((await run({ action: 'eval', expression: 'document.getElementById("out").textContent' })) !== 'clicked:DeepSeek') {
    throw new Error('tool click/fill failed')
  }
  if ((await run({ action: 'eval', expression: 'window.__clicks' })) !== '1') throw new Error('tool click count mismatch')

  const shot = await run({ action: 'shot' })
  const shotPath = shot.split('\n')[0]
  if (!existsSync(shotPath) || statSync(shotPath).size === 0) throw new Error('screenshot failed')
  const tabs = await run({ action: 'tabs' })
  if (!tabs.includes(pageBase)) throw new Error('tabs failed')

  await run({ action: 'eval', expression: 'window.__clicks = 0; document.getElementById("out").textContent = ""' })

  await waitUntil(() => viewer.messages.some((m) => m.t === 'frame'), 15000, 'first live frame')
  const viewportResponse = await postControl({ clientId: 'integration-viewer', op: 'viewport', width: 600, height: 700 })
  if (!viewportResponse.ok) throw new Error(`viewport post failed: ${JSON.stringify(viewportResponse)}`)
  console.log('viewer viewport response:', viewportResponse)
  await sleep(1200)
  console.log('viewer messages:', viewer.messages.slice(-10))
  console.log('viewport metrics before wait:', await run({
    action: 'eval',
    expression: 'JSON.stringify({ iw: innerWidth, ih: innerHeight, ow: outerWidth, oh: outerHeight, sw: screen.width, sh: screen.height, compact: document.getElementById("mode").textContent })',
  }))
  const metrics = JSON.parse(await run({
    action: 'eval',
    expression: 'JSON.stringify({ iw: innerWidth, ih: innerHeight, ow: outerWidth, oh: outerHeight, sw: screen.width, sh: screen.height, compact: document.getElementById("mode").textContent })',
  }))
  console.log('viewport metrics:', metrics)
  if (metrics.iw !== 600 || metrics.ih !== 700 || metrics.sw !== 600 || metrics.compact !== 'compact' || metrics.ow !== 600) {
    throw new Error(`viewport metrics mismatch: ${JSON.stringify(metrics)}`)
  }

  const claim = await postControl({ clientId: 'integration-viewer', op: 'control', enabled: true })
  if (!claim.ok) throw new Error(`control claim failed: ${JSON.stringify(claim)}`)

  await run({ action: 'eval', expression: 'document.getElementById("go").scrollIntoView({block:"center"})' })
  const button = JSON.parse(await run({
    action: 'eval',
    expression: 'JSON.stringify((() => { const r = document.getElementById("go").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())',
  }))
  const mouseClick = await postControl({
    clientId: 'integration-viewer', op: 'input', events: [
      { t: 'mouse', type: 'move', x: button.x, y: button.y },
      { t: 'mouse', type: 'down', x: button.x, y: button.y, button: 'left', buttons: 1, clickCount: 1 },
      { t: 'mouse', type: 'up', x: button.x, y: button.y, button: 'left', buttons: 0, clickCount: 1 },
    ],
  })
  if (!mouseClick.ok) throw new Error(`live mouse failed: ${JSON.stringify(mouseClick)}`)
  await sleep(250)
  if ((await run({ action: 'eval', expression: 'window.__clicks' })) !== '1') throw new Error('live mouse click did not reach the page')
  console.log('live mouse click reached the page')

  await run({ action: 'eval', expression: 'document.getElementById("notes").focus()' })
  const keyboard = await postControl({
    clientId: 'integration-viewer', op: 'input', events: [
      { t: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, text: 'a', modifiers: 0 },
      { t: 'key', type: 'up', key: 'a', code: 'KeyA', keyCode: 65, modifiers: 0 },
      { t: 'key', type: 'down', key: 'b', code: 'KeyB', keyCode: 66, text: 'b', modifiers: 0 },
      { t: 'key', type: 'up', key: 'b', code: 'KeyB', keyCode: 66, modifiers: 0 },
      { t: 'text', text: '!' },
    ],
  })
  if (!keyboard.ok) throw new Error(`live keyboard failed: ${JSON.stringify(keyboard)}`)
  await sleep(200)
  const notes = await run({ action: 'eval', expression: 'document.getElementById("notes").value' })
  if (notes !== 'ab!') throw new Error(`live keyboard mismatch: ${notes}`)
  console.log('live keyboard and text insertion reached the page')

  await run({ action: 'eval', expression: 'document.getElementById("scroller").scrollIntoView({block:"center"})' })
  const scroller = JSON.parse(await run({
    action: 'eval',
    expression: 'JSON.stringify((() => { const r = document.getElementById("scroller").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())',
  }))
  const wheel = await postControl({
    clientId: 'integration-viewer', op: 'input', events: [{ t: 'wheel', x: scroller.x, y: scroller.y, dx: 0, dy: 160 }],
  })
  if (!wheel.ok) throw new Error(`live wheel failed: ${JSON.stringify(wheel)}`)
  await sleep(250)
  const scrollTop = Number(await run({ action: 'eval', expression: 'document.getElementById("scroller").scrollTop' }))
  if (!(scrollTop > 0)) throw new Error(`live wheel did not scroll: ${scrollTop}`)
  console.log('live wheel reached the page')

  // Agent close must survive an open live viewer (no automatic viewport/SSE relaunch).
  const closeWithViewer = await run({ action: 'close' })
  if (!closeWithViewer.includes('closed: yes')) throw new Error(`close with viewer failed: ${closeWithViewer}`)
  await sleep(2600)
  const stoppedWithViewer = await run({ action: 'status' })
  if (!stoppedWithViewer.includes('state: stopped') || !stoppedWithViewer.includes('agent-closed: yes')) {
    throw new Error(`browser did not stay closed with an open viewer: ${stoppedWithViewer}`)
  }
  const framesBeforeReopen = viewer.messages.filter((m) => m.t === 'frame').length
  await run({ action: 'goto', url: pageBase })
  if ((await run({ action: 'title' })) !== 'Integration Test') throw new Error('goto after close-with-viewer failed')
  await waitUntil(
    () => viewer.messages.filter((m) => m.t === 'frame').length > framesBeforeReopen,
    15000,
    'frames after reopen with viewer',
  )
  const reopenedWithViewer = JSON.parse(await run({
    action: 'eval',
    expression: 'JSON.stringify({ iw: innerWidth, ih: innerHeight, compact: document.getElementById("mode").textContent })',
  }))
  if (reopenedWithViewer.iw !== 600 || reopenedWithViewer.ih !== 700 || reopenedWithViewer.compact !== 'compact') {
    throw new Error(`viewport was not restored on reopen: ${JSON.stringify(reopenedWithViewer)}`)
  }
  console.log('close with open viewer stayed stopped; next browser action relaunched it')

  viewer.req.destroy()
  await waitUntil(() => viewer.isFinished(), 5000, 'viewer disconnect')
  viewer = undefined
  await waitUntil(async () => {
    const current = JSON.parse(await run({
      action: 'eval',
      expression: 'JSON.stringify({ iw: innerWidth, ih: innerHeight, ow: outerWidth, compact: document.getElementById("mode").textContent })',
    }))
    return current.iw >= 1000 && current.compact === 'wide'
  }, 10000, 'viewport reset after viewer close')
  console.log('viewport reset after viewer close')

  const statusBefore = await run({ action: 'status' })
  if (!statusBefore.includes('state: running') || !statusBefore.includes('owned-by-plugin: yes')) {
    throw new Error(`unexpected initial status: ${statusBefore}`)
  }
  if (!statusBefore.includes('cdp: pipe')) throw new Error(`browser is not using the CDP pipe: ${statusBefore}`)
  if (!statusBefore.includes('sandbox: bwrap')) throw new Error(`browser is not sandboxed: ${statusBefore}`)
  const pidBefore = /pid: (\d+)/.exec(statusBefore)?.[1]
  if (pidBefore === undefined) throw new Error('status did not report a browser PID')
  const cmdline = processCommandLine(pidBefore)
  if (!cmdline.includes('--unshare-pid') || !cmdline.includes('--remote-debugging-pipe') || cmdline.includes('--remote-debugging-port')) {
    throw new Error(`browser is not on a pipe-only CDP transport: ${cmdline}`)
  }
  await run({ action: 'goto', url: pageBase })

  const restarted = await run({ action: 'restart' })
  if (!restarted.includes('restarted: yes') || !restarted.includes('state: running')) {
    throw new Error(`unexpected restart result: ${restarted}`)
  }
  const pidAfter = /pid: (\d+)/.exec(restarted)?.[1]
  if (pidBefore !== undefined && pidAfter !== undefined && pidBefore === pidAfter) {
    throw new Error(`browser PID did not change: ${pidBefore}`)
  }
  if ((await run({ action: 'title' })) !== '') {
    throw new Error('restart should leave a fresh blank page')
  }
  await run({ action: 'goto', url: pageBase })
  if ((await run({ action: 'title' })) !== 'Integration Test') throw new Error('goto after restart failed')

  const closePid = /pid: (\d+)/.exec(await run({ action: 'status' }))?.[1]
  const closed = await run({ action: 'close' })
  if (!closed.includes('closed: yes')) throw new Error(`unexpected close result: ${closed}`)
  await sleep(2500)
  const stopped = await run({ action: 'status' })
  if (!stopped.includes('state: stopped') || !stopped.includes('owned-by-plugin: no')) {
    throw new Error(`browser should stay stopped after close: ${stopped}`)
  }
  if (closePid !== undefined && existsSync(`/proc/${closePid}`)) throw new Error(`closed browser PID ${closePid} is still alive`)
  await run({ action: 'goto', url: pageBase })
  if ((await run({ action: 'title' })) !== 'Integration Test') throw new Error('goto after close failed')
  const reopened = await run({ action: 'status' })
  if (!reopened.includes('state: running') || !reopened.includes('owned-by-plugin: yes')) {
    throw new Error(`unexpected reopened status: ${reopened}`)
  }
  let outsideLoaded = false
  try {
    const outside = await tool.execute({ action: 'goto', url: pathToFileURL(outsideMarker).href }, { signal, agent })
    outsideLoaded = String(outside).includes('OUTSIDE SECRET') || String(outside).includes('status: loaded')
  } catch (error) {
    console.log('outside file blocked:', String(error.message).split('\n')[0])
  }
  if (outsideLoaded) throw new Error('browser read a host file outside its bwrap root')
  console.log('host file outside the sandbox is not readable')

  if (process.env.DSH_BROWSER_LIVE_TEST_NETWORK === '1') {
    await run({ action: 'goto', url: 'https://example.com/' })
    const networkTitle = await run({ action: 'title' })
    if (!networkTitle.toLowerCase().includes('example')) throw new Error(`sandboxed network navigation failed: ${networkTitle}`)
    console.log('sandboxed network navigation passed')
  }
  console.log('status / restart / close / reopen lifecycle passed')

  console.log('FULL INTEGRATION PASSED')
} finally {
  try { viewer?.req.destroy() } catch {}
  try { pageServer.close() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(800)
}
