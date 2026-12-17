import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = join(tmpdir(), 'opencode', 'retc-rune261')
mkdirSync(outDir, { recursive: true })
const outputs = [join(outDir, 'smoke.log'), join(outDir, 'typecheck.log')]
const started = new Date()
const log = [`START ${started.toISOString()}`, `WORKTREE ${root}`]
const processOptions = { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 }

function run(label, command, args) {
  const result = spawnSync(command, args, processOptions)
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  const transcript = `${stdout}${stderr}`
  log.push(`\n${label}`, transcript.trimEnd(), `EXIT ${result.status ?? 1}`)
  return { label, transcript, stdout, stderr, status: result.status ?? 1 }
}

const server = run('SERVER_TYPECHECK', process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'])
const gui = run('RUNE_GUI_TYPECHECK', process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'gui'])
const suite = run('BEHAVIOR_TESTS', process.execPath,
  ['--experimental-strip-types', '--test', 'tests/rune.test.mjs'])

const manifestValidation = String.raw`
import json, re, tomllib
from pathlib import Path
sdk = Path('node_modules/@opencode/plugin/gui-experimental')
manifest = tomllib.loads(Path('gui/plugin.toml').read_text(encoding='utf-8'))
schema = json.loads((sdk / 'plugin.schema.json').read_text(encoding='utf-8'))
def validate(spec, value, label):
    kind = spec.get('type')
    valid = {'object': lambda x: isinstance(x, dict), 'array': lambda x: isinstance(x, list),
             'string': lambda x: isinstance(x, str)}
    if kind in valid and not valid[kind](value): raise ValueError(f'{label}: expected {kind}')
    if 'enum' in spec and value not in spec['enum']: raise ValueError(f'{label}: value outside enum')
    if 'pattern' in spec and not re.search(spec['pattern'], value): raise ValueError(f'{label}: pattern mismatch')
    if kind == 'object':
        for key in spec.get('required', []):
            if key not in value: raise ValueError(f'{label}: missing {key}')
        if spec.get('additionalProperties') is False:
            extra = value.keys() - spec.get('properties', {}).keys()
            if extra: raise ValueError(f'{label}: unexpected {sorted(extra)}')
        for key, child in spec.get('properties', {}).items():
            if key in value: validate(child, value[key], f'{label}.{key}')
    if kind == 'array' and 'items' in spec:
        for index, item in enumerate(value): validate(spec['items'], item, f'{label}[{index}]')
validate(schema, manifest, 'gui/plugin.toml')
print(f"PASS SDK 2.6.1 manifest schema; id={manifest['id']}, contract={manifest['contract']}, capabilities={','.join(manifest['capabilities'])}")
`
const manifest = run('SDK_MANIFEST', 'python', ['-c', manifestValidation])

const results = [server, gui, suite, manifest]
let packageResult
if (results.every(result => result.status === 0)) {
  const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  packageResult = run('NPM_PACKAGE_CONTENT', process.execPath,
    [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'])
  if (packageResult.status === 0) {
    try {
      const packed = JSON.parse(packageResult.stdout.slice(packageResult.stdout.indexOf('[')))
      const paths = new Set(packed[0].files.map(file => file.path))
      for (const path of ['gui/plugin.toml', 'gui/init.js', 'gui/style.js', 'src/index.ts', 'src/rpc.ts']) {
        if (!paths.has(path)) throw new Error(`package omits ${path}`)
      }
      for (const path of paths) {
        if (path.includes('gui-experimental.cjs') || path.startsWith('tests/')) {
          throw new Error(`package contains obsolete or test-only file ${path}`)
        }
      }
      packageResult.transcript = `PASS includes Rune manifest, GUI, unchanged server and RPC; excludes obsolete bundle and tests. ${packed[0].entryCount} files, ${packed[0].unpackedSize} bytes.\n${packageResult.transcript}`
      log.push('\nNPM_PACKAGE_ASSERTIONS', packageResult.transcript)
    } catch (error) {
      packageResult.status = 1
      log.push('\nNPM_PACKAGE_ASSERTIONS', `FAIL ${error}`)
    }
  }
} else {
  packageResult = { label: 'NPM_PACKAGE_CONTENT', status: 1, transcript: 'NOT RUN: an earlier check failed.' }
  log.push('\nNPM_PACKAGE_CONTENT', packageResult.transcript)
}

const finished = new Date()
log.push(`\nEND ${finished.toISOString()}`)
const passed = [...results, packageResult].every(result => result.status === 0)
log.push(`RESULT ${passed ? 'PASS' : 'FAIL'}`)
writeFileSync(outputs[0], `${log.join('\n')}\n`, 'utf8')
writeFileSync(outputs[1], `${[
  `START ${started.toISOString()}`,
  `SERVER_TSC_EXIT ${server.status}`,
  server.transcript.trimEnd(),
  `GUI_TSC_EXIT ${gui.status}`,
  gui.transcript.trimEnd(),
  `END ${finished.toISOString()}`,
  `RESULT ${server.status === 0 && gui.status === 0 ? 'PASS' : 'FAIL'}`,
].join('\n')}\n`, 'utf8')
process.stdout.write(log.join('\n') + '\n')
process.exitCode = passed ? 0 : 1
