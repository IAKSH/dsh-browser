import { createServer, get as httpGet } from 'node:http'
import { runInNewContext } from 'node:vm'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(50)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const sessionId = `sidebar-toggle-${process.pid}`
const clientId = 'sidebar-toggle-client'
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

let stream
try {
  // The page's EventSource is mocked below; this raw stream registers the same
  // client id so the page's real POST reaches the session-scoped handler.
  let streamReady
  const streamReadyPromise = new Promise((resolve) => { streamReady = resolve })
  stream = httpGet(`${pluginBase}/browser-live/stream?session=${encodeURIComponent(sessionId)}&client=${encodeURIComponent(clientId)}`, (res) => {
    res.setEncoding('utf8')
    res.on('data', () => {})
    streamReady()
  })
  stream.on('error', () => {})
  await streamReadyPromise

  const pageResponse = await fetch(`${pluginBase}/browser-live?session=${encodeURIComponent(sessionId)}`)
  if (!pageResponse.ok) throw new Error(`page failed: ${pageResponse.status}`)
  const html = await pageResponse.text()
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html)
  if (scriptMatch === null) throw new Error('page script not found')

  function fakeElement(id, initialText = '') {
    const listeners = new Map()
    const classes = new Set()
    return {
      id,
      textContent: initialText,
      title: '',
      hidden: false,
      disabled: false,
      className: '',
      style: {},
      src: '',
      naturalWidth: 800,
      naturalHeight: 600,
      clientWidth: 800,
      clientHeight: 600,
      classList: {
        add(...names) { for (const name of names) classes.add(name) },
        remove(...names) { for (const name of names) classes.delete(name) },
        toggle(name, force) {
          const next = force === undefined ? !classes.has(name) : force === true
          if (next) classes.add(name)
          else classes.delete(name)
          return next
        },
        contains(name) { return classes.has(name) },
      },
      addEventListener(type, handler) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(handler)
      },
      removeEventListener(type, handler) {
        const list = listeners.get(type)
        if (list === undefined) return
        const index = list.indexOf(handler)
        if (index >= 0) list.splice(index, 1)
      },
      dispatch(type, event = {}) {
        for (const handler of [...(listeners.get(type) ?? [])]) handler(event)
      },
      setAttribute(name, value) { this[name] = value },
      getAttribute(name) { return this[name] },
      removeAttribute(name) { delete this[name] },
      focus() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      scrollIntoView() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 } },
    }
  }

  const elements = {
    dot: fakeElement('dot'),
    title: fakeElement('title'),
    url: fakeElement('url'),
    meta: fakeElement('meta'),
    screen: fakeElement('screen'),
    hint: fakeElement('hint'),
    main: fakeElement('main'),
    control: fakeElement('control', '控制'),
    toast: fakeElement('toast'),
    agentTool: fakeElement('agentTool', '允许 Agent'),
    power: fakeElement('power', '关闭浏览器'),
    settings: fakeElement('settings', '默认页'),
    settingsModal: fakeElement('settingsModal'),
    settingsForm: fakeElement('settingsForm'),
    defaultUrl: fakeElement('defaultUrl'),
    settingsCancel: fakeElement('settingsCancel', '取消'),
    settingsSave: fakeElement('settingsSave', '保存'),
  }
  elements.power.hidden = true
  elements.settingsModal.hidden = true
  const body = fakeElement('body')
  const document = {
    body,
    visibilityState: 'visible',
    getElementById: (id) => elements[id],
    querySelector: (selector) => (selector === 'main' ? elements.main : undefined),
    addEventListener() {},
  }
  const pageFetch = (url, options) => fetch(new URL(String(url), pluginBase), options)
  const context = {
    document,
    window: {
      addEventListener() {},
      crypto: { randomUUID: () => clientId },
    },
    crypto: { randomUUID: () => clientId },
    location: { search: `?session=${encodeURIComponent(sessionId)}` },
    URLSearchParams,
    fetch: pageFetch,
    EventSource: class EventSource { constructor(url) { this.url = url } },
    navigator: {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    console,
    isFinite,
  }
  runInNewContext(scriptMatch[1], context, { filename: 'browser-live-page.js' })

  elements.agentTool.dispatch('click', { preventDefault() {} })
  await waitUntil(() => elements.agentTool.textContent === 'Agent 可用', 5000, 'button to show enabled')
  if (elements.toast.textContent !== '当前会话的 Agent 可以使用浏览器') {
    throw new Error(`unexpected enable toast: ${elements.toast.textContent}`)
  }
  if (!elements.agentTool.title.includes('关闭后')) throw new Error('enable button title was not updated')

  elements.agentTool.dispatch('click', { preventDefault() {} })
  await waitUntil(() => elements.agentTool.textContent === '允许 Agent', 5000, 'button to show disabled')
  if (elements.toast.textContent !== '当前会话的 Agent 已不能使用浏览器') {
    throw new Error(`unexpected disable toast: ${elements.toast.textContent}`)
  }
  console.log('SIDEBAR TOGGLE PASSED')
} finally {
  try { stream?.destroy() } catch {}
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(800)
}
