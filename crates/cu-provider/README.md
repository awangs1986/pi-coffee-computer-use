# Rust Provider 开发候选

开发候选使用 `cu-provider --stdio RECEIPT_ROOT`。调用方先绑定原有 Host 授权，首个有效 `inspect` 触发部署及连接。设备包由 [Windows 构建脚本](../../tools/rust/build-windows.py)从 Rust Windows x64 二进制和固定 Cua 制品生成。[隔离 V2 接入](../../tools/rust/integration/README.md)支持只读及业务配对制品。

Node 宿主适配器位于 [host/index.mjs](host/index.mjs)。`createComputerUse` 接收原 `root`、`signal`、`current` 和 `channel`，另提供 Rust Provider 的绝对路径 `binary` 与配套 `release`。托管模式传入 `package`（本地 `source`、`size`、`sha256`、`manifestSha256`）及原 Host `execute`、`launch`、`transfer` 回调。原 [R16 声明](../../tools/r16/provider/index.d.mts)作为兼容基线。受管模式可以只提供 execute 并省略 launch，此时 Windows 可复用 execute 进入单次命令通道。独立宿主也可显式提供 executeCommand。使用方式与故障边界见 [P0–P5 隔离接入](../../tools/rust/integration/README.md)和 [Pi 扩展](../../tools/rust/pi/README.md)。

## 宿主与 Rust 进程

V2 可将已有通用 LocalSend 的目标绑定作为 `boundLocalSend` 传入，使用原 `send` 与 `status`，操作号由 Rust 保持。

授权宿主可从适配器导入 `freeRdpConnector(binary, registration)` 并作为既有 `extensions.display.start` 的连接器。Rust 使用一次性的私有管道接收已确认原机的连接参数和凭据，监管 FreeRDP 及其私有 X server。关闭本地客户端有独立确认，原 Windows 桌面归还由原设备探针另行核实。`createReports(binary, root)` 供宿主查询和补记从未打开桌面的命令与文件操作，沿用已认证的账号和任务范围。

每个会话使用有界 UTF-8 NDJSON。请求是 `{id,name,args}`，子进程返回同一个 `id` 的 `{result}` 或 `{error}`。子进程可以发出 `{callback:{id,method,args}}`，Host 以 `{answer:{id,result}}` 或同号错误回答。传输需要持续绑定当前授权，`{cancel:true}` 请求关闭。请求上限 2 MiB，回执和图片上限 48 MiB。

| 回调 | 使用范围 |
|---|---|
| `current` | 核对原任务、目标和权限 |
| `ssh.execute` | 系统探测、校验、安装和 PowerShell 分块。输入用 Base64 封装进本地消息 |
| `ssh.executeBatch` | 已声明支持并行分块时，一次请求交给原 SSH 绑定最多四个互相独立的编号分块。任何未确认结果都保留原传输记录 |
| `transfer.localSend`、`transfer.scp` | 调用宿主已有能力，携带 Provider 分配的原号、目标路径、长度、摘要 |
| `transfer.stream` | 使用原 SSH 命令通道传输原始 ZIP，发送 EOF 后独立校验同一个暂存包 |
| `transfer.status` | 原机、原操作号的只读查证 |
| `display.probe`、`display.rdpProbe`、`display.rdpEnable` | 复用已授权宿主的桌面状态和 RDP 策略 |
| `display.start`、`display.active`、`display.close` | 操作本任务创建的 RDP 客户端；由 Rust 另查登录状态以确认原桌面归还 |
| `device.connect`、`device.request`、`device.ping`、`device.release` | 打开同一获准通道、转发设备协议、心跳和远端停止确认 |
| `device.command` | 使用 Host 的 `executeCommand` 回调，通过同一授权的 SSH 单次命令进入同一 Windows 工作进程。只在 RPC 确证尚未启动，或原通道终止且旧工作进程停止证据已经核验的恢复路径上使用 |

Rust 延续 R16 的 `session.events(filters)` 和 `session.report(input)`。报告按任务、授权代次和目标绑定，自动记下失败阶段与派发状态。Agent 补记与系统事实分别保存，报告日志无权修改写入回执。Node 适配器将脱敏事件投递给现有 `extensions.onEvent`。

Windows 业务候选在宿主显式授予 `extensions.allowProcesses` 时支持 `registerProcess`、`retainProcess` 和 `checkResources`。登记只接收可信宿主的进程启动凭证。设备将登记 PID 与当前会话和创建时间对应，Provider 再判断运行、退出或保留。该接口按现有 `onReminder` 给出释放提醒，不执行进程终止。[分项验证](../../progress/rust/work-diagnostics.md)

