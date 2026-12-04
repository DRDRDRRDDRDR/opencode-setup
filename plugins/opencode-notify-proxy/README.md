# opencode-notify-proxy

只给手机通知中继走代理，其它请求保持直连。

## 为什么

`opencode-mobile-notifications` 把推送 POST 到
`https://opencode-notify-relay.anomalyco.workers.dev`，这个域名在本机被墙。

早先的修法是给整个 OpenCode 服务进程设 `HTTP_PROXY` / `HTTPS_PROXY`，
那会把 hub 网关、所有 provider、MCP 一起绑在代理客户端上：代理一关，全部断。

这个插件改成按请求定向：只对白名单 origin 注入代理，其它请求原样放行。
不改环境变量，不动全局 dispatcher。

## 配置

在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 里：

```jsonc
{
  "package": "C:/Users/DR/opencode/opencode-notify-proxy",
  "options": {
    "proxy": "http://127.0.0.1:3067",
    "origins": ["https://opencode-notify-relay.anomalyco.workers.dev"]
  }
}
```

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `proxy` | `http://127.0.0.1:3067` | 通知中继的出口代理；填 `direct` 或空串即关闭 |
| `origins` | 官方中继域 | 需要走代理的 origin 白名单 |

也可以不写 `proxy`，改用环境变量 `NOTIFY_PROXY`。

## 两种运行时

- **Bun**：`fetch(url, { proxy })`，官方支持的每请求代理。
- **Node**：用 undici 自己的 `fetch` + `ProxyAgent`。不能把外部 dispatcher 塞给
  内置 fetch（handler 契约不同源，会抛 `UND_ERR_INVALID_ARG`）。

## 行为

- 只影响命中 `origins` 的请求；其余请求走原始 fetch，零开销。
- 调用方自己传了 `proxy` / `dispatcher` 时不覆盖。
- 插件重载先还原再包装，全局 fetch 始终只有一层；卸载时还原。
- undici 不可用时只跳过代理并记一条日志，不会让请求失败。

## 验证

```bash
bun run build
bun verify-plugin.mjs   # 中继 200、其它站点直连、卸载后还原
```

## License

MIT
