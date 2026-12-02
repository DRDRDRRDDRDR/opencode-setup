---
name: github-release-hosts-curl
description: 在 hosts 劫持 + 代理环境下用 curl 推送 GitHub 并发布带资产的 Release
---

# 在 hosts 劫持 + 代理环境下用 curl 推送 GitHub 并发布带资产的 Release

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

- 本机 hosts 把 github.com/api.github.com/uploads.github.com 指向本地加速器，且 HTTP_PROXY/HTTPS_PROXY 已设

## 步骤

1. 先用 GitHub 连接器 create_repository 建仓库（可指定 private=false），或用 git 直接推
2. 从本机凭据取 token：git credential fill（stdin 传 "protocol=https\nhost=github.com\n\n"），取 password= 行，不硬编码
3. 建 Release：curl --proxy $HTTPS_PROXY -X POST https://api.github.com/repos/{owner}/{repo}/releases，body 含 tag_name/name/body/draft:false，用 --data-binary @json文件 避免引号问题
4. 解析响应取 release id；已存在时改用 GET /releases/tags/{tag}
5. 上传资产：curl --proxy -X POST https://uploads.github.com/repos/{owner}/{repo}/releases/{id}/assets?name=FILE -H "Authorization: token TOK" --data-binary @本地文件
6. 校验：GET /releases/{id}/assets，逐项比对 digest 字段（sha256:...）与本地 sha256
7. 替换已有资产：先 DELETE /releases/assets/{asset_id}（注意不是用列表端点拼接），再重新 POST 上传同名文件
8. 推送代码与 tag：git push origin HEAD:main 与 git push origin vX.Y.Z
9. 发布一致性：README 里的大小/哈希/条目数必须与产物同源生成，建议写脚本统一驱动，勿手工替换字符串

## 检查点

- [ ] 每个资产服务端 digest 与本机 SHA256 逐项一致（用 GET /releases/{id}/assets 读 digest 字段比对）

## 成功判据

- Release 页面可见全部资产；GET /releases/{id}/assets 返回的每个 digest 与本地文件的 sha256 完全相同；git push 与 tag push 均 exit 0

## 回滚

- 删除刚建的 Release 与 tag；本地 commit 可用 git reset --soft 回退，资产用 DELETE /releases/assets/{asset_id} 移除

<!-- mem-skill-export-pre-v1 -->
