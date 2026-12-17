# opencode-providers-hub

在 OpenCode V2 里以**兼容方式**运行 DSH 的 providers hub（`dsh-codearts-auth` / `dsh-providers-hub`），
并把 DSH 上已有的账号和凭据全部迁移过来。

Run the DSH providers hub inside OpenCode V2 through a compatibility host, migrate every account and
credential, and expose the hub's model routes as a normal OpenCode provider.

## 它做了什么

1. **迁移数据**：首次加载时，把 `~/.dsh/.credentials.yaml` 和 `~/.dsh/jet-hub/` 复制到
   `~/.config/opencode/providers-hub/`。此后只读写 OpenCode 自己的副本，删掉 DSH 也不影响。
2. **兼容运行**：用一个独立的 cordis 上下文加载真实的 DSH 服务（`dsh-credentials`、
   `dsh-credentials-local`、`dsh-llm`、`dsh-commands`）和 hub 插件本身。账号池、令牌静默续期、
   积分逻辑全部沿用原实现，没有重写。
3. **接入 OpenCode**：hub 会在本机启动一个 OpenAI 兼容网关（默认 `127.0.0.1:18736`）。
   插件按上游渠道把网关模型拆成多个 OpenCode provider（`hub-codearts`、`hub-trae`、`hub-qoder` …），
   模型选择器里就是按提供商分组的样子，和 DSH 原面板一致。迁移时会把网关的「允许局域网访问」
   强制关掉，只监听回环地址。模型清单会缓存到插件存储，OpenCode 启动时先按缓存注册，网关就绪后
   再刷新，所以不会出现「启动后一段时间内没有模型」。
   - 每个模型使用独立的 `family`：选择器按 family 折叠，共用 family 会只剩一行，缺失 family 会整组不显示。
4. **重启友好**：插件重载时新实例复用已在运行的网关，不会抢端口；真正重启服务时随进程回收，
   新进程重新拉起。
5. **管理面板**：设置 → Providers Hub 直接加载**原版 Jet Hub 前端**（`vendor/jet-hub.js`，从
   已安装的 `dsh-providers-hub` 复制）。插件只提供它需要的宿主表面（`__ModuleLoader__`、
   `ctx.slots`、`ctx.connection.rpc.call`），页面、弹窗、登录表单、积分、签到、网关、模型、
   聚合、备份、网络设置全部是上游代码，没有重写。
   - OpenCode 2.6.x 里该面板通过 `ui.embed` 在隔离 Web 嵌入面中运行（见下面「Rune GUI」）。
   - 对外只多补一件上游没有的能力：识图（`luma-mcp`）设置页，以及底部状态条
     （`Slot @ window.bottom`）按渠道列出剩余积分，点击后浮出上游的 `Token 用量` 面板。
6. **Token 用量**：上游把日累计写入 `jet-hub/token-ledger.json`（UTC+8 日界，保留 90 天），
   重启不丢；逐笔明细只在内存里保留最近 500 条，重启清空（上游既定行为）。
   面板里的「导出历史 / 导出明细」在本窗口改走宿主的保存对话框（见下）。
6. **附件**：随宿主一起挂载 `@deepseek-ai/dsh-attachment-local`，图片会落到
   `~/.config/opencode/providers-hub/attachments`，支持图片的模型（网关目录里 `input` 含
   `image` 的那部分）可以直接接收附件；文本模型配合下面的视觉 MCP 使用。

## 安装

```bash
git clone https://github.com/DRDRDRRDDRDR/opencode-providers-hub
cd opencode-providers-hub
bun install
```

在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 里加一行本地路径：

```jsonc
{
  "plugins": [
    "C:/Users/you/opencode-providers-hub"
  ]
}
```

然后 `opencode reload`。首次加载会复制凭据，几秒后模型列表里出现 `Providers Hub`。

## 数据与凭据

| 位置 | 内容 |
| --- | --- |
| `~/.config/opencode/providers-hub/.credentials.yaml` | DSH 凭据仓库（账号 token、API key） |
| `~/.config/opencode/providers-hub/jet-hub/` | 账号池、刷新日志、token 账本、选择偏好 |
| `~/.config/opencode/providers-hub/openai-gateway/api-key` | 本机网关的访问密钥（自动生成） |

