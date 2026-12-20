# PI Coffee · Tool Registry 与 Desktop Runner 工单索引

GitHub awangs1986/pi-coffee-server · 30 张开放工单 · 53 条原生阻塞关系 · 已回读核对

所有工单都带 ready-for-agent 标签。前置为空时可立即开工，其他项等待其前置完成。编号 03A–03G 对应独立工具箱核心。

## 当前可开工

- [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)　原生 Codex 参赛资格。在 153 读出盲码并单击一次，确认原生桌面真实可用。
- [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)　整合目标与配对修复。复用已有候选，普通继续、重开与压缩保持原目标，冲突时另一设备零读写。
- [#210](https://github.com/awangs1986/pi-coffee-server/issues/210)　Codex 首次发现和调用。在新 Work 中通过统一入口查询当前测试环境，Host 返回当前作用域真实状态，不触发桌面。
- [#217](https://github.com/awangs1986/pi-coffee-server/issues/217)　独立评分器。能识别假保存、重复提交、误点干扰窗三种伪成功。

原生对照若无法接入 153，正式评判保持受阻，其他实现与候选验收仍可推进。正式 A/B 见 [#236](https://github.com/awangs1986/pi-coffee-server/issues/236)。本清单只说明任务范围，未启动批量模型、部署或设备操作。

## 工具箱核心

| 计划号 | GitHub | 工单 | 直接前置 | 交付结果 |
|---|---|---|---|---|
| 03A | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | Codex 首次发现和调用 | **可开工** | 在新 Work 中通过统一入口查询当前测试环境，Host 返回当前作用域真实状态，不触发桌面。 |
| 03B | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 注册、停用与版本管理 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | 新增受信任能力后可搜索、可用，停用后不再可用。坏清单不能拖垮其他能力。 |
| 03C | [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | 中英文意图检索 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 按自然语言、别名、标签和动作族返回少量相关定义，不暴露内部目录，查无结果时不猜。 |
| 03D | [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | 调用校验与撤权 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | 同轮可复用，换账号、换对话、换目标或撤权后旧引用不能读写。 |
| 03E | [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 延迟启动和故障隔离 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 搜索不启动模块，首次并发调用只启动一次，空闲可回收，模块异常不拖垮工具箱。 |
| 03F | [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | 多实现选择与故障恢复 | [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 同一能力有多个实现时按权限、健康与优先级选一个。确认未派发才能换路，结果未知时拒绝重发。 |
| 03G | [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | 首轮上下文预算 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 增加 0、10、100 个无关工具时入口与环境声明字节和摘要不变，没有启动无关插件。 |

## 测试环境与客户端接入

| 计划号 | GitHub | 工单 | 直接前置 | 交付结果 |
|---|---|---|---|---|
| 02 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 整合目标与配对修复 | **可开工** | 复用已有候选，普通继续、重开与压缩保持原目标，冲突时另一设备零读写。 |
| 05 | [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | 项目测试自动去指定机器 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 只说“跑测试”即能取得远端回执，本机测试受限。 |
| 06 | [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | 文件往返 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 独立回传检查内容一致，失败断传保护原件，不触发桌面。 |
| 07 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Codex 自主发现桌面 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 无需点名插件即可查看窗口，压缩重开后可重新发现。 |
| 08 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | Pi 接入与恢复 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Pi 共用 Host 工具箱，Handoff 后恢复可发现工具，普通 Chat 保持零 Work 指引。 |
| 21 | [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 收回旧提示与重复入口 | [#216](https://github.com/awangs1986/pi-coffee-server/issues/216)、[#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | 移除重复提示和直接工具清单，保留稳定环境约束与兼容恢复。 |

## Windows 桌面执行

| 计划号 | GitHub | 工单 | 直接前置 | 交付结果 |
|---|---|---|---|---|
| 09 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 桌面独占与急停 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 只有一个有效输入者，停止与断线对两路生效。 |
| 10 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | Oh My Pi 按需启动 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 按需准备并复用 Windows 组件，完成真实首个可验证动作。 |
| 11 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 指定文档真正保存 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 选中正确的记事本，重开文件核实磁盘结果，干扰窗口不变。 |
| 12 | [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | 原生菜单和另存为 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 识别所属弹窗，创建唯一正确副本，重名不覆盖。 |
| 13 | [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | 跨应用复制粘贴 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 接收真实粘贴恰好一次，来源不变。 |
| 14 | [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | 冷启动应用 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 从未运行状态打开计算器并完成计算。 |
| 15 | [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | 跨应用计算与写回 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 读取文档、用已打开的计算器求值、回写并重开核验。 |
| 16 | [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | 读图与精确点击 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 识别随机图形，拒绝过期帧与错误窗口。 |
| 17 | [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | 批量操作与异步提交 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | 表单、设置、长列表和慢提交有独立证据。 |

## 独立备用与恢复

| 计划号 | GitHub | 工单 | 直接前置 | 交付结果 |
|---|---|---|---|---|
| 18 | [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | 微软 HCU 独立操作 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 停用主插件后仍能独立观察、单击、核对结果和停止。 |
| 19 | [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 丢回执防重复 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 按原编号只读追查，已提交或未知时无第二次写入。 |
| 20 | [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | 主插件整体故障接管 | [#215](https://github.com/awangs1986/pi-coffee-server/issues/215)、[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)、[#231](https://github.com/awangs1986/pi-coffee-server/issues/231)、[#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 主插件失效后经独立 HCU 在原窗口恢复，拒绝及配对冲突不得换路。 |
| 24 | [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | 版本回退演练 | [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 恢复旧入口与设备包，保留对话、配对与未知回执。 |

## 153 验收与计分

| 计划号 | GitHub | 工单 | 直接前置 | 交付结果 |
|---|---|---|---|---|
| 01 | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | 原生 Codex 参赛资格 | **可开工** | 在 153 读出盲码并单击一次，确认原生桌面真实可用。 |
| 04 | [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | 独立评分器 | **可开工** | 能识别假保存、重复提交、误点干扰窗三种伪成功。 |
| 22 | [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 候选版联合验收 | [#217](https://github.com/awangs1986/pi-coffee-server/issues/217)、[#225](https://github.com/awangs1986/pi-coffee-server/issues/225)、[#226](https://github.com/awangs1986/pi-coffee-server/issues/226)、[#227](https://github.com/awangs1986/pi-coffee-server/issues/227)、[#228](https://github.com/awangs1986/pi-coffee-server/issues/228)、[#229](https://github.com/awangs1986/pi-coffee-server/issues/229)、[#230](https://github.com/awangs1986/pi-coffee-server/issues/230)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 完整验证 B 的工具发现、隔离、接管与 153 参赛资格。 |
| 23 | [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | 153 正式 A/B | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 三轮共 42 对样本，不足、平局均不能判胜。 |

## 评审基线

[原有桌面父单 #182](https://github.com/awangs1986/pi-coffee-server/issues/182) · 本地设计提交 3712997。当前 30 票取代最初 24 票的拆分提案，开发方案中的 11 个工作项用于归类。

公开工单记录版本、汇总和脱敏证据。真实测试需按审批范围单独执行。
