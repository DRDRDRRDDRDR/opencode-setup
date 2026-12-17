import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate as settle } from 'node:timers/promises'
import plugin from '../src/index.ts'
import { Retc } from '../src/rpc.ts'

function signal() {
  const listeners = []
  let version = 0
  return { Connect: fn => listeners.push(fn), Fire(...args) {
    version++
    for (const fn of listeners) fn(...args)
  }, Version: () => version }
}

const session = { id: 'fixture-A', serverId: 'fake', directory: '/fixture' }
const sample = { id: 'm:reasoning:0', text: '旧译文', model: 'example/old', at: 1000 }
const methods = {
  snapshot: () => ({ text: sample.text, status: 'done', model: sample.model }),
  history: () => ({ entries: [sample] }),
  models: () => ({ models: [{ providerID: 'fixture', id: 'x', name: 'X' }] }),
  getSettings: () => ({ model: 'fixture/alias' }),
  setSettings: () => ({ ok: true }),
}

function host(overrides = {}) {
  let active = session, style
  const events = signal(), routed = signal(), connected = signal(), calls = [], actions = []
  const api = { ...methods, ...overrides }
  const services = {
    Sessions: { Routed: () => active, RoutedChanged: routed },
    Server: { Connected: connected, OnEvent(prefix) {
      assert.equal(prefix, 'rpc.retc.reasoning')
      return events
    }, async RpcAsync(id, method, input, options) {
      calls.push([id, method, JSON.parse(JSON.stringify(input)), JSON.parse(JSON.stringify(options))])
      const result = await api[method](input)
      return { ok: true, json: method === 'history' ? result : { output: result } }
    } },
    Store: { Value(name, initial) {
      assert.equal(name, 'style')
      style = initial
      const Changed = signal()
      return { Changed, Get: () => style, Set: value => { style = value; Changed.Fire(value) }, Version: Changed.Version }
    } },
    Layout: { PanelState: () => 'visible', OpenPanel: id => actions.push(`open:${id}`), TogglePanel: id => actions.push(`toggle:${id}`) },
  }
  const ctx = { GetService: key => services[key], CreateSignal: signal, CreateEditor(value) {
    const Changed = signal()
    return { Changed, Version: Changed.Version, Text: () => value, Focused: () => false,
      SetText: text => { value = text; Changed.Fire(text) } }
  } }
  for (const name of ['Panel', 'Command', 'MenuItem', 'Slot']) ctx[`Add${name}`] = spec => { ctx[name] = spec }
  const ui = { text: (text, props) => ({ kind: 'text', ...props, text }), hex: color => color }
  for (const kind of ['col', 'row', 'button', 'select', 'field', 'markdown']) {
    ui[kind] = (props, children = []) => ({ kind, ...props, children: children.filter(Boolean) })
  }
  const modules = { '@opencode/plugin': { defineWindow: setup => setup }, '@opencode/ui': ui }
  const timers = new Set()
  const timeout = globalThis.setTimeout
  const task = { spawn: fn => fn(), defer: fn => queueMicrotask(fn) }
  const sandboxSetTimeout = (fn, delay, ...args) => {
    const timer = timeout(() => { timers.delete(timer); fn(...args) }, delay)
    timers.add(timer)
    timer.unref()
    return timer
  }
  for (const name of ['style', 'init']) {
    const module = { exports: {} }
    const src = readFileSync(new URL(`../gui/${name}.js`, import.meta.url), 'utf8')
    runInNewContext(src, { module, task, setTimeout: sandboxSetTimeout,
      clearTimeout: timer => { timers.delete(timer); clearTimeout(timer) },
      AbortController, Date, console, fetch, URL, JSON, Map, Set, Math, Promise, Number, String, Error, Array,
      require: id => modules[id] }, { filename: `${name}.js` })
    modules[`./${name}`] = module.exports
  }
  modules['./init'](ctx)
  const view = { Memo: (_, __, build) => build() }
  function flatten(node) { return node ? [node, ...(node.children ?? []).flatMap(flatten)] : [] }
  const render = () => flatten(ctx.Panel.render(view, { sessionId: active.id }))
  return { ctx, calls, actions, connected, render, style: () => style,
    node: kind => render().find(node => node.kind === kind),
    press: label => render().find(node => node.text === label && node.kind === 'button').onPress(),
    footer: messageId => flatten(ctx.Slot.render(view, { sessionId: active.id, messageId })),
    route(next) { active = next; routed.Fire(next) },
    exit() { for (const timer of timers) clearTimeout(timer); timers.clear() },
    send(data, serverId = 'fake') { events.Fire({ serverId, type: 'rpc.retc.reasoning', data: {
      sessionID: active.id, partID: 'm:reasoning:1', text: '', model: 'fixture/x', ...data,
    } }) },
  }
}

test('window contributions, server-scoped calls, saved alias, settings and scroll behavior', async t => {
  t.after(() => h.exit())
  const h = host()
  await settle()
  assert.equal(h.ctx.Slot.at, 'session.message.footer')
  h.ctx.Command.run(); h.ctx.MenuItem.run()
  assert.deepEqual(h.actions, ['toggle:main', 'open:main'])
  assert.equal(h.node('markdown').source, '旧译文')
  assert.equal(h.node('select').value, 'fixture/alias')
  assert.equal(h.node('select').options[0].value, 'fixture/alias')
  assert.ok(h.render().some(n => n.scrollY && n.stickBottom))
  await h.node('select').onChange({ value: 'fixture/x' })
  assert.equal(h.node('select').value, 'fixture/x')
  assert.deepEqual(h.calls.at(-1), ['retc', 'setSettings', { model: 'fixture/x' }, { server: 'fake', directory: '/fixture' }])
  h.press('样式'); h.press('深灰')
  assert.equal(h.style().bg, '#2b2b2b')
  const size = h.render().find(n => n.label === '字号').editor
  size.SetText('-2'); assert.equal(h.style().size, 13.5)
  size.SetText('17'); assert.equal(h.style().size, 17)
  h.press('完成后使用 Markdown'); h.press('返回')
  assert.ok(h.render().some(n => n.text === '旧译文' && n.size === 17 && n.color === '#e6e6e6'))
})

