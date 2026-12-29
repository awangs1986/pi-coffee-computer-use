# 设计修订索引

2026-12-20 · 以负责人确认的第六版产品故事及后续版本更新要求为准。日常行为只在 [WORKFLOW.md](../WORKFLOW.md) 维护。下表按旧文档名定位修订稿。现行稿替代对应章节的产品判断，保留原规格中未涉及的接口、兼容要求、工单和历史验收条件。

| 原设计及涉及范围 | 本轮采用的修订稿 | 读旧资料时注意 |
|---|---|---|
| [内置 Computer Use](../sources/server/docs/spec/computer-use-core.md) 的产品结果、首次使用与授权 | [产品目标与责任](spec/computer-use-core.md) | 本地 Codex 是结果参照。原有配对、按钮和页面续约只描述当时实现 |
| [SSH 助手准备](../sources/server/docs/spec/desktop-ssh.md)与版本切换 | [Windows 架构与传输顺序](../ARCHITECTURE.md) · [助手版本号与自动更新](spec/computer-use-core.md#assistant-version) | 旧稿的助手专用直传入口由 PI Coffee 通用 LocalSend 能力取代。安装后仍要核验实际运行版本 |
| [Windows 会话与视觉方案](../sources/server/docs/development/desktop-session-visual-plan-20261218.md) §4.2、§5 和[实时感知](../sources/server/docs/spec/desktop-realtime.md) | [输入与局部截图](development/desktop-session-visual-plan-20261218.md) | 后台优先、允许前台和用户禁止干扰需要分别验收。局部回图与局部采集分别计量 |
| [无人值守方案](../sources/server/docs/development/windows-unattended-desktop-plan-20261219.md) §1、S4.3、X08.1、§6.3、T09、O3/O5 和[会话管理](../sources/server/docs/development/windows-session-manager.md) | [会话与授权](development/windows-unattended-desktop-plan-20261219.md) | 旧稿将主动锁屏和主动停止合并。旧服务的拒绝规则仍是候选事实，不能擅自改写许可 |
| [153 范围与旧排期](../sources/server/docs/development/windows-153-scope.md) 的首项工作、场景与工单 | [当前验收安排](development/windows-153-scope.md) | 保留 01–16 对应工单、17–19 顺序。用户于 2026-12-22 取消全部 A/B 对照 |
| [进程收尾与错误报告](development/r11-cleanup-report.md) | [R11 实现](../tools/r11/README.md) | 桌面助手与 V2 适配器的接入责任分开 |

## 为什么保留两种版本

`sources/` 是可以还原到指定 Git 树的候选快照。原文与 [来源清单](../SOURCES.md) 中的文件标识逐项绑定。直接改动会使源码还原中止。这里沿用原文件名维护修订稿，日期后缀指原方案日期。原文保留在快照，归档只记录发生过的事。下载或还原旧候选时，应同时阅读本页。

改设计先更新工作流，再同步对应修订稿和验收项。实测进度单独写入 [STATUS.md](../STATUS.md)，证据放入 [progress](../progress/CAPABILITIES.md)。不要把测试机号码、单次批准、安装过的临时组件或模型评测设置写成日常用户必须执行的步骤。
