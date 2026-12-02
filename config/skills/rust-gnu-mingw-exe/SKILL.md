---
name: rust-gnu-mingw-exe
description: 在无 MSVC 的 Windows 上装 Rust(GNU+MinGW) 并构建可独立分发的 exe
---

# 在无 MSVC 的 Windows 上装 Rust(GNU+MinGW) 并构建可独立分发的 exe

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

- 能访问 static.rust-lang.org 与 crates.io（或已配置 HTTPS_PROXY）
- 磁盘可用空间约 2 GB 以上（rustup 约 1.2 GB + MinGW 约 0.6 GB + target）

## 步骤

1. 确认本机没有 link.exe/cl.exe（Get-Command link.exe 为空）→ 走 GNU host，不要用 MSVC host
2. 下载 rustup-init：Invoke-WebRequest 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-gnu/rustup-init.exe' -OutFile "$env:TEMP\rustup-init.exe"
3. 安装：& "$env:TEMP\rustup-init.exe" -y --default-host x86_64-pc-windows-gnu --profile minimal --no-modify-path
4. 装链接器：winget install --id BrechtSanders.WinLibs.POSIX.UCRT -e --accept-source-agreements --accept-package-agreements --disable-interactivity
5. 定位 gcc（winget 的 App Execution Alias 在新进程里可能还不可见）：Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Filter gcc.exe -Recurse
6. 构建前手工前置 PATH：$env:Path = "$env:USERPROFILE\.cargo\bin;<该包>\mingw64\bin;$env:Path"
7. cargo build --release
8. 核对依赖：objdump -p target\release\<name>.exe | Select-String 'DLL Name'
9. 可分发性验证：把 mingw 与 cargo 从 PATH 剔除后再运行 exe --version，确认仍正常

## 检查点

- [ ] 不要用 MSVC host：本机无 link.exe，会在链接阶段失败
- [ ] winget 安装会改 PATH，但当前 shell 进程不会刷新，必须手工前置 mingw64\bin
- [ ] rustup 的 --no-modify-path 更可控，避免污染用户环境变量
- [ ] GNU 工具链下 panic=abort 与 crt-static 会影响是否需要额外 DLL，出问题先查 objdump

## 成功判据

- rustc/cargo --version 有输出且 host 为 x86_64-pc-windows-gnu
- cargo build --release 退出码 0
- objdump 输出中不出现 libgcc_s_*.dll 或 libwinpthread-1.dll（只应见 KERNEL32/ntdll/api-ms-win-crt-*）
- 在剔除 mingw 与 cargo 的干净 PATH 下运行 exe --version 仍正常输出

## 回滚

- rustup self uninstall 卸载工具链
- winget uninstall BrechtSanders.WinLibs.POSIX.UCRT 卸载 MinGW
- 删除 %USERPROFILE%\.cargo 与 %USERPROFILE%\.rustup

<!-- mem-skill-export-pre-v1 -->
