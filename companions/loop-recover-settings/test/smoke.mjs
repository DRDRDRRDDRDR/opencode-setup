import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handlers } from '../server.js'
import { inspect, patch } from '../document.js'
import optionApi from '../gui/options.js'
const { fields } = optionApi

const started = new Date().toISOString()
let root
try {
  root = await mkdtemp(join(tmpdir(), 'loop-recover-settings-smoke-'))
  const configDir = join(root, '.config', 'opencode')
  await mkdir(configDir, { recursive: true })
  const configPath = join(configDir, 'opencode.jsonc')
  const original = `{
  // unrelated global setting
  "model": { "provider": "fixture", "name": "mock" },
  "plugins": [
    "some-other-plugin",
    // Keep this comment, the unknown field, and the sibling option.
    { "package": "opencode-loop-recover@0.2.4", "options": { "opaque": { "keep": 7 }, "mode": "rescue", "thresholds": { "anchorSize": 512 } } }
  ],
  "unrelated": [1, 2]
}
`
  await writeFile(configPath, original)
  const api = handlers(configDir)
  const loaded = await api.load({})
  assert.ok(loaded.revision)
  assert.equal(loaded.values['thresholds.maxPeriod'], 256)
  const allChanges = Object.fromEntries(fields.map(f => [f.key, f.initial]))
  Object.assign(allChanges, {
    mode: 'observe', 'detectors.intent': false, 'thresholds.anchorSize': 1024,
    'intent.toolPatterns': ['web_search', 'mcp_*'], rescuePrompt: 'Use the existing language.',
    debugLog: 'C:/fixture/loop.log', maxRescues: 4,
  })
  const saved = await api.save({ revision: loaded.revision, changes: allChanges })
  const output = await readFile(configPath, 'utf8')
  assert.equal(saved.values.mode, 'observe')
  assert.equal(saved.values['detectors.intent'], false)
  assert.equal(saved.values['thresholds.anchorSize'], 1024)
  assert.deepEqual(saved.values['intent.toolPatterns'], ['web_search', 'mcp_*'])
  assert.match(output, /\/\/ unrelated global setting/)
  assert.match(output, /Keep this comment/)
  assert.match(output, /"opaque": \{ "keep": 7 \}/)
  assert.match(output, /"model": \{ "provider": "fixture", "name": "mock" \}/)
  assert.match(output, /"unrelated": \[1, 2\]/)
  assert.equal((output.match(/"package": "opencode-loop-recover@0\.2\.4"/g) || []).length, 1)
  assert.doesNotMatch(output, /\$\{env:|\{env:/)
  assert.deepEqual(inspect(output).values, saved.values)

  const stale = await api.load({})
  const competing = await api.load({})
  await api.save({ revision: competing.revision, changes: { mode: 'cut' } })
  const conflict = await api.save({ revision: stale.revision, changes: { mode: 'rescue' } })
  assert.match(conflict.error, /配置已变化|read.*config|读取时配置发生变化/i)
  assert.equal((await api.load({})).values.mode, 'cut')

  for (const [changes, message] of [
    [{ maxRescues: 0 }, /最多恢复次数/],
    [{ 'thresholds.minPeriod': 300, 'thresholds.maxPeriod': 256 }, /最短周期/],
    [{ 'intent.toolPatterns': ['ok', '{env:HOME}'] }, /工具模式/],
  ]) {
    const current = await api.load({})
    const failed = await api.save({ revision: current.revision, changes })
    assert.match(failed.error, message)
  }

  const malformed = join(configDir, 'opencode.json')
  await writeFile(malformed, '{"plugins":[]}')
  const badApi = handlers(configDir)
  assert.match((await badApi.load({})).error, /同时存在/)
  await rm(malformed)
  assert.throws(() => patch('{"plugins":["other"]}', { mode: 'rescue' }), /package entry|原插件的 npm/)
  const files = await readdir(configDir)
  assert.deepEqual(files, ['opencode.jsonc'])

  const ended = new Date().toISOString()
  const report = { started, ended, assertions: 22, result: 'PASS' }
  console.log(JSON.stringify(report, null, 2))
  if (process.env.SMOKE_LOG) await writeFile(process.env.SMOKE_LOG, JSON.stringify(report, null, 2) + '\n')
} catch (error) {
  const report = { started, ended: new Date().toISOString(), result: 'FAIL', error: error.stack || String(error) }
  console.error(JSON.stringify(report, null, 2))
  if (process.env.SMOKE_LOG) await writeFile(process.env.SMOKE_LOG, JSON.stringify(report, null, 2) + '\n')
  process.exitCode = 1
} finally {
  if (root) await rm(root, { recursive: true, force: true })
}
