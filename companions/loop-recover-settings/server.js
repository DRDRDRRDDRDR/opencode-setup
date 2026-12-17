import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { inspect, patch } from './document.js'
import optionApi from './gui/options.js'
const { fields, check, InputError } = optionApi

const id = 'loop-recover-settings'
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const output = { type: 'object' }
const contract = { id, events: {}, methods: {
  load: { input: object({}), output },
  save: { input: object({ revision: { type: 'string' }, changes: { type: 'object' } }), output },
} }

async function snapshot(dir) {
  check(isAbsolute(dir), '全局配置目录必须是绝对路径')
  const files = []
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const path = join(dir, name)
    const stat = await lstat(path).catch(e => { if (e.code !== 'ENOENT') throw e })
    if (!stat) continue
    check(stat.isFile() && stat.nlink === 1 && stat.size <= 4 * 1024 * 1024, '只支持 4 MiB 内无链接的普通配置文件')
    files.push({ name, path, stat })
  }
  check(files.length === 1, files.length ? '全局 JSON 和 JSONC 同时存在，请先排除冲突' : '未找到全局配置')
  const { name, path, stat } = files[0]
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path))
  const verified = await lstat(path)
  check(verified.isFile() && verified.dev === stat.dev && verified.ino === stat.ino && verified.size === stat.size && verified.mtimeMs === stat.mtimeMs, '读取时配置发生变化，请重新读取')
  const revision = createHash('sha256').update([name, stat.dev, stat.ino, stat.mode, stat.mtimeMs].join(':')).update(text).digest('hex')
  return { path, text, revision, mode: stat.mode }
}

function response(file) {
  return { revision: file.revision, values: inspect(file.text).values, fields }
}

async function save(dir, { revision, changes }) {
  const lockPath = join(dir, '.loop-recover-settings.lock')
  const lock = await open(lockPath, 'wx', 0o600).catch(e => {
    check(e.code !== 'EEXIST', '保存冲突，请稍后重新读取')
    throw e
  })
  let temp
  try {
    const conflict = '配置已变化，请重新读取后再保存'
    const before = await snapshot(dir)
    check(before.revision === revision, conflict)
    const next = patch(before.text, changes)
    if (next === before.text) return response(before)
    const name = join(dir, `.loop-recover-${randomUUID()}.tmp`)
    const handle = await open(name, 'wx', before.mode & 0o777)
    temp = name
    try {
      await handle.writeFile(next, 'utf8')
      await handle.sync()
    } finally { await handle.close() }
    check((await snapshot(dir)).revision === revision, conflict)
    await rename(temp, before.path)
    temp = undefined
    const after = await snapshot(dir)
    check(after.text === next, '保存后配置发生变化，请重新读取')
    return response(after)
  } finally {
    if (temp) await unlink(temp).catch(() => {})
    await lock.close()
    await unlink(lockPath)
  }
}

// The directory is supplied by setup, never by an RPC caller.
export function handlers(dir) {
  const guard = fn => async input => {
    try { return await fn(input) }
    catch (e) { return { error: e instanceof InputError ? e.message : '配置读写失败，请检查权限和 UTF-8 编码并重新读取' } }
  }
  return { load: guard(async () => response(await snapshot(dir))), save: guard(input => save(dir, input)) }
}

export default {
  id,
  async setup(ctx) {
    const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
    await ctx.rpc.register(contract, handlers(dir))
  },
}
