# opencode-goal-tools

让 agent 能自己设置、暂停、恢复、清除 OpenCode 的 session goal。

## 为什么需要它

OpenCode 2.2.1+ 内置了 `/goal` 命令，但**只能由用户手动输入**：

- 命令实现里写死 `Usage: /goal <objective> | pause | resume | clear`
- agent 的工具清单里没有 goal 相关工具
- 内置的 `ProposeGoal` 只能「模型提议、用户批准」，不能由 agent 直接启动

这个插件补上缺口：给 agent 一个 `goal` 工具，它就能自主管理目标。

## 它不做什么

不实现 goal 引擎。拿掉这个插件，内置 `/goal` 照常工作。

- **写**：调用内置命令 `ctx.session.command({ name: "goal", text })`
- **读**：调用内置 GoalPlugin 暴露的进程内 RPC `opencode.goal` 的 `get`

所以状态机、judge 判定、自动续跑、50 轮上限、停滞暂停等全部沿用内置实现。

## 工具

`goal`，参数：

| 参数 | 说明 |
| --- | --- |
| `action` | `set` / `update` / `pause` / `resume` / `clear` / `status` |
| `objective` | `set` / `update` 时必填，一句话描述可验证的最终结果 |
| `sessionID` | 目标会话，默认当前会话 |

### 典型用法

```text
goal({ action: "set", objective: "把登录页的空状态修好，跑通相关测试" })
goal({ action: "status" })
goal({ action: "pause" })
goal({ action: "resume" })
goal({ action: "clear" })
```

## 安装

```sh
git clone https://github.com/DRDRDRRDDRDR/opencode-goal-tools.git
cd opencode-goal-tools
bun install
bun run build
```

然后在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 数组里加：

```jsonc
{
  "plugins": [
    "C:/path/to/opencode-goal-tools"
  ]
}
```

重启 OpenCode。

## 环境要求

- OpenCode 2.2.1+（内置 `/goal` 从这版开始有）
- 插件通过 `main` 指向 `dist/index.js`，必须先 `bun run build`

## 写 OpenCode V2 插件踩过的四个坑

如果你也想写插件，这几条能省几小时：

1. **`execute` 必须返回普通 async 对象** `{ content }`，不能返回 Effect。
   类型定义写着 Effect，但运行时按 Promise 处理，返回 Effect 会得到 `undefined`。

2. **不要写 `options: { codemode: false }`**，否则工具进不了 Code Mode 的
   `tools` 命名空间，调用时报 `Unknown tool`。用 `options: {}`。

3. **必须构建成 `dist/index.js`** 并在 `package.json` 的 `main` 指向它。
   服务端只加载 `.js`，不加载 `.ts` 源码。

4. **`console.log` 不进主 `opencode.log`**。插件跑在独立进程，调试要用
   `appendFileSync` 写自己的日志文件。

## License

MIT
