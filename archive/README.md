# 历史资料导航

这里保留不同轮次的调研、方案、评审、测试和故障证据。它们回答当时做过什么。产品当前判断以[工作流](../WORKFLOW.md)和[进度](../STATUS.md)为准。旧目录中的相对路径可能指向原交付包、未随附的日志或合成数据。相同内容只保留一份，原名与去向见[文件对照表](../provenance/history.tsv)。

原设计已在[修订索引](../docs/README.md)逐项对应现行稿。旧版锁屏停止规则、操作员在场条件和旧机型只解释当时记录，不能作为本轮产品目标。

| 专题 | 可追溯材料 |
|---|---|
| 早期目标与第三方参考 | [初始研究](../sources/server/docs/research/desktop-runner-20261215.md) · [Freefall 与 Cua](history/PI-Coffee-Freefall-Cua-review-20261215.md) · [Oh My Pi](history/oh-my-pi-desktop-20261217.md) · [实时能力](../sources/server/docs/spec/desktop-realtime.md) |
| 内置入口与跨轮路由 | [核心合同](../sources/server/docs/spec/computer-use-core.md) · [设备路由](../sources/server/docs/spec/desktop-routing.md) · [目标冲突](history/remote-connection-20261217/incident.md) |
| Tool Registry | [开发方案](../sources/server/docs/development/tool-registry-desktop-v1.md) · [规格](../sources/server/docs/spec/tool-registry.md) · [30 票](history/tool-registry-tickets/INDEX.md) · [实现审计](history/tool-registry-implementation/Test-Audit.md) |
| Windows 升级和 SSH | [38 票](history/windows-desktop-38-20261218/Tickets.md) · [验收逐项表](history/windows-desktop-38-20261218/Acceptance.csv) · [SSH 工作项](history/desktop-ssh-tasks-20261218.md) · [当前准备与回退](../sources/server/docs/development/desktop-ssh-operations.md) |
| 会话生命周期与无人值守 | [研究](history/windows-interactive-session-lifecycle-20261218.md) · [RDP 会话草案](history/windows-ssh-rdp-session-plan.md) · [降级策略](history/windows-desktop-fallback-20261219.md) · [拆票](history/windows-unattended-tickets-preview-20261219.md) · [初次实施](history/windows-unattended-implementation/README.md) |
| 正式对照与试次 | [V2.2](history/153-AB-framework-v2.2/README.md) · [题目](history/153-AB-framework-v2.2/protocol/01-questions.md) · [B 组试次](history/153-B-v22-20261219/report.md) · [审批诊断](history/153-Codex-MCP-20261219/report.md) · [Windows 补测](history/153-Windows-recheck-20261220/report.md) |
| 停止范围 | [macOS 与 Linux 计划](history/desktop-macos-linux-plan-20261219.md) · [研究](history/desktop-runner-macos-linux-20261219.md) · [手柄](paused/gamepad/README.md) |

[历史助手评测代码](evaluator-179/)仅供审查。未附运行现场、凭据、答案和控制器私有配置。目标字段已去标识，禁止直接运行或作为正式提交记录。题库和评分材料只在评测侧使用。独立测试者应为新试次生成新样本。

[配套源文件](../SOURCES.md)保留必要归属及许可证。历史镜像、未核验的外部二进制、原始日志、整机快照和用户对话不随附。此前关窗设计中的 12 个未提交修改与 Server 已有 b07712f 相同，已沿正常历史纳入 a20f055。