`not_sent` 和 `unavailable` 需要带相同操作号，来自拥有该次派发事实的回调。回执丢失后优先查同一暂存包，版本、长度和摘要均匹配时安装一次。结果未知时在 Host 保留 `deployment.pending`，阻止后续重复投递和退役后直接切换。诊断脚本 [probe-deployment.py](../../tools/rust/probe-deployment.py)可在隔离环境核验真实原生传输，连接端使用测试目录和原 SSH 主机密钥。脚本在设备 GUI 启动前结束。

Windows 冷启动的原始流接收命令沿用 R16 的原生标准输入句柄。自举 PowerShell 使用两行平台 ABI 声明调用 `GetStdHandle`，只负责打开系统提供的 SSH 字节流。待传包、操作号、长度和摘要校验由 Rust Provider 管理。

Rust `computer-use` 二进制使用已有的 `CU_CLI_PATH` 和 `CU_CLI_TOKEN`，从标准输入读取请求参数并按原命令返回 JSON。独立宿主从同一个 [Host 适配器](host/index.mjs) 导入 `createComputerUse` 和 `bindCli`。适配器传递本地 socket 和任务令牌，Rust 管理新观察、控制视图、写入号和回执。

取消期间，Provider 先等待已发出的停止回调，再答复已到达的 `close` 或 `retire`。普通请求仍返回忙碌。关闭未知状态只由实际停止回执和桌面归还证据解除。

```js
const session = await provider.open(binding);
const cli = await bindCli(session, {signal: options.signal, receiptId});
try {
  await runAuthorizedAgentCommands(cli.env);
} finally {
  const receipt = await cli.close();
  if (!receipt.confirmed || receipt.displayReturned === false) {
    throw Error('release_unconfirmed');
  }
}
```

`receiptId` 可省略。恢复时可由可信宿主传入已掌握的原操作号，CLI 自身不接收操作号。`status` 不启动 SSH，`inspect` 首次观察后可按窗口 ID 取权。`run` 消费最新控制视图，`receipt` 和 `reconcile` 使用同一原号，`stop` 返回远端停止与桌面归还证据。`cli.env` 只传给当前任务的 CLI 子进程。164 的 Pi 已通过 Windows Rust CLI 和绑定的 Linux Host 观察 153 与 154，写入模拟及现场边界见 [验证记录](../../progress/rust/pi-parity.md)。

Windows 设备的 `--once` 通过标准输入接收会话能力和请求。后续命令附着在原交互工作进程，并沿用共享的写锁及回执。CLI 模式的降级决策和未知回执保护已在 Provider 协议边界验证。153 已通过原生命名管道大回复测试，真实窗口待验。

写入前由 Host 与设备分别落盘。Host 回执目录不可用时零派发。Windows 使用 R16 账本，Linux 和 macOS 共用 R13 的目标栅栏和 R12 回执文件。`receipt` 查询原号，`reconcile` 凭原登录上已落盘的终态证明结束未决状态。缺少原登录证据的历史记录继续保留未决。

原登录凭据不完整时，`receipt` 仍返回旧账本中已保存的派发状态、失败原因和核验进度。R16 与 R13.2 的已派发未决回执都支持该查询。只有原结果具备要求的独立证据时才可对账收尾。[旧账本兼容证据](../../progress/rust/release-evidence.md#原回执兼容更新)

当 POSIX 的原图形会话已结束或当前连接属于另一个会话时，Provider 可经已绑定的 SSH 调用核验过的 Rust 助手查询持久化回执。此路径无需启动桌面。查询使用原目标、原操作号和原登录标识。只有落盘的终态证明和设备写入锁齐备时才可收尾。[154 与 105 的现场记录](../../progress/rust/platform-setup.md#原桌面退出后的回执恢复)

Linux x64 和 macOS arm64 可通过已经绑定的 SSH 回调冷装 POSIX 包。Rust 先核对内核、架构和清单。LocalSend、SCP 与二进制流共用原设备传输栅栏。设备端包使用 Rust 和已固定的 Cua。Linux 的 `extensions.linuxReconnect` 只启用一次性管理员守护已授权的原登录接续。

启动 POSIX 应用时，宿主提供 `extensions.posixPolicy.apps`，或在 `extensions.posixFile` 指定原 R13 的私有策略文件。Rust 按账号、平台和目标 revision 读取匹配项。只有具有 control 的会话会收到配置的应用表，并且仍须用观察返回的引用取权。可执行程序、固定参数和工作目录由宿主配置。Linux 私有桌面由原监管进程在会话内启动应用。

Mac 允许在获准的 Work 上配置 `extensions.allowMacSetup` 并调用 `session.setupMac('status' | 'start')`。明确开始才准备设备包并启动签名向导。Cua App 的系统辅助功能和录屏由用户授权。`extensions.macReconnect` 允许在原登录锁定后按新窗口名等待用户解锁，再重新观察。控制请求、旧窗口号及未决写入均不能触发续作。[平台记录](../../progress/rust/platform-setup.md)
