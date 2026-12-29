# PI Coffee Computer Use

[Windows 接入架构与传输验收](ARCHITECTURE.md) · [P3 命令行入口规划](ARCHITECTURE.md#cli) · [产品目标](goal.md) · [工作流](WORKFLOW.md) · [实现进度](STATUS.md)

**[R16 · PI Coffee V2 合并建议书](tools/r16/V2-MERGE.md)**　Windows 独立候选可在隔离环境联调。仅使用 [f440cbd 修复版 full](tools/r16/RELEASE.md)，先只读核对真实握手。见 [153 原包实测和修复记录](progress/153/r16/field.md)与[双方验收表](tools/r16/ACCEPTANCE.csv)。未上线。

[Windows 执行器对照](progress/153/r14-preview/README.md)已形成 [0.9.1 预览接入](tools/r14/README.md)。仅试验只读控件加速，保留 0.9.0 基线和 R13.2 接入路径。未发布。

**[R13.2 桌面助手 0.12.0](tools/r13/README.md)** 已在 [105](progress/105/r13.2/README.md)完成两项系统权限核验。本轮真实应用覆盖双窗选取、后台操作、中文保存重开、Retina 局部图与拖放。已实测锁屏识别、超时与取消，Mac 无人值守解锁尚未通过。[V2 接入](tools/r13/v2/README.md)沿用向导 0.11.2。未上线。

**[R13 跨平台候选](tools/r13/README.md)** 在 [154 上验证](progress/154/r13-development/README.md)了 Linux 五种桌面组合的后台写入、局部图和点击，以及 GNOME 原登录的锁屏接续、业务读回和锁回。R13 初版的 macOS 验证限于模拟。Windows 保留 R12。[V2 接入](tools/r13/v2/README.md) · 未上线。

**[R12 Windows 候选](tools/r12/README.md)** 提供方 0.10.0，助手 0.9.0。真实记事本保存、跨轮重开核验、写字板读回和主动关窗已在 153 分步完成。安装包 142 项、V2 Windows 专项 81 项通过。[153 报告](progress/153/r12/README.md) · [V2 合入与上线核对单](tools/r12/V2-TASK.md)。网页自主交付仍待验收，未发布。

**[R11 历史基线](tools/r11/README.md)** 提供方 0.9.0，Windows 助手 0.8.0。[153 验证](progress/153/r11/README.md)。153 本地 Codex 已卸载，后续不再做本地 Codex 对照。

在 PI Coffee 网页里，用户把本地软件里的工作交给服务器上的 Agent。桌面助手负责在用户电脑上感知、操作和核验。**验收看用户拿到的成果能否达到本地 Codex 的水平。**

**[R10 第一批接入包 0.8.0](tools/r10/README.md)** 沿用 Windows 助手 0.7.0。[153 验证](progress/153/r10/README.md)覆盖独立安装、会话授权、原号查询、DX11 局部点击和归还。[V2 开发任务书](tools/r10/V2-TASK.md)列出接入分工与验收。未部署。

**[R9 / 0.7.0 研发候选](tools/r9/README.md)** 增加备用窗口取图，修正动态区域单击回读。[153 验证](progress/153/r9/README.md)覆盖 DX11、DX12、OpenGL、Vulkan 和 GDI+ 窗口化 2D 样本。未部署。

[R8 / 0.6.0 研发候选](tools/r8/README.md) 增加按点检查遮挡、窗口激活、快捷键与负小数输入、局部回读，修正任务授权和首次准备。[153 实测](progress/153/r8/README.md)覆盖真实 Codex 自主改值和研发方操作真实软件后重开文件。未部署。

[R7 / 0.5.9 研发候选](tools/r7/README.md) 支持独立核对新版控制的停止记录、局部图双击和拖拽、快捷键回读。[153 自动化](progress/153/r7/README.md)已完成。旧 R6 连接没有生成停止证据，[151 真实 Cubase](progress/151/r7/README.md)仍未通过控制验收。未发布。

[R6 / 0.5.8 研发候选](tools/r6/README.md) 增加一次设备授权、跨任务复用、网页离开后续期和任务限制。[153 验证](progress/153/r6/README.md)已完成。[151 真实 Cubase](progress/151/r6/README.md)可以查看，控制升级未通过。尚未部署至生产。

[R5 / 0.5.7 候选](tools/r5/README.md)已在 153 构建。受限窗口观察与一次后台数字修改已通过跨包模拟联调。真实 Codex 选窗和应用效果仍待核实。见[本版报告](progress/153/r5/README.md)。

[R4 开发诊断](progress/153/diagnosis-20261220/REPORT.md)已定位首个阻塞。真实 Codex 找到观察工具后仍要人工确认。独立助手已读对同名两窗和 D3D11 局部画面，真实操作与持久化尚未验收。

这是 Windows Desktop Runner 的研发交接仓。候选未发布。153 已用隔离候选从锁屏接回原登录，读对校准窗随机码并恢复锁屏。真实人工关窗后的 17–19 仍待验收。见[153 实机记录](progress/153/r17/lifecycle/README.md)。

| 想了解什么 | 从这里开始 |
|---|---|
| 新接手先读什么 | [153 测试交接卡](TESTING-153.md) · [接手顺序](HANDOFF.md) |
| 用户怎样使用，什么结果算完成 | [唯一产品工作流](WORKFLOW.md) · [设计修订索引](docs/README.md) |
| 已经做到了什么，哪些还没接通 | [状态](STATUS.md) · [能力证据表](progress/CAPABILITIES.md) · [R4 真实模型诊断](progress/153/diagnosis-20261220/REPORT.md) |
| 到什么程度才算完成 | [P0–P6 交付清单、缺口和验收标准](ROADMAP.md) |
| 下一步先做什么 | [R16 接入与联合验收](tools/r16/V2-MERGE.md) · [17–19 正式验收安排](docs/development/windows-153-scope.md) |
| 如何查看和还原候选 | [源码来源](SOURCES.md) · [Server](sources/server/) · [Windows 助手](sources/device/packages/desktop-runner/) · [Pi 插件](sources/handoff/packages/context-handoff/) |
| 如何追溯以前的结论 | [Windows 回归](progress/153/README.md) · [历史档案](archive/README.md) · [文件校验](SHA256SUMS) |

日常工作流、产品设计、实现快照与试验记录分开维护。源码快照和早期草案用于追溯。不能从历史材料继承本轮权限，也不能把某次实验的操作步骤变成用户长期负担。
