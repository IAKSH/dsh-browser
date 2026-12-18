import { createServer } from 'node:http'
import { runInNewContext } from 'node:vm'
import { apply } from '../index.js'

if (!process.env.DSH_BROWSER_LIVE_STATE) throw new Error('DSH_BROWSER_LIVE_STATE must point at a temporary directory')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await sleep(20)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const sessionId = `sidebar-power-${process.pid}`
const clientId = 'sidebar-power-client'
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
apply(ctx)
if (tool === undefined) throw new Error('browser tool was not registered')
await new Promise((resolve) => pluginServer.listen(0, '127.0.0.1', resolve))
const pluginBase = `http://127.0.0.1:${pluginServer.address().port}`

try {
  const pageResponse = await fetch(`${pluginBase}/browser-live?session=${encodeURIComponent(sessionId)}`)
  if (!pageResponse.ok) throw new Error(`page failed: ${pageResponse.status}`)
  const html = await pageResponse.text()
  if (!/img\.screen\[hidden\]\s*\{\s*display:\s*none;?\s*\}/.test(html)) {
    throw new Error('hidden screen image can still render and overlap the placeholder')
  }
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

  const calls = []
  async function pageFetch(url, options) {
    const body = typeof options?.body === 'string' ? JSON.parse(options.body) : undefined
    calls.push({ url: String(url), body })
    let reply = { ok: true }
    if (body?.op === 'close-browser') reply = { ok: true, closed: true }
    else if (body?.op === 'start-browser') reply = { ok: true }
    else if (body?.op === 'set-default-page') reply = { ok: true, defaultPage: 'https://example.com/home' }
    return { ok: true, status: 200, async json() { return reply } }
  }
  let pageEventSource
  class PageEventSource {
    constructor(url) {
      this.url = url
      pageEventSource = this
    }
  }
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
    EventSource: PageEventSource,
    navigator: {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    console,
    isFinite,
  }
  runInNewContext(scriptMatch[1], context, { filename: 'browser-live-page.js' })

  const sendState = (online, closed = null) => {
    pageEventSource.onmessage({
      data: JSON.stringify({
        t: 'state',
        online,
        url: online ? 'https://example.com/' : '',
        title: online ? 'Example Domain' : '',
        agentTool: false,
        control: false,
        closed,
        defaultPage: 'https://example.com/start',
      }),
    })
  }

  sendState(true)
  if (elements.power.hidden || elements.power.textContent !== '关闭浏览器') {
    throw new Error(`power button did not show close: ${elements.power.textContent}`)
  }
  pageEventSource.onmessage({ data: JSON.stringify({ t: 'frame', d: 'AAAA' }) })
  if (elements.screen.hidden || elements.screen.src !== 'data:image/jpeg;base64,AAAA') {
    throw new Error('frame was not rendered')
  }
  if (!elements.hint.hidden) throw new Error('hint was not hidden after a frame')

  elements.power.dispatch('click', { preventDefault() {} })
  if (elements.power.textContent !== '确认关闭？') throw new Error(`first click did not arm confirmation: ${elements.power.textContent}`)
  if (calls.some((call) => call.body?.op === 'close-browser')) throw new Error('first click closed the browser without confirmation')

  elements.power.dispatch('click', { preventDefault() {} })
  await waitUntil(() => calls.some((call) => call.body?.op === 'close-browser'), 2000, 'close request')
  await waitUntil(() => elements.power.disabled === false, 2000, 'close request completion')
  if (elements.toast.textContent !== '浏览器已关闭') throw new Error(`unexpected close toast: ${elements.toast.textContent}`)
  if (calls.filter((call) => call.body?.op === 'close-browser').length !== 1) throw new Error('close request was sent more than once')
  sendState(false, 'user')
  if (!elements.screen.hidden) throw new Error('old frame stayed visible after close')
  if (elements.screen.src !== undefined) throw new Error('old frame source was not cleared')
  if (elements.hint.hidden || elements.hint.textContent !== '浏览器已关闭') {
    throw new Error(`closed placeholder was not shown: ${elements.hint.textContent}`)
  }
  if (elements.power.textContent !== '启动浏览器') throw new Error(`power button did not flip to start: ${elements.power.textContent}`)

  elements.power.dispatch('click', { preventDefault() {} })
  await waitUntil(() => calls.some((call) => call.body?.op === 'start-browser'), 2000, 'start request')
  await waitUntil(() => elements.power.disabled === false, 2000, 'start request completion')
  sendState(true, null)
  if (elements.power.textContent !== '关闭浏览器') throw new Error(`power button did not flip back to close: ${elements.power.textContent}`)
  if (elements.hint.textContent !== '等待浏览器画面…') throw new Error(`waiting hint was not restored: ${elements.hint.textContent}`)

  elements.settings.dispatch('click', { preventDefault() {} })
  if (elements.settingsModal.hidden || elements.defaultUrl.value !== 'https://example.com/start') {
    throw new Error('settings dialog did not open with the current default page')
  }
  elements.defaultUrl.value = 'https://example.com/home'
  elements.settingsForm.dispatch('submit', { preventDefault() {} })
  await waitUntil(() => calls.some((call) => call.body?.op === 'set-default-page'), 2000, 'default page request')
  await waitUntil(() => elements.settingsModal.hidden === true, 2000, 'settings dialog close')
  const settingsCall = calls.find((call) => call.body?.op === 'set-default-page')
  if (settingsCall.body.url !== 'https://example.com/home') throw new Error('wrong default page was sent')
  if (elements.toast.textContent !== '默认页面已保存，下次启动生效') throw new Error(`unexpected settings toast: ${elements.toast.textContent}`)

  console.log('SIDEBAR POWER PASSED')
} finally {
  try { pluginServer.close() } catch {}
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch (error) { console.error('dispose failed:', error) }
  }
  await sleep(200)
}
