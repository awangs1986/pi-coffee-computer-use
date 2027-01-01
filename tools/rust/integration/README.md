# 隔离 V2 接入 Rust Provider

[v2-249c02e.patch](v2-249c02e.patch)是对应 V2 `249c02efa1f10a9c579f34f2f432ac1eaefd4108` 的完整补丁。一个 V2 Host 可以加载三平台配对。原配置工厂按已授权目标的平台选择配对，继续使用 V2 的任务范围、SSH、LocalSend、图像投递和 Windows RDP 显示预约。Rust 子进程负责传包、原操作号、账本和设备请求。候选只在配置的隔离测试任务内启用。

## 制品和接线

1. 生成 Linux Host 的 `cu-provider`。Windows 使用 [打包脚本](../build-windows.py)，Linux 和 macOS 使用 [POSIX 打包脚本](../build-posix.py)。传入 `--host-provider` 和 [Node Host 适配](../../../crates/cu-provider/host/index.mjs)的路径。脚本输出 `pair.json` 的 SHA-256。
2. 在隔离 V2 应用补丁。设置 `PI_COFFEE_R16_TASKS` 及已有授权范围。`PI_COFFEE_R16_MODE=view` 用于只读阶段。R2-A1 通过后，业务配对可用 `PI_COFFEE_R16_MODE=business`。Windows 沿用专用目标、证书指纹和已有 RDP 授权。
3. 通过 `PI_COFFEE_RUST_PAIRS` 提供需要启用的平台。键为 `windows`、`linux` 或 `macos`，`directory` 是对应配对的绝对路径，`sha256` 采用发布清单中的 **pair.json 摘要**。也可继续使用单平台的 `PI_COFFEE_RUST_PLATFORM`、`PI_COFFEE_RUST_PAIR` 和 `PI_COFFEE_RUST_PAIR_SHA256`。
4. V2 启动时核验各自的架构、清单、Provider、适配器与设备包。错配平台不获得桌面会话，其他通过核验的平台可继续使用。设置页面在原有专用测试机表单中显示可用平台。`desktop.status` 不启动 SSH，首次合规的 `desktop.inspect` 才准备获准目标。

任务已有的 Windows 保存连接和 SSHME 本轮授权可直接交给 Rust Provider。Host 保留原目标、凭据、主机密钥路径和授权上限。保存连接撤销后废止旧工具句柄。测试机的登录恢复、文档目标和进程登记权限仍由各自的测试用途授权。单次临时 SSH 连接沿用 V2 原有命令及文件入口。

已确认 SSH 主机密钥的 Mac 首次保存后，设置页请求本机签名向导，并且沿用同一台设备的授权和主机密钥。状态检查只读取当前配对记录。用户可以稍后设置，也可以重新检查。换机或撤权使旧请求失效。辅助功能、录屏与实际拖放仍由用户在 Mac 本机完成。

Linux 原 GNOME Wayland 登录优先复用已经运行的 WinRects。允许准备扩展的设备沿用受信 POSIX 策略文件里的 `allowWinRects: true`，由原作用域、平台和连接版本决定。助手验证当前 Shell、固定制品和 GNOME 的用户设置。未能确认扩展就绪时，控件仍可观察，截图如实报告目标表面是否可证。私有 GNOME 会话使用自己的配置。

Windows 原桌面锁定或断开时，Rust 可通过 V2 读取目标机的 RDP 设置。已有可用桌面直接复用。仅当该机的既有受管显示登记显式设有 `allowRdpEnable: true`，并且原机读回为关闭时，Rust 才调用系统设置并再次核验。该调用使用 Windows `SetAllowTSConnections`，防火墙设置交由系统原策略管理。[Microsoft 系统接口](https://learn.microsoft.com/en-us/windows/win32/termserv/win32-terminalservicesetting-setallowtsconnections)

启用受管显示时，V2 从同一 Rust 配对启动临时 FreeRDP 监督进程。它使用宿主的 xauth、Xvfb 和 `xfreerdp3`。已有 `PI_COFFEE_DESKTOP_RDP_RUNTIME` 继续指向校验过的私有 FreeRDP 目录，私有目录可按 [固定包及解包说明](../../r17/managed/README.md) 还原。Rust 核实原客户端退出后，V2 与 Rust 继续沿原 Windows 会话探针核实归还。普通 SSH 和传输的 REPORT 也可从同一 Rust 配对读写原 Host 账本。

多平台配置示例。摘要占位符须替换为配对发布清单中的真实值。

~~~sh
export PI_COFFEE_RUST_PAIRS='{
  "windows":{"directory":"/srv/computer-use/windows","sha256":"<Windows 配对摘要>"},
  "linux":{"directory":"/srv/computer-use/linux","sha256":"<Linux 配对摘要>"},
  "macos":{"directory":"/srv/computer-use/macos","sha256":"<macOS 配对摘要>"}
}'
~~~

