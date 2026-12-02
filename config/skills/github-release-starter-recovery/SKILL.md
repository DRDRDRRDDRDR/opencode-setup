---
name: github-release-starter-recovery
description: GitHub Release 大资产上传失败（HTTP=000/100 留下 state=starter）的清理与重传
---

# GitHub Release 大资产上传失败（HTTP=000/100 留下 state=starter）的清理与重传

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

- 本机 hosts 把 github.com / api.github.com / uploads.github.com 指向本地加速器，需走 curl.exe --proxy http://127.0.0.1:9549
- Release 已创建并拿到 release id
- token 取自 git credential fill（勿硬编码）

## 步骤

1. 列出资产确认状态：GET /repos/{owner}/{repo}/releases/{rid}/assets，找 state != "uploaded" 的条目（典型是 state="starter"，即上传开始了但没完成）
2. 若有 starter 资产：先 DELETE /repos/{owner}/{repo}/releases/assets/{asset_id}（同名 starter 会挡住重传，必须删掉；注意 asset_id 取自列表端点，不要自己拼 URL）
3. 改用「逐个资产串行上传 + 单资产内重试」：每次只 POST 一个 --data-binary @文件 到 https://uploads.github.com/repos/{owner}/{repo}/releases/{rid}/assets?name={name}，失败后 sleep 5 秒再试同一资产
4. 最多重试 3 次；若返回 422（已存在）也停止重试，交给最终判据裁定
5. 全部传完后重新拉资产列表，以「state == 'uploaded' 且 digest（去掉 sha256: 前缀）等于本地文件 SHA256」为唯一判据，逐项打印 MATCH/MISMATCH
6. 同时核验 release 元数据未被编码破坏：按 bytes 捕获 API 响应，显式 decode('utf-8')，比对发布名与期望串完全相等、且正文内 U+FFFD 计数为 0

## 检查点

- [ ] 重传前必须确认 starter 资产已删除成功（DELETE 返回 204）——只重传不删会一直 422/挡住
- [ ] 不能用「HTTP=100」当成功判据：100 是 Continue，请求体还没发完；只有 200/201 才算落地
- [ ] curl 输出不要用 errors='replace' 捕获后直接打印——GBK 控制台会把正常中文变成 U+FFFD 并可能抛 UnicodeEncodeError，误判成服务端乱码

## 成功判据

- 所有目标资产的 state 均为 uploaded，且每项服务端 digest 与本地 SHA256 逐字符相等（脚本 exit 0）
- 发布名与正文的字节级核验通过：NAME_EXACT_MATCH = True、U+FFFD = 0
- 不再出现 state=starter 的残留资产

## 回滚

- 若某资产反复失败：DELETE 掉该资产的残留条目后重新 POST；仍失败则删除整个 Release（DELETE /repos/{owner}/{repo}/releases/{id}）重新走一遍创建+上传
- 已成功上传的资产不要重复 DELETE，避免影响其它已校验通过的项

<!-- mem-skill-export-pre-v1 -->
