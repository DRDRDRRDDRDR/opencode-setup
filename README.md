# opencode-setup

一套可直接运行的 OpenCode Desktop 环境，含 Desktop 应用安装器、六个自研插件、十四个技能和一份调好的配置。

整包离线自包含：插件已编译、依赖已随包携带，安装时不需要 Bun、不需要联网构建。

## 装了什么

### OpenCode Desktop

`opencode/opencode-desktop-setup.exe`，官方 Windows 安装器，装好后从开始菜单或桌面快捷方式启动。

包里**不含**命令行版。Desktop 自带同一个后台服务，另装 CLI 只会让包变大。

### 六个自研插件

| 插件 | 作用 |
|---|---|
| `opencode-goal-tools` | 让 agent 能自己设置 goal（内置 `/goal` 只能用户手敲） |
| `opencode-mcp-connector` | MCP 连接器市场，浏览、安装、鉴权、启停 |
| `opencode-providers-hub` | 多账号模型聚合网关，一个 endpoint 聚合全部登录账号 |
| `opencode-schema-sanitize` | 改写工具 schema 里的 `required: null`，兼容严格的 OpenAI 网关 |
| `opencode-self-restart` | 重启后台服务并自动续跑当前会话 |
| `opencode-notify-proxy` | 只给手机通知中继走代理，其余请求保持直连 |

`opencode-notify-proxy` 值得单独说一句：手机通知的中继域名在部分网络下不可达，
而给整个服务设 `HTTP_PROXY` 会把 hub 网关和所有 provider 一起绑到代理客户端上，
代理一关全断。这个插件包装全局 `fetch`，只对中继 origin 注入代理，其它请求原样放行。
Bun 下用官方的每请求 `proxy`，Node 下用 undici 自己的 `fetch` + `ProxyAgent`。

### 五个社区插件

| 插件 | 作用 |
|---|---|
| `opencode-mem` | 跨会话持久记忆 |
| `opencode-mobile-notifications` | iOS 推送通知 |
| `opencode-todolist` | 恢复 V2 移除的 `todowrite` / `todoread` 与 `/todo` |
| `@myoldtime/opencode-session-autotitle` | 中文自适应会话标题 |
| `opencode-loop-recover` | 检测并打断模型重复循环 |

### 看板与人格

| 组件 | 作用 |
|---|---|
| `opencode-board` | 全局 Kanban 看板，9 个 `board_*` 工具让 agent 自己建卡、移卡、从卡开新会话 |
| `agent-purge` | 人格注入，22 个人格文件，每轮按配置改写 system prompt |
| `retc` | 把模型的英文 thinking 实时翻成简体中文，侧栏独立面板 |
| `loop-recover-settings` | `loop-recover` 的设置页（独立 GUI 插件） |

### 十四个技能

编码、发版、排障相关的可复用流程，例如：

- `windows-powershell-5-1` — 中文 ps1 的编码与执行坑
- `github-release-publish` — 把本地目录发布成仓库并挂 Release
- `text-only-change-proof` — 证明只改了文本
- `smoke-test-evidence` — 交付前必须真跑冒烟测试
- `preflight-four-gates` — 开工前四关

完整列表见 `config/skills/`。

## 快速开始

### 方式一：下载离线包（推荐）

