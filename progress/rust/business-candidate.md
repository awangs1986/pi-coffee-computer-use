# R2 Rust 业务候选与验收记录

## 当前配对 · 三平台真实设备观察

[三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-cf6efd1.tar) · [Windows 同源只读配对](../../../artifacts/Computer-Use-Rust-R2-windows-read-75daa60.tar) · [制品核验](release-evidence.md)

Windows 修复了跨权限的助手进程身份核验和双向命名管道阻塞。隔离 V2 可在省略两套旧桌面 npm 包时构建。Windows 在缺包状态自动安装并完成记事本窗体、局部 PNG、停止及原会话归还。首写先落盘，实际写入后断线，重启 Provider 按原号查到回执并拒绝重复提交。独立 Rust CLI 从同一目标读到实际文字和同号回执并完成停止归还。[153 实机记录](windows-bootstrap.md#153-真实只读接续)

Linux 五类虚拟桌面通过真实 Mousepad 控件、局部 PNG 和归还。Xfce 后台修改后的回读未确认。macOS 105 通过真实 TextEdit、局部 PNG 和停止。拖动前的激活未确认，未派发拖动。两条 POSIX 原号都经新 Provider 查证并保持未决。已清理 153 和 105 本次安装目录及临时应用样本、154 样本文件及测试网络命名空间。[154 与 105 实机记录](platform-setup.md#当前配对实机复核)

实际 Web 原生 Agent 会话查询返回 `expired_session`。本轮真实设备证据来自隔离 V2 Work 和公开 Provider/CLI。网页 Agent、Linux 动作、Mac 拖动、R16 跨版本回退等剩余门槛见 [R01–R26](acceptance.csv)。生产未切换。

## 前一配对 · 受管显示与 Host 报告独立运行

[三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-4dc2dc5.tar) · SHA-256 `7a79dc2592c1dd7e18cb840f035cf9712bcb960faa54d39199a62d89d0b07091`

Windows 受管显示使用同版 Rust 进程监管 FreeRDP 和私有 X server，V2 继续提供已授权的原目标及凭据。凭据经私有标准输入交给客户端，客户端退出后仍须查证原 Windows 会话是否归还。普通 SSH 和文件传输的 REPORT 沿用原 Host 账本格式，可读出旧记录并追加新结果。Rust 路径的这两项均已解除对旧桌面 Provider 的加载依赖。

154 隔离 V2 通过类型检查及 Work、显示定向回归 14/14，最新 Windows 只读配对的 2 项定向联调也通过。新增用例验证旧包缺席时可打开受管显示会话及 Host 报告，状态查询零 SSH。Rust Provider 8/8，Host 适配与 CLI 5/5。154 另对固定版本 FreeRDP 做一次无图形的正向核验，4 份 Debian 包摘要、实际运行文件、库链接及动态链接全部匹配。私有运行时位于隔离测试目录，未启动 RDP 连接。本轮未向 105 投放文件。

Windows 首次真实观察使用 [同版只读配对](release-evidence.md#配对与取证)。当前工具缺少 `coffee_desktop.inspect`。153 真实只读冷启动、首写断线后的原号核验、三平台真实 Web/Agent 和应用归还仍待验，生产切换依赖这些证据。

## 前一配对 · Windows 登录复用和停止确认

[三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-e36f765.tar) · SHA-256 `91e864f96e3ba8e2bc8c35518d62ef58f122f5d709924809e959de5545f5de40`

隔离 V2 的 Rust 路径接回已授权的 Windows 保存连接和 SSHME。沿用原登录、主机密钥和权限，撤销保存连接后旧句柄拒绝派发。只读协助没有写入工具，单次临时 SSH 不获得桌面权限。新回归发现取消过程中，Host 的退役请求可能抢在设备停止回执前到达，导致已能确认的停止被错误登记为未确认。Rust 现在等当前停止回调返回后再答复该请求，同一时间的普通请求仍报告忙碌。

154 上 V2 类型检查通过。最新配对的 Work 回归 6/6，其中新增一项覆盖两条授权路由、原登录与主机密钥路径、撤权拒绝、停止确认及单次临时 SSH 的限制。既有 SSHME 授权和接入回归 139/139。Rust Provider 的 6 项与独立 CLI 的 1 项通过。应用端使用受控协议样本。另有 [R2-A1 Windows 只读配对](release-evidence.md#配对与取证)。

运行器仍未提供 `coffee_desktop.inspect`。本轮未启动真实应用或投放文件到 105。Windows 的真实缺包观察、首次写入断线后的原号核验与三平台实际桌面归还仍待验。

## 前一配对 · 独立 CLI、Mac 向导和 Windows 显示接入

[三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-7f21c92.tar) · SHA-256 `576d68689693224b52227a291b5b1d696e9318f492a59fcb4c2586215f275ed0`

独立宿主可从同一适配器绑定 Rust CLI。Rust 负责首次观察、控制视图、操作号、原号回执和停止。V2 设置页可为已确认主机密钥的 Mac 启动签名向导，查询、暂缓及丢弃换机后的结果。Windows 显示接入增加系统 RDP 设置读取。只有受管登记明确允许并读到已关闭时才请求启用，再由 Rust 回读确认。

| 位置 | 验证 |
|---|---|
| Linux 154 | Rust Provider 防重放与回执专项 5/5，公开 CLI 进程级用例 1/1。CLI 使用真实 Rust 进程与受控设备端，核对新视图、操作号、持久回执、重启查原号以及停止。隔离 V2 类型检查通过。HTTP、设置页、授权及 Windows 显示和传输共 53/53，使用最新配对的 V2 Work 与 Mac 向导接入 5/5。 |
| Windows 153 | 经已确认主机密钥的原生 SSH 只读查询系统 RDP 设置，确认已启用。真实 RDP 接续、首次冷装观察和归还仍待验。 |
| macOS 105 | 经已确认主机密钥复核 SSH 和 Darwin arm64。此次未向 Mac 投放文件。向导真实启动、拖放与应用待验。 |

业务包和 Windows 只读包重新固定 Host、适配器和 V2 补丁，三个业务设备包及 Windows 只读设备包继续使用原来的构建号和字节。[制品校验](release-evidence.md) · [R01–R26](acceptance.csv)

当前工具环境未提供 `coffee_desktop.inspect`，运行器状态调用返回 `Unsupported dynamic tool namespace: null`。三台 SSH 均已接通。Windows 真实只读冷启动、首次真实写入断线、独立宿主实机任务和 V2 真机联调仍缺 GUI 证据，沿用 R2-A1 的顺序验收。

## 前一配对 · V2 三平台路由

[下载三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-0601379.tar) · SHA-256 `568d14753bf0e24716286f0ac327c7657f752a1595570510584239a8d9a2b582`

最新候选更新 V2 接入补丁与源码快照，三套设备包、构建号和 Host 配对沿用前一配对。一个 V2 Host 可同时加载三平台的固定配对。Work 按既有授权目标的实际平台打开其配对，SSH 执行前复核平台和目标。错配和缺少配对的平台各自拒绝，已验证的平台可继续使用。专用测试机设置可保存并回读 macOS 等已验证平台。

154 的类型检查通过。新增受控 Work 样本验证同一 Host 在三个授权路径上使用正确目标和启动命令，POSIX 启动命令核对实际包摘要。仅调用状态工具时没有 SSH。另一受控样本故意把 macOS 配对放入 Linux 位置，确认 Linux 和未配置的 macOS 均被拒绝，Windows 会话仍可打开。Mac 和 Linux 测试机的原生 SSH 提示已使用 POSIX 命令及文件路径。通过的定向用例共 63 项，覆盖 Work 配对、HTTP、设置页、会话、传输和授权。旧生命周期套件的 6 项条件用例未运行。

已在干净的受影响源文件上核对完整补丁从固定 V2 基线可应用。新归档的源码和补丁摘要均已核对。当前测试到达 SSH 边界，真实窗口、首次写入断线、macOS 网页授权向导联调及桌面归还仍待验。[接入配置](../../tools/rust/integration/README.md) · [验收表](acceptance.csv)

## 前一配对 · Windows 输入与发行资料

[下载三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-97ecdaa.tar) · SHA-256 `a9597a04c3a6f2b9a2f3a031b6daa57f8d431b6a702845a9c86db0b070b1c715`

Rust Windows 补齐 R16 的双击、拖动、滚动和控件文字输入。前景手势使用已取得控制权的目标窗口、局部帧和现有 Cua 动作。拖动与滚动派发前重新比对局部像素、窗口位置、DPI 与焦点。文字输入使用原来的字面量模式，确认为本次输入的精确插入才按控件值回读成功。所有动作继续使用原号及持久回执。

| 位置 | 本轮证据 |
|---|---|
| Windows 153 | 7 项定向原生组件通过。新用例验证滚动方向、步数及局部坐标，并验证中文、重叠文本和精确文字插入的回读规则。测试可执行文件已删除。 |
| Linux 154 | Rust workspace 24 项通过，2 项原登录守护测试保持忽略。三平台配对各通过 2 项隔离 V2 Work 回归。 |
| macOS 105 | 接收设备二进制 1,597,632 字节及少量签名输入。其摘要和签名匹配，版本读取为 `0.17.0`，只读登录探针返回 `desktop_locked`。从同一编译结果签名 AppKit 向导并回传，测试目录已核实删除。 |

候选附带可还原源码、文件摘要、实际构建工具版本、Cargo.lock、按目标划分的运行时 SBOM、45 个 Rust 运行时库的许可文本、Cua 上游声明及独立 KWin 组件。154 重新解包校验源码，核对三套 Host/设备配对及设备安装清单。设备包中仅 Cua 的 GNOME WinRects 扩展含 JavaScript，适配器仍留在 V2 Host。真实应用、画面与归还仍按 [R01–R26](acceptance.csv) 取证。[制品还原与回退](release-evidence.md)

## 前一配对 · 原号对账与 Windows 应用发现

[下载三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-17756ac.tar) · SHA-256 `94c6f29df6bf6503ab7ba6034c8cc6bf49b1a1183e92c2d1402f86a9a758af56`

Rust POSIX Host 恢复原 `resolveUncertain` 接口。待核操作须匹配原设备、原号和原登录。Host 持久化独立证据摘要，设备在原写入租约保护下核实并记录同一摘要，确认后 Host 才解除未决限制。设备回执丢失后可用同一摘要继续对账。原回执仍可读取，原操作号仍不可再次派发。缺少原登录证据的旧记录继续未决。该接口仅供受信 Host 使用。

Windows 按名称查询系统应用目录、已注册程序和用户及全局开始菜单。对传统快捷方式只读取路径和参数元数据，按现有程序规则核对本机可执行文件。带参数的快捷方式会被忽略，同名指向不同可执行文件时报告歧义。实际启动仍由原授权及原号约束处理。[Windows Shell Links 文档](https://learn.microsoft.com/windows/win32/shell/links)

| 位置 | 本轮证据 |
|---|---|
| Linux 154 | Rust 工作区 24 项通过，2 项原登录守护测试保持忽略。公开协议 3 项通过。覆盖证据回执丢失后重启继续、保留原回执、拒绝不同证据或登录以及阻止重发。图形效果来自受控输入。 |
| Windows 153 | 4 项原生程序查找测试通过。以临时的真实 `.lnk` 文件验证精确匹配、拒绝附带参数和歧义。经实际 SCP 依次安装前一业务配对和当前配对，前包仍完整。模拟旧进程握手时返回 `release_mismatch`。重启复用当前包、重新选择前包均传输 0 字节。测试目录和二进制已清理。 |
| macOS 105 | 只投放当前 1,597,744 字节设备二进制。摘要与签名通过，执行版本探针显示 `0.17.0`，登录探针返回 `desktop_locked`。已核实删除本次文件及目录。 |
| 隔离 V2 · 154 | `249c02e` 类型检查及 6 项配对和 Work 回归通过。包含限定任务、状态读取和受控准备失败补报。 |

Windows 组件探针以 `3facb80` 和 `17756ac` 的实际包分别发送 22,912,518 和 22,924,742 字节。拒绝旧握手由固定样本触发。真实交互升级、R16 原配对回退和真实应用联调待验。当前运行器状态接口仍返回 `Unsupported dynamic tool namespace: null`，所需 `coffee_desktop.inspect` 未提供。[R01–R26 状态](acceptance.csv)

## 前一配对 · 应用启动

[下载三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-3facb80.tar) · SHA-256 `82f0ad885816a3f24a27323f0ef3a7775be63f80395cc8d1033bbfd3b07180a7`

Linux 与 macOS 按宿主授权的名称、可执行文件、固定参数和工作目录启动。V2 隔离工厂可以读取原来的 POSIX 策略文件，按账号、设备平台和完整 revision 选中配置。Linux 私有桌面在同一个 systemd 单元内启动应用，并登记该工作启动的进程。

Windows 通过系统应用目录识别已注册的打包应用，用系统返回的进程号核验窗口。传统程序的启动器退出后，仍可核验同一可执行程序的新窗口。只跟踪本任务能证明归属的直接子进程。应用启动继续使用一次性取权引用、原操作号和未决回执约束。[Windows 应用激活 API](https://learn.microsoft.com/windows/win32/api/shobjidl_core/nf-shobjidl_core-iapplicationactivationmanager-activateapplication)

| 位置 | 本轮证据 |
|---|---|
| Linux 154 | Rust 工作区 23 项通过，2 项实机登录守护用例保持忽略。另有 9 项宿主协议回归通过。定向样本确认后台和只读任务拿不到启动表、旧策略文件按 revision 和平台绑定、私有监管进程拒绝把路径当作应用名。 |
| Windows 153 | 原生程序发现、拒绝未注册的应用标识和进程映像检查 3 项通过。已核实测试文件删除。 |
| macOS 105 | 本机非图形子进程的启动凭证与资源采样一致，锁定时取消等待后仍为同一原登录。设备助手和 AppKit 向导签名通过。本轮输入约 2.9 MiB，测试目录已删除。 |
| 隔离 V2 · 154 | 类型检查通过，三套最终配对各 2 项通过。覆盖真实工厂与 HTTP Work 入口的状态、限定任务准入和受控失败补报。 |

Windows 实际应用激活与进程转交、Linux 私有桌面中的窗口和 macOS 真实应用仍须走批准的 GUI 入口复验。当前运行器仍未提供 `coffee_desktop.inspect`。[R01–R26 状态](acceptance.csv)

## 上一配对的组件证据

三平台已构建同一宿主协议的 Rust 业务候选。设备使用固定的 Cua Driver 0.84.1，Host 与设备助手为 0.17.0。压缩包内的 `manifest.json` 记录各平台的 buildId、配对及设备包摘要。另附 Rust CLI、锁定依赖、源码摘要与隔离 V2 补丁。

[下载三平台业务候选](../../../artifacts/Computer-Use-Rust-R2-business-97915ab.tar) · SHA-256 `0178be7cfcaf94fc0070199394c1ff11870e94b14b41f5b467b8bb793ecd13c8`

| 测试位置 | 实际结果 | 证据范围 |
|---|---|---|
| Linux 154 | Rust 工作区 21 项通过，2 项原登录守护用例沿用既往定向记录。公开协议及 JS 基线对照 10 项通过。Host 收据最小化调整后重跑 5 项通过。 | 验证 Windows R16 和 POSIX R13 的双向待对账约束。同一操作号只派发一次，登录不同时拒绝查证。POSIX 恢复后旧版可以读到终态。输入与画面由协议样本提供。 |
| Windows 153 | 核验实际 Windows 配对的前序原生助手版本。写锁兼容、互斥释放和 PID 样本 3 项通过。新版程序按名称解析、拒绝命令路径和核实进程映像 2 项通过。临时测试二进制已清理。 | 未启用业务输入。R2-A1 的真实只读冷启动与实际写入后的断线样本仍待验。 |
| macOS 105 | 最新 arm64 设备与 AppKit 向导通过签名校验。写锁、PID 样本、锁定原登录等待取消共 4 项通过。 | 向 105 每轮投放约 2.8 MiB 自有测试文件。签名产物回传后已确认测试目录删除。本批未打开授权向导、系统设置或个人软件。 |
| 隔离 V2 · 154 | 固定 V2 `249c02e` 类型检查通过。Windows、Linux 和 macOS 各 2 项 Work 与配对测试通过。 | 进入原 V2 HTTP Work 路径，读取状态、测试限定任务的业务制品准入、制造受控准备失败及补报。该批使用虚拟目标名以避免连入任何真实桌面。 |

## 写入与回退

Host 先持久化原号、目标及原登录，再派发。设备另持有该用户的写入租约和原号账本。回执丢失后，`receipt` 查询原号，`reconcile` 接受同一原登录上已经落盘的可证明终态。POSIX Host 也可以提交已独立核实的证据。确证不足的旧记录继续保留未决。POSIX 与 R13 共用目标栅栏和 R12 原回执路径。运行版本切换前仍须确认旧工作进程已经释放。

Linux 和 macOS 已接入业务取权、后台修改和前台输入，保留 POSIX 双击、文本输入与关窗后的编辑器回读。macOS 的同登录续作等待用户解锁，控制请求、旧窗口号和未决写入均不能触发该续作。Windows 业务候选已接入按名称观察、取得启动许可、验证直接启动的应用窗口，以及按原保存号重开和读回。

## 正式验收仍缺的证据

- **Windows R2-A1。** 先用 [同源码只读配对](release-evidence.md#配对与取证) 走真实缺包、Cua 首次观察和归还。业务候选随后执行真实写入，并在应用已发生动作、回执尚未返回时断线。重启后验证原号查证、拒绝重复提交和独立应用证据。
- **Linux 与 macOS。** Linux 五类桌面逐个验证实际画面、输入及归还。105 验证向导拖放、解锁后实际续作、Retina 局部画面和应用操作。
- **独立宿主与 V2。** 两条入口均需分别取得真实观察、原号查询和停止归还。V2 还需实际 Web/Agent 任务和图像投递。发行切换、版本升级、完整旧制品回退和应用级历史行为逐项核对。
- **应用启动。** Windows 快捷方式的原生发现已有实证。传统程序和已注册打包应用的实际窗口、进程归属与停止仍待实机验证。

本会话未得到 `coffee_desktop.inspect`，桌面运行器状态接口返回 `Unsupported dynamic tool namespace: null`。三台设备的 SSH/原生组件检查与真实桌面验收分别记录。[R01–R26 状态](acceptance.csv) · [分票](tickets.md)
