# 哪些能力已经有证据，哪些还没接通

2026-12-20 · 交接资料、已还原候选源码和[本轮现场记录](153/field-20261220.md)复核。版本以 [SOURCES.md](../SOURCES.md) 为准。下面每项只对所列环境和动作负责。不同版本、脚本、模型与外部观察者取得的结果不相加。

**结论**　153 确认可达，助手主包在设备上。临时客户端接回桌面、助手读取真实窗口、模型发现工具都有各自的证据。尚无一场记录证明同一候选从网页接单，在用户离开后独立完成、验证并交还工作。不能据此推算完成百分比或与本地 Codex 的胜负。

**R13 增量**　[Linux 154](154/r13-development/README.md)分别记录 X11、Wayland 独立桌面和已锁定原登录的结果。正式网页模型自主、系统空机登录与 macOS 实机均未验收。Windows 行仍使用 R12 的证据。

**R12 增量**　[Windows 153](153/r12/README.md)补充真实记事本和写字板的分步操作、跨轮核验、主动关窗、资源提醒、错误补报和 V2 安装专项。真实网页模型自主任务、用户接管与全部锁屏现场仍开放。后文保留各版当时的证据范围。

**R9 增量**　[窗口化图形样本](153/r9/README.md)补齐 DX11、DX12、OpenGL、Vulkan 和 GDI+ 的局部回图、点击与页面回读。DX11 有真实 123 Codex 自主操作。WGC 在真实窗口通过，默认黑帧自动切换由组件验证。下表的早期图形证据保留原测试范围。

**R8 增量**　[153 的两类实机任务](153/r8/README.md)分别证明模型能用通用工具自主写对负小数，研发方能用同版工具操作复杂自绘软件并保存。回读变化、业务正确和文件持久化各有独立证据。文件证明尚未接回普通 Work。

**R7 增量**　[153 当时结果](153/r7/README.md)已覆盖断线核对停止、局部图手势和快捷键的程序验证，模拟 Hub 搜索可恢复原值。[151 的 R6 旧记录](151/r7/README.md)无独立停止证据。未完成真实项目操作。

**R6 增量**　[153 选测](153/r6/README.md)覆盖设备选择和控制协议。[151](151/r6/README.md)能读取 Cubase 的控件和整窗图，控制时中断，尚未在实机完成设值。

**R5 增量**　[0.5.7 单项报告](153/r5/README.md)记录 153 上的跨包模拟联调。已验证检索、读窗范围、按 ID 升权和单次后台参数设值回读。尚未验证同一真实网页任务和真实 Windows 写入。

**R4 证据**　[153 单项诊断](153/diagnosis-20261220/REPORT.md)和[原始结果摘要](153/diagnosis-20261220/evidence.json)记录同版不同试次。隔离 Web 任务触发原生确认。独立助手核对两窗内容正确，申请控制在 Host 返回 view_only。Windows 组件中仅最近输入时间变化便可阻断后台动作。没有真实点击或保存。

## 一、哪些动作在真实环境发生过

