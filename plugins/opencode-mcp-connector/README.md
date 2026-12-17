# MCP Connector for OpenCode

A marketplace and manager for [Model Context Protocol](https://modelcontextprotocol.io) servers inside OpenCode Desktop.

Browse a curated catalog, install a connector with one click, paste the credentials it needs, sign in with OAuth, then enable, disable or remove it again — without editing `opencode.json` by hand.

> Version `0.2.0` targets OpenCode `2.6.1` and Psychoscript contract `1.21`. See the [GUI plugin guide](https://opencode.ai/docs/build/plugins/gui) and [versioned API](https://github.com/anomalyco/opencode/blob/v2.6.1/packages/desktop/crates/opencode-plugin-spec/docs/api.md).

## Features

- **Catalog** — 140+ ready-to-use connectors, searchable and grouped by category (research, finance, developer tools, office, legal, design, …).
- **One-click install** — pick which servers of a multi-server connector you want; the plugin writes a valid OpenCode MCP config for each.
- **Credentials** — single API key, bearer token, or multiple named fields (App ID / Secret, URL / user / token, …), mapped to the right header or environment variable.
- **OAuth** — OAuth 2.0 PKCE connectors are installed with an empty `oauth` block and handed off to OpenCode's native connect flow, which opens the browser and stores the token.
- **Native integration** — installed servers show up in the normal **Extensions → MCP** page, because the plugin owns them through OpenCode's MCP transform instead of a private registry.
- **Side panel** — a compact list of installed servers with sign-in and on/off switches, plus a button to open the full market.
- **Optional titlebar pill** — jump straight to the market from the titlebar.
- **English and Chinese** UI, following the app locale.
- **Custom registry** — point the plugin at your own catalog URL; responses are cached for six hours and fall back to the stale cache when the network fails.

## How it works

OpenCode already ships an MCP runtime and an **Extensions → MCP** page. This plugin deliberately does **not** re-implement that runtime. It adds the missing layer on top:

1. The server part fetches a JSON catalog and normalizes it into connectors and servers.
2. When you install, it turns the selected servers plus your credentials into `Mcp.ServerConfig` objects.
3. It registers those configs with `ctx.mcp.transform(...)`, so OpenCode treats them as native MCP servers and lists them in the normal MCP page.
4. Install records are persisted in plugin storage; the transform is replayed on every MCP reload.
5. Toggling writes `disabled: true/false`; removing deletes the record and reloads MCP.
6. For OAuth servers the window resolves the MCP integration, starts OpenCode’s OAuth flow, opens the browser and waits for the native callback before reconnecting MCP.

The plugin never touches a server it did not install. Pre-existing servers are shown as read-only "external" entries.

## Install

Add the plugin to your **global** OpenCode config, `~/.config/opencode/opencode.jsonc` (OpenCode Desktop does not read `cli.json`):

```jsonc
{
  "plugins": ["opencode-mcp-connector"]
}
```

Or, while developing, point at the folder:

```jsonc
{
  "plugins": ["C:/Users/you/opencode-mcp-connector"]
}
```

Enable the plugin in Desktop when prompted. The GUI requests `server-write` for RPC, OAuth and MCP actions. Settings → Extensions → Plugins offers Reload. Existing server records use the same `installs.v1` key. Reapply custom registry and titlebar preferences in the new Desktop UI.

## Usage

- Open **Settings → MCP Connector** to browse the market and manage installed servers.
- Or open the **MCP Connector** panel from the side panel's **+** menu.
- Commands: **MCP Connector: Toggle panel** and **MCP Connector: Open market**.

Installing:

1. Click a card to open the connector.
2. Choose the servers you want (multi-server connectors).
3. Fill in any credentials the connector asks for.
4. Click **Install**. OAuth connectors continue straight into the browser sign-in.

After that, manage the server from the installed list or the side panel. It also appears in **Extensions → MCP**.

## Auth mapping

| Registry mode | OpenCode config |
| --- | --- |
| `none` | No auth fields |
| `bearer` | `Authorization: Bearer <token>` (or the server's `headerCredentialBindings`) |
| `api-key` | `<apiKeyHeader or Authorization>: <key>` for remote, env for stdio |
| `oauth2-pkce` | `oauth: {}` — OpenCode runs the PKCE flow |

For stdio servers, credentials are written to the environment through `credentialBindings`. For remote servers they become headers through `headerCredentialBindings` or the mode defaults.

## Registry

Default catalog:

```
https://cdn.jsdelivr.net/gh/duhu2000/dsh-mcp-connector-registry@main/catalog.json
```

The catalog format is the shared connector registry used by the DSH ecosystem. Change the URL under **Settings → MCP Connector → Connector catalog** and press Confirm. A failed refresh keeps the last good catalog for that URL and shows a warning. Only install connectors from sources you trust. Check remote URLs and local commands before installing.

## Develop

```sh
bun install
bun run dev        # watch GUI types
bun run typecheck  # check server and GUI against the SDK
bun test           # isolated GUI and server behavior tests
bun run build      # typecheck and test, no bundling
```

Desktop loads CommonJS sources directly. Use `--plugin-hot` for development or Reload after edits.

### Project layout

```
src/
├── index.ts              Server part: Plugin.define, install records, ctx.mcp.transform, RPC methods
├── rpc.ts                RPC contract shared by server and window
├── types.ts              Wire types for catalog, installs and status
├── constants.ts          Default registry URL
├── catalog/
│   ├── source.ts         Fetch, 6h cache, stale fallback
│   └── normalize.ts      Registry parsing, credential fields, MCP config building
gui/
├── plugin.toml           ./gui-experimental entry, capabilities and stores
├── app.js                Help menu
├── init.js               Panel, settings, marketplace, commands and titlebar
├── dialog.js             Connector details, credentials, install/login
├── client.js             RPC, native OAuth and connection retry
└── locales/{en,zh}.json  Copy
```

## Publish

```sh
bun run build
npm publish
```

Users then add the package name to `plugins` in their `opencode.json(c)`; there is no separate GUI install step.

## License

MIT

---

# 中文简介

OpenCode Desktop 的 MCP 市场与管理插件：浏览目录、一键安装、填写凭据、OAuth 登录、启停与删除 MCP 服务器，全部在图形界面完成。

它复用 OpenCode 原生 MCP 运行时，只补充「目录 / 安装 / 授权」这一层，安装后的服务器会出现在原生 **扩展 → MCP** 页面。默认目录来自公开的 DSH 连接器 registry，可在设置中替换；目录缓存 6 小时，网络失败时回退到旧缓存。

将插件加入全局 `~/.config/opencode/opencode.jsonc` 的 `plugins`，在 OpenCode Desktop 2.6.1 中确认启用并授予 `server-write` 权限，然后在 **设置 → MCP 连接器** 中浏览市场。升级后沿用原有安装记录，自定义目录地址与标题栏开关请在新版设置中重新选择。
