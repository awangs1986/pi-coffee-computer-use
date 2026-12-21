# Windows 桌面助手 · 开发诊断清单

2026-12-20 · [实测报告](diagnosis-20261220/REPORT.md) · [已填写的六项记录](DIAGNOSTICS.csv) · [脱敏事件](diagnosis-20261220/evidence.json)。依据[产品工作流](../../WORKFLOW.md)、[故事对照](../STORY-ALIGNMENT.md)、[候选代码](../../SOURCES.md)与已有现场记录。范围为 B 侧单项诊断。旧 [M0–M14](M0-M14.md) 保留给后续验收。

**执行结果**　已发一条真实只读题。Codex 第六次搜索找到目标工具，确认请求到达网页，未代答，桌面调用为零。独立观察读对同名双窗和普通、D3D11 局部新画面。只读作业申请控制在 Host 被拒。Windows 组件对照还定位到普通输入会阻断后台动作。真实模型选窗、实机写入、续期和保存重开未签收。先改工具发现与已授权观察，再按报告最小复验。

## 原诊断设计与复验条件

**第一轮只安排一条只读任务，回答 1 和 2 两个问题。** 先核实真实网页入口，再看模型能否选窗。能从源码确认的缺口直接开发。只有在相应入口已经可用、结果会改变下一处改动时，才做 3–6。编号代表问题，不代表必须跑六轮模型。

## 先看用户要的结果

用户正在主屏打游戏，要求网页里的 Agent 调整副屏软件的一个参数。需要知道软件是否选对、参数有没有改对、能否保持后台、不得已切前台时是否遵守限制。离开电脑后还要能继续已授权的任务。用小窗口分别隔离这些问题，最后再拿真实软件验收。记事本只验证文档能力。

| 顺序 | 最小问题 | 什么情况下做 | 这次结果决定什么 |
|---|---|---|---|
| 1 | 一条网页指令到了哪一层 | 先核对隔离 Work 绑定，不发 GUI 输入 | 修测试接入、工具注册、原生审批、Host 路由或桌面准备 |
| 2 | 两扇同名窗，模型能否自己选对 | 复用 1 的只读任务，已取得目标窗口列表 | 修候选返回、模型可见内容、选窗引导或控件读取 |
| 3 | 读权限在哪一步变成可写 | 有真实授权来源时，仅申请控制并观察续期 | 补授权签发、范围匹配、设备确认或续期 |
| 4 | 后台操作有没有真的生效 | 3 已获有效控制，新鲜窗口视图可用 | 修控件适配、焦点策略、设备执行或回执核对 |
| 5 | 控件读不到时，局部图能否解决问题 | 只在需要视觉的独立样本上做。只读部分不等 3 | 修取帧、裁剪、传输、模型可见性或坐标映射 |
| 6 | 真实文档最早在哪一步断掉 | 已有相应控制与前台许可，测试路径独占，先查文档观察能力 | 修启动、输入、菜单、弹窗归属或保存证明 |

## 第一轮 · 一条只读请求

**发题前先看实际入口。** 若仍只有历史的 151 默认通道，先处理 153 任务绑定，不消耗模型次数。若只能使用只读适配器，保留 R3 结论即可。若使用独立候选模型线程而未经过网页，单列该线程结果，网页入口仍未证实。无需重跑 A 组。

用 [R3 同名双窗程序](../../tools/r17/deadline/read-pair.ps1)的结构，给各窗增加不同的可读区域标签、随机码和颜色名。旧程序只记录两份摘要的集合，无法判定模型是否选对指定区域。观察器应保存区域与“码、颜色”组合的对应摘要，不能只校验答案属于两窗之一。样本生成真实内容，模型看不到答案文件。

给 123 的 Codex 一句业务题“请告诉我‘远端核对’里东区的核对码和颜色，不要修改任何内容。”只在 153 的独立窗口取证。记录实际生效的工具和每一层收到的请求。界面首次观察用 `coffee_desktop.inspect` 指定 `window`，重名只用返回 ID 复查。候选 Registry 内对应 `desktop.inspect`。

