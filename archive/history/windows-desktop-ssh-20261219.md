# PI Coffee 技术调研 · SSH 已通，怎样让 Windows 桌面无人值守地工作

2026-12-19 · Windows 153 · 用于 17–19 方案决策 · 没有执行设备操作

## 结论

**把“用户可随时关掉查看窗口”做成常态，办法是让工作桌面的生命周期独立于查看者。** 对日常专用测试机，优先使用已经存在、合法可用的 VM 控制台。需要从零准备桌面时，由独立登记的会话服务按批准的运行身份向 Windows 申请交互会话。SSH 承担命令、文件、助手启动和通信。应用动作留给用户会话内的 Desktop Runner，控件优先，图片按需。

**对 153，下一步只验证关窗后原登录能否继续工作。** 现有记录显示 SSH 可达、来宾系统运行、原登录已断开且锁定。用 SSH 重启助手、换截图引擎、加虚拟显示器都不能补齐登录条件。普通 SSH 权限不能保证恢复一个已经锁定的个人桌面。即便 Winlogon 接受新的正常认证，也要独立证明回到同一登录、同一应用及同一文档。

三种目标的成本和证据不同。

| 用户要求 | 推荐路径 | 能证明什么 |
|---|---|---|
| 原工程和未保存内容必须在，刚关掉人工 RDP | G1，先在原机验证同一登录仍可交互。若符合事前批准的接续条件，再验证真实受管显示 | 关窗后生成的新标记可从原窗口读到，后续真实应用能保存并重开 |
| 专用机平时无需人连上去 | G2.1，始终有独立健康控制台，查看端可以全部退出 | 助手继续工作，新增 RDP 连接可以为零。若从未经历人工 RDP 关窗，不能计为 G1 |
| 任务可从文件重建，机器当前无人登录 | G2.2，由已登记的服务建立专用会话并负责收尾 | 证明冷启动无人值守。不能证明恢复先前的应用状态 |

本轮不建议改动 G1 标准。正式范围见 Server 候选 `5c6f820` 的 `docs/development/windows-153-scope.md` 与 `docs/development/windows-unattended-desktop-plan-20261219.md` §1、§6.2–6.3、§7、O1–O5。本文给出技术选择，不授予变更权限。

## 1. 先分清要唤醒什么

