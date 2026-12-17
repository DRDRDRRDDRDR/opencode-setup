import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../rune/init.js', import.meta.url), 'utf8')
const mod = {}
const ui = {
  col: (_, items) => items, row: (_, items) => items,
  text: text => ({ text }), button: props => props,
}
runInNewContext(source, { module: mod, require(id) {
  if (id === '@opencode/ui') return ui
  assert.equal(id, '@opencode/plugin')
  return { defineWindow: fn => fn }
} })
let page, command, opened, fail = false
const calls = []
const server = { async RpcAsync(id, method, input, target) {
  assert.equal(id, 'providers-hub')
  assert.equal(target.server, 'local')
  calls.push(input)
  if (fail) return { ok: false, status: 503 }
  const values = {
    'provider.getOrder': { order: ['sample'] },
    'provider.status': { statuses: { sample: { closed: false } } },
    'account.list': { accounts: [{ id: 'a', nickname: 'example', enabled: true }] },
    'account.update': {}, 'account.delete': {},
    'model.list': { models: [{ id: 'm', name: 'Sample model' }] },
    'gateway.getEnabled': { running: false, apiKey: { value: 'do-not-render' } },
  }
  assert.equal(method, 'call')
  assert.ok(Object.hasOwn(values, input.method))
  return { ok: true, json: { output: { result: { result: { ok: true, value: values[input.method] } } } } }
} }
mod.exports({
  AddSettingsPage(s) { page = s }, AddCommand(s) { command = s },
  GetService(name) { return { Server: server, Layout: { OpenSettings(id) { opened = id } } }[name] },
  Disposing: { Connect() {} }, CreateSignal: () => ({ Fire() {} }),
})
const find = text => page.render().flat(Infinity).find(n => n.text === text)
const click = text => find(text).onPress()
await command.run()
assert.equal(opened, page.id)
assert.ok(find('example'))
await click('停用')
assert.equal(calls.find(r => r.method === 'account.update').payload.patch.enabled, false)
await click('删除')
await click('取消')
assert.ok(!calls.some(r => r.method === 'account.delete'))
await click('模型')
assert.ok(find('Sample model'))
await click('网关')
assert.ok(find('已停止'))
assert.ok(!JSON.stringify(page.render()).includes('do-not-render'))
fail = true
await click('刷新本机 Hub')
assert.ok(find('本机服务请求失败 503'))
console.log(new Date().toISOString(), 'PASS Rune Hub: local RPC, accounts, confirmation, models, redaction, recovery')