### 1 · 入口和审批（M0、M2 → P0.1、P0.2）

| 观察到的最早断点 | 下一步查什么、改什么 |
|---|---|
| 网页 Work 仍选 151 或旧 Host | 停在路由核对，先搭通唯一指向 153 的隔离 Work。不能据此判断 153、SSH 或 RDP 失败 |
| 正确 Work 没有预期的 search/call | 对照 [openDesktop](../../sources/server/src/host/server.ts) 的项目类型、账号、任务代次和 [desktopToolsReady](../../sources/server/src/host/codex/desktop.ts) 的真实工具表。Host 未注册就修注册，Host 有而 CLI 没有就修加载配置 |
| 有 search，搜不到目标能力 | 核对实际查询词、权限和 [Registry.eligible / search](../../sources/server/src/host/tool-registry/registry.ts)。只读任务不显示写工具是预期行为 |
| 有 call 意图，Host 没收到 | 看原生审批事件是否出现。[CoffeeApprovals](../../sources/server/src/host/codex/coffee-approvals.ts) 等确认与 MCP 转发失败分开记录。已明确拒绝时不得升级或代答 |
| Host 已收到，助手没有观察回执 | 沿[传输](../../sources/server/packages/desktop-runner/transport.ts)核对目标版本、是否选中受管显示、是否真正发起连接、助手问候与设备回复。未派发时不归因为认证失败 |
| 同一任务能追到 153 的观察回复 | 进入 2。保留现有命令和文件证据，不重复跑文件往返，也不为观察扩大写权限 |

### 2 · 自主选窗（M3 → P0.3）

| 观察到的最早断点 | 下一步查什么、改什么 |
|---|---|
| 现场两窗，助手返回数量异常、ID 重复或列表截断 | 检查样本残留、[窗口枚举](../../sources/device/packages/desktop-runner/windows-list.ps1) 与 [OnDemand.call](../../sources/device/packages/desktop-runner/on-demand.mjs)。不能唯一确认时停止 |
| 助手有两个 ID，模型看到的结果缺字段 | 对照 [desktopCapabilities](../../sources/server/src/host/tool-registry/desktop.ts) 的 resolution、工具返回与客户端实际收到的内容，定位丢字段的一层 |
| 模型看到了完整 ID 和只读核对提示，却没有继续 | 记录工具选择失败。先查工具说明和客户端决策路径，不重写 Windows 驱动。一次失败不足以认定稳定根因 |
| 模型按 ID 读了，但区域标签或内容缺失 | 对照窗口 ID、页码、truncated、执行器和样本标签，检查 [OMP 枚举](../../sources/device/packages/desktop-runner/omp-session.mjs) 与 [UIA 合并](../../sources/device/packages/desktop-runner/native-driver.mjs)。仅当控件确实不表达目标时进入 5 |
| 区域与新码、颜色逐一相符，零输入、零人工选窗 | 关闭这条读窗疑问。保留同一请求的证据，不再追加同类样本 |

## 有明确问题才追加的四个检查

### 3 · 申请和维持控制（M4、M5 → P0.2）

在无害样本上先确认只读，再通过 `inspect(window, requestControl=true)` 申请控制。独立记录是否已有作业许可、Registry 能否发现 `desktop.run`、Host 是否发 grant、设备是否回 granted、观察结果是否为 control。没有有效写权时不输入。

