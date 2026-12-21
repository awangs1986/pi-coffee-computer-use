# 工单定位表

2026-12-20 的只读快照。状态取自对应工单平台，不能代表真机通过率。原工单仍在原仓，交接时没有重新建票、评论或改状态。

## 当前 Windows 无人值守

01–16 是既有工单。17–19 是专项验收编号，20–22 是后续草案。不能将编号直接换成 Gitea Issue 号。实施证据见[当前进度](../STATUS.md)、[现行验收安排](../docs/development/windows-153-scope.md)和[原票关系快照](../sources/server/docs/development/windows-153-scope.md)。

| 方案 | Gitea | 状态 | 标题 |
|---|---|---|---|
| 01 | [pi-coffee #81](http://gitea/awangs/pi-coffee/issues/81) | open | 同时报告连接、锁定和登录实例 |
| 02 | [pi-coffee-server #38](http://gitea/awangs/pi-coffee-server/issues/38) | open | 证明人工 RDP 已退出且无人代操作 |
| 03 | [pi-coffee-server #39](http://gitea/awangs/pi-coffee-server/issues/39) | open | 让会话预约独立于一次助手连接 |
| 04 | [pi-coffee-server #40](http://gitea/awangs/pi-coffee-server/issues/40) | open | 跨任务和主备通道只允许一个写入者 |
| 05 | [pi-coffee-server #41](http://gitea/awangs/pi-coffee-server/issues/41) | open | 在 Host 或管理服务异常时收尾 |
| 06 | [pi-coffee-server #42](http://gitea/awangs/pi-coffee-server/issues/42) | open | 区分 RDP 关闭、不可达、被拒绝和结果未知 |
| 07 | [pi-coffee-server #43](http://gitea/awangs/pi-coffee-server/issues/43) | open | 首次观察按真实初态选择复用、恢复或准备 |
| 08 | [pi-coffee-server #44](http://gitea/awangs/pi-coffee-server/issues/44) | open | Web 与模型同步显示可恢复阶段 |
| 09 | [pi-coffee #82](http://gitea/awangs/pi-coffee/issues/82) | open | 区分控件可读、可写、可取图和前台可用 |
| 10 | [pi-coffee-server #45](http://gitea/awangs/pi-coffee-server/issues/45) | open | 主备切换时维持环境并交还写权 |
| 11 | [pi-coffee-server #46](http://gitea/awangs/pi-coffee-server/issues/46) | open | 断线后按原操作核对保存进度 |
| 12 | [pi-coffee-server #47](http://gitea/awangs/pi-coffee-server/issues/47) | open | 记事本新文档输入与首次保存 |
| 13 | [pi-coffee-server #48](http://gitea/awangs/pi-coffee-server/issues/48) | open | 关闭测试文档，从原路径重开并独立核验 |
| 14 | [pi-coffee-server #49](http://gitea/awangs/pi-coffee-server/issues/49) | open | Codex 与 Pi 按当前用途发现和恢复桌面工具 |
| 15 | [pi-coffee-server #50](http://gitea/awangs/pi-coffee-server/issues/50) | open | 在五种状态退回原入口并保留未决记录 |
| 16 | [pi-coffee-server #51](http://gitea/awangs/pi-coffee-server/issues/51) | open | 把无人值守证据加入独立评分入口 |

## Server 早期与当前相关工单

早期设计、实时能力、Computer Use、Tool Registry 和 Windows 38 票沿用原链接。#193、#194 继续暂停。

| GitHub | 状态 | 标题 |
|---|---|---|
| [#182](https://github.com/awangs1986/pi-coffee-server/issues/182) | open | [Spec] Desktop Runner · Codex 远程 Computer Use 演进（P0–P2） |
| [#183](https://github.com/awangs1986/pi-coffee-server/issues/183) | open | [Desktop Runner · P0 · 01] 按条件执行设置并核验应用结果 |
| [#184](https://github.com/awangs1986/pi-coffee-server/issues/184) | open | [Desktop Runner · P0 · 02] 有限处理多项设置并在无进展时停止 |
| [#185](https://github.com/awangs1986/pi-coffee-server/issues/185) | open | [Desktop Runner · P0 · 03] 连续观察只返回控件变化并回收过期快照 |
| [#186](https://github.com/awangs1986/pi-coffee-server/issues/186) | open | [Desktop Runner · P0 · 04] 精确绑定浏览器标签页并读取网页语义 |
| [#187](https://github.com/awangs1986/pi-coffee-server/issues/187) | open | [Desktop Runner · P0 · 05] 在授权页面批量填写表单并验证提交结果 |
| [#188](https://github.com/awangs1986/pi-coffee-server/issues/188) | open | [Desktop Runner · P1 · 06] 在后台操作已授权控件并保留用户焦点 |
| [#189](https://github.com/awangs1986/pi-coffee-server/issues/189) | open | [Desktop Runner · P1 · 07] 处理明确获准的关联弹窗并返回父窗口 |
| [#190](https://github.com/awangs1986/pi-coffee-server/issues/190) | open | [Desktop Runner · P1 · 08] 用同一应用流程评估 Cua Driver 能否替换底层驱动 |
| [#191](https://github.com/awangs1986/pi-coffee-server/issues/191) | open | [Desktop Runner · P2 · 09] 主动开启限额、可清除的脱敏操作轨迹 |
| [#192](https://github.com/awangs1986/pi-coffee-server/issues/192) | open | [Desktop Runner · P2 · 10] 在 Web 时间线上只读回看步骤和失败点 |
| [#193](https://github.com/awangs1986/pi-coffee-server/issues/193) | open | [Desktop Runner · P2 · 11] 在 macOS 完成单窗口观察、操作和停止 |
| [#194](https://github.com/awangs1986/pi-coffee-server/issues/194) | open | [Desktop Runner · P2 · 12] 在 Linux 分别验证 X11 和 Wayland 的单窗口控制 |
| [#195](https://github.com/awangs1986/pi-coffee-server/issues/195) | open | [Spec] Desktop Runner · 实时感知、可验证输入与自研游戏测试 |
| [#196](https://github.com/awangs1986/pi-coffee-server/issues/196) | open | [Desktop Runner · P0 · R1] 标记观察帧来源、采集时刻与变化区域 |
| [#197](https://github.com/awangs1986/pi-coffee-server/issues/197) | open | [Desktop Runner · P0 · R2] 校验客户区和点击局部，允许无关动画 |
| [#198](https://github.com/awangs1986/pi-coffee-server/issues/198) | open | [Desktop Runner · P0 · R3] 增加 WGC 单窗口和单独授权的 DXGI 捕获 |
| [#199](https://github.com/awangs1986/pi-coffee-server/issues/199) | open | [Desktop Runner · P0 · R4] 为游戏测试窗口提供限时移动与停止释放 |
| [#200](https://github.com/awangs1986/pi-coffee-server/issues/200) | open | [Desktop Runner · P1 · R5] 区分游戏输入送达、状态变化和最终结果 |
| [#201](https://github.com/awangs1986/pi-coffee-server/issues/201) | open | [Desktop Runner · P1 · R6] 按观察、传输、推理、派发、反应与反馈拆分计时 |
| [#202](https://github.com/awangs1986/pi-coffee-server/issues/202) | open | [Desktop Runner · P1 · R7] 在本次授权内复用已验证的语义操作 |
| [#203](https://github.com/awangs1986/pi-coffee-server/issues/203) | open | [Computer Use · P0 · C1] 无需独立桌面命令即可在当前对话使用 Computer Use |
| [#204](https://github.com/awangs1986/pi-coffee-server/issues/204) | open | [Computer Use · P0 · C2] Codex 与 Pi 新旧会话按需发现和使用桌面工具 |
| [#205](https://github.com/awangs1986/pi-coffee-server/issues/205) | open | [Computer Use · P0 · C3] Host 按请求选择 SSHME、测试机或当前已共享窗口 |
| [#206](https://github.com/awangs1986/pi-coffee-server/issues/206) | open | [Computer Use · P0 · C4] 失联后按原操作核对结果，避免重复提交 |
| [#207](https://github.com/awangs1986/pi-coffee-server/issues/207) | open | [Computer Use · P0 · C5] 可替换的观察模块与实际运行验收 |
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | open | [Tool Registry v1 · 01] 原生 Codex 参赛资格 |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | open | [Tool Registry v1 · 02] 整合目标与配对修复 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | open | [Tool Registry v1 · 03A] Codex 首次发现和调用 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | open | [Tool Registry v1 · 03B] 注册、停用与版本管理 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | open | [Tool Registry v1 · 03C] 中英文意图检索 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | open | [Tool Registry v1 · 03D] 调用校验与撤权 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | open | [Tool Registry v1 · 03E] 延迟启动和故障隔离 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | open | [Tool Registry v1 · 03F] 多实现选择与故障恢复 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | open | [Tool Registry v1 · 03G] 首轮上下文预算 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | open | [Tool Registry v1 · 04] 独立评分器 |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | open | [Tool Registry v1 · 05] 项目测试自动去指定机器 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | open | [Tool Registry v1 · 06] 文件往返 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | open | [Tool Registry v1 · 07] Codex 自主发现桌面 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | open | [Tool Registry v1 · 08] Pi 接入与恢复 |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | open | [Tool Registry v1 · 09] 桌面独占与急停 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | open | [Tool Registry v1 · 10] Oh My Pi 按需启动 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | open | [Tool Registry v1 · 11] 指定文档真正保存 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | open | [Tool Registry v1 · 12] 原生菜单和另存为 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | open | [Tool Registry v1 · 13] 跨应用复制粘贴 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | open | [Tool Registry v1 · 14] 冷启动应用 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | open | [Tool Registry v1 · 15] 跨应用计算与写回 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | open | [Tool Registry v1 · 16] 读图与精确点击 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | open | [Tool Registry v1 · 17] 批量操作与异步提交 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | open | [Tool Registry v1 · 18] 微软 HCU 独立操作 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | open | [Tool Registry v1 · 19] 丢回执防重复 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | open | [Tool Registry v1 · 20] 主插件整体故障接管 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | open | [Tool Registry v1 · 21] 收回旧提示与重复入口 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | open | [Tool Registry v1 · 22] 候选版联合验收 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | open | [Tool Registry v1 · 23] 153 正式 A/B |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | open | [Tool Registry v1 · 24] 版本回退演练 |
| [#238](https://github.com/awangs1986/pi-coffee-server/issues/238) | open | [Windows 桌面升级 · 01] 区分助手在线与桌面可用 |
| [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) | open | [Windows 桌面升级 · 02] 首次观察复用桌面，缺助手时原机恢复 |
| [#240](https://github.com/awangs1986/pi-coffee-server/issues/240) | open | [Windows 桌面升级 · 03] 会话变化撤权，重连后不补发 |
| [#241](https://github.com/awangs1986/pi-coffee-server/issues/241) | open | [Windows 桌面升级 · 04] 自动连接窗口按需本地识字 |
| [#242](https://github.com/awangs1986/pi-coffee-server/issues/242) | open | [Windows 桌面升级 · 05] 局部读图和同范围差量 |
| [#243](https://github.com/awangs1986/pi-coffee-server/issues/243) | open | [Windows 桌面升级 · 06] 局部图准确定位并只点一次 |
| [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) | open | [Windows 桌面升级 · 07] Codex 与 Pi 在两种显示条件下静默操作 |
| [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) | open | [Windows 桌面升级 · 08] 两客户端核对每张图的用途与去向 |
