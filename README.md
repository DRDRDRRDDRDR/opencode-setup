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

### 十四个技能

编码、发版、排障相关的可复用流程，例如：

- `windows-powershell-5-1` — 中文 ps1 的编码与执行坑
- `github-release-publish` — 把本地目录发布成仓库并挂 Release
- `text-only-change-proof` — 证明只改了文本
- `smoke-test-evidence` — 交付前必须真跑冒烟测试
- `preflight-four-gates` — 开工前四关

完整列表见 `config/skills/`。

## 快速开始

```powershell
# 解压到任意目录
powershell -ExecutionPolicy Bypass -File .\setup.ps1

# 启动
.\opencode\opencode.exe
```

需要 [Bun](https://bun.sh)（编译插件用）。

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
换成解压目录的绝对路径。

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
├── opencode/
│   └── opencode.exe          便携版二进制
├── config/
│   ├── opencode.jsonc        配置模板（含 <ROOT>/<HOME> 占位符）
│   └── skills/               14 个技能
├── plugins/                  5 个自研插件源码
├── setup.ps1                 一键部署脚本
├── DEPLOY.md                 详细部署说明
└── README.md
```

## 许可

本包的脚本、配置和自研插件为 MIT。

`opencode.exe` 来自 [anomalyco/opencode](https://github.com/anomalyco/opencode)，MIT 许可，
版权归原作者所有。详见 [THIRD-PARTY.md](THIRD-PARTY.md)。