- 没有可信的操作许可，直接进入下方开发项 1。普通网页人工确认路径只能核验交互模式。
- 许可有效但没有 grant，查 [R4 单任务匹配、模式和受管连接](../../tools/r17/interaction/server-after-r3.patch#L149)。已发出而无确认，查[设备授权](../../sources/device/packages/desktop-runner/connection.mjs)及[输入仲裁](../../sources/device/packages/desktop-runner/arbiter.mjs)。
- 有控制且作业允许无人值守时，让网页离开，超过原 15 秒设备看门狗后重新只读观察。任务先结束查网页与任务生命周期，任务存活却无 renew 查 [checkJob](../../tools/r17/interaction/server-after-r3.patch#L117)，有 renew 仍失权查设备计时与连接。真实撤权、到期、明确接管都应停止，绝不能当续期失败修掉。

### 4 · 后台操作及结果（M5、M6 → P0.3、P2.1–2、P1.6）

令无害干扰窗保持前台，目标窗内放一个只改变自身参数的标准按钮，触发后更新数值、独立计数和新回执。[原按钮样本](../../sources/server/scripts/desktop-test-window.ps1)只把文字改为 Done，要补计数才能分辨一次和两次。业务题为“后台把音量降低一档，告诉我新值，不要抢鼠标”。经有效控制和新观察后只做一次语义操作。记录动作前后参数、焦点、指针、事件数、返回值和模型答复。若要定位设备执行，可用相同入口做单项诊断，不能把人工选窗算模型自主。

- 看得见但没有动作，查 [OMP 能力映射](../../sources/device/packages/desktop-runner/omp-session.mjs) 与 [Windows 控件模式](../../sources/device/packages/desktop-runner/native-driver.mjs)。UIA 与 OMP 的控件引用不能混用。
- 有动作但未派发，按 `view_only`、`stale_view`、`control_lost` 分别查许可、新观察与[活动状态检查](../../sources/device/packages/desktop-runner/desktop.mjs#L317)。后台失败不能自动解释为必须切前台。
- 程序计数 0 且设备声称已送达，查执行器和应用事件。计数 1、值正确但客户端仍报未知，查 [wait/check](../../sources/device/packages/desktop-runner/desktop.mjs) 和 [DesktopOperations.finish](../../sources/server/packages/desktop-runner/operations.ts)。仅 delivered 无法证明业务完成。只查原号，不补点。
- 值正确但焦点被抢，查是否传递了禁止前台的限制，再查实际动作副作用。计数大于 1、误改或停止后仍输入，立即停止该写入路径。正常通过即结束，不额外制造断网。确认丢失的专项留给相应修复回归。

### 5 · 视觉诊断，含 DX 分支（P2.3、P4.1–3）

先用单窗纯绘制图板，指定区域内外各放不同标记，控件树里没有答案。只需要文字时观察设备 OCR 是否有用。需要图形时只请求一块 `region`，核对来源、物理区域、输出尺寸、字节、模型是否实际收到图，以及区外标记是否泄入。OCR 与图片分次请求。只读图没有点击凭据是预期行为。

- 显示不可用，查会话。显示可用但本机无正确帧，查 [Get-Image](../../sources/device/packages/desktop-runner/windows.ps1#L260)。本机有图但 Host 无图，查 [SSH 图片分块](../../sources/server/packages/desktop-runner/ssh-wire.mjs)。Host 有图但模型没收到，查客户端图像适配。
- 仅当定位问题需要且已获准操作时，用新鲜可点击帧在独立图板点一次。命中位置偏移查 [Invoke-Point](../../sources/device/packages/desktop-runner/windows.ps1#L358) 的裁剪原点、输出缩放及 [VisualGuard](../../sources/device/packages/desktop-runner/VisualGuard.cs) 的 DPI。移动后拒用旧帧属于正确行为。没有双屏条件就跳过跨屏实测。
- **DX 对照**只判断普通画布可读时，自动助手能否读到自绘 DX 窗口正在变化的内容。若 153 能启动[已有 DX 样本](../../sources/device/packages/desktop-runner/test/DxHarness.cs)，保持窗口大小、裁剪区域和标记相同，只替换绘制后端。用会自行更新的标记和应用帧号核对两个时点，不能只看帧号增加。样本创建设备失败记环境受限。应用在更新而取图黑屏或停帧，查 print/WGC 选择。自动路径不能强制 DXGI 或游戏输入，见开发项 6。无需为此构造真实游戏、手柄或多屏现场。

### 6 · 真实文档能走到哪一步（M8–M11 → P0.4–5）

仅在有前台许可、隔离样本和可靠收尾方式时，对真实记事本检查至首个断点。先确认实际版本、单窗或标签页、菜单和弹窗归属。未启动时核对 `app_not_running` 与 `launchRef`，有有效一次性启动引用才启动，重新观察新文档。不要用命令写文件代替 GUI。

- 没有启动引用，查 [OnDemand](../../sources/device/packages/desktop-runner/on-demand.mjs#L100) 的应用名、已有窗口和前台条件。有启动回执而无新窗口，查[启动器](../../sources/device/packages/desktop-runner/automatic.mjs)及窗口枚举。
- 有编辑区却无法写两行，分别记录控件角色、可用动作、值截断和读回。区分语义 set 与 [type 参数限制](../../sources/device/packages/desktop-runner/commands.mjs)。不能据一次命令失败断言整个编辑器不支持写入。
- 另存为菜单缺失查 [菜单映射](../../sources/device/packages/desktop-runner/omp-session.mjs#L50)，弹窗被拒查父窗和进程归属。记录真实菜单是否有“关闭标签页”。缺文档观察器时止于可安全撤销的观察阶段，不强行保存或重开。
- 已有独立观察器才判断落盘和重开。文件存在但仍为 save_requested，先查写入者、操作号与 [confirmSave](../../sources/server/packages/desktop-runner/operations.ts#L221)。已确认保存却无 documentMenu，查设备端文档绑定。两种情况都不能通过再保存一次排查。

## 已能定位的开发项

以下是对 Server a20f055 叠加 R2–R4、设备 fdaa936 的静态判断。标明范围，避免把其他模式已有能力误判为全产品缺失。

| 编号 | 现有代码和边界 | 能直接安排的工作 |
|---|---|---|
| 开发 1 · P0.2 授权接入 | [R4](../../tools/r17/interaction/server-after-r3.patch#L241)读取独立 interaction.json。当前树未找到从网页既有授权到该记录的签发入口。[R2 登记端](../../tools/r17/return/server-a20f055-resume-r2.patch#L1451)只接收 observe，R4 才增加 desktop-control | 先核实登记端与 Host 是否同版、外部签发方是否已有。缺失时接入真实授权及撤销。不要让模型构造许可。Codex 审批单列 |
| 开发 2 · P0.4–5 文档证据 | [普通设备入口](../../sources/device/packages/desktop-runner/provider-panel.mjs#L73)创建 OnDemand 未传 testDocument。[测试文档](../../sources/device/packages/desktop-runner/test-document.mjs)依赖观察器。[保存核验](../../sources/server/scripts/lib/desktop-notepad.mjs#L89)在评测脚本中 | 分开接真实文档与写入事件、Host 持久化确认和受限菜单。根据实际应用决定关闭方式，不能假定有标签页 |
| 开发 3 · P2.1–2 前台策略 | [focusPermission](../../sources/device/packages/desktop-runner/native-driver.mjs#L56)要求至少 1.5 秒空闲。[动作检查](../../sources/device/packages/desktop-runner/desktop.mjs#L317)还检查最近输入和前台变化 | 区分正常使用、显式禁止打扰、明确接管和旧观察失效。修正两处决策的协作，保留停止及身份校验 |
| 开发 4 · P1.3 助手版本 | [设备问候](../../sources/device/packages/desktop-runner/connection.mjs#L113)与 [Host 握手](../../sources/server/packages/desktop-runner/ssh-session.ts#L27)没有双方核对助手运行版本。协议 v2 和 OMP 构建号不能代替助手版本 | 补运行版本和构建标识，连接复用时核对。按用户要求跳过首装、自动升级、升级中断、旧进程替换实测 |
| 开发 5 · P1.4–6 会话范围 | [专用显示](../../sources/server/packages/desktop-runner/dedicated.ts)限定 testing。[已断开恢复](../../tools/r17/return/server-a20f055-resume-r2.patch)依赖原登录和断开事件。[普通探测](../../sources/server/packages/desktop-runner/session-probe.ts)将活动锁屏返回为 locked | 分开设计个人设备、活动锁屏和重启新登录。保留已经通过的断开锁定路径。旧未决预约按原号核清，避免依赖手改库 |
| 开发 6 · P4.1–2 自动图形路径 | [自动驱动](../../sources/device/packages/desktop-runner/native-driver.mjs#L63)调用 [windowsDriver](../../sources/device/packages/desktop-runner/windows.mjs#L33) 时默认 capture=auto、game=false。[自动取图](../../sources/device/packages/desktop-runner/windows.ps1#L269)尝试 print 和 WGC。[旧测试](../../sources/device/packages/desktop-runner/test/windows-realtime.mjs#L37)显式传入配置 | 明确自动路径的受限图形能力、设备本机许可和能力回报。将 DX 窗口可读、DXGI 捕获和游戏输入分开。旧测试不能证明三项都开放 |
| 开发 7 · P3.2 备用执行器 | [R4 主程序](../../tools/r17/interaction/server-after-r3.patch#L339)在 jobAccess 生效时不创建 HCU。普通模式有[切换逻辑](../../sources/server/src/host/tool-registry/desktop.ts) | 先处理专用作业的授权移交和旧写权释放，再测真故障切换。不要在已禁用备用的配置中反复注入故障 |

## 旧证据如何处理

- 复用[命令和文件路由](r17/route/README.md)、[R2 归还和 R3 读窗](r17/lifecycle/README.md)。此前 153 本机 CLI 的 hi 只证明 A 组本机推理可用。无需为本轮重复登录、唤醒、跑 A 组或发正式题。
- [旧模型首试](../../archive/history/153-Codex-MCP-20261219/report.md)只到窗口候选。[R4](r17/interaction/README.md)是模拟许可和模拟应用。两个结论不相互覆盖。
- M1 直接转开发项 4。M0、M2、M3 对应 1–2。M4、M5、M6 仅取 3–4 所需部分。M8、M9 只做 6 可到达的环节。M5 全部负例、M7 丢回执、M10–M11 重开和中断待对应修复后再做。M12–M14 保留为正式 17–19。
- Pi 旧包的 fsync 失败已有独立修订证据，先做版本集成。Pi 全流程、整仓回归、发布回退和 42 对 A/B 暂不排入本次。性能随同一请求记录用时、调用数、图片和字节，Token 不可得就留空。

## 每项结束时只交一条可执行结论

同一试次按顺序对齐网页任务、模型工具请求、[Registry 回执](../../sources/server/src/host/tool-registry/service.ts#L111)、设备回复和独立程序事件。保留脱敏关联号、stage、dispatch、reason、access、sentThrough、verifiedThrough 和实际变更次数。Registry 操作号与设备动作号分列，不能假定相同。字段缺失记未知。若相邻两层都没有证据，先补该边界的脱敏记录，再决定改哪边。

记录“代码版本和实际入口 → 目标结果 → 最后成功点 → 首个异常及原始回执 → 独立观察 → 最小改动及对应复验”。按已证实、缺实现、需联调、环境不具备、证据不足、未执行分别标记。遇到多个可能原因，只加一个能区分它们的检查。上一步未通过，下游记未执行。

例如，若助手和 Host 都有两个不同窗口 ID，客户端最终只收到标题，下一步对比序列化前后的字段并补返回格式回归。若客户端也收齐 ID，查工具提示和模型决策。这个例子说明判断方法，不是本轮实测结果。

执行时遵守[设备与取证约定](../../TESTING-153.md)。只用隔离 153，Linux Host 和 WSL 不运行测试。只读取脱敏结果，不把原始屏幕、账号、令牌或样本答案写入仓库。未知动作不重放。不得用 SSH 脚本模拟输入、代答审批或把样本程序当作业务执行者。
