# loop-recover 阈值调优依据

`opencode-loop-recover` 默认 `poolUnitMinChars: 8`，会漏检短句循环。
下面是调成 `2` 的实测依据，可复现。

## 漏检样本

一段模型陷入循环的输出，14 行、73 字符，由这四句交替：

```
我执行。
现在执行。
执行。
好，执行。
```

`Array.from({length: 14}, (_, i) => ["我执行。","现在执行。","执行。","好，执行。"][i % 4]).join("\n")`

## 对照样本

正常中文文本，33 字符，不应误报：

```
先把配置读出来，确认字段结构，然后写脚本改文件，最后重启验证结果。
```

## 实测结果

| 配置 | 漏检样本 | 对照样本 |
|---|---|---|
| 默认（`poolUnitMinChars: 8`） | **漏检** | 正确放过 |
| `poolUnitMinChars: 2` | **命中** | 正确放过 |

## 为什么是 2

`poolUnitMinChars` 是判定重复时参与比较的最小单元长度（字符）。
样本里最短的重复单元是「执行。」3 个字符，默认值 8 直接把它排除在候选之外，
所以整段重复完全检测不到。

降到 2 后，3 字单元进入候选并被识别，同时 33 字正常文本没有触发误报。

**没有再往下调**：1 会把单字符重复（标点、空格）当循环，正常文本误报率高。

## 复现方式

不需要本仓库的脚本，直接对着已安装的插件跑：

```powershell
# 定位插件源码
$p = Get-ChildItem "$env:USERPROFILE\.cache\opencode\npm" -Recurse -Filter "detector.ts" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match 'loop-recover' } | Select-Object -First 1
$p.FullName
```

然后用 `bun` 或 `tsx` 跑：

```ts
import { detectRepetition, resolveDetectorOptions } from "<上面的路径>"

const loop = Array.from({ length: 14 }, (_, i) =>
  ["我执行。", "现在执行。", "执行。", "好，执行。"][i % 4],
).join("\n")

const normal = "先把配置读出来，确认字段结构，然后写脚本改文件，最后重启验证结果。"

for (const [name, patch] of [
  ["默认", {}],
  ["minChars=2", { poolUnitMinChars: 2 }],
]) {
  const opts = resolveDetectorOptions(patch)
  console.log(name,
    "loop:", detectRepetition(loop, opts) ? "hit" : "MISS",
    "| normal:", detectRepetition(normal, opts) ? "FALSE POSITIVE" : "pass")
}
```

预期输出：

```
默认 loop: MISS | normal: pass
minChars=2 loop: hit | normal: pass
```

## 配置写法

```jsonc
{
  "package": "opencode-loop-recover",
  "options": {
    "thresholds": { "poolUnitMinChars": 2 }
  }
}
```

注意是嵌在 `thresholds` 下，不是顶层。
