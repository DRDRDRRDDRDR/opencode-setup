---
name: windows-bluescreen-triage
description: 定位 Windows 蓝屏根因(事件日志+转储头部+驱动清单)
---

# 定位 Windows 蓝屏根因(事件日志+转储头部+驱动清单)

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

## 步骤

1. 用 Get-WinEvent 拉 System 日志的 BugCheck 事件(来源 Microsoft-Windows-WER-SystemErrorReporting, Id=1001)与 Kernel-Power 41,记录 BugCheck 代码与 4 个参数,并按时间戳对齐同刻的 LiveKernelReports 活转储
2. 读 minidump 头部复核:DMP 前 4 字节为 'PAGE'(0x50 0x41 0x47 0x45),偏移 0x38 处 u32 为 BugCheckCode,0x40 起 4 个 QWORD 为参数;LiveKernelReports 下 WATCHDOG/*.dmp 同法读(常见 0x193 参数 0x801/0xC0000182)
3. 查微软文档 Bug Check 参数表解释代码(如 0x13A 参数1=0x11 表示 double-free/堆损坏,0x7E+0xC0000005 为内核访问违规),先区分硬件类(0x1A/0x50/0x124 → 查 WHEA-Logger 事件)与驱动类
4. 用 driverquery /v 全量列出已加载第三方内核驱动(排除微软系统驱动名单),结合运行中的常驻软件(Sandboxie/远控/游戏加速器/安全软件)排出嫌疑
5. 优先禁用最可疑常驻内核服务(sc stop + sc config start= disabled),重启后在原故障场景验证;仍复发则用 Driver Verifier(/standard /driver 可疑驱动)故意蓝屏抓现场

## 成功判据

- 能给出蓝屏代码+参数含义,并输出按嫌疑排序的驱动清单
- 禁用候选服务后重启,原故障场景不再蓝屏,或 Driver Verifier 抓到具体肇事驱动

<!-- mem-skill-export-pre-v1 -->
