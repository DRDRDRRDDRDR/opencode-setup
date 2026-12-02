# opencode-self-restart

让 OpenCode V2 的 agent 能自己重启后台服务，并在重启后自动回到原来的会话继续工作。

An OpenCode V2 plugin that gives the agent a `restart` tool: it restarts the background server and automatically resumes the same session with a continuation message.

## 为什么需要它

`opencode reload` 已经能重新加载配置和插件代码，日常改插件不需要重启进程。但有些情况必须换一个新进程：

- 加载了原生模块、改了只能启动时读取的配置；
- 服务卡住、内存状态异常，reload 也救不回来；
- 想验证「冷启动后插件是否正常」。

直接让 agent 执行 `opencode service restart` 会把当前回合打断，重启后没人接着说。这个插件补的就是最后一步：**重启后自动发一条继续消息，回到原会话**。

## 安装

```bash
git clone https://github.com/DRDRDRRDDRDR/opencode-self-restart
cd opencode-self-restart
bun install
```

在 `~/.config/opencode/opencode.jsonc` 里加一行本地路径：

```jsonc
{
  "plugins": [
    "C:/Users/you/opencode-self-restart"
  ]
}
```

然后 `opencode reload`。插件加载后会多出一个 `restart` 工具。

## 使用

Agent 调用：

```json
{ "message": "重启完成，继续修复那个类型错误。" }
```

也可以不传 `message`，默认是「重启完成，请接着刚才中断的地方继续。」

调用后：

1. 插件把「会话 ID + 继续消息 + 当前目录」写进插件存储；
2. 4 秒后由一个后台 PowerShell 结束 `serve --service` 进程（桌面端会立刻拉起新服务；如果 3 秒内没有新进程，再补一次 `service start`）；
3. 旧服务退出，新服务启动，插件重新加载；
4. 新实例读到标记，向原会话发送继续消息；
5. agent 在同一个会话里继续，不需要用户手动输入。

## 行为说明

- **当前回合会被中断**。这是硬重启的代价；继续消息会在新进程里开启新回合。
- 只有记录标记的那个目录对应的插件实例会发送继续消息，避免多 location 重复发送。
- 标记发送成功后会立即删除；发送失败会重试 30 次（每次间隔 1.5 秒），仍失败则放弃，不会无限重发。
- 桌面端会监督后台服务：服务进程消失时通常会在 1 秒内自动拉起。插件利用这一点结束 `serve --service` 进程，而不是调用对桌面服务无效的 `opencode service restart`（后者会另起一个进程、抢不到端口后退出，原服务 PID 不变）。
- 辅助进程刻意不用 `detached: true`：Bun 在 Windows 上根本不会执行 detached 子进程，子进程会静默消失。这里用普通子进程，它先结束服务再随父进程一起退出，已经够了。
- 只支持 OpenCode V2（`@opencode/plugin` 2.x）。旧版 TUI 的 `opencode-restart` 用的是 bash/`/proc`/`setsid`，在 Windows 桌面端不可用。

## 开发

```bash
bun install
bun run typecheck
```

源码只有 `src/index.ts`，没有构建步骤；OpenCode 直接加载 TypeScript。

## License

MIT
