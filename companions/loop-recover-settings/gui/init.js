const plugin = require('@opencode/plugin')
const ui = require('@opencode/ui')
/** @type {{page:string,key:string,label:string,initial:any,choices?:Record<string,string>,min?:number}[]} */
const fields = require('./options.js').fields

module.exports = plugin.defineWindow(ctx => {
  const Server = ctx.GetService('Server')
  const changed = ctx.CreateSignal()
  const editors = new Map(fields.filter(f => typeof f.initial === 'number' || ['toolPatterns','rescuePrompt','debugLog'].includes(f.key)).map(f => [f.key, ctx.CreateEditor('')] ))
  let values = Object.fromEntries(fields.map(f => [f.key, f.initial]))
  let revision = ''
  let loading = false
  let message = '正在读取全局配置…'
  /** @type {'text-weak' | 'status-warning' | 'status-danger'} */
  let tone = 'text-weak'
  let page = '恢复'
  const pages = [...new Set(fields.map(f => f.page))]

  /** @param {string} text @param {'text-weak' | 'status-warning' | 'status-danger'} [color] */
  function setMessage(text, color = 'text-weak') {
    message = text
    tone = color
    changed.Fire()
  }
  async function load() {
    if (!Server.IsLive()) return setMessage('当前服务器不可用，请连接本机服务器。', 'status-warning')
    loading = true
    changed.Fire()
    try {
      const result = await Server.RpcAsync(ctx.id, 'load', {})
      if (!result.ok || result.json?.error) throw new Error(result.json?.error || `读取失败（${result.status}）`)
      revision = result.json.revision
      values = result.json.values
      for (const [key, editor] of editors) {
        const value = values[key]
        editor.SetText(key === 'toolPatterns' ? value.join('\n') : typeof value === 'string' ? value : String(value))
      }
      setMessage('已读取全局配置。')
    } catch (e) { setMessage(String(e.message || '读取失败'), 'status-danger') }
    finally { loading = false; changed.Fire() }
  }
  function fieldValue(field) {
    if (field.key === 'mode' || field.key === 'language') return values[field.key]
    if (field.key === 'keepLanguage' || field.key.startsWith('detectors.')) return values[field.key]
    return undefined
  }
  async function save() {
    if (loading || !revision || !Server.IsLive()) return setMessage('尚未读取当前配置，请重新读取。', 'status-warning')
    const changes = {}
    for (const f of fields) {
      if (f.key === 'mode' || f.key === 'language' || f.key === 'keepLanguage' || f.key.startsWith('detectors.')) continue
      const editor = editors.get(f.key)
      if (!editor) continue
      const raw = editor.Text()
      let value
      if (f.key === 'toolPatterns') value = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
      else if (typeof f.initial === 'number') {
        if (!raw.trim() && f.key === 'rescuePrompt') value = ''
        else {
          value = Number(raw)
          const ratio = /Threshold$|Ratio$/.test(f.key)
          const integer = !ratio && f.key !== 'temperatureBump'
          if (!Number.isFinite(value) || value < f.min || (integer && !Number.isSafeInteger(value)) || (ratio && value > 1))
            return setMessage(`${f.label}格式无效或超出允许范围。`, 'status-danger')
        }
      } else value = raw.trim() ? raw : ''
      changes[f.key] = value
    }
    for (const [key, value] of Object.entries(values)) {
      if (key === 'mode' || key === 'language' || key === 'keepLanguage' || key.startsWith('detectors.')) changes[key] = value
    }
    loading = true
    changed.Fire()
    try {
      const result = await Server.RpcAsync(ctx.id, 'save', { revision, changes })
      if (!result.ok || result.json?.error) throw new Error(result.json?.error || `保存失败（${result.status}）`)
      revision = result.json.revision
      values = result.json.values
      for (const [key, editor] of editors) {
        const value = values[key]
        editor.SetText(key === 'toolPatterns' ? value.join('\n') : typeof value === 'string' ? value : String(value))
      }
      setMessage('设置已保存。')
    } catch (e) { setMessage(String(e.message || '保存失败'), 'status-danger') }
    finally { loading = false; changed.Fire() }
  }

  ctx.AddSettingsPage({ id: 'main', title: '循环恢复', description: '配置 opencode-loop-recover 0.2.4。只修改原插件条目的 options。', render: view =>
    view.Memo('loop-recover-settings', `${changed.Version()}:${[...editors.values()].map(e=>e.Version()).join(':')}`, () => {
      const shown = fields.filter(f => f.page === page)
      return ui.col({ w: 'full', gap: 12, pad: 16 }, [
        ui.text('循环恢复 · 0.2.4', { size: 18, color: 'text-strong' }),
        ui.text('保存前会检查全局配置未变化；设置只写回 opencode-loop-recover 的 options。检测器由原插件提供。', { color: 'text-weak' }),
        ui.segmented({ value: page, items: pages.map(p => ({ id: p, label: p, icon: 'settings' })), onChange: view.Handler(e => { if (e.value) { page = e.value; changed.Fire() } }) }),
        ...shown.map(f => {
          if (f.choices) return ui.col({ gap: 4 }, [ui.text(f.label, { color: 'text-base' }), ui.select({ value: fieldValue(f), options: Object.entries(f.choices).map(([value,label])=>({value,label})), disabled: loading, onChange: view.Handler(e=>{ if(e.path) values[f.key]=e.path; changed.Fire() }) })])
          if (typeof f.initial === 'boolean') return ui.row({ gap: 8, align: 'center' }, [ui.switch({ checked: fieldValue(f), disabled: loading, onChange: view.Handler(e=>{ values[f.key]=e.checked; changed.Fire() }) }), ui.text(f.label, { color: 'text-base' })])
          const editor = editors.get(f.key)
          return ui.col({ gap: 4 }, [ui.text(f.label, { color: 'text-base' }), ui.field({ editor, placeholder: f.key === 'toolPatterns' ? '每行一个工具名或模式，例如 web_search' : f.key === 'rescuePrompt' ? '留空使用原插件默认提示词' : f.key === 'debugLog' ? '留空关闭调试日志' : String(f.initial), mono: f.key === 'debugLog', multiline: f.key === 'toolPatterns' || f.key === 'rescuePrompt', disabled: loading })])
        }),
        ui.row({ gap: 8 }, [ui.button({ text: '重新读取', variant: 'outline', disabled: loading, onPress: view.Handler(load) }), ui.button({ text: loading ? '处理中…' : '保存', variant: 'primary', disabled: loading, onPress: view.Handler(save) })]),
        ui.text(message, { color: tone }),
      ])
    })
  })
  task.spawn(load)
})
