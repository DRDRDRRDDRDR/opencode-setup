---
name: github-release-publish
description: 用本机 git 凭据把本地目录发布成公开 GitHub 仓库并挂 Release 资产
---

# 用本机 git 凭据把本地目录发布成公开 GitHub 仓库并挂 Release 资产

> **⚠️ 使用约束（必读）**
>

>
> 1. **附带程序仅供参考**：本目录下的脚本（如 `.py`）是**当时那次工作用过的程序**，
>    **不是可直接调用的工具**。它们可能依赖当时的路径、环境变量、数据格式或版本。
> 2. **场景根本不同时 → 只做迁移，不要直接运行**：若当前任务与下方「来源」描述的场景
>    **有根本差异**，请把附带的程序**当作思路参考**，按当前场景**重写**，而不是直接执行。
> 3. **跨项目使用须先核对**：本技能的「适用项目」若与当前项目**不一致**，
>    **一律只作参考**，不得直接套用其路径、命令与判据。
> 4. **高风险步骤需人工确认**：涉及删除、发布、付费、外部发送等动作，必须先向用户复述确认。

## 何时适用

- 本机 git 已配置 credential helper 且存有 github.com 凭据
- 已确认目标仓库名与可见性（公开/私有）
- 发布目录内容已通过本地哈希自检

## 步骤

1. 组装发布目录：载荷文件 + 安装脚本 + README.md + SHA256SUMS.txt + docs/；安装脚本若要自带哈希常量，改完必须同步更新该常量
2. 在发布目录 git init -b main → git add -A → git -c core.autocrlf=false commit -m "<标题+要点>"
3. 用 create_repository 建仓，private=false 即公开
4. git remote add origin https://github.com/<owner>/<repo>.git → git push -u origin main
5. 核对：git ls-remote --heads origin 的 SHA 必须等于 git rev-parse HEAD
6. 校验公开性：web_fetch https://github.com/<owner>/<repo> 应 HTTP 200；REST API 匿名调用会 403，需带令牌
7. 打包 zip（排除 .git），记录其 SHA256 备用
8. 取令牌：$cred = "protocol=https`nhost=github.com`n`n" | git credential fill，取 password= 行的值，全程不打印
9. 建 Release：POST https://api.github.com/repos/{o}/{r}/releases，body 先 ConvertTo-Json 再 [Text.Encoding]::UTF8.GetBytes 发送，ContentType 用 "application/json; charset=utf-8"（含中文必须这样发）
10. 传资产：POST https://uploads.github.com/repos/{o}/{r}/releases/{id}/assets?name=<文件名> -InFile <zip> -ContentType application/zip
11. 端到端验证：匿名下载该资产，SHA256 必须与本地一致；再解包逐文件比对载荷哈希

## 检查点

- [ ] PowerShell 5.1 下含中文字面量的脚本必须写为 UTF-8 WITH BOM，否则按 GBK 解码报错
- [ ] 令牌只从 git credential manager 取，绝不打印到输出或日志
- [ ] 发布属对外动作，执行前向用户复述确认
- [ ] 安装脚本内嵌哈希常量时，改载荷后必须同步更新，否则 verify/install 会判失败

## 成功判据

- 远端 refs/heads/main 的 SHA 与本地 HEAD 一致
- 匿名 web_fetch 仓库页返回 HTTP 200，且带令牌的 API 返回 private=false / visibility=public
- 匿名下载 release 资产的 SHA256 与本地构建完全一致
- 解包后各载荷文件哈希与 SHA256SUMS.txt 逐条匹配

## 回滚

- 误建仓库：DELETE /repos/{o}/{r} 或网页 Settings → Delete this repository
- 误建 Release：DELETE /repos/{o}/{r}/releases/{id}
- 资产传错：DELETE /repos/{o}/{r}/releases/assets/{asset_id} 后重新上传
- 本地改动：发布目录的 .git 可删除重建，载荷文件由源目录重新同步

<!-- mem-skill-export-pre-v1 -->