## 已验证范围

在 154 用真实 V2 工厂和 Work 工具验证 Rust 会话、只读范围、零 SSH 状态请求和收尾。注入连接准备故障后，用既有 `work.report` 和任务页查询接口按原事件号补记原因。另用实际 V2 `TransferServer` 经 LAN 向 153 传送和查证 Windows 配套包。[Windows 组件结果](../../../progress/rust/windows-bootstrap.md) · [REPORT 验证](../../../progress/rust/work-diagnostics.md)

154 已验证同一个隔离 Host 的三个真实 Work 工具入口分别绑定匹配的 Windows、Linux 与 macOS 配对。错配和未配置的平台被拒绝，有效配对仍可用。专用测试机设置可保存 Mac、触发向导、轮询、暂缓和拒绝旧设备的结果。测试使用隔离 HTTP 和 SSH 边界样本。独立宿主可用同一配对的 `createComputerUse` 和 `bindCli`，绑定原 SSH 并明确指定 `platform`。

真实 Agent 自主操作、窗口画面、正常 RDP 归还、GUI 过程中撤权与异常退出仍待实机验收。首次真实写入、跨版本对账、独立宿主实机验收分别沿用 [R2 实施清单](../../../progress/rust/tickets.md)。

## 文档关闭的独立对账

可信宿主在独立确认原编辑器退出后，可以使用既有 `session.resolveUncertain`。第一个参数为原关闭操作号。证据对象包含 `kind: "documentClose"`、`outcome: "verified"`、原保存号 `saveId` 和独立证据记录的 SHA-256 `evidenceId`。

Windows、Linux 和 macOS 在派发已保存文档的关闭快捷键前记录进程、窗口及保存号。恢复时复核这份记录、原授权登录、磁盘摘要和进程退出。宿主继续通过 `saveTarget` 提供原文件目标。原始回执仍可追溯。缺少派发前绑定的旧未决回执继续等待独立证据。关闭结果回执已写入设备但 Host 未收到时，可以对同一原号和同一证据重新查询，仍只执行查询和账本更新。

关闭对账完成后，已获启动许可的 Windows 宿主可按原保存号执行 `reopen` 并复核文本。Linux 和 macOS 可在应用重开后调用既有文本验证接口。 [Windows 历史实机取证](../../../progress/rust/windows-bootstrap.md#153-同号关闭对账与重开)

## P0–P5 隔离候选

- `PI_COFFEE_RUST_COMMAND_ONLY=1` 仅由宿主在已确认 Windows 长连接不可用、原生 SSH 单次命令可用时设置。默认仍优先双向流。启动状态未知不会切换通道重发。运行中失联只在旧 Worker 停止可证、原登录匹配且授权仍有效时恢复只读观察。原视图失效。
- 平台选择不授予 Linux 或 macOS 恢复权。受管接入从现有 POSIX 策略文件按 scope、platform 和 revision 读取 allowReconnect。macResumeTimeoutMs 缺省 12000，范围 1 至 30000。存在未决写入时 Mac 不自动等待续作。
- 可信启动器可在当前绑定已打开后使用 `bindDesktopCli`。它不能用于新选机或创建配额外的第二会话。见 [Pi 独立接入](../pi/README.md)。V2 Web 自动选择新启动器及真实 Codex 仍需独立验收。
- 可信应用见证通过 `resolveUncertain` 提供。Windows 普通应用效果使用 `kind: "applicationEffect"`、`outcome: "verified"` 及独立证据的 64 位十六进制 SHA-256 作为 evidenceId，必须对应原操作、原授权和原登录。文档关闭仍走专用证明。POSIX 原实例已结束时，配对助手可按原实例和原操作记录校验证明。原结果仍保留，不能以提示词、模型自报或单纯进程退出来证明成功。

## 单独核验 LocalSend

运行本目录的 LocalSend 组件探针前，在当前进程环境中将 CU_PROBE_PINNED_PEER 设为已获授权的 SSH 目标（user@host）。参数 peer 必须与它完全相同。探针使用调用者提供的已验证主机密钥和已有 SSH 控制连接。不要把实际地址、账号或凭据写入仓库。
