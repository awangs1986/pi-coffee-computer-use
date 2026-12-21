# Desktop Runner 交接

2026-12-21 · R7 / 0.5.9 研发候选，未发布

**先把用户要的结果说清。** 用户通过网页让服务器上的 Agent 做本地应用里的事。用户配置一次 SSH 并授予必要权限，由产品维护桌面助手。每次准备或复用连接都要核对实际运行版本，不匹配时自动更新到最新兼容版。见[版本规则](docs/spec/computer-use-core.md#assistant-version)。判断成功看目标软件和文件里的真实结果。记事本是验证这条能力的最小样本，153 是专用测试机。

## 从哪一步继续

**当前先读 [R7 交付说明](tools/r7/README.md)**、[153 自动化](progress/153/r7/README.md)和[151 实机阻塞](progress/151/r7/README.md)。新版控制停止消息丢失后可以从原设备查证。R6 当时没写出相应记录。原机标记已保留，禁止清理标记、重开通道或重放操作来代替核实。

[R6](tools/r6/README.md)已提供设备授权和任务续期。[R5](tools/r5/README.md)补齐工具检索、同名窗口复核、后台改值和版本握手。153 的受测模拟控件与 151 的真实 Cubase 结果分别记录。

153 已通过隔离通道实测首次 inspect 接回原登录、读对校准窗随机码及原号归还。调用端退出、到期和撤权均独立验证。沿用既有 153 授权，见[153 实机记录](progress/153/r17/lifecycle/README.md)和[R3 Host 准备超时补丁](tools/r17/deadline/README.md)。

[R4 真实诊断](progress/153/diagnosis-20261220/REPORT.md)记录了原生确认处的阻塞。模型真实搜索第六次才命中，发起 desktop.inspect 时提示确认，未到设备。另一路已读对两窗和 D3D11 局部新帧，申请控制返回 view_only。实机写入、续期和文件重开仍待验证。

1. 先读[153 测试交接卡](TESTING-153.md)、[唯一产品工作流](WORKFLOW.md)和[当前状态](STATUS.md)。用户已明确的体验以工作流为准。原设计与现在的对应关系见[修订索引](docs/README.md)。
2. 对照[源码与还原](SOURCES.md)、[能力证据](progress/CAPABILITIES.md)和[本轮现场](progress/153/field-20261220.md)。Server a20f055、助手 fdaa936 是原始候选，按 SOURCES 依次还原至 R7。本次已确认 153 可达和主包内容。默认入口接收者仍为 94a3a6c，目标 151。不能用它验证 153。
3. **在有有效登录且无未决写入的已授权环境验证真实网页、Codex 选窗和可逆操作。151 单列，必须先核清 R6 未决控制。** 按[六项记录](progress/153/DIAGNOSTICS.csv)只复验改变过的环节。只有结论会改变下一项开发时才加测。按 [P0–P6 交付清单](ROADMAP.md)核对交付结果。缺人工关窗现场时继续可独立完成的实现和单项测试。正式关窗按[详细安排](docs/development/windows-153-scope.md)先验 17，再验 18 和 19。
4. 原 [01–16 工单](progress/ISSUES.md)继续复用。17–19 为验收编号。旧版[范围表](sources/server/docs/development/windows-153-scope.md)只用于查原票和前置关系。历史 SSH、临时 RDP、窗口读取、模型与回归结果各有适用范围，不能拼为同一场成功。

## 避免再次偏离产品目标

- 用户主动锁屏与自动锁屏都不等同于明示停止。候选仍有旧限制。实现和实测分别记录，不把拒绝写成业务成功，也不绕过现有授权。
- 明确的「不抢鼠标」必须保留。没有该限制时，后台无法完成可按有效许可使用前台。双屏优先核实局部图与点击位置，不把 RDP 传图列入本期。
- 123 上的 B 组不得调用 153 本机的 Codex。正式 A/B、辅助诊断、模型首试、业务验收分开。正式条件和费用约束见[现场手册](sources/server/docs/testing/tool-registry-153.md)。
- 沿用对话中已授权的 153 连接。新增目标、原仓、部署或发布操作遵循用户的对应授权。Linux Host 和 WSL 不运行测试。MISHU 保持禁用，macOS、Linux 桌面和手柄继续暂停。

## suggested skills

- `diagnosing-bugs`　选择分支与 IPC 排障，先核实实际接收方、最后成功阶段和失败原文。
- `tdd`　围绕首次 inspect、服务拒绝、结果未知、恢复后再观察建立公开接口回归。
- `test-audit`　分别核验模拟、真实 Windows、模型自主决策和持久业务效果。
- `code-review`　审查主备交接、身份变化、停止与一次写入，以及两份同名交接插件的差异。
- `verify`　核对候选版本、检查报告、剩余失败与发布前缺证。
