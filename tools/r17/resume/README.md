# Windows 17 · 已断开原登录的恢复候选

如需 Windows 准备阶段短暂缺少会话数据以及未就绪的原号归还修订，使用[后续版本](../return/README.md)。

基于 [Server a20f055](../../../SOURCES.md) 及[上一轮关窗实现](../managed/README.md)。本次交付新模式、注册和监督入口变化、局部回归及文档。[153 实机与构建回执](../../../progress/153/r17/resume/README.md)

| 现有还原目录 | 在该目录应用 |
|---|---|
| 原始 a20f055 | [累计补丁](server-a20f055-resume.patch) |
| 已有上一轮完整受管显示实现 | [本次增量补丁](server-after-managed.patch) |

从新副本执行 `git apply`，参数为所选补丁的绝对路径。两条路径均通过文件逐项核对。overlay 目录按源项目相对路径保存本轮更新的 15 个文件。版本快照仍由原交接仓的 sources 和 provenance 提供。

运营端独立归档包含编译入口、Linux 内核模块、FreeRDP 3 和版权说明。需同版候选 Host、已配置唯一测试目标、正常认证和受保护的运营配置。启动及回执使用[运行说明](overlay/deploy/desktop/README.md)。对已获准的测试任务从现有断开原登录登记。若验收人工客户端退出，使用对应的独立观察模式。两种作业都使用实际窗口和任务生成对应的回执。

Windows 153 复测沿用[上一轮命令](../managed/README.md)。专项列表再加入 `resume-disconnected`。单项 Windows 恢复回归、真 Windows 状态、RDP 实机证据和候选 GUI 联调分别记在结果中。