| 用户关心的能力 | 能确认的最远一步 | 证据没有覆盖什么 |
|---|---|---|
| 连接目标电脑、找到正确助手 | [当次 153 SSH 和目录核对](153/field-20261220.md)确认目标身份与主包 60/60 项一致 | 本次旧 Host 仍绑定 151。[隔离候选](153/r17/route/README.md)有命令与文件回执，[R3](153/r17/lifecycle/README.md)另有只读 GUI 回执，尚缺同一网页 Work 的真实模型业务结果 |
| 无需重复准备全部依赖 | [0.5.6 Windows 补测](../archive/history/153-Windows-recheck-20261220/report.md)设备包 102/102，含离线 OMP 首次准备、缓存复用、原生模块加载 | 部分会话和窗口样本是模拟。用户从仅配置 SSH 到首次读窗、升级后再用仍需实证 |
| 不通过额外桌面端口读窗口 | [0.5.6 SSH 修复记录](../archive/history/153-Codex-MCP-20261219/report.md)有真实 Windows 标准流和只读授权、内容、停止回执。脚本通过 MCP 核对两个同名窗，新码与颜色相符，零截图、零写入 | 需临时显示环境。没有证明新作业自动维持显示，也没有证明模型会自主选择 |
| 隔离网页任务到真实 Codex | [本次 Web 网关](153/diagnosis-20261220/REPORT.md)成功加载 search 和 call，第六次搜索命中观察工具。人工确认请求到达客户端 | 未代答，Registry 执行调用 0 次。生产页面与模型自主读窗未验 |
| 模型自己发现桌面工具 | [两次 Codex 首试](../archive/history/153-Codex-MCP-20261219/report.md)分别进入状态查询和观察。第二次收到两个候选窗口后停止 | 两次都有人确认，R00 均未独立完成，R01 未发题。人工辅助和脚本结果不替代模型首试 |
| 读取真实应用、按需回图 | [153 的 0.5.3 设备样本](../archive/history/windows-153-053-live/README.md)在记事本读到 27 个控件，两次读码正确，文件未变。主备分开读测试窗并返回图片 | 当时的本机隔离夹具和旧版组合。未验证主备接管、局部像素准确性或双屏 |
| 执行输入、滚动、保存、拒绝和停止 | [早期 153 报告](../archive/history/Desktop-Runner-153-report.md)有混排输入与一次保存、滚动、拒绝零写入、停止后确认数不增等独立样本 | [隔离复核](../archive/history/153-AB-isolated-5c6f820/153-isolation.md)确认系旧 Host、旧助手、不同模型与复用会话。不能证明当前版本记事本重开或正式对照 |
| 断开后接回原桌面 | [153 真实校准](153/r17/lifecycle/README.md)从断开锁定接回原登录，读对新码并锁回。调用端退出、到期、撤权均已验证 | 缺同场人工关窗和正式模型观察。未验主动 Win+L 后的恢复 |
| 重启后准备新桌面 | [单次冷启动记录](../archive/history/153-FreeRDP-cold-boot-20261219-1754.md)先有 SSH，再经正常认证得到活动新桌面 | 是新登录，未完成应用任务或证明产品能自动执行 |
| 窗口化 DX11 与局部图 | [本轮 153](153/diagnosis-20261220/REPORT.md)的 PrintWindow 返回普通和 D3D11 自绘新标记，5 张图的目标色块、尺寸和区外标记通过。两次 OCR 均未核准编号 | 单显示器、96 DPI、无输入。未验证模型实际收图、点击映射、WGC 或 DXGI |
| 早期 DX 画面 | [164 设备的 DXGI 实验](../archive/history/DXGI-164-Results.md)在点亮的单屏上验证 DX11 Flip、DX12 共 48 帧，包含 0.3.0 图形库 | 属于自有测试程序。未证明 153、真实游戏输入、多屏、HDR 或整条远程链路 |
| 本地 Codex 参照 | [153 本地历史记录](153/local-codex-20261218.json)证明官方客户端曾运行且能列出应用 | 当时未找到目标记事本。正式有效配对为零，双方无分数，不能宣称已达到或超过本地效果 |

## 二、哪些已经有代码，还缺什么连接或实证

