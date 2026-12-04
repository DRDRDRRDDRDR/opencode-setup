# opencode-setup

一套可直接运行的 OpenCode 环境，含便携版二进制、五个自研插件、十四个技能和一份调好的配置。

比桌面版省心：解压即用，不改注册表，不依赖 `%APPDATA%\ai.opencode.desktop`。

## 装了什么

### 便携版 OpenCode 2.4.3

`opencode/opencode.exe`，266 MB 单文件，自带后台服务。不需要单独装 Node 或桌面 App。

### 五个自研插件

| 插件 | 作用 |
|---|---|
| `opencode-goal-tools` | 让 agent 能自己设置 goal（内置 `/goal` 只能用户手敲） |
| `opencode-mcp-connector` | MCP 连接器市场，浏览、安装、鉴权、启停 |
| `opencode-providers-hub` | 多账号模型聚合网关，一个 endpoint 聚合全部登录账号 |
| `opencode-schema-sanitize` | 改写工具 schema 里的 `required: null`，兼容严格的 OpenAI 网关 |
| `opencode-self-restart` | 重启后台服务并自动续跑当前会话 |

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

### 十四个技能

编码、发版、排障相关的可复用流程，例如：

- `windows-powershell-5-1` — 中文 ps1 的编码与执行坑
- `github-release-publish` — 把本地目录发布成仓库并挂 Release
- `text-only-change-proof` — 证明只改了文本
- `smoke-test-evidence` — 交付前必须真跑冒烟测试
- `preflight-four-gates` — 开工前四关

完整列表见 `config/skills/`。

## 快速开始

### 方式一：一行装完（推荐）

```powershell
irm https://raw.githubusercontent.com/DRDRDRRDDRDR/opencode-setup/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

`install.ps1` 会自动完成：拉取仓库源码 → 从 Release 下载便携版二进制（SHA-256 校验）
→ 编译插件 → 写入配置和技能 → 建启动器与快捷方式。

想装在别处：`-Dest D:\opencode`。想保留现有配置先试一下：
`-ConfigDir $env:TEMP\oc-try`。

### 方式二：仓库内双击

```powershell
git clone https://github.com/DRDRDRRDDRDR/opencode-setup.git
cd opencode-setup
.\install.cmd
```

`install.cmd` 就是双击入口，出错时窗口不会闪退。

### 卸载

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

只删快捷方式和 PATH 项；配置目录和人格库会保留，不会悄悄删你的东西。

### 装完启动

```powershell
.\opencode.cmd
```

只需要 [Bun](https://bun.sh)（编译插件用，缺了安装器会自己装）。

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
│   └── opencode.exe          便携版二进制（Release 下载）
├── config/
│   ├── opencode.jsonc        配置模板（含 <ROOT>/<HOME> 占位符）
│   └── skills/               14 个技能
├── plugins/                  6 个插件源码（5 自研 + retc）
├── purge/
│   ├── agent-purge-v2.ts     人格注入插件
│   └── personas/             22 个人格文件
├── setup.ps1                 底层部署脚本（把模板写进配置目录）
├── DEPLOY.md                 详细部署说明
└── README.md
```

## 许可

本包的脚本、配置和自研插件为 MIT。

`opencode.exe` 来自 [anomalyco/opencode](https://github.com/anomalyco/opencode)，MIT 许可，
版权归原作者所有。详见 [THIRD-PARTY.md](THIRD-PARTY.md)。
