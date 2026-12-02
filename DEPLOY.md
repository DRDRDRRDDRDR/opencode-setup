# 部署本包（Windows）

## 前置

- Windows 10/11 x64
- 已安装 [Bun](https://bun.sh)（插件编译需要）
- Node.js 18+（`retc` 的 npm 依赖需要）

## 一键部署

```powershell
# 1. 解压到任意目录，例如 C:\opencode-setup
# 2. 在解压目录运行：
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

脚本会做五件事：

1. 把配置里的 `<ROOT>` 和 `<HOME>` 换成真实绝对路径
2. 把 `config/opencode.jsonc` 复制到 `%USERPROFILE%\.config\opencode\`
3. 把 `config/skills/` 复制过去
4. 为五个本地插件执行 `bun install` 和 `bun run build`
5. 安装 `agent-purge`（插件进配置目录，人格库进 `~/.agent-purge`），
   并 npm 安装 `retc` 的依赖

可选参数：

| 参数 | 作用 |
|---|---|
| `-SkipBuild` | 跳过插件编译（用于只更新配置） |
| `-SkipPurge` | 不安装 `agent-purge` 和人格库 |
| `-SkipRetc` | 不安装 `retc` |
| `-ConfigDir <path>` | 改配置目标目录（默认 `%USERPROFILE%\.config\opencode`） |

## 手动部署

如果不想跑脚本：

```powershell
# 配置
Copy-Item .\config\opencode.jsonc "$env:USERPROFILE\.config\opencode\opencode.jsonc"
Copy-Item .\config\skills\* "$env:USERPROFILE\.config\opencode\skills\" -Recurse

# 本地插件
foreach ($p in "opencode-goal-tools","opencode-mcp-connector","opencode-providers-hub","opencode-schema-sanitize","opencode-self-restart") {
  Push-Location ".\plugins\$p"
  bun install
  bun run build
  Pop-Location
}

# agent-purge
Copy-Item .\purge\agent-purge-v2.ts "$env:USERPROFILE\.config\opencode\plugins\" -Force
New-Item -ItemType Directory -Force "$env:USERPROFILE\.agent-purge\personas" | Out-Null
Copy-Item .\purge\personas\*.md "$env:USERPROFILE\.agent-purge\personas\" -Force
Copy-Item .\purge\state.json "$env:USERPROFILE\.agent-purge\state.json" -Force

# retc
Copy-Item .\plugins\retc "$env:USERPROFILE\.config\opencode\plugins\retc" -Recurse
Push-Location "$env:USERPROFILE\.config\opencode\plugins\retc"
npm install
Pop-Location

# 替换路径占位符
$cfg = "$env:USERPROFILE\.config\opencode\opencode.jsonc"
(Get-Content $cfg -Raw) -replace '<ROOT>', (Get-Location).Path -replace '<HOME>', $env:USERPROFILE | Set-Content $cfg -Encoding UTF8
```

## 启动

```powershell
.\opencode\opencode.exe
```

便携版自带服务，不依赖桌面 App。

## 三个需要桌面版的插件

以下插件在服务端加载，但功能要靠 OpenCode Desktop 才能完整：

| 插件 | 依赖点 |
|---|---|
| `opencode-board` | 看板数据由 Desktop 持有，9 个 `board_*` 工具经 Desktop 桥接 |
| `retc` | 侧栏面板是 Desktop GUI，纯服务端无界面 |
| `agent-purge` | 只改 system prompt，服务端可用，不需要 Desktop |

## 需要你自己配的

配置里**不含任何密钥**，以下需要自备：

| 项 | 位置 | 说明 |
|---|---|---|
| GitHub token | `~/.config/opencode/secrets/github-token` | 纯文本，只填 token 本身 |
| Gitee token | `~/.config/opencode/secrets/gitee-token` | 同上 |
| Cloudflare | OAuth | 首次连接时浏览器授权 |
| 模型 provider | `/connect` | 或改 `opencode.jsonc` 的 `providers` 段 |

## 已知限制

**`opencode-providers-hub` 的 node_modules 不随仓库分发**

它的 `sharp` 依赖含 18MB 的 `libvips` 原生库，且 bun 用硬链接缓存。这些文件
由 `setup.ps1` 的 `bun install` 现场生成，不进仓库。如果安装后该插件报错，
进 `plugins/opencode-providers-hub` 手动跑一次 `bun install`。

**`loop-recover` 的阈值是刻意调低的**

`poolUnitMinChars: 2`，默认 8。实测默认值漏掉三字短句循环。改大之前先确认
你不会遇到短句重复。