| 设计要求 | 候选里已有的部分 | 下一份能改变判断的证据 |
|---|---|---|
| 配置一次并持续使用 | [路由](../sources/server/src/host/desktop/routing.ts)、[Runner](../sources/server/src/host/runners.ts)、[按需准备](../sources/server/src/host/desktop/launch.ts)、[组件](../sources/server/src/host/desktop/components.ts)核对目标、包和缓存 | 仅完成配置与许可的设备，首次打开、再次使用、版本切换、中断恢复都读到新内容，无手工维护 |
| [助手版本及自动更新](../docs/spec/computer-use-core.md#assistant-version) | [设备包](../sources/device/packages/desktop-runner/package.json)和主备归档均有 0.5.6 版本号。[Host 包清单](../sources/server/src/host/desktop/ssh-packages.ts)固定两包摘要。[启动器](../sources/server/src/host/desktop/launch.ts)按摘要选目录、缺包时投送，缓存不符会拒绝 | [助手问候](../sources/device/packages/desktop-runner/connection.mjs)与[Host 握手](../sources/server/packages/desktop-runner/ssh-session.ts)中的 v=2 是协议号。R5 已在主包连接中核验进程版本与清单摘要。仍缺自动切换到最新兼容版及升级后继续完成原任务的证据 |
| 原有连接承载通信 | [SSH 接收](../sources/server/src/host/runner-ssh.ts)、[分帧协议](../sources/server/packages/desktop-runner/ssh-wire.mjs)和[直连规格](../sources/server/docs/spec/desktop-ssh.md)已有 RPC、心跳、分块图与回执 | 同一在线任务核对实际接收者、命令、文件、GUI 和助手。另计显示连接的可达性和流量 |
| 工具自动发现与审批 | [策略](../sources/server/src/host/tool-registry/policy.ts)、[工具提供方](../sources/server/src/host/tool-registry/desktop.ts)、[Codex 审批](../sources/server/src/host/codex/coffee-approvals.ts)和[Pi 扩展](../sources/server/src/host/pi-environment-extension.ts)已接入候选 | 核实实际线程加载的工具，模型按 ID 自主核对同名窗口。已批准范围内无需中途人工代答，拒绝仍有效 |
| 后台优先，允许必要前台 | [OMP](../sources/device/packages/desktop-runner/omp-session.mjs)有设值、菜单和语义动作。[原生驱动](../sources/device/packages/desktop-runner/native-driver.mjs)的前台切换有空闲限制。[网页](../sources/server/public/desktop.js)控制请求仍要求确认 | 在另一应用活跃时，分别验证后台成功、只能前台且允许、明确不抢鼠标三条结果。没有证据证明用户限制能贯穿执行与恢复 |
| 局部截图和双屏 | [公开工具](../sources/server/src/host/desktop/tools.ts)支持 region，[取图](../sources/device/packages/desktop-runner/windows.ps1)有整窗采集后裁剪，[映射保护](../sources/device/packages/desktop-runner/VisualGuard.cs)检查几何和 DPI | 需测副屏负坐标、不同缩放、移动跨屏后的误点与泄露。分别记录采集像素、回传量和 Token。未发现同条件效率结论 |
| 受管显示与回收 | [R3 首次观察及归还](153/r17/lifecycle/README.md)已通过，R2 另验失联、到期和撤权 | 正式关窗、控制授权和文件持久化待验。上一版的一笔历史未知预约通过离线复核人工收尾 |
| 锁屏中断与恢复 | [会话判定](../sources/server/packages/desktop-runner/session-probe.ts)会拒绝锁定。现有独立服务要求 userLocked=false。已有[写入中断回归](153/README.md) | 普通断开、自动锁屏、主动锁屏、新登录各自验证。允许恢复时须核对旧操作效果和原保护状态。明确停止后不得自动重启 |
| 保存、关闭、原路径重开 | [操作回执](../sources/server/packages/desktop-runner/operations.ts)有 confirmSave，[设备入口](../sources/device/packages/desktop-runner/on-demand.mjs)有可选 testDocument，[评测连接](../sources/server/scripts/lib/desktop-notepad.mjs)有 bindNotepadTrial | 缺真实写入者、文档关闭与从磁盘重开的关联证据。菜单请求、模拟回执、切换标签不算完成 |
| 单写入者与故障恢复 | [切换处理](../sources/server/src/host/tool-registry/desktop.ts)、[设备仲裁](../sources/device/packages/desktop-runner/arbiter.mjs)和[预约回归](153/README.md)覆盖部分异常 | 实机验证旧写权释放后才可接管，未知保存不补发，停止时输入释放和归还可核实 |
| 游戏操作及其他客户端 | [游戏接口](../sources/device/packages/desktop-runner/GamePort.cs)和[设备动作](../sources/device/packages/desktop-runner/desktop.mjs)有受限测试能力。[Pi 独立插件](153/README.md)有 93/93 和集成 7/7 | 真实游戏结果未验。Server 仍固定 Pi experimental.8，独立 .9 不等于已集成或 Pi 无人值守通过。手柄与其他桌面平台继续暂停 |

## 三、优先核对的两个实现细节

**已有安装可能掩盖首次使用缺口。** [受管预约](../sources/server/packages/desktop-runner/dedicated.ts)先取得显示再调用 open。[显示准备](../sources/server/src/host/desktop/job-display.ts)使用的[会话探测](../sources/server/src/host/desktop/vm-console.ts)直接读取设备上固定版本的 files.json 与 session.ps1。普通的[按需投送](../sources/server/src/host/runners.ts)在 connectSsh 调用 launchWindows 时发生。若没有更早的组件准备，干净设备或升级后的受管路径可能先因缺少探测文件而停止。153 目前恰有这些文件，不能用它推断首次配置必然成功。这是静态发现，尚未复现。

**普通用户和专用测试机的覆盖范围不同。** [作业匹配](../sources/server/packages/desktop-runner/dedicated.ts)和[服务](../sources/server/src/desktop-vm-console.ts)目前只接受专用 testing 目标。即使 17–19 全部通过，也还要在产品授权模型下证明用户自己的电脑可以独立使用。不得借用测试机许可代替个人授权。

详细回归数字与剩余失败保留在 [STATUS.md](../STATUS.md)。[P0–P6 清单](../ROADMAP.md)按用户结果安排，测试数量不充当用户任务成功率。