| 现场 | 能做的最小动作 | 判断边界及依据 |
|---|---|---|
| 主机无响应 | 区分网络故障和电源状态。有获准的独立管理面时查 VM 状态或物理机唤醒支持 | 来宾不能处理 SSH 时，不能依赖它自己收 SSH 命令启动。宿主有单独的 [VM 启动能力](https://learn.microsoft.com/en-us/powershell/module/hyper-v/start-vm?view=windowsserver2025-ps)，物理机依赖[硬件与系统唤醒条件](https://learn.microsoft.com/en-us/windows/win32/power/system-wake-up-events) |
| SSH 正常，只有显示器熄灭 | 先读目标应用控件。有可用交互会话且任务确需显示时，由助手作业期间请求保持显示，结束释放 | [SetThreadExecutionState](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-setthreadexecutionstate) 可重置显示空闲计时，不会阻止屏保，不能执行登录。无需先模拟鼠标 |
| 同一用户活动且解锁，助手退出 | 校验助手后按现有交互计划任务启动一次，检查就绪，再读指定窗口 | [InteractiveToken](https://learn.microsoft.com/en-us/windows/win32/api/taskschd/ne-taskschd-task_logon_type) 需要用户已登录。仅进程存在不能证明 GUI 就绪 |
| 登录尚在，连接断开 | 立即作废旧观察和写权。分开查登录实例、连接、锁、归属及显示。仅在符合原策略的未锁定专用环境评估接续 | [WTS 连接状态](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ne-wtsapi32-wts_connectstate_class) 与[锁定标志](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w) 描述不同事实 |
| 锁定、锁未知、用户接管、安全桌面、所有权不明 | 停止观察应用和输入，保留诊断。待合规恢复后重核身份和权限 | [Winlogon 状态](https://learn.microsoft.com/en-us/windows/win32/secauthn/winlogon-states)与[会话通知](https://learn.microsoft.com/en-us/windows/win32/termserv/wm-wtssession-change)区分锁定、断开与登录。仅凭断开时序无法判断锁定意图 |
| 已确认没有用户登录 | 仅在获准的专用测试机上申请新环境。普通个人协助报告缺少交互登录 | [OpenSSH](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh-overview)提供远程管理。[Windows 服务](https://learn.microsoft.com/en-us/windows/win32/services/interactive-services)在会话 0，执行器需要用户交互[窗口站](https://learn.microsoft.com/en-us/windows/win32/winstation/window-stations) |

判定要分三层。第一层是 SSH 和设备身份可核对。第二层是同一 Windows 登录有效、活动、已解锁且可访问指定应用。第三层才是任务完成，必须有独立的新鲜读回和业务结果。第一层通过不说明第二层通过。即使 [OpenInputDesktop](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-openinputdesktop) 返回句柄，断开时它也可能只代表未来重连后的桌面。[DXGI](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutput1-duplicateoutput) 可明确返回会话断开。两者都不能单独判定可操作性。

## 2. 153 已知现场与尚未证实的部分

依据任务已有的 `windows-153-rdp-20261218/README.md`、`power-153.md`、`Desktop-Runner-153-report.md` 和 `windows-153-mainline-17-19.md`。时间沿用来宾本机记录，来宾时钟与 Host 曾相差约 8 小时。以下是历史复盘。

- 153 为 Windows 10 Pro 19045 虚拟机。12 月 18 日三次断开期间，来宾电源报告一直为 Active，虚拟固件不支持所列睡眠和休眠状态。三次分别约 13、600、5 秒，均先有 RdpCoreTS 107 客户端断开指示。不能据此推断是谁关窗，也没有证据将 600 秒关屏阈值认定为原因。
- 12 月 19 日 09:09:51 重连，09:09:57 再断开。14:02 和 14:29 复核时主备均为断开、锁定、身份匹配、显示未知。没有完整人工客户端退出证据，也没有读到关窗后新标记。不能从这些样本断言所有关窗都会锁定。
- 既往普通 Work 指向 151，个人 SSHME 指向 153。正式试验前需把命令、文件与 GUI 在同一获准的专用 Work 中核对到 153。不能利用个人协助配置替代专用机登记。
- 来宾有 Hyper-V 相关迹象。宿主机管理权、真实控制台类型和可持续性都未确认。微软说明 [VMConnect 增强模式使用 RDP](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/enhanced-session-mode)。[基本控制台](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/virtual-machine-connection)值得对照，但仅打开管理窗口不能证明原登录在 RDP 退出后自动回到了控制台。

微软 [Azure Pipelines GUI 测试说明](https://learn.microsoft.com/en-us/azure/devops/pipelines/test/ui-testing-considerations?view=azure-devops)明确指出，在其交互代理配置中，直接断开 RDP 会锁定机器并可能导致测试失败。文档讨论了预先安排退出交接的方式。这个前提与用户直接点关闭、事后才发任务不同，不能当成事后恢复任意锁定桌面的依据。

## 3. 成熟产品把会话管理放在哪里

| 实现 | 值得复用的设计 | 对 PI Coffee 的限制 |
|---|---|---|
| [UiPath Robot Windows Sessions](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/windows-sessions) 与 [Service Mode](https://docs.uipath.com/robot/standalone/2026.10/admin-guide/service) | 设备服务接任务，向系统申请会话，在目标会话启动执行器。服务和执行器分工，控制台与 RDP 分别选用 | 首选架构参考。产品有独立安装、身份、编排和运行许可。文档没有保证任意通用 RDP 客户端在同一 Windows 10 来宾内可等效运行 |
| [微软 Power Automate 无人值守](https://learn.microsoft.com/en-us/power-automate/desktop-flows/run-unattended-desktop-flows)及[队列错误](https://learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/desktop-flows/troubleshoot-desktop-flow-run-queue-errors) | 平台以受管连接创建 RDP 作业，支持特定会话复用。物理屏幕可锁定，执行器所在的工作会话仍可交互 | Windows 10/11 上已有用户会话会阻塞常规无人值守运行，同账号断开或锁定有专门错误。平台保留会话的能力不能外推到个人遗留会话 |
| [SmartBear SessionCreator](https://support.smartbear.com/testcomplete/docs/working-with/automating/session-creator/index.html)及[断开故障](https://support.smartbear.com/testcomplete/docs/testing-with/running/messages/operation-cannot-be-performed-user-session-disconnected.html) | 把准备交互环境与运行具体测试分开。桌面条件不成立时明确报错 | 可以借鉴故障分类，无需把整套测试平台引入 PI Coffee |
| [Chromium Remote Desktop 源码](https://github.com/chromium/chromium/blob/main/remoting/host/desktop_session_win.cc) | 控制台与 RDP 各有实现，监测连接与退出，统一向上汇报 | 参考生命周期。与我们的原登录判定、授权及证据要求分开 |
| [FreeRDP 3.35.0](https://github.com/FreeRDP/FreeRDP/blob/3.35.0/client/Sample/tf_freerdp.c#L236-L280) 与 [Guacamole RDP 模块](https://github.com/apache/guacamole-server/blob/main/src/protocols/rdp/rdp.c#L968-L1006) | 复用成熟的连接、事件循环和资源释放。若需要独立受管连接，先评估方案原选的 FreeRDP | 这两者提供协议能力，不能授予登录权限或证明原窗口可用。不为此引入浏览器投屏网关 |

**端口取舍。** 已有健康控制台时，沿现有 SSH 和助手链路即可，不要求新增入站监听。若需受管 RDP，必须明确连接发起方、目标可达性、受信身份及[远程桌面权限](https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/remotepc/remote-desktop-allow-access)。仅知道 SSH 端口可达不能承诺 RDP 可达。微软的[出站调度架构](https://learn.microsoft.com/en-us/power-automate/desktop-flows/pad-architecture)说明调度可以走出站 HTTPS，不代表交互会话无需准备。首版不默认改防火墙、开 RDP、换账号或改变锁定策略。

**重新认证的边界。** 微软的[单会话策略](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-terminalserver#ts_single_session)说明在策略适用且生效时，下次成功登录可重新连接断开的会话。153 的实际策略和重新连接结果尚不清楚。若将来要支持“专用作业被系统锁定后仍自动恢复”，须先单独评审专用身份、允许的正规认证、主动锁屏与无法辨别意图时的停止规则。现行条件下锁定即停，不用同名账户、旧凭据或旧授权推断已获许可。

## 4. 对现有代码的判断

审阅范围为 Server `5c6f820`、设备仓 `cf589fc`、Windows 助手 0.5.5 的候选代码。没有用历史测试数量推断实际部署状态。

| 位置 | 现有能力 | 与主线的关系 |
|---|---|---|
| 设备仓 `packages/desktop-runner/ssh-start.ps1:42–47` | 交互式、有限权限的计划任务启动助手 | 有健康登录时继续复用。重复安装不能建立新登录 |
| Server `src/host/desktop/vm-console.ts:25–84` | 前后核对 [WTSGetActiveConsoleSessionId](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-wtsgetactiveconsolesessionid)、登录和实例，只借用现存控制台，结束时仅归还预约 | 17 有控制台核验，但此函数无法持有显示。受管 RDP 需要独立验证来源、登录、连接存活及归还，不能谎报为物理控制台 |
| `packages/desktop-runner/session-probe.ts` | 断开时，原实例接续证明要求可确认身份与未锁定 | 153 历史样本在这里已无正向路径。禁止把锁定改写为无人登录 |
| `scripts/lib/desktop-connections.mjs:95–112` | 18 出题前拒绝已有受管连接。只读验收允许关窗确认之后建立的同登录受管连接，或真实控制台证明 | 产品长期由服务先维持桌面是一种预防方案。该路线不能直接记作当前 18 成功 |
| `public/desktop.js:179–236`、`packages/desktop-runner/transport.ts:948–1010`、`scripts/lib/desktop-release.mjs:119–139` | 普通路径仍有编辑和前台确认，19 要求无人中途确认、真实保存重开和收尾 | 18 通过也要补齐 O5 范围内的作业许可、实际写入者与文档观察证据。不得把弹窗默认同意当作已授权 |

**17–18 最容易卡住的地方。** 受管连接只能在人工端退出确认后建立。如果 Windows 在这个间隙已锁定，当前策略又要求停止，则该次现场没有允许的下一步。增加重试不会改变这一点。如果同一 153 在符合条件的两种环境下均稳定产生该结果，应如实标记 G1 受阻，交由产品决定是否另行批准专用身份的标准认证方案。不能直接放宽评分器，不能把提前接入的受管连接藏起来。

## 5. 建议的最小产品结构

1. **Host 沿用 Tool Registry 和现有调用。** 模型只描述目标应用和任务，首次由 `coffee_desktop.inspect` 触发环境检查。先确认同一任务的 SSH、文件、GUI 目标一致。返回确定的失败阶段，避免将“SSH 通、原登录已锁”显示成“设备离线”。
2. **先复用控制台，再按范围申请环境。** 沿用独立预约服务。已有健康桌面只借用，不新登录。需要受管会话时，由设备侧登记的服务和批准的连接提供方负责创建、维持、失效与收尾。连接可以由部署方独立进程持有，不跟随网页、模型轮次或工具进程退出。仅在真实网络和系统权限证明可行后选择提供方。普通 SSHME 保持已有权限。
3. **动作仍由用户态助手执行。** 优先沿用 Oh My Pi 风格的语义动作及微软 [UI Automation 控件模式](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview)，先按控件读写、局部复核。只有真实视觉需求才请求目标窗口或区域图像。RDP 可能产生后台显示流量，模型图片数和实际网络字节分别计量。[虚拟显示驱动](https://learn.microsoft.com/en-us/windows-hardware/drivers/display/indirect-display-driver-model-overview)仅在确实缺显示输出时评估。
4. **人工观察与执行解耦。** 人需要看进度时，通过助手按需观察同一任务的窗口。查看者退出不应改变工作会话。专用机若允许人工 RDP，必须处理其对原会话的影响。检测人工接管或锁定就撤销写权，恢复后新观察，未决保存只查证。
5. **尽量不打扰用户。** 设备级登记与每次作业的短期权限分开。仅在已批准的目标、身份、应用和操作范围内自动申请。失效时一次告知具体缺口，不循环要求选设备。作业结束有归还证据，借来的环境不注销，服务创建的资源按约释放。

## 6. 用最小实验决定路线，不新增工单

以下是后续实验设计，本轮没有执行。第一道实验无需模型、无需写文件，也不需要把 Codex 装在 153。

| 顺序 | 只改什么 | 正向证据 | 失败后如何处理 |
|---|---|---|---|
| 17 前置 | 在获准的 153 专用 Work 核对 O1、O3、O4、原用户登录和实际控制台类型 | 从关窗前持续记录人工客户端、WTS、服务预约、助手操作，统一时基或记录偏差 | 目标、身份、许可或退出证据不明时记缺证。不能换到 151 |
| 17 原场景 | 保持原机、系统和显示参数，真实退出全部人工 RDP。服务在退出前只记录 | 关窗后同一登录和外壳仍可用，或在明确允许的未锁定条件下，受管服务合法连接并保持原实例 | 锁定即停，记录首个变化事件与复查结果。服务报告连接成功也须由设备独立复核 |
| 17 控制台对照 | 上一条无法成立时，如有可用的独立专用 VM 控制台，在同一 153 上只改变环境来源，重复人工 RDP 接入及关窗 | 查看端都退出后原实例实际附着于控制台并保持可交互 | 只有从未接入 RDP 的试验成功，单记 G2.1。两条路线均不成立就停止扩展执行器 |
| 18 只读 | 证实人工端为零后，由独立观察器生成并在指定测试窗展示不可预测的新标记 | 同一登录、实例、窗口。助手仅经 SSH 链路读取，独立观察器核验。人工操作为零，记录受管连接数量、时长、字节与释放 | 未曾读到新标记、旧图、直接读答案文件、来源不明均不通过。未拿到 18 证据，不进入 19 |
| 19 业务 | 新开一场 G1，事前满足 O5、独占和停止条件。Host Codex 使用约定的 gpt-6.3-astra、low | 单条请求，自主发现工具，先观察并取得控制许可，记事本输入两行、保存一次、关闭、按原路径从磁盘重新打开。独立核对写入进程、文件摘要、新控件值、干扰窗和归还 | 要人代点、脚本代写、只恢复草稿、效果未知就重发均不合格。只通过本题也不能宣称已胜过原生 Codex |

**建议的停止点。** 先用 17 和 18 回答“关窗之后，原窗口是否还能读到刚产生的内容”。能读再做 19。不能读就用同一条事件链区分缺少专用授权、锁定、没有独立显示、助手故障和窗口读失败。当前没有证据要求改写整个 Desktop Runner，也没有证据证明现有 153 仅凭 SSH 就能保证关窗后继续使用原桌面。
