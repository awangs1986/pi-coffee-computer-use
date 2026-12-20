# Windows Desktop Runner 未结工单与现有项目关系

> **历史记录**　此表保留当时排期。当前请以[Windows 153 范围复核](windows-153-focus-review-20261219.md)为准。16 张已集成票不重复派发，17–22 仍为草案。

核对范围为 Windows 无人值守方案和 153 的本轮预检。Server 58572ce，设备 cf589fc，均为本地集成候选。Gitea 已逐张查询 01–16，全部开放。17–22 仅为方案编号。

## 逐项对照

| 方案编号 | 工单或草案 | 直接依赖 | 现有成果和未完成内容 |
|---|---|---|---|
| 01 | [同时报告连接、锁定和登录实例](http://gitea:3000/awangs/pi-coffee/issues/81) · open | 无 | 设备预检已区分断开与锁定。实际登录替换、显示变化及保护行为还缺完整证据。 |
| 02 | [证明人工 RDP 已退出且无人代操作](http://gitea:3000/awangs/pi-coffee-server/issues/38) · open | 无 | 离线判定器已实现。需要真实客户端退出、Windows 登录、预约和应用事件的连续记录。 |
| 03 | [让会话预约独立于一次助手连接](http://gitea:3000/awangs/pi-coffee-server/issues/39) · open | 无 | 命名管道和预约协议已测。缺真实显示提供方，17 将使用此接口。 |
| 04 | [跨任务和主备通道只允许一个写入者](http://gitea:3000/awangs/pi-coffee-server/issues/40) · open | 03 | Host 已控制单写入者，实际设备急停、用户接管和键鼠释放还需联合验证。 |
| 05 | [在 Host 或管理服务异常时收尾](http://gitea:3000/awangs/pi-coffee-server/issues/41) · open | 03 | 已实现重启后按原号核对。真实资源持有、到期及回收仍待验证。 |
| 06 | [区分 RDP 关闭、不可达、被拒绝和结果未知](http://gitea:3000/awangs/pi-coffee-server/issues/42) · open | 03 | 已模拟 RDP 状态判断和管理授权。未接入实际管理端，不代表目标机 RDP 服务关闭。 |
| 07 | [首次观察按真实初态选择复用、恢复或准备](http://gitea:3000/awangs/pi-coffee-server/issues/43) · open | 01、06 | Host 已分流空机、健康、断开和锁定。当前轮次的 GUI 目标仍是 151，153 需要正确的专用 Work 绑定。 |
| 08 | [Web 与模型同步显示可恢复阶段](http://gitea:3000/awangs/pi-coffee-server/issues/44) · open | 07 | 停止与提示去重已有回归。缺真实断网、换任务和恢复后不重放的完整验证。 |
| 09 | [区分控件可读、可写、可取图和前台可用](http://gitea:3000/awangs/pi-coffee/issues/82) · open | 01 | 窗口能力与旧帧处理已测。缺真实焦点、遮挡、显示变化和邻窗隔离记录。 |
| 10 | [主备切换时维持环境并交还写权](http://gitea:3000/awangs/pi-coffee-server/issues/45) · open | 04、07 | 主备切换协议已测。缺真实主路退出、备用读取同窗并独立停止的演练。 |
| 11 | [断线后按原操作核对保存进度](http://gitea:3000/awangs/pi-coffee-server/issues/46) · open | 04 | 主备回执升级至 0.5.5。真实落盘需独立证据，历史中间代次还需可信索引。 |
| 12 | [记事本新文档输入与首次保存](http://gitea:3000/awangs/pi-coffee-server/issues/47) · open | 无 | 真实临时文件配合模拟应用通过。真实记事本启动、输入、所属对话框和写入进程未联验。 |
| 13 | [关闭测试文档，从原路径重开并独立核验](http://gitea:3000/awangs/pi-coffee-server/issues/48) · open | 12 | 测试文档菜单和重开验证器已有。普通助手未接可信文档事件观察器，不能证明从原文件重开。 |
| 14 | [Codex 与 Pi 按当前用途发现和恢复桌面工具](http://gitea:3000/awangs/pi-coffee-server/issues/49) · open | 04、07 | Pi 原生压缩和重开通过，手动 Handoff 失败。Codex 用实际 MCP 进程和模拟调用方，尚缺原生自主验证。 |
| 15 | [在五种状态退回原入口并保留未决记录](http://gitea:3000/awangs/pi-coffee-server/issues/50) · open | 05、10、11 | 隔离五态回退通过。仍缺全部真实传输故障、旧入口和重开联合证据。 |
| 16 | [把无人值守证据加入独立评分入口](http://gitea:3000/awangs/pi-coffee-server/issues/51) · open | 02 | 离线评分校准完成。真实资格和 A/B 沿用旧票，评分器通过不代表候选胜出。 |
| 17 | 接入真实受管显示，证明服务可独立维持和释放 · 暂缓草案 | 05、06 | 新增真实后端。由独立会话服务持有和归还获准的显示连接，复用现有预约和管理协议。 |
| 18 | 153 保留原登录，关闭人工客户端后读新标记 · 暂缓草案 | 02、07、09、17 | 首要可行性验证。关闭人工 RDP 后保留原登录，再生成标记，核验能否读到。锁定时仍须停止。 |
| 19 | Codex 独立通过关闭人工 RDP 后的记事本任务 · 暂缓草案 | 13、14、18 | 用 Host 上的 Codex 完成真实记事本业务，单独记录 G1。无需重新开发执行器。 |
| 20 | Pi 独立通过关闭人工 RDP 后的记事本任务 · 暂缓草案 | 13、14、18 | Pi 独立完成同一业务。手动交接错误需单独修复，不能以 Codex 成绩替代。 |
| 21 | 153 在已有健康控制台完成同题 · 暂缓草案 | 02、13、14 | 健康控制台的纯 SSH 对照，不依赖 17。能区分助手本身和会话问题，不能抵扣 18。 |
| 22 | 153 从明确无人登录到保存重开并收尾 · 暂缓草案 | 02、13、14、17 | 从确实无人登录开始，核验准备、运行及归还。不得把残留登录当空机。 |

## 从代码定位

- Server src/main.ts 的 configuredConsole 接入点连接管理端。packages/desktop-runner/console-service.ts 提供预约接口，dedicated.ts 限制专用 testing 身份。真实显示提供方尚缺。
- Server packages/desktop-runner/session-probe.ts 只对确认未锁且身份匹配的断开实例保留接续依据。153 此次已锁，不进入这条路径。
- 设备 packages/desktop-runner/on-demand.mjs 的 testDocument 与 Server packages/desktop-runner/operations.ts 的 confirmSave 需要独立观察结果。仅收到控件执行回执不能证明文件已经保存。

## 与原项目的分工

GitHub Server #238–240 负责状态、复用与撤权，#224、#225、#227 负责保存、另存和启动，#232、#233、#237 负责防重、主备接管与回退。沿用这些能力，增加会话持有与真实文档核验。#208、#217、#235、#236 继续负责原生资格、评分与正式对照。这里列的是职责映射，未重新判定旧 GitHub 工单状态。

优先对齐 153 的专用目标并解决 17，接着先做 18。同步补 11–14，若有健康控制台可独立做 21。19、20 需要 18 通过，22 需要 17 和真实空机。正式发布仍需独立的原生对照。
