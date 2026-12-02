---
name: windows-powershell-5-1
description: 在 Windows PowerShell 5.1 上编写/测试含中文的 .ps1 脚本
---

# 在 Windows PowerShell 5.1 上编写/测试含中文的 .ps1 脚本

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

- 目标机器用 Windows PowerShell 5.1（powershell.exe，非 pwsh）；脚本内含非 ASCII（中文）字符串字面量

## 步骤

1. 脚本文件一律写为 UTF-8 WITH BOM（PS 5.1 无 BOM 时按系统 ANSI/GBK 解码，中文变乱码，且乱码可能产生 `?` 提前终止字符串并报 The string is missing the terminator）
2. 用 Python 写盘并显式前置 b"\xef\xbb\xbf"；通用 edit/write 工具重写文件后会丢 BOM，改完必须重新补 BOM
3. 避免 Start-Process 做带重定向的子进程调用（本机环境同时存在 NO_PROXY 与 no_proxy，Start-Process 构造大小写不敏感字典会抛 Item has already been added）
4. 改用 cmd /c "powershell <args> > out.txt 2> err.txt < in.txt" 并读 $LASTEXITCODE
5. 读取子进程重定向输出用 [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($p))，不要用 Get-Content（PS 5.1 默认按 ANSI 解码 UTF-8 输出，中文变 mojibake 导致 -match 断言假失败）
6. 断言优先用 SHA256/长度等 ASCII 可比对量；中文断言必须走上面的 UTF-8 读取函数

## 检查点

- [ ] 写盘后校验文件首 3 字节 == EF BB BF
- [ ] 用 Python 以 utf-8 严格解码文件确认无 U+FFFD
- [ ] 捕获输出文件用 Python 以 utf-8 严格解码确认是合法 UTF-8

## 成功判据

- 脚本以 powershell -ExecutionPolicy Bypass -File 运行无语法错误、无 The string is missing the terminator
- 中文输出在控制台/文件里均为正确汉字而非乱码
- 含中文的 -match 断言全部通过
- 可重复运行（幂等），且不依赖 pwsh 7

## 回滚

- 若脚本已被以无 BOM 形式写坏：用 Python 读原字节，以 utf-8 严格解码，失败则说明已被 GBK 破坏需从版本控制/备份取回，成功则重写为 BOM+原字节

<!-- mem-skill-export-pre-v1 -->
