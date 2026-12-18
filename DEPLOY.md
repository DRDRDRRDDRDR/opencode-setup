# 部署本包（Windows）

## 前置

- Windows 10/11 x64
- 已安装 [Bun](https://bun.sh)（插件编译需要）
- Node.js 18+（`retc` 的 npm 依赖需要）

## 一键部署

三种入口，按需要选：

```powershell
# 推荐：下载 CI 产出的离线包，解压后运行（不需要 Bun，不需要联网）
.\install.cmd

# 独立运行：拉源码 + 下载二进制 + 现场编译（需要 Bun 和网络）
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### install.ps1 做了什么

1. 判定运行位置：在仓库里就用当前目录；否则从 GitHub 下载源码包解压到安装目录
2. 若目录里有 `BUILD-INFO.json` 且 `requiresBun: false`，判定为预打包产物，
   跳过 Bun 与编译（离线包走这条路）
3. 调用 `setup.ps1`：替换 `<ROOT>`/`<HOME>`/`<CONFIG>`、写配置、铺技能、
   部署 `AGENTS.md` 与 `opencode-mem.jsonc`、编译插件、装 `agent-purge` 与人格库、
   刷新 `retc` 并安装 `companions/` 下的 GUI 插件
4. 运行包内的 OpenCode Desktop 安装器（NSIS，静默安装，按用户装，不需要管理员）

包里只有 Desktop，不含命令行版。Desktop 自带同一个后台服务。

### 重装已有版本

检测到已安装的 Desktop 时会先问，不会静默覆盖：

```
Existing OpenCode Desktop detected
  installed : 2.4.4
  bundled   : 2.4.4

Same version already installed. Reinstall it? [y/N]
```

- 同版本默认**保留**，直接回车即可
- 选择重装后会再问「是否先卸载旧版」，默认卸载
- 版本不同时问「是否先卸载旧版本，再装包内版本」，默认卸载

无人值守用 `-ReinstallAction`：`ask` / `keep` / `replace` / `over`。

### 配置文件说明

`setup.ps1` 会往配置目录写三样东西：

| 文件 | 作用 |
|---|---|
| `opencode.jsonc` | 主配置。占位符 `<ROOT>` 指向安装目录、`<CONFIG>` 指向配置目录、`<HOME>` 指向用户目录 |
| `opencode-mem.jsonc` | 记忆插件的配置（存储位置、嵌入模型、自动捕获与 dreaming 等） |
| `AGENTS.md` | 全局工作约定，由主配置的 `instructions` 加载，所有 agent 启动时都会读到 |

这三个文件在覆盖前都会自动备份成 `*.bak-<时间戳>`，不会静默丢掉你已有的配置。

安装目录会被写进配置里的绝对插件路径，**装完不要移动**。要换位置用
`-Dest <新路径>` 重装。

### 可选参数

| 参数 | 作用 |
|---|---|
| `-Dest <path>` | 安装目录，默认 `%LOCALAPPDATA%\opencode-setup`（仓库内运行时默认当前目录） |
| `-Tag <tag>` | Desktop 安装器来自哪个 Release，默认 `v2.6.1` |
| `-Branch <name>` | 独立运行时从哪个分支拉源码，默认 `main` |
| `-ConfigDir <path>` | 配置目标目录，默认 `%USERPROFILE%\.config\opencode` |
| `-SkipBuild` | 跳过插件编译（只更新配置时用） |
| `-SkipPurge` | 不装 `agent-purge` 和人格库 |
| `-SkipRetc` | 不装 `retc` |
| `-SkipDesktop` | 只部署配置，不装 Desktop |
| `-ReinstallAction <ask\|keep\|replace\|over>` | 已有安装时的处理方式，默认 `ask` |
| `-SkipVerify` | 跳过 SHA-256 校验（不建议） |
| `-NoBun` | 不自动装 Bun，缺了直接报错 |
| `-KeepSource` | 保留临时目录里的源码包，便于排查 |
| `-Uninstall` | 调卸载器；加 `-PurgeData` 连数据一起删 |

### setup.ps1 的参数

`setup.ps1` 仍是底层脚本，可单独使用：

| 参数 | 作用 |
|---|---|
| `-SkipBuild` | 跳过插件编译 |
| `-SkipPurge` | 不安装 `agent-purge` 和人格库 |
| `-SkipRetc` | 不安装 `retc` |
| `-ConfigDir <path>` | 改配置目标目录（默认 `%USERPROFILE%\.config\opencode`） |

## 手动部署

如果不想跑脚本：

```powershell
# 配置
Copy-Item .\config\opencode.jsonc "$env:USERPROFILE\.config\opencode\opencode.jsonc"
Copy-Item .\config\opencode-mem.jsonc "$env:USERPROFILE\.config\opencode\opencode-mem.jsonc"
Copy-Item .\config\AGENTS.md "$env:USERPROFILE\.config\opencode\AGENTS.md"
Copy-Item .\config\skills\* "$env:USERPROFILE\.config\opencode\skills\" -Recurse

# 本地插件（离线包已编译好，源码安装才需要这一步）
foreach ($p in "opencode-goal-tools","opencode-mcp-connector","opencode-notify-proxy","opencode-providers-hub","opencode-schema-sanitize","opencode-self-restart","retc") {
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

# 替换路径占位符
$cfg = "$env:USERPROFILE\.config\opencode\opencode.jsonc"
(Get-Content $cfg -Raw) -replace '<ROOT>', (Get-Location).Path -replace '<HOME>', $env:USERPROFILE | Set-Content $cfg -Encoding UTF8
```

## 从源码打包离线包

```powershell
# 编译插件 + 下载校验官方 Desktop 安装器 + 打 zip，约 40 秒
powershell -ExecutionPolicy Bypass -File .\scripts\make-bundle.ps1 -Version 2.6.1

# 用本地已有的安装器
powershell -ExecutionPolicy Bypass -File .\scripts\make-bundle.ps1 -Version 2.6.1 -DesktopPath .\opencode-desktop-win-x64.exe
```

产物在 `dist-bundle/`。`BUILD-INFO.json` 记录安装器来源、每个插件版本和
`isUpstream` 标记——用 `-DesktopPath` 传入的包会被标成 `false`，使用者能分辨。

打包最后会跑 `scripts/scan-imports.cjs`，任何解析不到的 import 都会让构建失败。

大文件下载用 `scripts/pget.cjs`（分段并行）。GitHub 的 release CDN 对单连接限速，
275 MB 的 Desktop 安装器单线程只有 10 KB/s 左右，并行 12 路一轮就能下完：

```powershell
node .\scripts\pget.cjs <url> <输出路径> 12 http://127.0.0.1:3067
```

## 启动

从开始菜单或桌面快捷方式打开 **OpenCode Desktop**。安装器会自动建好。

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

**两个 Rune 冒烟脚本需要在插件目录里装过依赖**

`scripts/smoke-rpc-resilience.mjs` 会直接 import `src/index.ts`，因此需要
`@opencode/plugin`、`@deepseek-ai/*`、`dsh-providers-hub` 都在
`plugins/opencode-providers-hub/node_modules` 里。`scripts/smoke-rune-embed.mjs`
还需要 `happy-dom`（devDependency）。在只复制了源码和 dist 的部署目录里直接跑，
以前会抛 `ERR_MODULE_NOT_FOUND`，看不出该做什么。

现在两个脚本都自己处理这件事：

```powershell
cd plugins\opencode-providers-hub
bun install                 # 一次装齐，两个脚本都能跑
node scripts\smoke-rpc-resilience.mjs    # 11/11 passed
node scripts\smoke-rune-embed.mjs        # PASS Rune embed
```

`smoke-rpc-resilience.mjs` 在检测不到 `node_modules` 时会直接打印上面这两条命令
并以 exit 3 退出，不再丢一个模块找不到的堆栈。`smoke-rune-embed.mjs` 缺少
`happy-dom` 时会先在本机和上层目录找，找不到就把 `happy-dom@21.0.4` 拉到一个
临时目录里用，所以没装 devDependency 也能跑；拉不到才报错并给出 `bun add -d happy-dom`。

**bun 全局缓存可能被写坏**

现象是构建或运行时报 `Cannot find module ...`、`_lruCache is not a constructor`
这类与代码无关的错误，而同一份代码此前能通过。根因在 bun 的安装缓存：
每个包解压到 `<name>@<version>@@@1` 目录，目录名就是身份。两次并发安装共用
一个缓存目录时（bun #28062 与 #33962 的修复在 1.4.4 之后），后写入的包会覆盖
先写入的目录，于是 `lru-cache@5.1.1@@@1` 里躺着 11.6.0 的文件，
`@opencode/plugin@2.3.0@@@1` 里是 2.6.1 的 `package.json`。之后每次安装都
从这个坏目录硬链接，错误就出现在离现场很远的地方。

判据很明确：目录名的版本号必须等于目录内 `package.json` 的 `version`。

修复：

```powershell
# 只报告，有坏条目时 exit 1
node scripts/check-bun-cache.mjs

# 删除坏条目；下次 bun install 会重新解压
node scripts/check-bun-cache.mjs --fix
```

`scripts/build-plugins.ps1` 与 `setup.ps1` 在安装依赖前都会自动跑一次
`--fix`，并改用 `bun install --frozen-lockfile`：锁定文件要求的版本装不上
就当场失败，而不是悄悄换成缓存里的另一个版本。手动排查时也可以用
`bun install --no-cache` 强制绕过全局缓存。

**`loop-recover` 的阈值是刻意调低的**

`poolUnitMinChars: 2`，默认 8。实测默认值漏掉三字短句循环。改大之前先确认
你不会遇到短句重复。
