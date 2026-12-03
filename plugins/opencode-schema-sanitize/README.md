# opencode-schema-sanitize

OpenCode V2 插件：把发往模型的工具 JSON Schema 里的 `required: null` 改写成 `required: []`。

## 解决什么问题

严格的 OpenAI 兼容网关会拒绝不合规的 JSON Schema。典型的报错是：

```
Invalid schema for function 'X': at '/required': null is not of type "array"
```

OpenCode 序列化某些工具时（对象类型、没有 `required` 字段的 schema）会输出
`"required": null`。`null` 不是数组，网关直接 400，整个请求失败。

这个插件在请求出站前改写，把 `required: null` 变成 `required: []`。语义完全等价，
但符合 JSON Schema 规范。

## 改动范围

只改**出站请求里的工具定义**，不动：

- 持久化的配置
- 会话历史
- 磁盘上的任何文件

改写点覆盖三个钩子：`context`、`generate`、`compaction`。

具体规则：

| 输入 | 输出 |
|---|---|
| `required: null` | `required: []` |
| `required: undefined` | `required: []` |
| `required: [非字符串项]` | 过滤掉非字符串项 |
| `type: "object"` 且有 `properties` 但无 `required` | 补上 `required: []` |

递归处理嵌套 schema，用 `WeakSet` 防循环引用。

## 安装

```jsonc
{
  "plugins": ["<绝对路径>/opencode-schema-sanitize"]
}
```

或从 npm：

```jsonc
{
  "plugins": ["opencode-schema-sanitize"]
}
```

## 调试日志

默认写到 `<临时目录>/opencode-schema-sanitize.log`。

用环境变量改位置：

```powershell
$env:SCHEMA_SANITIZE_LOG = "D:\logs\schema.log"
```

日志是尽力而为的：写不进去也不会影响钩子执行。

## 什么时候需要它

用 AgentRouter、或任何自建严格 OpenAI 兼容网关时。直连 Anthropic / OpenAI 官方
端点通常不需要，但装了也无害（没有 `required: null` 就没有改写）。

## 许可

MIT
