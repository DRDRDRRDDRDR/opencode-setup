import options from './gui/options.js'
const { check, fields, validate } = options

// Keep token offsets and separators. Trivia never belongs to a replacement range.
function parse(text) {
  const scan = /(?:[ \t\r\n]+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/y
  const tokens = []
  scan.lastIndex = text.startsWith('\uFEFF') ? 1 : 0
  const valid = ok => check(ok, 'JSONC 格式错误或嵌套过深')
  while (scan.lastIndex < text.length) {
    const start = scan.lastIndex
    const match = scan.exec(text)
    valid(match)
    const raw = match[0]
    if (!/^[\s/]/.test(raw)) tokens.push({ raw, start, end: scan.lastIndex })
  }
  let index = 0
  const peek = () => tokens[index]?.raw
  function read(depth) {
    const token = tokens[index++]
    valid(token && depth < 128)
    const object = token.raw === '{'
    if (!object && token.raw !== '[') {
      valid(!/^[,\]}:]$/.test(token.raw))
      token.value = JSON.parse(token.raw)
      return token
    }
    token.children = new Map()
    token.value = object ? Object.create(null) : []
    const close = object ? '}' : ']'
    while (peek() !== close) {
      const keyToken = tokens[index]
      let key = token.children.size
      if (object) {
        valid(peek()?.startsWith('"'))
        key = JSON.parse(tokens[index++].raw)
        check(!token.children.has(key), '配置含重复键，请先排除冲突')
        valid(tokens[index++]?.raw === ':')
      }
      const colon = tokens[index - 1]
      const child = read(depth + 1)
      if (object) child.colon = colon
      child.keyToken = keyToken
      token.children.set(key, child)
      token.value[key] = child.value
      if (peek() === close) break
      valid(peek() === ',')
      child.comma = tokens[index++]
    }
    token.close = tokens[index++]
    token.end = token.close.end
    return token
  }
  const root = read(0)
  valid(index === tokens.length && root.raw === '{')
  return root
}

const get = (node, key) => node?.children?.get(key)
export function inspect(text) {
  const plugins = get(parse(text), 'plugins')
  check(plugins?.raw === '[', '全局配置缺少 plugins 数组')
  const entries = [...plugins.children.values()].filter(node => {
    const spec = node.raw === '{' ? get(node, 'package')?.value : node.value
    return typeof spec === 'string' && /^opencode-loop-recover(?:@[^\s/@]+)?$/.test(spec)
  })
  check(entries.length === 1, entries.length ? '原插件条目重复，请先排除冲突' : '未找到原插件的 npm 条目')
  const entry = entries[0]
  const options = get(entry, 'options')
  check(!options || options.raw === '{', 'options 应为对象')
  const values = {}
  for (const { key, initial } of fields) {
    const path = key.split('.')
    const parent = path.length === 2 ? get(options, path[0]) : options
    check(!parent || parent.raw === '{', '选项分组应为对象')
    const leaf = get(parent, path.at(-1))
    const value = leaf ? leaf.value : initial
    values[key] = key === 'debugLog' && value === false ? '' : value
    validate(key, values[key])
  }
  return { entry, values }
}

function update(text, entry, key, value) {
  const path = ['options', ...key.split('.')]
  const encode = JSON.stringify
  if (entry.raw !== '{') {
    let nested = value
    for (const part of path.reverse()) nested = { [part]: nested }
    return text.slice(0, entry.start) + '{"package":' + entry.raw + ',"options":' + encode(nested.options) + '}' + text.slice(entry.end)
  }
  let parent = entry
  for (let i = 0; i < path.length; i++) {
    const child = get(parent, path[i])
    if (!child) {
      let nested = value
      for (const part of path.slice(i + 1).reverse()) nested = { [part]: nested }
      const pos = parent.start + 1
      return text.slice(0, pos) + encode(path[i]) + ': ' + encode(nested) + (parent.children.size ? ', ' : '') + text.slice(pos)
    }
    if (i < path.length - 1) { parent = child; continue }
    if (value === '' && key === 'rescuePrompt') {
      const siblings = [...parent.children.values()]
      const comma = child.comma || siblings[siblings.indexOf(child) - 1]?.comma
      const remove = [child.keyToken, child.colon, child, ...(comma ? [comma] : [])]
      for (const t of remove.sort((a,b) => b.start - a.start)) text = text.slice(0, t.start) + text.slice(t.end)
      return text
    }
    if (child.raw === '[') {
      // Replace only array tokens; leave even comments between patterns intact.
      for (const item of [...child.children.values()].reverse()) {
        if (item.comma) text = text.slice(0, item.comma.start) + text.slice(item.comma.end)
        text = text.slice(0, item.start) + text.slice(item.end)
      }
      return text.slice(0, child.start + 1) + encode(value).slice(1, -1) + text.slice(child.start + 1)
    }
    return text.slice(0, child.start) + encode(value === '' && key === 'debugLog' ? false : value) + text.slice(child.end)
  }
}

export function patch(text, changes) {
  check(changes && typeof changes === 'object' && !Array.isArray(changes), '变更对象格式错误')
  if (!parse(text).children.has('plugins')) throw new Error('Conflict: global config has no plugins array/package entry')
  const expected = inspect(text).values
  for (const [key, value] of Object.entries(changes)) {
    validate(key, value)
    if (JSON.stringify(value) === JSON.stringify(expected[key]) && !(key === 'rescuePrompt' && value === '')) continue
    text = update(text, inspect(text).entry, key, value)
    expected[key] = value
  }
  check(expected['thresholds.minPeriod'] <= expected['thresholds.maxPeriod'], '最短周期大于最长周期')
  check(JSON.stringify(inspect(text).values) === JSON.stringify(expected), '写入前校验失败')
  return text
}