迁移只读 DSH 原文件，不修改、不删除。想重新导入时删掉
`~/.config/opencode/providers-hub` 再 reload 即可。

> 这些文件是明文凭据，和 DSH 原来一样。不要把 `~/.config/opencode/providers-hub` 提交到仓库。

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PROVIDERS_HUB_PORT` | `18736` | 本机网关端口 |

可以在 `opencode.jsonc` 的 `experimental` 或启动脚本里设置。端口被别的程序占用时，日志会出现
`gateway did not become ready`。

## 验证

```bash
opencode models | grep ^hub-      # 按渠道列出的模型
opencode run -m hub-trae/Doubao-Seed-Code "只回复两个字：你好"
```

`scripts/probe.ts` 可以脱离 OpenCode 单独启动 hub，检查 provider 路由数量；
`scripts/probe-sweep.ts` 会逐个渠道发一条最小请求，报告哪些账号还有效。

## 附件与视觉

- **支持图片的模型**（网关 `/v1/models` 里 `input` 含 `image`）可以直接接收 OpenCode 附件。
  插件已挂载 DSH 的附件服务，图片持久化在 `~/.config/opencode/providers-hub/attachments`。
- **纯文本模型**需要一个视觉桥。插件内置并托管 [`luma-mcp`](https://github.com/JochenYang/luma-mcp)
  （MIT），把它的 `custom` provider 指向本机网关，复用 hub 里已有的视觉模型。视觉模型在
  **设置 → Providers Hub → 识图** 里切换，列表来自网关中声明 `image` 输入的模型（当前 233 个），
  切换后 MCP 服务会自动重启。默认 `buddy/glm-5.3-flash`。
  运行需要系统里有 `node`（luma-mcp 的 sharp 依赖不走 Bun）。
  同类方案还有 [`vision-tool`](https://github.com/farhanic017/vision-tool)（GPL-3.0，自带 OpenCode 集成）
  和 [`Qwen-MM-Plugins`](https://github.com/QwenLM/Qwen-MM-Plugins)（Apache-2.0，官方、支持 OpenCode）。

## 验证

```bash
bun run verify     # 原版前端：槽位注册 + 真实 DOM 渲染 + 逐页签点击 + 备份导入链路
bun run scripts/smoke-full.ts     # 只读 RPC 烟测
bun run scripts/smoke.ts          # 可回滚写操作烟测
```

`bun run verify` 会在 happy-dom 里加载 `vendor/jet-hub.js`，对着真实的 hub 渲染整页，
点开每个页签和渠道行，并统计 RPC 失败与渲染错误。最近一次结果：首屏 461 字符、
页签全部切换正常（聚合 +2533 / 网关 +3716 / 用量 +8370）、17 个 RPC、0 失败、0 渲染错误。

`verify-import-ui.ts` 单独覆盖备份导入：定位到设置里的「备份」页，点击「恢复」，
断言宿主的原生文件选择器被调用、文件读回、上游弹出导入对话框。

## 与 DSH 的差异

| 位置 | DSH | 这里 |
| --- | --- | --- |
| 面板 | `settings.section` / 侧栏 | OpenCode 设置页，加载同一份上游前端 |
| 额度徽标 | `conversation.input.right` 插槽 | `Slot @ window.bottom` 底部状态条；点开是上游 `Token 用量` 弹层 |
| 原生文件选择 | `<input type="file">.click()` | `ctx.desktop.pick` + `readFile` RPC |
| CSV 导出 | `<a download href="blob:…">` 点击 | 拦截该点击，改走 `ctx.system.save` |
| 样式 token | `--dsw-alias-*` | `hub-theme.ts` 映射到 OpenCode 变量 |
| 界面文案 | 「重启 DSH」等 | 展示层改写为 OpenCode（`labels.ts`，不动逻辑；`DSH_*` 环境变量名保留） |

## 已知限制

- **登录方式**：登录面直接来自上游，26 个渠道都能打开（API Key / 扫码 / 验证码 / Cookie /
  浏览器授权 / 直接授权）。授权码或 Cookie 类渠道需要在其表单里粘贴一次。
- **账号失效不会自动复活**：DSH 里已经过期的 refresh token（例如 CodeArts 的
  `refresh code has expired`）迁移过来仍然过期，重新登录一次即可。
- **聚合渠道的「实际渠道」在网关模式下为空**：上游只在 `aggregate-adapter` 的 `dispatch()`
  成功后记录本次走了哪个渠道，而 OpenAI 网关直接按路由调用、绕过 `dispatch()`，所以聚合模型
  的徽标只显示「待首次请求」。这是上游行为，底部状态条不依赖它（直接读 `credits.balances`）。
- **单一网关**：固定端口（`18736`）。同一台机器多个 OpenCode location 会共享第一个实例的网关；
  每个渠道的 provider ID 固定为 `hub-<渠道>`。
- 依赖 `dsh-providers-hub@2.42.261201`（上游已从 `dsh-codearts-auth` 改名）。
- **与 DSH 解耦未完成**：首次加载仍会从 `~/.dsh` 复制一次凭据与状态；迁移完成后不再读它，
  但「一次也不读」这一步还没做（见 `任务单.md` 的待办）。

## 数据目录（容易踩的坑）

上游把所有状态放在「基目录 + `jet-hub/`」下，基目录的解析顺序是：

```
DSH_JET_HUB_STATE_DIR > profileContext.home > DSH_HOME > ~/.dsh
```

插件因此把 `DSH_JET_HUB_STATE_DIR` 设成 `~/.config/opencode/providers-hub`（**基目录**）。
如果再往里加一层 `jet-hub`，上游会拼成 `jet-hub/jet-hub/`，然后在空目录里启动：
账号 0 个、历史 0 天、网关密钥另生成一把，面板看起来「用不了了」。
`scripts/verify-state-dir.ts` 就是盯这件事的回归测试（含 `profileContext.home` 抢优先级的情况）。

## Rune GUI（OpenCode 2.6.1）

OpenCode 2.6.x 的桌面端不再运行 Electron/SolidJS GUI 插件，改用 Psychoscript 的 `plugin.toml` 清单与隔离 Web 嵌入面。本仓库的 Rune 入口在 `rune/`：

| 文件 | 作用 |
| --- | --- |
| `rune/plugin.toml` | 清单：`entry = "init.js"`，能力 `server-write`、`workspace-write`、`embeds` |
| `rune/init.js` | 注册 `Providers Hub` 设置页、全屏对话框与「管理 Providers Hub」命令；负责 RPC、主题、保存/打开外链桥接 |
| `rune/web.js` | 嵌入页的样式、模块加载前置脚本、挂载脚本（确认框/提示框/外链/文件选择/下载桥接） |
| `rune/embed-runtime.js` | 构建产物：压缩后的 React 19 + ReactDOM 运行时 |
| `rune/embed-bundle.js` | 构建产物：`vendor/jet-hub.js`，把同步 `confirm/alert/window.open` 换成宿主异步桥接 |

打开「设置 → Providers Hub」时，插件用 `ui.embed` 在全屏对话框里挂载**原版 Jet Hub 界面**（账号、积分、模型、聚合、网关、备份、用量、网络与设置全部是上游代码）。设置页里的「识图」条目保留原生实现，因为上游客户端没有识图页。

```bash
node scripts/build-rune-embed.mjs     # 重新生成 rune/embed-runtime.js 与 rune/embed-bundle.js
node scripts/smoke-rune.mjs           # 插件宿主侧桥接回归
node scripts/smoke-rune-embed.mjs     # 在 happy-dom 中挂载原版界面并跑 RPC
```

`rune/` 下的文件按 Psychoscript 的 CommonJS 约定书写（`require` / `module.exports`）；`web.js` 只用字符串，避免与外层模板字符串冲突。

## 开发

```bash
bun install
bun run typecheck
bun run build      # 构建旧版设置页 dist/gui-experimental.cjs（OpenCode 2.6.x 不再加载）
```

服务端源码 `src/index.ts`、`src/rpc.ts`；Rune GUI 在 `rune/`，旧版设置页在 `src/gui/`。OpenCode 直接加载服务端
TypeScript，Rune GUI 由 `node scripts/build-rune-embed.mjs` 生成嵌入资源后加载。

## License

MIT
