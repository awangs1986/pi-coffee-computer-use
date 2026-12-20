# PI Coffee 桌面助手简化建议

2026-12-18 · 讨论稿，尚未修改产品或部署。范围为已配置 Windows SSH 的测试机和 SSHME。

## 产品目标

模型在 Host 上工作，Windows 目标不需要再安装 Codex 或登录模型账号。首次请求桌面时由 Host 自动准备助手。远端只需已有 SSH 端口。用户不必配置回连地址、选择协议或每轮重新配对。

## 源码核对

Server 版本 `94a3a6c` 的 `packages/desktop-runner/mcp.ts` 已支持本地 MCP。Host 的 `src/host/desktop/launch.ts` 校验和下发助手，`packages/desktop-runner/bridge.ts` 负责设备连接。0.3.1 助手的 `connection.mjs` 另向 Host 回连 WSS，画面证据通过 HTTPS 上传。两者复用同一个 Host 监听端口，`src/main.ts` 默认设为 7443，可修改。助手缺少运行时时还可能尝试联网下载 Node。

`src/host/runner-ssh.ts` 目前面向单次命令和传输，显式使用 `ClearAllForwardings=yes`。建议增加专用的长连接通道，不改变普通命令的转发策略。候选设备版本 `3acb13c` 已有会话状态检查，沿用其对断开和锁定的区分。

## 一条默认路径

```text
Codex（本地 MCP）或 Pi（原生工具）
                ↓
Host 工具注册中心，按账号、对话和用途绑定同一台设备
                ↓
已有 SSH 端口，专用双向通道承载 RPC 与分块图像
                ↓
Windows 助手接收端 → 本机命名管道 → 当前用户桌面内的执行端
```

1. **第一次调用。** Host 核对目标身份和助手版本，缺失或版本不匹配再经 SSH 下发带运行时的可校验包。已有高速传输可加速，不作为安装前提。命令和文件任务不启动桌面。
2. **保持连接。** SSH 启动固定的助手接收程序，使用其标准输入输出传递有边界的协议数据。桌面操作由 Windows 交互会话内的助手执行。接收端和执行端可以共用一个程序包。命名管道限制为本机、指定账号和已确认的会话。命令行不模拟键鼠，不开放新的公网或局域网端口。
3. **控制应用。** 先观察目标，再在授权窗口内执行短批操作。控件读写、后台菜单优先。文字不够时在设备本地 OCR。视觉定位按需回传区域图。图像分块，停止命令优先。保存要读回结果。
4. **处理断开。** 助手退出且会话可用时自动拉起。SSH 断开后重连同一设备，核对会话、窗口和上次操作编号。没有结果的写操作只查回执，不自动重发。会话失效时撤销旧控制权，停止输入并报告具体状态。旧 WSS 可保留给无 SSH 的手动分享，两个入口不能同时控制。
5. **无人值守。** 对 153 这样的专用虚拟机，将“没有外部 RDP 客户端时仍有获准的可交互测试桌面”作为单独验收项。已有控制台桌面可直接复用。不存在活动桌面时，要另行设计获授权的会话管理。不能靠换协议解决登录、锁定或无显示问题。个人 SSHME 无自动登录或解锁。

## 最小验收

| 条件 | 通过依据 |
|---|---|
| 模型在 Host，Windows 只允许 SSH 链路，助手未安装 | 首次观察自动完成准备与读窗，不依赖 7443、外网下载或远端 Codex |
| 153 无外部 RDP 客户端，已有授权的活动控制台 | 用记事本打开新文档、输入随机文字、保存，重开并独立核对文件。每次记录执行的目标、会话和窗口 |
| 登录会话断开或锁定 | 明确报告状态，SSH 仍能执行命令和传文件。不能将该结果计作无人值守桌面验收通过 |
| 保存发出后断网 | 重连后核对同一操作回执和文件，无重复保存。无法确认时如实报告 |
| 主动停止、切换用户或窗口失效 | 停止派发，释放输入，旧窗口引用不能复用 |

以上验证网络与桌面的基本闭环。能否替代本地 Codex 仍以同条件的窗口、控件、图像、弹窗、恢复及效率对比为准。

## 技术依据

- [MCP 的本地标准输入输出传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 支持在 Host 暴露模型工具。
- [SSH 连接协议第 6 节](https://www.rfc-editor.org/rfc/rfc4254.html#section-6) 定义了远端程序与会话数据通道。
- [Windows 交互窗口站](https://learn.microsoft.com/en-us/windows/win32/winstation/window-stations) 和 [交互式计划任务](https://learn.microsoft.com/en-us/windows/win32/api/taskschd/ne-taskschd-task_logon_type) 说明了可见桌面及已登录会话的要求。
- [命名管道访问控制](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights) 用于约束同机通信。
