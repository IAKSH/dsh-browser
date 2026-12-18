import { apply } from '../index.js'

const disposers = []
let tool
const ctx = {
  effect(callback) {
    const dispose = callback()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  webServer: { register() { return () => {} } },
  tools: {
    register(definition) {
      tool = definition
      return () => { if (tool === definition) tool = undefined }
    },
  },
}
apply(ctx)
if (tool === undefined) throw new Error('tool missing')
const signal = new AbortController().signal
const run = (action) => tool.execute({ action }, { signal })
try {
  const status = await run('status')
  console.log(status)
  if (!status.includes('state: running') || !status.includes('owned-by-plugin: no') || !status.includes('external browser')) {
    throw new Error('external browser was not reported correctly')
  }
  for (const action of ['close', 'restart']) {
    let failed = false
    try {
      await run(action)
    } catch (error) {
      failed = /外部实例/.test(String(error.message))
      console.log(`${action} refused:`, error.message)
    }
    if (!failed) throw new Error(`${action} should refuse an external CDP browser`)
  }
  console.log('EXTERNAL BROWSER REFUSAL PASSED')
} finally {
  for (const dispose of disposers.reverse()) {
    try { dispose() } catch {}
  }
  await new Promise((resolve) => setTimeout(resolve, 200))
}
