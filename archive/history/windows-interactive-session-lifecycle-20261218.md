# Windows 交互会话生命周期调研与 PI Coffee 选型

2026-12-18 UTC · [Computer Use 父议题 #182](https://github.com/awangs1986/pi-coffee-server/issues/182) · 研究建议，未改动产品或设备

## 结论与选型

**建议给 PI Coffee 补一层 Windows 会话管理，让专用测试机能自行准备和维持交互桌面。** 默认测试机和个人协助使用同一个桌面工具，按设备事先批准的用途走两套规则。Codex 与 Pi 留在服务器，用户不必为了每轮测试打开远程桌面窗口，模型也不用学会操作登录界面。

| 要解决的问题 | 最值得参考 | 对 PI Coffee 的取舍 |
| --- | --- | --- |
| 开机无人登录，谁准备桌面 | [UiPath Robot](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/windows-sessions)、[Blue Prism](https://documentation.blueprism.com/bp-7-5/en-us/Guides/login-agent/login-agent.htm) | 设备侧先有独立于桌面助手的会话管理能力。只为专用测试身份按需登录 |
| 连接已通，怎样确认能工作 | [Cua](https://cua.ai/docs/cua-sdk/concepts/how-sandboxes-work)、[Windows 会话状态](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w) | 区分连接、登录、桌面可读、目标可见和获准输入 |
| 执行中断线，怎样恢复 | [Chrome Remote Desktop](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/remoting/host/desktop_session_win.cc)、[FreeRDP](https://github.com/FreeRDP/FreeRDP/blob/master/client/common/client.c#L1394-L1446) | 旧控制权立即失效。仅对本任务持有的连接做限时恢复，然后重新观察 |
| 做完、取消或崩溃后怎么办 | [UiPath 收尾策略](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/configuration-files)、[Automation 360](https://docs.automationanywhere.com/r/automation-360/cr-auto-login-settings) | 记录原状与归属。借用的桌面不注销，任务新建的隔离会话按策略回收 |

### 为什么上次 SSH 成功，桌面仍失败

同一台 Windows 测试机有三份独立记录。以下均按北京时间列示。原始材料仅留在任务目录，不随仓库分发。A、B、C 三份报告的 SHA-256 前缀依次为 `1b519dd5c06c`、`15acc2d502a3` 和 `8ec1b3780424`。

| 记录 | 能确认的事实 | 不能据此推断 |
| --- | --- | --- |
| 现场 A，历史桌面验收，见原报告第 67、85–89 行 | Windows 10 专业版上曾单独用远程桌面协议（RDP）维持显示，实际题目由 Coffee 桌面工具操作。断开时桥仍报 `control`，两个窗口均不可读。恢复到 `Active` 后可再次列窗和读取 | 历史成功不能证明原生 Codex 自行建立或解锁过桌面 |
| 现场 B，12 月 18 日会话诊断，见原报告第 13–25 行 | SSH 文件往返校验通过。Windows 06:44:41 记录重连，06:44:54 记录断开，两者相隔 13 秒。06:48 仍断开。两次只读观察均为 `window_unavailable`，工具报 `ready=true` | 没有客户端断开原因，无法分辨谁断开、是否网络故障或系统策略所致 |
| 现场 C，同日原生 CLI 对照，见原报告第 7–31 行 | Pi 1.6.0 与 Codex CLI 0.177.3 各一轮，均能确认 SSH。该配置下裸 Pi 未发现桌面入口，Codex 的官方工具调用正常返回，却没有可用的目标应用或浏览器。两组均未执行计算器题 | CLI 正常退出、没要求人工操作，都不能代替一次真实窗口读写。没有可比的 GUI 成绩 |

现场 A、B 指向 **Windows 交互桌面可用性**。现场 C 还涉及 **原生工具是否暴露并绑定了远端设备**。恢复前者后仍要独立验证后者。对过去另一台测试机长期顺利运行的经历，现有材料不足以还原当时的会话保持方式。

## 同类产品怎样管理会话

### Microsoft Power Automate

[有人值守的桌面流](https://learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/desktop-flows/troubleshoot-desktop-flow-run-queue-errors)要求当前用户与连接账号一致，且会话已解锁、连接正常。账号未登录、会话已锁定或连接已断开，都可能让任务无法启动。

[无人值守的桌面流](https://learn.microsoft.com/en-us/power-automate/desktop-flows/run-unattended-desktop-flows)需要相应的 Process 计划，用连接指定的账号登录目标机，通过 RDP 建立运行会话。该账号须有远程登录权限。流程运行期间本机屏幕保持锁定，流程不能使用控制台会话。默认每次新建会话，完成后注销。

在 Windows 10 和 11 上，按默认方式启动时，任何活跃用户会话都会阻止运行，锁着屏也算。Windows Server 上，同账号已有锁定会话也会报错。若机器或机器组启用[无人值守会话复用](https://learn.microsoft.com/en-us/power-automate/desktop-flows/run-unattended-desktop-flows#reuse-a-windows-session-in-unattended-mode)，流程结束后会锁定这次运行的会话，供后续运行复用。允许同一用户拥有多个会话的机器不支持此功能。微软还单列了[运行账号已有断开会话时的错误](https://learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/desktop-flows/troubleshoot-desktop-flow-run-queue-errors#unattendedusersessiondisconnected)。因此，复用能力有明确前提。

### UiPath Robot 2026.10

[用户模式](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/according-to-deployment)依赖已登录用户的活动会话。服务模式随系统启动，无人登录时也能接收作业。[Robot Service 管理登录和注销](https://docs.uipath.com/orchestrator/standalone/2026.10/user-guide/about-robots)，前台自动化需要用户凭据，执行器按注册用户的权限运行。

[作业由 Orchestrator 下发](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/windows-sessions)，目标机上的服务创建或接入会话，再在其中启动执行器。默认使用控制台，同一时刻只能有一个活动控制台会话。选用 RDP 时，服务在本机为指定账号建立或复用远程桌面。Windows Server 可以让不同用户在各自的 RDP 会话中并发执行前台任务。

UiPath 单独列出[作业结束后的四种会话策略](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/configuration-files)。默认策略 `TryReuseAndRestoreSession` 尝试复用会话并在结束后恢复原状。起初没有可复用会话时，结束后注销。另三种策略分别是每次新建并注销、保留活动会话、断开连接。

### Automation Anywhere 的 Automation 360

[Control Room 的自动登录策略](https://docs.automationanywhere.com/r/automation-360/cr-auto-login-settings)使用指定运行账号的设备凭据，支持始终新建、只复用、优先复用且缺失时新建。只复用时找不到会话就会失败。管理员可按新建、原先锁定、原先解锁和已断开四种情况，分别指定结束后注销、锁定或保持解锁。

[Bot Agent 支持说明](https://docs.automationanywhere.com/r/automation-360/bot-agent-auto-login-support)将正常完成、执行出错和主动停止都列入恢复流程。该文档还指出，在其列出的 Windows 10 和虚拟机场景中，若其他用户已登录或发生快速用户切换，产品会注销活动用户，再用运行账号新建会话。**这可能中断他人的工作。**

### SmartBear TestComplete

[SessionCreator](https://support.smartbear.com/testcomplete/docs/working-with/automating/session-creator/index.html)用指定凭据创建或接入交互会话。桌面版 Windows 上，如果测试账号已有会话，就必须明确选择复用，否则测试无法启动。通过远程桌面运行测试时，[关闭远程桌面窗口导致会话断开](https://support.smartbear.com/testcomplete/docs/testing-with/running/messages/operation-cannot-be-performed-user-session-disconnected.html)会使测试无法继续。

### SS&C Blue Prism Enterprise 7.5

[Login Agent](https://documentation.blueprism.com/bp-7-5/en-us/Guides/login-agent/login-agent.htm) 在机器启动、尚无人登录时即可与管理环境通信。计划任务可以要求它使用受管身份完成 Windows 身份验证。用户会话就绪后，常规运行组件启动，[负责登录的组件随即退出](https://documentation.blueprism.com/bp-7-5/en-us/Guides/login-agent/troubleshooting.htm?TocPath=Guides%7CLogin+Agent%7C_____5)。这给冷启动提供了一个可借鉴的顺序。不能指望一个只在登录后才存在的进程解决首次登录。

### 远程控制、持续集成与 AI 桌面工具

| 项目 | 一手资料体现的机制 | 值得采用的部分 |
| --- | --- | --- |
| Chrome Remote Desktop | Chromium 的 [Windows 会话实现](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/remoting/host/desktop_session_win.cc) 分开处理控制台与 RDP。`OnSessionAttached` 为特定会话启动工作进程，`OnSessionDetached` 清理启动器、请求处理器和会话标识，仍在监听时启动超时计时器 | 监视器可跨断线存活，每次重新接入都重新绑定执行进程。仅借鉴生命周期 |
| FreeRDP | [开源 RDP 实现](https://www.freerdp.com/)在[客户端重连代码](https://github.com/FreeRDP/FreeRDP/blob/master/client/common/client.c#L1394-L1446)中区分可重试故障和登录被拒，有可配置的次数限制 | 作为独立的 RDP 连接组件候选。Coffee 另行限定总时长，校验目标与作业归属 |
| Azure Pipelines | [微软 UI 测试说明](https://learn.microsoft.com/en-us/azure/devops/pipelines/test/ui-testing-considerations?view=azure-devops)区分无头浏览器和交互桌面。其 Windows 交互式代理方案采用自动登录，文档警告断开 RDP 可能让桌面锁定、UI 测试失败 | 为有界面测试单独调度环境。个人电脑不采用长期自动登录 |
| OpenAI Computer Use | [Windows 桌面说明](https://learn.chatgpt.com/docs/computer-use)要求前台活动桌面和可见应用，建议离开时维持未锁状态或使用独立 VM。[远程连接说明](https://learn.chatgpt.com/docs/remote-connections)分别描述连接桌面主机和通过 SSH 打开项目 | 这些说明适用于文档所述的桌面产品。没有证据表明任意 Linux CLI 只凭 SSH 就能控制 Windows 图形界面 |
| Cua | [沙箱模型](https://cua.ai/docs/cua-sdk/concepts/how-sandboxes-work)把连接与环境的生存期分开。后端报告运行并通过所声明的探针才算就绪。断开连接不会销毁环境，[已有机器也有直接连接模式](https://cua.ai/docs/cua-sdk/reference/sandbox) | 运行环境、工具连接和一次操作授权各自管理。沙箱存活本身不能证明 Windows 可交互 |
| Microsoft Windows Agent Arena | [基准的 VM 准备流程](https://github.com/microsoft/WindowsAgentArena#3-prepare-the-windows-11-vm)用带应用和命令服务的 Windows 11 基准快照提供可复现环境 | 普通应用回归可选独立 VM。涉及真机显示、DirectX 或外设的验收保留物理机 |

## Windows 实际提供哪些信号

最容易误判的一点来自 [OpenInputDesktop 的返回约定](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-openinputdesktop)。**在已经断开的会话中，Windows 仍可返回一个桌面句柄，指向用户将来恢复连接后才会激活的桌面。** 仅凭助手进程存在、桌面名为 `Default` 或拿到了句柄，均不足以判定现在可以输入。

| 要确认什么 | 对应信号与局限 |
| --- | --- |
| 服务与用户桌面是否分开 | 微软的[交互式服务说明](https://learn.microsoft.com/en-us/windows/win32/services/interactive-services)建议在用户会话中运行独立 GUI 进程，通过有访问控制的进程间通信联系服务。会话 0 中的服务承担管理工作 |
| 用户是否仍登录、是否连接、是否锁定 | [WTS 连接状态](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ne-wtsapi32-wts_connectstate_class)中的 `Disconnected` 允许用户仍处于登录状态。[扩展会话信息](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w)另有会话编号、登录时间及锁定、解锁或未知标志。单查[物理控制台编号](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-wtsgetactiveconsolesessionid)会漏掉 RDP 目标 |
| 何时重新判断 | [会话通知](https://learn.microsoft.com/en-us/windows/win32/termserv/wm-wtssession-change)区分登录、注销、锁定、解锁、控制台与远程连接变化、桌面就绪。[服务接收通知](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/nf-wtsapi32-wtsregistersessionnotification)和用户窗口的入口不同。建议事件触发重查，启动、重连和动作前主动核对 |
| 应用能否看到正确画面 | 同一窗口站可有[多个不同桌面](https://learn.microsoft.com/en-us/windows/win32/winstation/desktops)。若用 DXGI，[创建复制对象](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutput1-duplicateoutput)可能直接报会话已断开，[取帧](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutputduplication-acquirenextframe)遇到桌面或显示模式切换可能要求重建捕获对象 |
| 熄屏还是睡眠 | [显示电源通知](https://learn.microsoft.com/en-us/windows/win32/power/power-setting-guids)与[系统睡眠及恢复](https://learn.microsoft.com/en-us/windows/win32/power/system-power-states)是独立信号。显示器熄灭时按所需能力实测可读性。仅凭心跳消失也不能断言整机睡眠 |
| 为何只连了 13 秒 | 微软 RDP 控件把[建立连接](https://learn.microsoft.com/en-us/windows/win32/termserv/imstscaxevents-onconnected)、[完成登录](https://learn.microsoft.com/en-us/windows/win32/termserv/imstscaxevents-onlogincomplete)、[断开原因](https://learn.microsoft.com/en-us/windows/win32/termserv/imstscaxevents-ondisconnected)与[扩展原因](https://learn.microsoft.com/en-us/windows/win32/termserv/imsrdpclient-extendeddisconnectreason)分别提供。采用其他客户端应采集等价事件，和设备的 WTS 事件按连接编号关联。无原因时保留未知 |

## PI Coffee 当前在哪一步

以 Server 1.39 的 `94a3a6c` 和 Windows 助手 0.3.1 对应的设备源码 `b207aee` 为基线。另参考本地未发布评审稿 `d6f40b0` 的 `docs/spec/tool-registry.md`（R11、R15）、`docs/development/tool-registry-desktop-v1.md`（第 2、3 节）、`docs/testing/tool-registry-153.md`（R00、R01）及设备候选 `0f4c86d`。候选能力不计作已上线。

1. **有自动配对与启动，缺少无人登录时的准备。** [启动脚本](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/start-interactive.ps1#L8-L36)按同账号的 `explorer.exe` 搜索唯一会话，通过交互式计划任务启动助手。这要求桌面事先存在。[之前的前台验证](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/docs/reviews/computer-use-foreground-20261216.md)也记录了 OpenSSH 服务和用户桌面的差异。
2. **已有授权与真实可操作性可能分离。** [桥接的状态查询](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/packages/desktop-runner/bridge.ts#L321-L331)返回工具通道的 `ready`，[授权状态](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/packages/desktop-runner/bridge.ts#L420-L430)可返回 `view` 或 `control`。这些字段都没有证明此刻能读到目标。
3. **观察错误会丢失具体原因。** [列窗入口](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/windows-list.ps1#L1-L5)检查[桌面句柄和名称](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/native.ps1#L27-L33)。[观察异常处理](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/on-demand.mjs#L59-L65)把多类异常合并为 `window_unavailable`。候选设备同文件第 125 行仍有这一归并。只有这条错误时无法精确还原失败分支。
4. **插件切换无法修复两者共用的桌面。** [现行 Codex 适配器](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/codex-adapter.ts#L201-L213)在绑定 Coffee 桌面时关闭原生电脑操作入口。拟议的 Oh My Pi 主执行器和 Microsoft HCU 备用执行器共享 Windows 交互桌面。仅当桌面健康、主插件单独出错、旧动作确认未发送时，才适合切换并重新观察。

## 建议怎样接入

### 一次配置，两种用途

**专用测试机。** 提前指定可无人值守运行的设备、机器人身份、允许的登录方式、最长时限和收尾方式。一次配置后，由第一次需要 GUI 的调用自动申请，纯构建、命令和文件任务不申请。任务不需要新增斜杠命令、选设备弹窗或每轮提示词。若专用环境本来就有可用桌面，直接复用。没有登录会话时，才由获准的会话组件发起正常 Windows 登录。登录凭据由受管组件持有，不交给模型，不经命令行传递。

**个人电脑或临时 `/sshme`。** 默认只使用本次授权目标已有的交互桌面，不改变用户的登录、锁屏或注销状态。即便同一台机器也登记过测试用途，本次协助不能继承无人值守权限。目标不明、有人占用或控制授权已撤销时停止。两类任务都保留本机急停。

**先用现有测试机条件验证。** 现场 A 的 Windows 10 专业版属于[支持传入 RDP 的版本](https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/remotepc/remote-desktop-allow-access)。先评估在独立控制环境用 FreeRDP 按需建立并维持获准的专用 RDP 连接，Windows 设备侧核实会话，实际 GUI 操作仍由授权助手完成。这样可以把曾经依赖人工保持的显示连接交给程序管理。可行性还取决于已有 RDP 权限、网络、认证策略、许可和目标应用的实测表现。没有相应条件时明确报告缺项，不自动开放端口或改变系统策略。真机图形工作负载单独验证控制台方案。

**最容易遗漏的是已有断开会话。** 对现场 B 这种情况，先查是否有本系统记录的专用会话归属及有效的重连授权。二者齐全且未锁定、无人接管时，才允许会话组件尝试恢复。发现同账号的陌生会话、锁定或状态未知时，保留会话并说明阻塞原因。首次纳管不能凭 SSH 登录名推定老会话属于自动化任务。后续作业若采用独占测试身份、按需建会话、完成后回收的方式，就能减少这种遗留状态。

### 从第一次观察到收尾

| 阶段 | 建议行为 | 发生变化时 |
| --- | --- | --- |
| 确定目标 | Host 从已确认的 Work 或 SSHME 绑定取得设备、用途、任务代次及允许的会话策略。工具箱只负责发现和路由 | 桌面配置冲突单独报告 `desktop_profile_conflict`，给出阶段和脱敏子原因，不换设备 |
| 准备会话 | Windows 管理组件独立于执行器运行，核对账号、会话号、登录时间、连接类型、锁定状态和归属。只允许一个任务持有当前桌面的输入权 | 未登录、已断开、已锁定、他人占用和状态未知分别返回。无法证明归属不抢占 |
| 证明可读 | 在已核准的会话内启动普通用户助手。按任务需求取得本次的新控件树或可验证的新画面，核对目标窗口及显示参数 | 窗口不存在、同名、抓帧失效分开报告。控件任务不强制截图，视觉任务不能只用控件树通过 |
| 允许动作 | 确认设备、登录实例、窗口、控制许可及当前观察均有效。写入前再核对，批次登记操作编号。应用结果单独回读 | 用户接管、锁屏、安全桌面、急停或授权撤销立即禁止输入，整轮不得自动恢复 |
| 处理断线 | 撤销旧输入权，废弃旧窗口引用、坐标与观察。只有专用模式、连接归本任务、故障明确可重试且仍获准时，才限时恢复连接 | 重新确认登录实例。授权仍有效时按原范围重新签发控制权并重新观察。旧操作结果未知时只按原编号查询，禁止自动重发。新登录不能假定原应用状态仍在 |
| 释放与追查 | 正常、取消、超时、进程崩溃统一收尾。设备端独立超时释放输入权，核对未决回执，记录清理结果 | 借用的会话保持原状。只收回自己新建且归属仍可证的资源。发现人工接管或未保存工作时停止自动注销，标记待处理 |

以上改变涉及[现有共享授权规则](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/docs/spec/computer-use-core.md)。目前页面隐藏、任务切换或租期失效都会结束共享，交互式流程仍按此执行。若未来需要专用测试在用户关网页后继续，须另行定义可撤销、有时限、带审计的作业授权。保持 Windows 会话不延长任何人的输入权限。

**前端建议。** 正常准备过程只显示一行状态，不弹设备选择框。故障信息以能指导下一步为准，例如“SSH 正常，测试桌面已断开，正在重新连接”或“个人桌面已锁定，已暂停操作”。诊断记录保留匿名目标、用途、阶段、会话代次、故障来源、断开原因、耗时、最后一次有效观察和待核对操作。去除用户名、地址、窗口正文、画面和凭据。

## 建议按什么顺序验证

| 优先级 | 试验 | 通过条件 |
| --- | --- | --- |
| P0 纠正误报 | 在同一目标分别准备未登录、已断开、锁定、助手未上线、窗口不存在、仅查看、可操作等状态 | 逐项返回真实阶段与原因。SSH 正常时不误报机器离线，不发出任何未授权输入 |
| P0 证明无需人工维持 | 专用测试身份分别从无人登录、已有可复用会话、自有会话已断开三种状态启动。全程不手动打开 RDP，读取本轮随机标记，完成一次可核验编辑与保存 | 机器、身份、窗口均一致，人工干预为零。独立验证保存结果，操作恰好一次，任务后按原策略回收。分列首次连接时间、首次可读时间和人工干预次数 |
| P0 复现短断线 | 分别在动作前、动作发出但未收回执时中断显示连接。补测用户接管、锁定、主动停止和另一任务竞争 | 客户端与 WTS 事件可关联。旧引用失效，仅对已授权且已确认的临时断线尝试恢复。重复写入、越权输入、错误接管均为零 |
| P1 运行稳定性 | 助手崩溃、Host 重启、熄屏、睡眠恢复、分辨率或 DPI 改变、任务取消与超时 | 设备独立释放，旧帧失效，权限与业务回执分别核对。分别统计恢复成功率、恢复耗时、资源残留 |
| P2 环境覆盖 | 对照物理控制台、受管 RDP 和可选 VM，分别测典型桌面应用、DirectX 画面和输入回读 | 分别公布可读、可操作、完成、人工介入和回收数据。不能用普通应用的成绩代替游戏验收 |

**保留原生对照要求。** 两组都先得到同等、可验证的交互桌面，再用同一服务器端 Codex CLI 和 Terra 6.1 独立验收。原生组不得加载 Coffee 操作工具。先证明两组能读到同机盲码并完成一次无害写入，再按原计划打分。任何一组没有桌面入口都记为受阻，不能计作另一方胜出。

本次仅审阅厂商一手说明、源代码和既有证据。没有接入设备、运行新测试、启用服务或更改配置。上述会话管理器、自动恢复策略和验收表均为研究建议。
