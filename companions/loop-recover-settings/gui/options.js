// Wire keys follow resolveConfig's input, including thresholds (not detector).
const fields = []
function group(page, prefix, rows) {
  for (const [name, label, initial, min = 1, choices] of rows) {
    fields.push({ page, key: prefix + name, label, initial, min, ...(choices && { choices }) })
  }
}

function metadata() { return fields.map(({ page, key, label, initial, min }) => ({ page, key, label, initial, min })) }
group('恢复', '', [
  ['mode', '处理方式', 'rescue', 0, { rescue: '自动恢复', cut: '仅截断', observe: '仅观察' }],
  ['maxRescues', '最多恢复次数', 3], ['bufferChars', '缓冲字符数', 8192, 256],
  ['keepLanguage', '保持原语言', true],
  ['language', '恢复语言', 'auto', 0, { auto: '自动', zh: '中文', en: '英文' }],
  ['temperatureBump', '温度增量', 0.3, 0], ['debugLog', '调试日志路径 · 留空关闭', ''],
  ['rescuePrompt', '恢复提示词 · 留空使用默认', ''],
])
group('检测器', 'detectors.', [
  ['periodic', '周期重复', true], ['ngram', '文本片段重复', true], ['anchor', '大段锚点重复', true],
  ['charrun', '单字符刷屏', true], ['pool', '短句重复', true], ['intent', '工具调用意图重复', true],
])
group('工具意图', 'intent.', [
  ['toolPatterns', '工具匹配模式 · 每行一条，支持 *', ['web_search']],
  ['historySize', '历史调用数', 3], ['noveltyThreshold', '新词占比阈值', 0.25, 0],
  ['similarityThreshold', '相似度阈值', 0.5, 0], ['stallLimit', '连续停滞次数', 2],
  ['maxQueryChars', '查询字符上限', 2000, 32], ['maxAgeMs', '历史有效期 · 毫秒', 1800000, 60000],
])
group('周期与片段', 'thresholds.', [
  ['minPeriod', '最短周期', 8], ['maxPeriod', '最长周期', 256], ['periodRepeats', '周期重复次数', 4, 2],
  ['runMinChars', '连续字符下限', 128, 16], ['ngramSize', '片段长度', 64, 8],
  ['ngramRepeats', '片段重复次数', 3, 2], ['ngramWindow', '片段窗口', 2048, 64], ['ngramStep', '采样步长', 1],
])
group('锚点与短句', 'thresholds.', [
  ['anchorSize', '锚点长度', 512, 16], ['anchorWindow', '锚点窗口', 8192, 64],
  ['minDistinctChars', '不同字符数下限', 2], ['minSubstantiveRatio', '实义字符占比下限', 0.3, 0],
  ['poolWindow', '短句窗口', 8192, 64], ['poolUnitMinChars', '短句最少字符数', 8, 2], ['poolMinRepeats', '短句重复次数', 4, 2],
])

class InputError extends Error {}
function check(ok, message) { if (!ok) throw new InputError(message) }
function validate(key, value) {
  const field = fields.find(f => f.key === key)
  check(field, '选项名称无效')
  const { initial, label, choices, min } = field
  if (choices) check(typeof value === 'string' && Object.hasOwn(choices, value), label + '选项无效')
  else if (typeof initial === 'number') {
    const ratio = /Threshold$|Ratio$/.test(key)
    const integer = !ratio && key !== 'temperatureBump'
    check(Number.isFinite(value) && value >= min && (!integer || Number.isSafeInteger(value)) && (!ratio || value <= 1),
      label + (ratio ? '应在 0 到 1 之间' : `应为 ≥ ${min} 的${integer ? '整数' : '数值'}`))
  } else if (typeof initial === 'boolean') check(typeof value === 'boolean', label + '须为开关值')
  else {
    const safe = s => typeof s === 'string' && s.length <= 32768 && !/\0|\{(?:env|file):/.test(s)
    if (Array.isArray(initial)) check(Array.isArray(value) && value.length <= 128 && value.every(s => safe(s) && s.trim() && !/[\r\n]/.test(s)), '工具模式无效')
    else check(safe(value) && (!value || value.trim()), label + '内容无效')
  }
}

module.exports = { fields, metadata, InputError, check, validate }