test('live preview, stale RPC, session/server isolation, ordered footer, history and collapse', async t => {
  t.after(() => h.exit())
  const snapshot = Promise.withResolvers(), history = Promise.withResolvers()
  const h = host({ snapshot: () => snapshot.promise, history: () => history.promise })
  h.send({ status: 'live', stable: '前段', preview: '预览' })
  h.send({ status: 'done', text: '错误会话', sessionID: 'B' })
  h.send({ status: 'done', text: '错误服务器' }, 'other')
  assert.ok(h.render().some(n => n.text === '前段\n\n预览'))
  h.send({ status: 'done', partID: 'm:reasoning:2', text: '译文二' })
  h.send({ status: 'done', partID: 'm:reasoning:1', text: '译文一' })
  snapshot.resolve(methods.snapshot()); history.resolve(methods.history())
  await settle()
  assert.equal(h.node('markdown').source, '译文一')
  assert.equal(h.footer('m').find(n => n.kind === 'markdown').source, '旧译文\n\n译文一\n\n译文二')
  assert.equal(h.footer('m2').length, 0)
  h.footer('m').find(n => n.text === '收起译文').onPress()
  assert.equal(h.footer('m').some(n => n.source), false)
  h.footer('m').find(n => n.text === '显示译文').onPress()
  h.press('历史')
  const older = h.render().filter(n => n.text?.includes(' · '))
  assert.equal(older.length, 2)
  older.find(n => n.text.includes('旧译文')).onPress(); assert.equal(h.node('markdown').source, '旧译文')
  assert.ok(h.render().some(n => n.scrollY && !n.stickBottom))
})

test('route swap drops stale results, failed save rolls back, reconnect reloads', async () => {
  const late = Promise.withResolvers()
  const h = host({ snapshot: input => input.sessionID === 'B' ? { text: '新会话', status: 'done' } : late.promise,
    history: () => ({ entries: [] }), setSettings: () => ({ ok: false }) })
  h.route({ ...session, id: 'B' }); await settle()
  late.resolve(methods.snapshot()); await settle()
  assert.equal(h.node('markdown').source, '新会话')
  await h.node('select').onChange({ value: 'fixture/x' })
  assert.equal(h.node('select').value, 'fixture/alias')
  assert.ok(h.render().some(n => n.text === '模型保存失败'))
  h.send({ status: 'error' }); assert.ok(h.render().some(n => n.text?.startsWith('翻译失败')))
  h.connected.Fire(true); await settle()
  assert.equal(h.node('markdown').source, '新会话')
})

test('actual server setup, five RPC methods, synthetic event stream → fake generate → GUI, disposal', async () => {
  const storage = new Map([['settings', { model: 'fixture/x', v: 2 }]])
  const start = Promise.withResolvers(), finished = Promise.withResolvers()
  let rpc, events, abort, disposed = false, gui
  const generated = []
  const cleanup = await plugin.setup({
    storage: { get: async key => storage.get(key), set: async (key, value) => storage.set(key, value) },
    model: { list: async () => methods.models().models },
    rpc: { register: async (contract, handlers) => {
      assert.equal(contract, Retc); rpc = handlers
      return { dispose: async () => { disposed = true }, events: { emit: async (name, data) => {
        events.push([name, data]); gui.send(data)
        if (data.status === 'done') finished.resolve()
      } } }
    } },
    experimental: { generate: { text: async input => { generated.push(input); return { text: '合成译文' } } } },
    event: { async *subscribe({ signal, types }) {
      abort = signal; events = []
      await start.promise
      for (const type of types) yield { type, data: { sessionID: session.id, assistantMessageID: 'msg', ordinal: 2,
        text: 'Synthetic example.', delta: 'Synthetic example.' } }
    } },
  })
  try {
    assert.deepEqual(Object.keys(rpc).sort(), Object.keys(methods).sort())
    gui = host(rpc); await settle()
    assert.equal(gui.node('select').options[0].value, 'free/bing')
    assert.equal(gui.node('select').value, 'fixture/x')
    start.resolve(); await finished.promise; await settle()
    assert.equal(generated.length, 1)
    assert.deepEqual(generated[0].model, { providerID: 'fixture', id: 'x' })
    assert.ok(generated[0].prompt.endsWith('Synthetic example.'))
    assert.ok(events.some(([name, data]) => name === 'reasoning' && data.preview === '合成译文'))
    assert.equal(gui.node('markdown').source, '合成译文')
    assert.equal(gui.footer('msg').find(n => n.kind === 'markdown').source, '合成译文')
    assert.equal(storage.get('history.fixture-A')[0].id, 'msg:reasoning:2')
    await gui.node('select').onChange({ value: 'free/bing' })
    assert.equal(storage.get('settings').model, 'free/bing')
  } finally { cleanup() }
  assert.ok(disposed && abort.aborted)
})