到 [Releases](https://github.com/DRDRDRRDDRDR/opencode-setup/releases) 下载
`opencode-setup-<版本>-win-x64.zip`，解压后运行：

```powershell
.\install.cmd
```

这个包由 CI 构建，插件已编译好、运行时依赖已随包携带。**不需要 Bun，不需要联网编译**，
解压即可用。

### 方式二：一行装完（需要 Bun 和网络）

```powershell
irm https://raw.githubusercontent.com/DRDRDRRDDRDR/opencode-setup/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

`install.ps1` 会拉源码、下载 Desktop 安装器（SHA-256 校验）、现场编译插件。

### 方式三：仓库内双击

```powershell
git clone https://github.com/DRDRDRRDDRDR/opencode-setup.git
cd opencode-setup
.\install.cmd
```

`install.cmd` 是双击入口，出错时窗口不会闪退。

### 重装已有版本

如果检测到已安装的 OpenCode Desktop，安装器会停下来问你：

```
Existing OpenCode Desktop detected
  installed : 2.4.4
  bundled   : 2.4.4

Same version already installed. Reinstall it? [y/N]
```

- 同版本时默认**不重装**，直接回车即可保留现有安装
- 选择重装后会继续问「是否先卸载旧版」，默认卸载
- 版本不同时直接问「是否先卸载旧版本，再装包内版本」，默认卸载

无人值守可以用 `-ReinstallAction`：`ask`（默认）/ `keep` / `replace` / `over`。

### 卸载

```powershell
.\uninstall.cmd
```

双击 `uninstall.cmd` 也可以。默认只卸载 OpenCode Desktop 应用，**保留**配置、会话、记忆和人格库。
要连数据一起删：

```powershell
.\uninstall.cmd -PurgeData
```

会先把要删的目录列出来，输入 `YES` 才动手。

### 装完启动

从开始菜单或桌面快捷方式打开 **OpenCode Desktop**。安装器会自动建好。

详见 [DEPLOY.md](DEPLOY.md)。

## 配置里刻意做的事

几处踩过坑后的选择，不是随手写的：

**`loop-recover` 的 `poolUnitMinChars` 设为 2**

默认值是 8，会漏掉「执行。」这类三字循环——实测 14 行短句交替完全不触发。
降到 2 才能拦住，且正常文本不误报。

**MCP token 走 `{file:...}` 引用**

`~/.config/opencode/secrets/<name>` 存明文 token，配置里只写路径。
这样配置文件可以安全提交和分享。

**插件路径用绝对路径**

OpenCode 解析本地插件时对相对路径的支持不稳定，`setup.ps1` 会把 `<ROOT>`
换成解压目录的绝对路径。唯一的例外是 `agent-purge`：它的路径在运行时由
`homedir()` 算出来，所以同一个文件在任何机器上都能用。

**`agent-purge` 的人格库放在配置树之外**

配置在 `~/.config/opencode`，人格库在 `~/.agent-purge`。`setup.ps1` 只负责
把人格文件播种过去。设置环境变量 `AGENT_PURGE_HOME` 可以改到别处。

**`opencode-board` 的 agent 工具要 Desktop 开着**

9 个 `board_*` 工具靠 Desktop 做桥接：看板数据由 Desktop 持有，服务端只转发
RPC 请求。Desktop 关掉，工具就不可用。这是插件作者的设计，不是配置问题。

**`opencode-mem` 的三个关键项**

- `dreaming.enabled: true` — 每 12 小时合并/更新相似记忆，软删除到回收站
- `updateOnCaptureEnabled: true` — 新记忆先跟旧的比对，相似就更新而不是再插一条
- `autoCleanupRetentionDays: 14` — 从默认 30 天降到 14 天

前两项才是控制膨胀的关键，事后清理远不如捕获时去重有效。

## 你需要自己配的

包里**不含任何密钥**。以下自备：

| 项 | 位置 |
|---|---|
| GitHub token | `~/.config/opencode/secrets/github-token` |
| Gitee token | `~/.config/opencode/secrets/gitee-token` |
| Cloudflare | 首次连接走 OAuth |
| 模型 provider | `/connect` 或改 `opencode.jsonc` 的 `providers` 段 |

## 目录结构

```
opencode-setup/
├── install.ps1               一键安装器（自动下载源码与二进制）
├── install.cmd               双击入口
├── opencode/
│   └── opencode-desktop-setup.exe  官方 Desktop 安装器（Release 下载）
├── config/
│   ├── opencode.jsonc        配置模板（含 <ROOT>/<HOME>/<CONFIG> 占位符）
│   ├── opencode-mem.jsonc    记忆插件配置
│   ├── AGENTS.md             全局工作约定（脱敏版，由 instructions 加载）
│   └── skills/               14 个技能
├── plugins/                  7 个插件源码（6 自研 + retc）
├── companions/
│   └── loop-recover-settings loop-recover 的 GUI 设置页
├── purge/
│   ├── agent-purge-v2.ts     人格注入插件
│   └── personas/             22 个人格文件
├── scripts/
│   ├── build-plugins.ps1     编译全部插件（本地与 CI 共用，装依赖前先修 bun 缓存）
│   ├── check-bun-cache.mjs   检测并清理 bun 缓存里版本错位的包目录
│   ├── make-bundle.ps1       产出完整离线包
│   └── scan-imports.cjs      校验依赖闭包，防止打包漏包
├── .github/workflows/
│   ├── build.yml             push/PR 时从零编译校验
│   └── release.yml           打 tag 时产出离线包并发 Release
├── setup.ps1                 底层部署脚本（把模板写进配置目录）
├── DEPLOY.md                 详细部署说明
└── README.md
```

## CI 与发布

两个工作流，职责分开：

**`build.yml`** 在每次 push 和 PR 上跑。它从干净检出开始（没有 `node_modules`、
没有 `dist`），用 `scripts/build-plugins.ps1` 把 7 个插件全部编译一遍，然后校验：
每个插件的入口文件存在、GUI bundle 存在且体积合理、所有 `.ps1` 能解析、
`config/opencode.jsonc` 能解析。这一步保证提交进仓库的东西真的能编译。

**`release.yml`** 在打 `v*` tag（或手动触发）时跑。它编译插件、下载并校验官方
`opencode-windows-x64.zip`、把编译产物和运行时依赖一起打成离线包，然后发到
Release 并回验远端 digest 与本地 SHA-256 一致。

手动触发时可以指定上游 tag 和版本号：

```bash
gh workflow run release.yml -f tag=v2.6.1 -f version=2.6.1
```

### 打包时为什么裁剪 node_modules

`bun install` 会在每个插件目录里放约 200 MB 依赖，7 个插件合计 1.4 GB。其中绝大部分
（`effect`、`@opentelemetry`、`@redis`、`web-streams-polyfill` 等）是 `@opencode/plugin`
自己的依赖，而 `opencode.exe` 里已经内置了它们——扫描二进制能看到 `@opencode/plugin`
出现 125 次、`effect` 出现 3563 次，而 `@deepseek-ai/*` 和 `dsh-providers-hub` 一次都没有。

所以打包只保留宿主**没有**提供的那部分，并按 `dependencies` / `peerDependencies` /
`optionalDependencies` 递归展开。裁剪后整包 165 MB，而不是 1.5 GB。

`scripts/scan-imports.cjs` 是这道工序的安全网：它扫描包内所有 JS 的 bare import，
凡是解析不到包的一律让构建失败。这个检查不是多余的——`dsh-credentials-local` 把
`@deepseek-ai/dsh-atomic-write` 声明成 peer 依赖，只走 `dependencies` 会漏掉，
装完启动才在用户日志里报 `Cannot find package`。

### 依赖装不上时先查 bun 缓存

bun 把每个包解压进全局缓存（默认 `~/.bun/install/cache`，本机被 `.npmrc` 指到
`C:\Users\DR\cache`），目录名 `<name>@<version>@@@1` 就是它的身份。两个安装并发共用一个
缓存时，Windows 上后写入的包会覆盖先写入的目录（bun #28062），于是目录名与内容对不上：
`lru-cache@5.1.1@@@1` 里是 11.6.0，`@opencode/plugin@2.3.0@@@1` 里是 2.6.1 的清单。
之后每次安装都硬链接这个坏目录，报错却是 `Cannot find module` 或
`_lruCache is not a constructor`，离现场很远。

```powershell
node scripts/check-bun-cache.mjs        # 报告，坏条目存在时 exit 1
node scripts/check-bun-cache.mjs --fix  # 删掉坏目录，下次 bun install 重新解压
```

`build-plugins.ps1` 与 `setup.ps1` 已在装依赖前自动执行 `--fix`，并且改用
`bun install --frozen-lockfile`：版本装不上就当场报错，不会再静默换一个版本。

## 许可

本包的脚本、配置和自研插件为 MIT。

`opencode.exe` 来自 [anomalyco/opencode](https://github.com/anomalyco/opencode)，MIT 许可，
版权归原作者所有。详见 [THIRD-PARTY.md](THIRD-PARTY.md)。
