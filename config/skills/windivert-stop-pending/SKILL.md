---
name: windivert-stop-pending
description: "诊断并解除 WinDivert 系工具驱动服务卡在 STOP_PENDING 的「停止并删除驱动服务超时」"
---

# 诊断并解除 WinDivert 系工具驱动服务卡在 STOP_PENDING 的「停止并删除驱动服务超时」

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

1. 用 sc queryex 查目标驱动服务，STATE 为 3 STOP_PENDING 且 CHECKPOINT 恒为 0 即判定卸载卡死，而非普通报错
2. 用 Get-ItemProperty 读 HKLM\SYSTEM\CurrentControlSet\Services\<服务名>，看 ImagePath 指向哪个 .sys、DeleteFlag 是否已置 1
3. 执行 sc stop <服务名>，若返回 1061 The service cannot accept control messages at this time，确认 SCM 已放弃等待
4. 遍历所有进程的 Modules 找出加载 windivert 的进程，逐个记录模块完整路径、PID、启动时间与加载时长；注意不同软件各带一份 WinDivert.dll 副本也会占用同一驱动设备
5. 判别哪个是残留：启动时间远早于当前、无正常父进程或父进程为 svchost 的常驻 cli 组件，即为异常残留
6. 按依赖影响排序后结束占用进程，先结束可随意重建的工具自身残留，再结束第三方软件；每一步结束前后都用 sc queryex 复查
7. 服务转为 STOPPED 后系统会按 DeleteFlag=1 自动清除服务项，用 sc delete 复查应返回 1060 表示已不存在
8. 查安全软件 Get-CimInstance root\SecurityCenter2 AntiVirusProduct 与 Get-Service 过滤 huorong|sysdiag|360|hips，仅在结束进程后仍卡住时才怀疑拦截
9. 确认该工具当代版本实际使用的驱动如 sdknetfilter 仍为 Running，确保清理旧驱动不影响功能

## 检查点

- [ ] 不要对 STOP_PENDING 的驱动反复 sc stop 或 sc delete，会持续返回 1061 或 1072，不解决问题
- [ ] 不要用 pnputil 或 unload 强推，卸载真卡在驱动回调时可能触发蓝屏
- [ ] 结束第三方进程前先记录其归属软件，结束后提醒用户重新启动该软件

## 成功判据

- sc queryex 由 STOP_PENDING 变为 STOPPED 或服务项消失
- sc delete 返回 1060 证明服务项已被清除
- 全机无进程再加载 WinDivert
- 工具实际在用的新驱动保持 Running，功能不受影响
- 无需重启系统即完成清理

## 回滚

- 结束的是进程而非删文件，重开对应软件即可恢复；若误删服务项，重开工具时它会按 ImagePath 重新注册驱动服务

<!-- mem-skill-export-pre-v1 -->
