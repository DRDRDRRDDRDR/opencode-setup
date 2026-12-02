---
name: windows-ocr-render-proof
description: 用 Windows 内置 OCR 客观证明游戏内字体/汉化渲染成功（截图取证）
---

# 用 Windows 内置 OCR 客观证明游戏内字体/汉化渲染成功（截图取证）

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

- 本机已安装目标语言的 Windows OCR 语言包（Windows.Media.Ocr 可用）
- 有交互式桌面会话（抓屏与 OCR 都依赖已渲染的屏幕内容）
- 启动目标进程前已获得用户同意（涉及启动游戏/图形程序时属硬约束）

## 步骤

1. 先确认目标进程存活并记录 PID/内存/CPU，作为「没有崩溃」的第一证据。
2. 抓屏：用 System.Windows.Forms.SystemInformation::VirtualScreen 取虚拟屏尺寸，再用 System.Drawing.Bitmap + Graphics.CopyFromScreen 存成 PNG。
3. 依次加载 WinRT 类型：System.Runtime.WindowsRuntime 程序集，以及 Windows.Storage.StorageFile、Windows.Graphics.Imaging.BitmapDecoder、Windows.Media.Ocr.OcrEngine、Windows.Foundation.IAsyncOperation`1、Windows.Globalization.Language（缺任一个都会在后续调用处报找不到类型）。
4. PowerShell 5.1 没有 await：反射取 System.WindowsRuntimeSystemExtensions 上参数为 IAsyncOperation`1 的单个 AsTask 重载，MakeGenericMethod(结果类型) + Invoke + Wait(-1) 实现同步等待。
5. 建引擎：TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans-CN'))，返回空再退回 TryCreateFromUserProfileLanguages()；两者都空就说明本机缺语言包，只能改肉眼确认。
6. 识别链路：StorageFile::GetFileFromPathAsync → OpenAsync(FileAccessMode::Read) → BitmapDecoder::CreateAsync → GetSoftwareBitmapAsync → OcrEngine::RecognizeAsync 得到 OcrResult。
7. 逐行统计 [\u4e00-\u9fff] 命中数并累加，同时打印每行文本；OCR 只能识别已经渲染到屏幕上的字符，所以识别出汉字 > 0 就等于客观证明字形渲染成功。
8. 结论判据必须同时满足三项：目标文件 SHA256 == 预期补丁哈希、进程存活、汉字数 > 0；只满足前两项时输出 PARTIAL，并建议换到有中文的界面后用「不启动只抓屏」的开关重跑。
9. 脚本一律写成 UTF-8 WITH BOM，并另写一个纯 ASCII 的检查脚本（读字节验前 3 字节 == EF BB BF + [ScriptBlock]::Create 做语法解析）来校验，不要用 -File 直接运行带启动副作用的脚本来做语法检查。
10. 给脚本加一个「自检开关」：只做哈希校验、OCR 引擎可用性与日志定位，然后退出，不启动、不抓屏——这样管线可以在不触碰外部进程的前提下被验证。

## 检查点

- [ ] 脚本文件前 3 字节 == EF BB BF，且以 utf-8 严格解码无 U+FFFD
- [ ] 自检开关能跑通且确实没有启动任何进程、没有抓屏
- [ ] OcrEngine 非空，且 RecognizerLanguage.LanguageTag 与预期语言一致
- [ ] 报告同时给出：补丁哈希、进程存活指标、识别行数与汉字总数

## 成功判据

- 在没有任何人工看图的前提下，给出「屏幕上识别到 N 个汉字」这一可复核的量化结论
- PASS 判据三项同时成立：目标文件哈希匹配、进程存活、汉字数大于 0
- 自检开关可在不启动外部进程的情况下验证整条管线

## 回滚

- 全程只读加一张截图，无需回滚；产物（PNG 与报告 txt）是新增文件，直接删除即可
- 若脚本被无 BOM 写坏导致解析失败：用 Python 以 utf-8 严格解码原字节，成功则重写为 BOM + 原内容

<!-- mem-skill-export-pre-v1 -->
