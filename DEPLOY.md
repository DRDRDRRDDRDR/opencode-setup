# 部署本包（Windows）

## 前置

- Windows 10/11 x64
- 已安装 [Bun](https://bun.sh)（插件编译需要）

## 一键部署

```powershell
# 1. 解压到任意目录，例如 C:\opencode-setup
# 2. 在解压目录运行：
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

脚本会做四件事：

1. 把配置里的 `<ROOT>` 和 `<HOME>` 换成真实绝对路径
2. 把 `config/opencode.jsonc` 复制到 `%USERPROFILE%\.config\opencode\`
3. 把 `config/skills/` 复制过去
4. 为四个本地插件执行 `bun install` 和 `bun run build`

## 手动部署

如果不想跑脚本：

```powershell
# 配置
Copy-Item .\config\opencode.jsonc "$env:USERPROFILE\.config\opencode\opencode.jsonc"
Copy-Item .\config\skills\* "$env:USERPROFILE\.config\opencode\skills\" -Recurse

# 插件
foreach ($p in "opencode-goal-tools","opencode-mcp-connector","opencode-providers-hub","opencode-schema-sanitize","opencode-self-restart") {
  Push-Location ".\plugins\$p"
  bun install
  bun run build
  Pop-Location
}

# 替换路径占位符
$cfg = "$env:USERPROFILE\.config\opencode\opencode.jsonc"
(Get-Content $cfg -Raw) -replace '<ROOT>', (Get-Location).Path -replace '<HOME>', $env:USERPROFILE | Set-Content $cfg -Encoding UTF8
```

## 启动

```powershell
.\opencode\opencode.exe
```

便携版自带服务，不依赖桌面 App。

## 需要你自己配的

配置里**不含任何密钥**，以下需要自备：

| 项 | 位置 | 说明 |
|---|---|---|
| GitHub token | `~/.config/opencode/secrets/github-token` | 纯文本，只填 token 本身 |
| Gitee token | `~/.config/opencode/secrets/gitee-token` | 同上 |
| Cloudflare | OAuth | 首次连接时浏览器授权 |
| 模型 provider | `/connect` | 或改 `opencode.jsonc` 的 `providers` 段 |
