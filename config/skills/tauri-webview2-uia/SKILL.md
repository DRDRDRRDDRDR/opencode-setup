---
name: tauri-webview2-uia
description: 用 UI Automation 驱动 Tauri + WebView2 桌面应用（无需 DevTools/CDP）为应用批量写入数据
---

# 用 UI Automation 驱动 Tauri + WebView2 桌面应用（无需 DevTools/CDP）为应用批量写入数据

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

- 目标应用是 Tauri（主窗口 ClassName = `Tauri Window`）+ WebView2；进程已运行且主窗口可见；具备 danger-full-access 或可写临时目录；PowerShell 5.1 可用（需 UIAutomationClient/UIAutomationTypes 程序集）。不需要 --remote-debugging-port，也不需要 F12。

## 步骤

1. 先用 `Get-Process <App>` 拿 PID，再用 PropertyCondition(ProcessIdProperty) 在 RootElement.FindAll(Children) 里筛 ClassName=='Tauri Window' 拿到主窗口元素
2. 对主窗口先调一次 FindAll(Descendants, TrueCondition) 并丢弃结果，然后 Start-Sleep -Seconds 2 —— WebView2 的无障碍树是惰性构建的，不先碰一次就只能拿到 18 个 Chrome 内部视图节点（WRY_WEBVIEW/BrowserRootView 等），碰过之后才会出现 ControlType.Document name=RootWebArea 及其下完整 React DOM
3. 枚举定位按钮/输入框：按 Current.ControlType（Button/Edit/TabItem/ComboBox/Text）+ Current.Name 精确匹配；React 按钮用 InvokePattern.Invoke() 有效，TabItem 用 SelectionItemPattern.Select()，开关用 TogglePattern.Toggle()
4. 文本框读值/写值用 ValuePattern：SetValue 写入，Current.Value 读回；写完后若立即读可能拿到旧值，需 Start-Sleep 或重新 FindAll 取新元素
5. 多步交互（如新增一行）要按「展开/查找按钮索引顺序」而不是屏幕坐标：坐标点击会落到 TAURI_DRAG_RESIZE_BORDERS 拖拽区把窗口拖走；找按钮时按行标签 Text 的位置向后找同名 Button（注意「编辑」按钮可能排在 Edit 之前）
6. 所有含中文字面量的 .ps1 必须先补 UTF-8 BOM 再执行，否则 PS 5.1 按 GBK 解析报 Missing closing ')' in expression
7. 写批量数据：把每行一条的值写进 UTF-8 文件，用 [System.IO.File]::ReadAllLines(path, [Text.Encoding]::UTF8) 读取，循环 SetValue→点添加按钮，并统计成功条数
8. 验证：重新打开对话框，枚举 ControlType.Text 且 ClassName=='truncate' 或 ClassName=='' 的非 offscreen 节点逐条打印核对

## 检查点

- [ ] 确认主窗口 ClassName 是 'Tauri Window'（不是 Chrome_WidgetWin_1）；首次 FindAll 后是否已 sleep ≥2s；是否有窗口位置被坐标点击改变（对比 GetWindowRect）；回读 ValuePattern 是否为新值而非旧值；.ps1 是否带 BOM（ReadAllBytes[0..2] = 239,187,191）

## 成功判据

- 脚本输出 added ok=N bad=0 且 N 等于源文件行数；重新打开对话框后 dump 出的条目数与写入数一致，且抽检文本逐字节相同（含 `${...}` 与 %VAR% 未被提前展开）；应用界面上的实时预览出现求值后的结果而非原始模板串

## 回滚

- 操作前备份应用数据目录（如 %APPDATA%\<App>\ 下的 db/manifest 到带时间戳的副本）；若交互走错分支，关闭对话框（点「关闭」）后重开，不重启进程；写入错误条目用界面的删除按钮逐条清除

<!-- mem-skill-export-pre-v1 -->
