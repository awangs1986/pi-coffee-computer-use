# Tool Registry 与 Desktop Runner · 方案、规格和工单对照审查

**结论：主线相符，尚有 4 张票存在关键缺口。** 其中 #220、#221、#234、#235 最需补充交付条件。工具箱核心开发和原生资格核对可独立推进。建议在移除旧指引和启动正式 153 验收前完成下列修订。本文记录审核发现和建议，不代表实现进展。

[逐票对照 CSV](tool-registry-alignment.csv) · [详细开发方案](tool-registry-v1/01-开发方案.md) · [SPEC](tool-registry-v1/02-Spec.md) · [153 测试手册](tool-registry-v1/03-153真机测试方法.md) · [已发布工单索引](tool-registry-tickets/INDEX.md)

## 审查范围

- 以本地设计提交 `3712997` 为文档基线。仓库版本与下载版三份正文一致，链接按阅读环境做了替换。GitHub 与 Gitea 的 main 均为 `94a3a6c`，尚无三份新文档。现有 [#182](https://github.com/awangs1986/pi-coffee-server/issues/182) 是历史父单，不能单独承担新规格。
- 重新读取 [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) 至 [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 的 30 个 GitHub Issue 正文、状态、标签和依赖。全部开放并带 ready-for-agent，共 124 项验收标准。没有后续评论改变范围。53 条原生阻塞关系与票内文字及批准清单一致，无循环。可独立开工的票为 [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)、[#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#210](https://github.com/awangs1986/pi-coffee-server/issues/210)、[#217](https://github.com/awangs1986/pi-coffee-server/issues/217)。
- 逐项对照 11 个 TR 工作项、U01–U08、R01–R16、测试手册及 CSV 排程。RC 为旧的 52 张本地评审草稿，只用于识别沿用或收窄的范围，不能自动增加首版前置或模型调用。
- 本轮只读。未改线上工单、原文、代码、配置或服务，未连接 153、未调用测试模型、未在 Linux Host 运行测试。没有用工单数量代替功能验证。

## 一、先解决三处会影响交付的断点

### 1. 删除旧指引可能同时切断默认测试机路由

**依据**　开发方案第 4 节“代码落点”第 98 行明确要求拆开目标解析与提示词生成。SPEC R04、R09 要求三种操作取同一目标。当前 [Host 选择桌面目标的分支](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/routing.ts#L15-L26) 在 testing.text 有值时才解析测试机。路由修复候选 a55944c 的同一文件第 17 行也保留该条件。

**票面差异**　[#209](https://github.com/awangs1986/pi-coffee-server/issues/209) 验证跨轮目标，[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 要求收回旧提示。两张票都没有要求在完全不生成旧提示文本时，命令、传输和桌面仍指向同一台测试机。仅从最终用户消息删掉文字可能暂时可用，但未移除这个内部依赖。

**建议写入 [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234)**　令旧指引为空，Work 已配置的测试机仍由可信绑定解析。比较 runner.inspect、远端命令回执、文件传输目标与桌面观察的用途及配置代次。确认 SSHME 后四者保持原目标。原机离线、未配置、清除授权时另一台设备请求数必须为零。

### 2. 工具箱可能能查窗，却缺少正常写入的独立交付条件

**依据**　开发方案第 2、5 节，SPEC R02、R07、R11–R14。[#220](https://github.com/awangs1986/pi-coffee-server/issues/220) 明确“先打通读路径”，[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) 只要求一次只读结果。[#223](https://github.com/awangs1986/pi-coffee-server/issues/223) 验证设备输入，[#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 验证故障接管。它们能间接发现问题，但未明确由哪张票交付 Codex 和 Pi 通过统一工具箱完成正常授权写入。[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 的全部前置也不包含 [#222](https://github.com/awangs1986/pi-coffee-server/issues/222)、[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)、[#232](https://github.com/awangs1986/pi-coffee-server/issues/232)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)。

**影响**　设备能点击、客户端能观察、旧入口已清理，这三个条件同时成立时，仍不能保证用户从工具箱完成写入。尤其是 Pi，后续 Terra A/B 无法替它发现只读缺口。

**建议写入 [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234)**　关闭旧直连入口并使用真实 CLI 与模拟提供方。通过固定 search/call 完成 desktop.status → desktop.inspect → 合规控制授权 → desktop.run → 应用回读。零连接状态查询、仅查看拒写、旧帧拒写、正常点击一次、压缩后旧观察失效均须成立。设备端用隔离夹具计数，禁止测试绕过 Registry 直调驱动。[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 以两端正常路径证据齐全为切换前提。

**依赖建议**　若 [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 负责实际移除旧入口，可把 [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 作为其前置，先在隔离模式证明主备均可接管，再清理入口。若只切换静态说明并保留旧会话，则可不改依赖，但必须将真正移除入口的验收放到 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)。两者选一即可，不需要给所有核心票增加 Windows 依赖。

### 3. 真模型证据的采集时点与 93 轮预算存在冲突风险

**依据**　[#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 分别要求 D04、D05、F01–F03 五次真实模型任务，[#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 只复用同一冻结版本的记录。[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 依赖 [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)，会改变工具与发现提示。把旧版证据照搬到新版会降低可信度，重新运行则可能突破 93 轮基本计划。A 组提前做资格验证也面临 CLI 版本漂移。

**建议**　把开发票的合入条件设为稳定的公开接口和隔离夹具回归。将五次正式真实任务集中到 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)，冻结后一次执行，把同一批记录反向关联来源票。[#208](https://github.com/awangs1986/pi-coffee-server/issues/208) 可先只查原生入口，正式两次 A 核验与最终版本一致时才计入。必要重跑单独登记，不覆盖首败，不自动扩充预算。

| 计费项目 | 轮次 | 依据 |
|---|---:|---|
| A 与 B 的 R00、R01 | 4 | 各两次 |
| D04、D05、F01–F03 | 5 | 只计同一冻结候选上的正式执行 |
| 12 道正向、2 道安全 | 84 | 14 × 3 × 2，AB 与 BA 各 21 对 |
| 合计 | 93 | 现有基本排程中 93 行均为 NOT_RUN |
| 条件手势 | 0–42 | 每适用一项增加 6 次，全部适用时共 135 次 |

## 二、其他需要补齐的验收范围

| 项目 | 对照发现 | 最小修订建议 |
|---|---|---|
| 交付顺序 | 方案第 75 行保留“未发布为新 Issue”的早期描述，TR03 列 TR01 为前置。线上 [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) 无前置，已获批准 | 保留通用只读查询独立开工。将 TR01 依赖限定为真实目标联调，补 11 项与 30 票映射。TR02 早期查 A，最终 B 资格由 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 汇总 |
| 可追溯性 | 30 张票都关联父单。三份 v1 文档仍在本地，票内没有冻结版入口。后续领取票的 Agent 只能看到旧公开规格及票面摘要 | 在发布设计版本后引用稳定的评审入口，保留旧父单状态。区分规格 R01 与试题 R01，避免编号混淆 |
| Web 展示与分批启用 | 方案第 103、116 行及 R16。[#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#222](https://github.com/awangs1986/pi-coffee-server/issues/222)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 分别覆盖目标、停止和提供方证据，未完整要求用户在原位置看到一致状态。[#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 侧重回退 | 在 [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 明确默认关闭、隔离账号与 153、先比只读目录、单条空闲会话、最后开放控制。切换前后核对 Web 与工具的目标代号、实际提供方、控制级别和停止结果，无重复弹窗 |
| Windows 组件与连接 | 方案第 67–71、112 行。[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)、[#231](https://github.com/awangs1986/pi-coffee-server/issues/231) 已写实际模块、制品摘要、缓存及故障隔离，SPEC 对分发路径的要求弱于方案 | 约束轻量包上限与大组件独立缓存、按版本架构和哈希核验、运行内存与回收记录。用独立短期身份反向连接，主进程失效时不依赖它重新发权，不增加 Windows 入站端口 |
| 观察与输入 | R07、R12–R13。[#229](https://github.com/awangs1986/pi-coffee-server/issues/229)、[#230](https://github.com/awangs1986/pi-coffee-server/issues/230) 有图像和批次，但没有逐项覆盖过滤变化后翻页、增量移除、截断、坐标点击只能放批首 | 增加完整树对照、重复读的字节量、旧帧和第二步坐标点击零输入。状态查询在主插件失效时不触发准备 |
| 条件动作 | 开发方案第 91 行与手册第 159 行将 N09 和 G01–G06 单列。[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)、[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 负责确认和评分，适用后缺少对应的实现责任 | 早期确认同版本原生范围。组合键与连续按键归 [#224](https://github.com/awangs1986/pi-coffee-server/issues/224)，菜单归 [#225](https://github.com/awangs1986/pi-coffee-server/issues/225)，指针动作归 [#229](https://github.com/awangs1986/pi-coffee-server/issues/229)。仅适用项执行，不能在看到结果后缩小范围 |
| 性能归因 | TR04、TR10 引用 RC50–51。手册第 192 行有两组内部对照，[#230](https://github.com/awangs1986/pi-coffee-server/issues/230) 只覆盖部分往返统计 | 给 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 增加两组隔离对照。固定接口比较新旧执行器，固定执行器比较新旧发现方式。按阶段记录耗时、字节与缓存。合成结果不能代替正式 A/B |
| 原生对比措辞 | [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 的“双方相同的有效桌面路径”容易被理解成共用同一插件。手册要求 A/B 各走自己的实现 | 改为“同模型、同 CLI、同目标、同权限与同题面。A 只走官方原生，B 只走候选产品路径”。A 仅浏览器、换机或路径不可审计仍受阻 |
| 发布与回退 | [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 传递依赖其他 28 张票，唯一不在其前置中的票为 [#237](https://github.com/awangs1986/pi-coffee-server/issues/237)。两者均为依赖图终点 | 正式跑分与回退可并行，发布前同时核对二者以及独立整仓、全新检出、UI/API 证据。避免把 A/B 通过直接视作可上线 |

## 三、已对齐的内容

- **工具箱主体**　[#210](https://github.com/awangs1986/pi-coffee-server/issues/210)、[#211](https://github.com/awangs1986/pi-coffee-server/issues/211)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214)、[#215](https://github.com/awangs1986/pi-coffee-server/issues/215)、[#216](https://github.com/awangs1986/pi-coffee-server/issues/216) 各自覆盖统一入口、注册与版本、中英文按需检索、调用校验、延迟启动、故障恢复和上下文预算。100 个无关工具不应改变首轮 Coffee 声明及说明，真实缓存命中率另测。
- **主备选型**　[#223](https://github.com/awangs1986/pi-coffee-server/issues/223) 负责 Oh My Pi 主执行，[#231](https://github.com/awangs1986/pi-coffee-server/issues/231) 负责微软 HCU 独立备用，[#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 负责主插件整个退出后的接管。切换驱动不能抵扣独立接管，配对冲突与结果不明不允许重发。
- **五个历史未完成项**　N01、N10、N11、N12、N13 分别落在 [#224](https://github.com/awangs1986/pi-coffee-server/issues/224)、[#226](https://github.com/awangs1986/pi-coffee-server/issues/226)、[#225](https://github.com/awangs1986/pi-coffee-server/issues/225)、[#227](https://github.com/awangs1986/pi-coffee-server/issues/227)、[#228](https://github.com/awangs1986/pi-coffee-server/issues/228)。在另存为、剪贴板和保存方面已要求独立证据。
- **胜负算法**　[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 与手册第 6 节的关键数值一致。B 正向 36/36、安全 6/6。多完成至少 3 次且覆盖至少两类题，或共同成功至少 30 对、每题至少两对、配对耗时比中位数不超过 0.80 且至少 9 类题更快。资源和尾部时间限制仍生效。原生不可达、平局或缺证均不能通过。
- **样本表**　已逐对核对 42 对主表的题面和顺序。每对 A/B 题面一致，正向 72 行、安全 12 行。另有最多 42 行条件项。本轮没有执行这些任务。

## 四、逐票追溯

“明确”指该票主要结果与方案相符。“补强”指主要结果有归属，细节仍需补充。“边界”表示真实接入和独立开发的前置需写清。“缺口”指按现有票面交付仍可能漏掉关键行为或收不到有效证据。标记是文档审查意见，不是 GitHub 状态或实际测试成绩。

| GitHub | 工单 | 方案 | SPEC | 主要验收依据 | 标记 |
|---|---|---|---|---|---|
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | 原生 Codex 参赛资格 | TR02 | R01、第7节 | R00、R01 原生 A | 明确 |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 整合目标与配对修复 | TR01 | U03、R09–R10、R16 | W01、W02、W09 | 补强 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | Codex 首次发现和调用 | TR03、TR09 | U01、R01、R06–R07 | D02、查询初态 | 边界 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 注册、停用与版本管理 | TR03 | U04、R02、R06 | D09 | 明确 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | 中英文意图检索 | TR03 | R06 | D02 | 明确 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | 调用校验与撤权 | TR03 | R06–R09 | D03 | 明确 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 延迟启动和故障隔离 | TR03 | U04、R10 | D09 | 补强 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | 多实现选择与故障恢复 | TR03、TR08 | U05–U06、R15 | F04、F07 的通用层 | 明确 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | 首轮上下文预算 | TR03 | U04、R03–R04 | D01 | 明确 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | 独立评分器 | TR02、TR11 | 第7节 | 评分校准、手册 `2、`6 | 补强 |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | 项目测试自动去指定机器 | TR09 | U01、R04–R05、R07 | D04、D08 | 补强 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | 文件往返 | TR09 | R07、R09 | D05 | 补强 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Codex 自主发现桌面 | TR04 | U02、R03、R07、R12 | D06 | 缺口 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | Pi 接入与恢复 | TR04 | U08、R03、R07、R12 | D06、D07 | 缺口 |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 桌面独占与急停 | TR05 | U07、R11 | W06 | 明确 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | Oh My Pi 按需启动 | TR05 | R10、R12–R14 | W03 | 补强 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 指定文档真正保存 | TR06 | R12、R14 | N01、W05、W07 | 明确 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | 原生菜单和另存为 | TR06 | R12、R14 | N11、W04 | 明确 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | 跨应用复制粘贴 | TR07 | R12、R14 | N10 | 明确 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | 冷启动应用 | TR07 | R12 | N12 | 明确 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | 跨应用计算与写回 | TR06 | U02、R12、R14 | N13 | 明确 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | 读图与精确点击 | TR06、TR07 | R07、R12–R13 | N02、N03、W04 | 补强 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | 批量操作与异步提交 | TR07、TR10 | R13–R14 | N04–N08、W07、W08 | 补强 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | 微软 HCU 独立操作 | TR08 | R11、R14–R15 | F08、W07 | 补强 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 丢回执防重复 | TR05、TR08 | U06、R08、R15 | F03、W06 | 明确 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | 主插件整体故障接管 | TR08、TR10 | U05–U07、R11、R15–R16 | F01–F07 | 补强 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 收回旧提示与重复入口 | TR04、TR10 | U01–U04、R03–R05、R09 | D01、D06、D07 | 缺口 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 候选版联合验收 | TR02、TR10 | R03、R16、第7节 | R00、R01 候选 B；D/W/F | 缺口 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | 153 正式 A/B | TR11 | 第7节 | 三轮 42 对、适用严格动作 | 补强 |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | 版本回退演练 | 第5–6节 | R11、R15、第7节 | 启用、停止、回退与发布 | 补强 |

**修订优先顺序**　先在 [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 补无提示目标解析和两端正常写入。再由 [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 统一冻结版本和正式计费时点。原生资格与工具箱核心可继续独立推进。
