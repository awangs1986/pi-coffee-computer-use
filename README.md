# PI Coffee Computer Use

Windows Desktop Runner 的研发交接仓。**当前候选尚未通过无人值守验收。** 最新工作停在 17。原项目运行中的 Host、Web 与设备配置未改变。

[接手说明](HANDOFF.md) · [唯一产品工作流](WORKFLOW.md) · [进度与缺口](STATUS.md) · [源码与还原](SOURCES.md) · [80 张工单](progress/ISSUES.md) · [历史材料](archive/README.md)

[153 测试交接卡](TESTING-153.md) · 153 已装官方 Codex。A 本机、B 经 123 远程，两组都在 153 操作。

## 从哪里继续

| 需要回答的问题 | 入口 |
|---|---|
| 为什么 SSH 已连接，锁屏后却没有发起 RDP | [首次观察与会话决策](WORKFLOW.md) |
| 原登录关窗后能否自动完成任务 | [17–19 的下一步与通过条件](STATUS.md) |
| 最新候选有哪些代码 | [Server](sources/server/) · [Windows 助手](sources/device/packages/desktop-runner/) · [Pi 交接插件](sources/handoff/packages/context-handoff/) |
| 如何获得完整可构建的原项目目录 | [基线和还原方法](SOURCES.md) · [各版本完整 Git 标识](provenance/sources.json) |
| 哪些已测，哪些仍然失败 | [Windows 回归](progress/153/README.md) · [正式现场手册](sources/server/docs/testing/tool-registry-153.md) |

新会话先读交接说明和工作流。归档中的早期目标、版本、授权条件和临时操作不可直接用于当前任务。下载仓库后可按 [SHA256SUMS](SHA256SUMS) 核实文件。
