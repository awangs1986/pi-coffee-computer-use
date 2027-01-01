# Desktop Runner 交接

**最新隔离候选**　先读 [P0–P5 修复与 Pi 验证](progress/rust/pi-parity.md)。164 的 Pi、DeepSeek 和 Rust CLI 已接通 153 和 154 的真实窗口及局部图。真实写入仍受原操作未决限制。两组背景写入为协议模拟。先核查原机原号与独立证据，禁止重发。用户另行安排真实 Codex 等补测。

**当前 Rust 验收。** 153 已验原生 SSH 后的桌面接续、实际 Rust 升级以及 R16 单次写入断线后的原号保持。三平台同版复用和配套回退均已实测。154 和 105 回退 R13.2 后维持只读，并保留两个原操作号和写入栅栏。当前隔离 Pi 无配置模型凭据，原生网页 Agent 待验。 [验收报告](progress/rust/current-report.md) · [三平台派发回执制品](progress/rust/release-evidence.md#三平台派发回执候选)

**Rust Mac 控件候选**　`22fbb16` 已在 105 用真实 AppKit 样本核实单控件寻址、隐藏窗口和原进程退出区别。原 TextEdit 激活未决保持。 [105 现场及制品](progress/rust/platform-setup.md#105-控件寻址与关闭核验)

**Rust 实机最新进展**　Linux `848e104` 已修复 GNOME Wayland 窗口列表冲突，154 原登录实测读取真实窗口并锁回。私有 GNOME 同版局部图通过，原登录获准使用 WinRects 后的截图和输入仍待验。105 的 `1101e0e` 签名授权向导已启动并验证自身窗口图像，首次授权拖放另验。 [现场及制品](progress/rust/platform-setup.md#105-已授权向导启动)

**全量 Rust 迁移**　最新保存恢复候选为 Windows `c75f52f`、Linux `1b3796b`、macOS `1101e0e`。105 同版已通过独立 CLI 的真实观察、原号查证和停止，三平台独立 CLI 均已取证。此前 153 的 `c587a33` 与 `6889279` 已核实记事本保存关闭重开、同名窗口、后台编辑及活动桌面复用。Linux Xfce 写入和 Mac 激活保留原操作号，真实网页 Agent 和剩余平台操作按 [R01–R26](progress/rust/acceptance.csv)跟进。[制品和恢复源码](progress/rust/release-evidence.md#posix-保存恢复候选)

**R16 P0–P3**　当前开发候选为 [288282a full](tools/r16/RELEASE.md)。先读 [Windows 接入架构](ARCHITECTURE.md)、[安装包传输](tools/r16/TRANSFER.md)和 [CLI](tools/r16/CLI.md)。传输顺序、RDP 启用回读和两层 CLI 已有代码。PI Coffee 通用 LocalSend 已对齐 b04ce50 指南，[参考适配器和接线方法](tools/r16/integration/README.md)放在发行包外。153 [定向 16 项通过](progress/153/r16/localsend.md)，待 V2 正式工厂对同版制品做首次安装和缓存验证。

**验证范围**　[153 套件 136/136 与跨机实证](progress/153/r16/p0-p3.md)。原生 scp、安装、复用和单次命令已跨机执行，窗口和登录启动使用受控样本。下一次验证由实际 V2 工厂进入首次 inspect，核对同版握手、真实窗口和归还。勿混用旧包或重复旧 A/B。

**R16 前序记录**　先读 [用户原话](goal.md)、[开发方案 r1](tools/r16/PLAN.md) 和 [执行记录](tools/r16/EXECUTION.md)。01–16 已集成。Computer Use 定义公共接口，PI Coffee V2 负责适配。[153 的自动化与安装](progress/153/r16/README.md)和[独立实机报告](progress/153/r16/field.md)分列。原 full 已验证真实握手、单窗、同名双窗、后台中文保存、局部点击及接回锁回。修复停止确认后，153 定向回归 6/6，另建 [f440cbd full](tools/r16/RELEASE.md)，同版本按 buildId 成对使用。接入方按 [PI Coffee V2 合并建议书](tools/r16/V2-MERGE.md)核对网页 Host 的接收版本、设备包和 SSH 传输，用一次记事本任务共验 C4/J1。17–19 待双方签收，无需重复旧测试。

**历史基线**　[R14.1 P0–P6](tools/r14/PLAN-14.1.md) 已形成 [Windows 0.9.3 与 Provider 0.13.1](tools/r14/DEVELOPMENT-14.1.md) 候选，见 [151 验证](progress/151/r14.1/README.md)。151 是该轮指定目标，保留原 R6 和 [R14 未决关闭](progress/151/r14/README.md)两份独立记录，不重放。R16 的 Windows 实测按 [153 交接卡](TESTING-153.md)核实当次绑定。以下为旧版及其他平台交接。

2026-12-22 · R13.2 接入包与 POSIX 助手 0.12.0，Windows 助手 0.9.0，未发布

[Windows 执行器对照](progress/153/r14-preview/README.md)已形成 [0.9.1 预览接入](tools/r14/README.md)。仅试验只读控件加速，保留 0.9.0 基线和 R13.2 接入路径。未发布。

**先把用户要的结果说清。** 用户通过网页让服务器上的 Agent 做本地应用里的事。用户配置一次 SSH 并授予必要权限，由产品维护桌面助手。每次准备或复用连接都要核对实际运行版本，不匹配时自动更新到最新兼容版。见[版本规则](docs/spec/computer-use-core.md#assistant-version)。判断成功看目标软件和文件里的真实结果。记事本是验证这条能力的最小样本，153 是专用测试机。

## 从哪一步继续

**当前进度见 [Mac 105 实机记录](progress/105/r13.2/README.md)。辅助功能和录屏均已通过，向导无需重开。Mac 的无人值守恢复还缺系统认证及原桌面操作、锁回的真机证据。** 先读[原话](goal.md)、[R13 接入](tools/r13/README.md)、[154 现场报告](progress/154/r13-development/README.md)和[Mac 准备项](tools/r13/MAC.md)。Linux 已通过独立桌面和原登录接续两条路径。不要把嵌套会话的结果推及任意原生 Wayland 桌面。105 为本轮已获准的离线测试机。应先核对向导现有状态，避免重装和重复开启。V2 原仓和现网未改。

### Windows 独立验收

**先读[产品验收原话](goal.md)、[R12 接入说明](tools/r12/README.md)和[153 验证](progress/153/r12/README.md)。** 下一步按[V2 上线核对单](tools/r12/V2-TASK.md)接入真实测试 Work。已完成的实机试次由验证方分步操作并准备文件。正式验收只给模型业务目标，分别核实用户在网页使用 Codex 和 Pi 的效果、无人值守及异常收尾。不要重复 R11 定时退出样本。

[R9 交付说明](tools/r9/README.md)和[153 验证](progress/153/r9/README.md)。R9 完成开发期图形冒烟测试。五个窗口化样本通过回图、局部定位和单击。DX11 由 123 的真实 Codex 自主完成。别把这些结果扩大为所有游戏、全屏或生产网页都已通过。

[R8 交付说明](tools/r8/README.md)和[153 验证](progress/153/r8/README.md)。 同版完成标准控件设值、自绘区数值输入和真实应用三件模型保存。真实 Codex 自主任务与研发方分步操作分列。文件重开由外部核验，下一步把文件和内容证据接到普通 Work 的操作记录，验证生产网页路径。不要把外部评分用于覆盖保存回执。

[R7 交付说明](tools/r7/README.md)、[153 单题诊断](progress/153/blender-r7/README.md)和[151 实机阻塞](progress/151/r7/README.md)保留为基线。新版控制停止消息丢失后可以从原设备查证。R6 当时没写出相应记录。原机标记已保留，禁止清理标记、重开通道或重放操作来代替核实。

[R6](tools/r6/README.md)已提供设备授权和任务续期。[R5](tools/r5/README.md)补齐工具检索、同名窗口复核、后台改值和版本握手。153 的受测模拟控件与 151 的真实 Cubase 结果分别记录。

153 已通过隔离通道实测首次 inspect 接回原登录、读对校准窗随机码及原号归还。调用端退出、到期和撤权均独立验证。沿用既有 153 授权，见[153 实机记录](progress/153/r17/lifecycle/README.md)和[R3 Host 准备超时补丁](tools/r17/deadline/README.md)。

[R4 真实诊断](progress/153/diagnosis-20261220/REPORT.md)记录了原生确认处的阻塞。模型真实搜索第六次才命中，发起 desktop.inspect 时提示确认，未到设备。另一路已读对两窗和 D3D11 局部新帧，申请控制返回 view_only。实机写入、续期和文件重开仍待验证。

1. 先读[153 测试交接卡](TESTING-153.md)、[唯一产品工作流](WORKFLOW.md)和[当前状态](STATUS.md)。用户已明确的体验以工作流为准。原设计与现在的对应关系见[修订索引](docs/README.md)。
2. 对照[源码与还原](SOURCES.md)、[能力证据](progress/CAPABILITIES.md)和[本版实测](progress/153/r12/README.md)。R12 从 R9 固定构建产物及本仓增量还原。V2 同事仓库固定到 42d0e85。默认入口若仍选 151，另用仅绑定 153 的隔离入口。
3. **在有有效登录且无未决写入的已授权环境验证真实网页、Codex 选窗和可逆操作。151 单列，必须先核清 R6 未决控制。** 按[六项记录](progress/153/DIAGNOSTICS.csv)只复验改变过的环节。只有结论会改变下一项开发时才加测。按 [P0–P6 交付清单](ROADMAP.md)核对交付结果。缺人工关窗现场时继续可独立完成的实现和单项测试。正式关窗按[详细安排](docs/development/windows-153-scope.md)先验 17，再验 18 和 19。
4. 原 [01–16 工单](progress/ISSUES.md)继续复用。17–19 为验收编号。旧版[范围表](sources/server/docs/development/windows-153-scope.md)只用于查原票和前置关系。历史 SSH、临时 RDP、窗口读取、模型与回归结果各有适用范围，不能拼为同一场成功。

## 避免再次偏离产品目标

- 用户主动锁屏与自动锁屏都不等同于明示停止。候选仍有旧限制。实现和实测分别记录，不把拒绝写成业务成功，也不绕过现有授权。
- 明确的「不抢鼠标」必须保留。没有该限制时，后台无法完成可按有效许可使用前台。双屏优先核实局部图与点击位置，不把 RDP 传图列入本期。
- 153 本地 Codex 已卸载。用户已取消 A/B，对照手册仅保留为历史记录。由 123 经授权的远程助手验收业务结果，日常诊断、网页模型任务和正式 17–19 场景各自取证。
- 沿用对话中已授权的 153 连接。新增目标、原仓、部署或发布操作遵循用户的对应授权。123 共享 Linux Host 和 WSL 不运行测试。154 为本轮已授权的 Linux 虚拟机。MISHU 保持禁用，手柄仍暂停。

## suggested skills

- `diagnosing-bugs`　选择分支与 IPC 排障，先核实实际接收方、最后成功阶段和失败原文。
- `tdd`　围绕首次 inspect、服务拒绝、结果未知、恢复后再观察建立公开接口回归。
- `test-audit`　分别核验模拟、真实 Windows、模型自主决策和持久业务效果。
- `code-review`　审查主备交接、身份变化、停止与一次写入，以及两份同名交接插件的差异。
- `verify`　核对候选版本、检查报告、剩余失败与发布前缺证。
