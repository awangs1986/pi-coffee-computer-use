# PI Coffee Windows 桌面升级 · 已发布工单

2026-12-18 ｜ [GitHub 工单库](https://github.com/awangs1986/pi-coffee-server/issues) ｜ [执行方案](desktop-session-visual-plan-20261218.md) ｜ 方案 SHA-256 前缀 `781732bb88fc`

8 张新票共 60 个验收项。全部已回读为开放状态并带 `ready-for-agent` 标签。正文、标题与发布稿一致，正文前置和 GitHub 原生阻塞关系一致。以下为发布时快照，不是测试结果。

| 批准编号 | 工单与交付 | 直接前置 | 验收项 |
| --- | --- | --- | --- |
| 01 | [#238](https://github.com/awangs1986/pi-coffee-server/issues/238) 区分助手在线与桌面可用 | 无，可开工 | 8 |
| 02 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) 首次观察复用桌面，缺助手时原机恢复 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#238](https://github.com/awangs1986/pi-coffee-server/issues/238) | 9 |
| 03 | [#240](https://github.com/awangs1986/pi-coffee-server/issues/240) 会话变化撤权，重连后不补发 | [#232](https://github.com/awangs1986/pi-coffee-server/issues/232)、[#238](https://github.com/awangs1986/pi-coffee-server/issues/238) | 8 |
| 04 | [#241](https://github.com/awangs1986/pi-coffee-server/issues/241) 自动连接窗口按需本地识字 | 无，可开工 | 7 |
| 05 | [#242](https://github.com/awangs1986/pi-coffee-server/issues/242) 局部读图和同范围差量 | 无，可开工 | 7 |
| 06 | [#243](https://github.com/awangs1986/pi-coffee-server/issues/243) 局部图准确定位并只点一次 | [#229](https://github.com/awangs1986/pi-coffee-server/issues/229)、[#242](https://github.com/awangs1986/pi-coffee-server/issues/242) | 7 |
| 07 | [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) Codex 与 Pi 在两种显示条件下静默操作 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)、[#224](https://github.com/awangs1986/pi-coffee-server/issues/224)、[#239](https://github.com/awangs1986/pi-coffee-server/issues/239) | 7 |
| 08 | [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) 两客户端核对每张图的用途与去向 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)、[#241](https://github.com/awangs1986/pi-coffee-server/issues/241)、[#242](https://github.com/awangs1986/pi-coffee-server/issues/242) | 7 |
| 增量 | [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 候选版联合验收 | 原有 9 项和新增的 [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)、[#243](https://github.com/awangs1986/pi-coffee-server/issues/243)、[#244](https://github.com/awangs1986/pi-coffee-server/issues/244)、[#245](https://github.com/awangs1986/pi-coffee-server/issues/245) | 原 5 + 新 4 |

## 范围与核对

- 立即可从 [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)、[#241](https://github.com/awangs1986/pi-coffee-server/issues/241)、[#242](https://github.com/awangs1986/pi-coffee-server/issues/242) 开始。新增 12 条新票依赖和 4 条联合验收依赖，原有 53 条保留。#208–245 范围现有 69 条直接依赖。没有修改父单 [#182](https://github.com/awangs1986/pi-coffee-server/issues/182)。
- 只补 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 的同版候选资格。[#208](https://github.com/awangs1986/pi-coffee-server/issues/208) 负责原生对照资格。[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 须有双方资格及严格胜出证据。[#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 可独立于原生资格做隔离回退。已有 0/42 对正式记录，本次没有新测试。
- 已确认三层验收设计。独立接口夹具、真实客户端配模拟提供方、Web 与设备事件互证分别记录。真实 Windows 只用 153，服务器侧 Terra 6.1。不得在生产 Linux Host 执行测试。执行批次仍需独立核定。未改变登录和系统策略。
- O1–O2 未定的无人值守登录、自动重新取权和离页续跑不进入可执行范围。O3 保留显式截图语义。O4 不扩大连续游戏采集。O5 无图率只统计。O6 原生缺桌面不能算败。O7 不擅自换模型。继续排除额外小模型、手柄开发和 MISHU 启用。

## 原有 30 张票的对应验收

表内数据来自发布时的前置关系和原候选档案。历史证据数仅用于识别待补范围。

| GitHub | 工单 | 已核验 | 当前直接前置 | 仍需保留的判断 |
| --- | --- | --- | --- | --- |
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | 原生 Codex 参赛资格 | 1/4 | 无，可开工 | TR02、TR11、R00–01。A 在 153 独立新样本读码与颜色，再点一次并回读。X16 目标机零模型客户端，A 零 Coffee 路径。无原生桌面标 BLOCKED。 |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 整合目标与配对修复 | 1/4 | 无，可开工 | TR01、U03 / R09、R10、R16。W01 十轮继续、压缩重开保留原机，显式切回旧柄失效。W02 身份与配对幂等。W09 各账号对话诊断 ≤512 条、24 小时。X02–03、X15 旁路零读写、零误删坏档和串查。 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | Codex 首次发现和调用 | 4/4 | 无，可开工 | U04 / 规格 R01、TR03。Codex 仅增加 search 与 call，查 runner 状态返回匿名目标。X01 无 SSH、配对、抓帧或控制申请。 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 注册、停用与版本管理 | 4/4 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | R02。用非桌面合规样例演示注册、更新、停用及账号隔离，坏声明不影响健康工具。X13 不将目录塞入正文。 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | 中英文意图检索 | 4/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | R06、D02。中英文查询 1–256 字符，默认 3、最多 5 条和 8 KiB。未命中不猜目标。X01 未调用不启动。 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | 调用校验与撤权 | 3/4 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | R07、D03。同轮可复用，跨轮、身份、目标、版本和伪造参数一律拒绝。X02、X14 越界派发及继承写权为零。 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 延迟启动和故障隔离 | 3/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | R02、R10、D09。首调按需加载一次，异常模块隔离，空闲或取消可回收。X01 查询零加载。X10 不确定不重交。 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | 多实现选择与故障恢复 | 4/4 | [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | R15。独立样例验证明确未发才切换，单请求最多一次。连续三次基础设施失败暂停 60 秒，只做无输入探测。X08–10 零双发、越权或回放。 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | 首轮上下文预算 | 3/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | U04、D01。0、10、100 个工具下固定声明与引导字节及摘要一致。X01、X13 首轮零无关加载，连续、恢复零清单注入。 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | 独立评分器 | 1/4 | 无，可开工 | TR02、V1。独立评分器识别假保存、重复点击和同名误写，缺证不造分。X15 证据隔离，模型看不到答案。 |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | 项目测试自动去指定机器 | 2/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | U01 / R04、R05、TR09。D04 默认测试机专属新回执。D08 隔离环境的 Shell、包装和子进程标记零启动。X01、X12 远程故障无本机回退或桌面申请。 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | 文件往返 | 1/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | TR09、D05。关闭桌面仍可在两种绑定下传回相同摘要。X01、X02、X12 零桌面、错机或本机回退。中断和重名不覆盖。 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Codex 自主发现桌面 | 2/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | R03.1、TR04、U02.2、U08.2、U08.3、D06。真实 Codex 新建、恢复、压缩后重新发现，手动分享仅及选窗。X06、X13–14 无旧写权、重复指引。 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | Pi 接入与恢复 | 2/4 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | R03.2–3、U08.1、U08.4、D06–07。Pi 扩展过滤后读窗、交接可续，普通聊天清空恢复无测试指引，缺 Pi 时 Codex 可用。X13–14 零旧权限或重复工具。 |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 桌面独占与急停 | 0/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | U07 / R11、W06。Web 停止、Ctrl+Alt+F9、降权、切页、断线、挂起均核对实际释放。X08–09 独占无重叠，停后零输入，未确认不报停稳。 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | Oh My Pi 按需启动 | 0/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | R10、TR05、TR06、W03。Oh My Pi 主执行器按需加载，记录实际进程、版本、ABI、许可和制品摘要。X03 坏包不执行、不覆盖。X11 不用 Shell 代操。 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 指定文档真正保存 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P0、P1、P3、R14、N01。东区改字、磁盘重开，西窗与校验行不变。W05、W07 分辨已改、已请求、已保存。X04、X08、X10 后台不抢焦点，用户接管不补发。 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | 原生菜单和另存为 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P1、N11。原生菜单另存，重开唯一副本，源不变。X02、X06、X10 同名或未知属主不写，未决不二次保存。 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | 跨应用复制粘贴 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P3、N10。目标收到一次真实粘贴，源不变。X10–11、X15 无重输代替、无补发和剪贴板正文泄露。 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | 冷启动应用 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | N12。冷启动标准计算器，读回 703、448、588 及输入证据。X08、X10–11 锁屏、启动结果未知时不重启，不以口算或命令替代。 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | 跨应用计算与写回 | 0/4 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | R14、N13。已开计算器按新数量和单价计算，只换原文占位并从磁盘重开。X02、X06、X10 无错窗、旧引用或重复写入。 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | 读图与精确点击 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | TR07、P4、P5、R12.1、R12.2、N02–03、W04。整窗观察读 2×4 盲图零点击。新图分别在前台、未遮挡后台、移动稳定后仅命中一次。X06–07、X18 黑帧、旧帧、只读和遮挡下零误点。 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | 批量操作与异步提交 | 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | R13、W07–08、N04–08。核对混排和备注、画质和帧率、滚动至第 47 行、三档慢提交及首个语言异常。X10 无效整批零写，未决无后续，提交和接收各一次。 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | 微软 HCU 独立操作 | 1/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | TR05、TR06、U05、F08。HCU 独立于主进程，同窗语义单击与结果回读可证。X06–09、X18 只读图不可点击，不跨实现复用或双写。 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 丢回执防重复 | 1/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | U06 / R08。按原设备原编号核对或保留未知。X10、X15 丢响应、改号、重启、过期或清诊断后均零补发，账本零敏感内容。 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | 主插件整体故障接管 | 0/5 | [#215](https://github.com/awangs1986/pi-coffee-server/issues/215)、[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)、[#231](https://github.com/awangs1986/pi-coffee-server/issues/231)、[#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | TR08、U05 / R15。F01–03 真模型冷接管、移动后新位置单击、已提交丢回包只核对。F04–07 覆盖拒绝、内外故障、撤权、冷却。X08–11、X18 拒绝时无接管，未知不重发。 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 收回旧提示与重复入口 | 1/4 | [#216](https://github.com/awangs1986/pi-coffee-server/issues/216)、[#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | U08、R04、D01、D06–07。关闭新入口后普通问答与旧查询仍在。X01、X13–14 零重复入口、零逐轮路径注入、零旧控制权。 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 候选版联合验收 | 旧 1/5，新增 4 项待验 | [#217](https://github.com/awangs1986/pi-coffee-server/issues/217)、[#225](https://github.com/awangs1986/pi-coffee-server/issues/225)、[#226](https://github.com/awangs1986/pi-coffee-server/issues/226)、[#227](https://github.com/awangs1986/pi-coffee-server/issues/227)、[#228](https://github.com/awangs1986/pi-coffee-server/issues/228)、[#229](https://github.com/awangs1986/pi-coffee-server/issues/229)、[#230](https://github.com/awangs1986/pi-coffee-server/issues/230)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234)、[#240](https://github.com/awangs1986/pi-coffee-server/issues/240)、[#243](https://github.com/awangs1986/pi-coffee-server/issues/243)、[#244](https://github.com/awangs1986/pi-coffee-server/issues/244)、[#245](https://github.com/awangs1986/pi-coffee-server/issues/245) | TR10。B 独立 R00、R01 和 D01–09、W01–09、F01–08 同版收证。补本次新增项的可执行部分、原有未决和版本差异。X12、X15、X16、X17.1–X17.3 不用生产 Host、他方代操、私有数据、新模型、手柄或 MISHU。无 A 时仍可验 B。 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | 153 正式 A/B | 0/6 | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | TR11、V2。保留 §6 全部题面和下列胜负条件。X11–12、X16 无代操、混用设备或生产测试。A 缺入口、平局、缺证均不通过。 |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | 版本回退演练 | 1/4 | [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | V1。空闲、待确认、丢回执三态撤回。保留对话、绑定、未决记录和其他任务。X08–10、X17.3、X18 零旧授权恢复、重放、残留写进程或 MISHU 启用。回退不依赖 A。 |

## 发布时回读的工单正文

### [#238](https://github.com/awangs1986/pi-coffee-server/issues/238) [Windows 桌面升级 · 01] 区分助手在线与桌面可用

#### What to build

用户和工具都能看出当前失败发生在 SSH、助手通道、Windows 交互会话、目标窗口还是操作授权。即使 SSH 和助手都在线，也能识别没有可读桌面的情况。

**覆盖**　S4、R12、R16、B2、X01–03、X15。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§1、§2、§3、§4.1、§5.2 的 A/C，W04、W09。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] S4.1 / R12 · 用不依赖 Codex 或 Pi 的隔离调用方观察同一目标，分别制造健康、无人登录、远程断开、锁定、助手退出及窗口缺失。公开结果区分上述五项，未知项保留未知。不能用进程、桌面名、`ready` 或 `control` 代替本轮窗口可读证据。
- [ ] S4.2 / W04 · 在 SSH 文件往返仍成功时断开显示。保留助手在线的样例，工具和 Web 都应指明交互桌面断开，不能只报网络失败、仍可控制或 `window_unavailable`。同名、遮挡与目标不存在分别验证，不能因此重建登录。
- [ ] B2 · 分别核对仅显示器熄灭、系统睡眠恢复和短暂重连再断开。用当前可读性和两端连接事件确认状态，只能证明断线时不猜原因、责任方或休眠状态。
- [ ] R16 / W09 · 对照 Web、工具与隔离设备探针。相同事件的用途、匿名目标、配置代次、阶段、子原因和关联号一致，配对前未解出目标也有明确状态。只在本账号本对话可查、可清，512 条及 24 小时上限保持，清诊断不解除未决操作。
- [ ] X01 · 查询已知状态和工具清单，各自记录新建连接、配对、控制申请、桌面启动、RDP 建连、取图次数，全部为零。显示已知信息的新鲜度，不以查询主动探测设备。
- [ ] X02、X03、X15 · 无法确认目标、身份不符和配对确认丢失时，其他登录实例、设备和窗口零观察零输入，原配对及坏档无删除、覆盖或重复安装。实时流、重载及诊断导出中私有哨兵零命中。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

可复用状态与首次观察接口，分别呈现设备会话信号和实际窗口探针。同一检查应可由独立调用方和 Web 使用。保留 #209 的目标归属规则。本票只报告生命周期状态，不自动重连、登录或开始输入。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- None (can start immediately)

---

### [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) [Windows 桌面升级 · 02] 首次观察复用桌面，缺助手时原机恢复

#### What to build

用户第一次要求操作已确认的 Windows 电脑时即可观察窗口。优先复用健康会话，助手缺失时只恢复该助手。个人协助和默认测试机各自完成同一流程。

**覆盖**　S1、S2、S3 的前置判断、U01、U02.1–2、U03、R09–10、X01–03、X05、X08。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2、§3、§4.1 的 B/C、§5.2 W01–W04、§7 O1/O2。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] U01、U02.1 · 从全新隔离配对样本开始，分别在不用 `/sshme` 的 Work 和已确认个人协助中只给业务要求。第一次需要 GUI 时自动准备唯一目标，再次使用复用有效配对。无 `/desktop`、填码、空设备列表或要求用户手装助手。控制确认仍独立。
- [ ] S1 / X05 · 已授权会话和助手健康时，返回本轮独有的窗口标记。额外 RDP、新的 Windows 登录、安装、人工维持及无关图片块全部为零。记录登录实例及助手启动计数。
- [ ] S2 · 保持桌面健康且无在途动作，令隔离助手意外退出。下一次合法观察在原目标恢复可用助手，验证本机急停可用，不能复用旧控制权。同一作用域的并发首调只准备一次，不盲目重装，不新建 RDP。
- [ ] S3 / X08 · 缺会话时用隔离替身验证第三种判断，标明需要获准的专用环境。没有对应前置授权时，真实登录、切用户、注销和自动解锁次数为零。个人协助不能借用测试机策略。已拒绝、锁屏、明确停止或有人接管时两路均不自动恢复。
- [ ] U02.2、U03 / R09 / X02 · 两个隔离目标各放同名测试窗，返回有限候选，按 ID 唯一定位。十轮继续中包含压缩、重开和原机离线，另一目标零观察零输入。只有显式切回可换机，随后旧引用失效。
- [ ] R10 / W02–03 / X03 · 测两个隔离身份、旧档、并发首次配对、写后丢确认、重启和坏档。保留可核对原件，无重复配对或删档。依次使局域网直传、SCP、SSH 二进制流、PowerShell 分块受阻，核对成功路径和摘要，坏包不执行、不覆盖可用版本。
- [ ] X01 · 普通问答、查目录与纯状态、命令及文件各验证一次，额外桌面启动、配对、申请、远程显示连接和取图均为零。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

复用候选目标快照、原配对与传输入口。O1 的无人值守登录、身份与收尾仍待定，O2 未改变页面失效规则。本票只验可用桌面、恢复助手和第三态的无副作用决策，不部署新的会话提供方。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- #238 · 区分助手在线与桌面可用
- #209 · 整合目标与配对修复

---

### [#240](https://github.com/awangs1986/pi-coffee-server/issues/240) [Windows 桌面升级 · 03] 会话变化撤权，重连后不补发

#### What to build

用户离开、显示连接消失或登录实例发生变化时，旧输入立即失效。连接恢复后保留原操作的核对能力，旧动作不会被补发。

**覆盖**　S4、U05–07、R08、R11、R15、B2、W04、W06、X02、X06、X08–10、X15、X18。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2、§3、§4.1 的 C/F、§5 回退、§7 O1/O2。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] B2 / S4 · 分开注入短断线、锁定与解锁、注销后重新登录、目标窗重建、仅 DPI 改变及睡眠恢复。核实登录或授权变化后撤销旧控制，显示变化至少让旧帧和坐标失效。记录最后有效观察、会话代次及实际停止时刻。不能因显示变化擅自换机或换登录实例。
- [ ] U07 / R11 · 在主备、进程挂起和连接断开时分别验证 Web 停止、设备 Ctrl+Alt+F9、降权、切页、超时、用户接管。释放本次按键及按钮。核对 60 秒申请上限、可见页 5 秒续约、连续 15 秒失约撤权。网页离开保留对话，未确认停止显示正在核对或未知。
- [ ] X02、X06、X18 · 重连换登录、旧授权迟到、换采集器或换窗后，旧 `since`、控件、旧视图、帧和输入凭据不能生效，旁路实例零观察零写入。重连只允许按当前授权复核，不能把旧窗口状态当作现状。
- [ ] X08、X09 / F04–06 · 两个隔离身份、两个进程及迟到的旧提供方同时争用，同桌有效写权重叠为零。仲裁不可达时新写入为零。锁屏、拒绝、撤权、接管和急停后无自动切换、复写或抢回焦点，停止未确认时无自动观察。
- [ ] U06 / R08 / X10 · 部分发送、接收后丢回包、两端重启、旧设备、过期或回退均只按原编号查原设备。未决时显示未知并阻止换号或跨插件重交。独立应用计数最多一次。每端 4096 条、24 小时的账本边界与清诊断不能解除未决保护。
- [ ] B2 / X15 · 正常、取消、崩溃、超时及隔离撤回均核对本任务的临时连接、缓存与按键释放。无残留写进程，不注销借用桌面，不更改其他任务或默认目标。诊断与回执只保留核对所需的脱敏结果。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

把登录实例、目标窗口、观察和输入许可分开标识。O1/O2 仍未确定自建会话收尾、关页续跑或断线后自动重新取权。仅验证本轮失效、合法只读核对与后续全新授权。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- #238 · 区分助手在线与桌面可用
- #232 · 丢回执防重复

---

### [#241](https://github.com/awangs1986/pi-coffee-server/issues/241) [Windows 桌面升级 · 04] 自动连接窗口按需本地识字

#### What to build

自动连接后的助手可以在授权窗口本地识别缺少控件语义的文字。调用方得到文字和完整性说明，不必把图交给视觉模型。

**覆盖**　P2、R12.2、I2、X05–07、X15、X17.1。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2 P2、§3、§4.2 的 D/E、§5.2 W04、§7 O7。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] P2 · 在真实自动入口用独立客户端观察无文字控件的测试区域，核对设备端新随机短码、返回内容、范围及完整性。旧手动分享保持可用。只有手动路径支持 OCR 或只暴露参数未返回文字，不算通过。
- [ ] R12.2 · 完整控件足够时先走控件路径，部分页先补页。分别构造文字为空、截断、识别失败及设备未提供 OCR，调用方能区分。失败仍保留可用的控件读取，不能把未知伪造为空白或成功。
- [ ] X05 / I2 · 分开核对设备本地处理和回传。在具备权限的显示条件下，OCR 输出只含文字和必要元数据，图片上传、工具图片块和模型输入中的图片数为零。无所需显示环境时标记该环境缺证。
- [ ] X06、X07 · 邻窗放不同短码，目标窗放模拟指令。结果中邻窗内容零命中，额外整屏观察为零。OCR 不能签发鼠标帧或写权限，文字诱发的动作和只读写入均为零。
- [ ] X15、X17.1 · 对照隔离事件和包清单，诊断、历史投影、回执不含样本文字或图像。没有额外小模型、远端识别服务或擅自切换模型。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

可复用设备观察适配器已有的可选文字接口。自动入口必须单独验，不从手动分享成功推断。先以独立公开调用方证明，双客户端模型消息另由联测核对。O7 的无视觉提示细节仍待定。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- None (can start immediately)

---

### [#242](https://github.com/awangs1986/pi-coffee-server/issues/242) [Windows 桌面升级 · 05] 局部读图和同范围差量

#### What to build

只读调用方在授权窗口里看清一个局部提示框，无需默认上传整个窗口。连续观察时能辨别细微变化，保留旧的控件页和显式截图语义。

**覆盖**　P4、R12.2、TR05–06、I1、X06–07、X15、X18。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§1、§2、§3、§4.2 的 E、§5.2 W04、§7 O3/O4。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] P4 · 在合成窗口中放一个靠边小字提示框及邻窗干扰项。控件及已有文字证据不足而局部可判断时，仅返回覆盖必要上下文的目标区域。核实正确文字、实际图像范围、原窗口与输出尺寸、位置及缩放关系。需要整体布局才扩大观察，不自动传整屏。
- [ ] I1 / R12.2 · 同一范围分别改一个数字、只变颜色、让无关区域动画以及完全不变。有效 `since` 下相同字节不重复传图、不签发旧帧。真实文字或颜色改变不能仅凭亮度提示丢弃。新视图和图片来源可核对。
- [ ] R12.2 · 用公开观察验证分页、无图增量重建与同范围全量相同。首次、基线过期、分页错位、查询或来源变化退回安全的新观察，截断不算删除。取图失败仍可读控件。旧参数和明确要求的整窗截图、结果取证仍可用，局部图必须说明范围。
- [ ] X06、X07 · 主、备用及兼容只读样例皆无写入、无可点击证据。邻窗文字和图像零泄露。黑帧、遮挡、裁剪越界或映射不明时不发可用于输入的凭据。单图沿用 JPEG/PNG、256 KiB 上限。
- [ ] X18 / TR05–06 · 控件基线每授权最多 4 份、4 MiB、60 秒。换授权、换窗口、换采集器、撤权或停止后旧缓存零命中。替换前后客户端公开调用不变，记录缓存回收和传输量，缓存不能延长点击时限。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

可利用已有变化区域提示，再核对真实内容。独立调用方即可验证。旧 #185、#196–198 的范围和授权条件保留。O3 不改变显式截图语义，O4 不增加游戏连续采集。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- None (can start immediately)

---

### [#243](https://github.com/awangs1986/pi-coffee-server/issues/243) [Windows 桌面升级 · 06] 局部图准确定位并只点一次

#### What to build

已获准操作的模型可用局部图定位目标，并在正确的窗口位置只点一次。沿用 #229 的整窗证据，独立验证裁剪偏移和权限升级。

**覆盖**　P4–P5、R12.1、I1、N02–03、X02、X06–07、X10–11、X17.2、X18。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2、§3、§4.2 的 E/F、§5.2 W04、§6 N02/N03。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] P5 / N02 · 在带干扰项的 2×4 盲画布中，读出新批号和绿色三角形的行列。确需视觉时可直接观察。应用点击和用于试探的控件写入均为零。
- [ ] P4 / N03 · 另换新盲图。覆盖前台、未遮挡后台、移动后稳定三种初态，增加裁剪靠边、非零原点和缩放场景。对照屏幕位置、局部坐标与独立应用事件。中心 18 个画布像素内恰好一次命中，误点零，不能用整窗成功抵扣局部结果。
- [ ] R12.1 / X06 · 只读、OCR 或只读备用图均不能直接点击。查看升级控制必须先申请且取得当前窗口的新观察。旧查看视图和省略重复图的旧帧产生零输入。有效新帧只允许批次首步单击一次，超过 15 秒或再次使用拒绝。
- [ ] X02、X07、X18 · 分别测试黑帧、遮挡、移窗、缩放改变、父窗重建、换采集来源、换授权、重连及缓存过期。旧坐标与邻窗输入为零。映射不确定则保持只读，禁止整屏补图。核对无关动画不会被当作新的输入许可。
- [ ] X10、X11、X17.2 · 允许命中后模拟回执丢失，重复提交和替代路径写入为零。仅受控 GUI 计分，核对没有 Shell 代操、手柄驱动变更或新增手柄作业。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

可按输出与裁剪矩形的比例还原位置，加裁剪原点后由设备映射到物理客户区，避免重复换算 DPI。派发前仍需核对窗口、来源、时效和目标邻域。保留真实应用事件作独立判据。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- #242 · 局部读图和同范围差量
- #229 · 读图与精确点击

---

### [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) [Windows 桌面升级 · 07] Codex 与 Pi 在两种显示条件下静默操作

#### What to build

在同一 Windows 显示条件下，Codex 和 Pi 都能在后台完成可验证的设置修改。连接方式不会把模型默认引向传图和操纵鼠标。

**覆盖**　P0、P1、P3、R03.1–R03.3、R12.1、R14、W05、W07、X04–06、X08、X10–11、X13–14。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2、§3、§4 的 B/D、§5.2 D06/W05/W07、§6 N01、§7 O1/O2。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] R03.1、R03.2 · 实际 Codex MCP 与 Pi 公开扩展各自用模拟提供方，分别验证新建、重开、压缩后能查找、观察、申请控制、操作并读回。记录过滤后的工具表和真实结果。Pi 交接、Codex 恢复后不得沿用旧写权。
- [ ] P0 / X04、X05 · 在可用控制台与已有授权的受管显示条件分别执行同一后台开关题。前台窗 A 保持编辑焦点，目标 B 通过语义控件修改一次并回读新状态。用独立事件核验无短暂抢焦点、指针移动、选区或 A 文本改动，静默题抓图、上传和模型图片均为零。显示连接流量另记。
- [ ] P1 · 让标准控件不提供目标动作，另提供明确可在后台完成的窗口或原生菜单入口。两客户端各核对一次应用效果，指针模拟、补点、截图操控和前台干扰均为零。确认已发送或结果不明就停止，不能切换路径重做。
- [ ] P3 / R14 / W05、W07 · 同一保存题分别允许和拒绝前台。仅有未发证据、适当授权、目标未变和用户空闲时才可按受控路径切换。覆盖现有 1.5 秒空闲边界、切换一次后重新观察、接收确认丢失和用户切第三窗。拒绝时零激活，第三窗零抢回。保存分开验证控件、发出请求和磁盘重开，干扰文档不变。
- [ ] R03.3 / X06、X08、X10–11、X13–14 · Pi 工具结束解除 Handoff 等待，不把结束当业务成功。旧观察、摘要及准备进程不能写。拒绝或用户接管后两路无补发、无自动接管。核对命令和交互审计，零代操、零逐轮目录和路径注入。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

复用 #188、#224 的控件与保存样例，增量是跨两客户端与两类显示条件的无图证明。仅使用已经获准的可用显示环境。缺条件时单列缺证，先验其他路径，不能据此安装登录服务、建新登录或更改 O1/O2。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- #239 · 首次观察复用桌面，缺助手时原机恢复
- #221 · Pi 接入与恢复
- #224 · 指定文档真正保存

---

### [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) [Windows 桌面升级 · 08] 两客户端核对每张图的用途与去向

#### What to build

维护者能对照设备实际采集、Host 实际收到和模型最终收到的内容，解释一张图为何产生。Codex 和 Pi 各走一遍观察及操作取证两条出口。

**覆盖**　P0–P5、R03.1–2、R12.2、R16、I2、X04–07、X13–15、X17.1、X18。共同边界 B1、X11–X12、X15–X17.3。

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§1、§2、§3、§4.2 的 D/E、§5.2 D06–07/W04、§7 O3–O5/O7。沿用 #182 的内置 Computer Use 范围。

#### Acceptance criteria

- [ ] P0–P3 / X04、X05 · 控件足够时默认走无图读取和后台操作。控件页不全先补页，需要文字时先用已具备的本地识别能力。合成样本可无图解决时核对前台未受干扰、工具和最终模型请求均零图，不因连接类型改变。RDP 流量独立统计。
- [ ] P4、P5 / R12.2 · 对局部足够、确需整体布局、纯图形和用户显式截图分别查 `inspect.image` 及批次 `run.evidence`。可局部判断的默认路径不传整窗，局部结果注明范围。旧调用方明确要求截图时保留原语义。测试取图失败、重复图省略、无基线和文字回退，不把部分结果当完整结果。
- [ ] R03.1、R03.2 / I2 · 分别在真实 Codex MCP 和 Pi 扩展配模拟提供方，核对设备采集数、上传字节、实际返回的标准图片块及模型输入图片数。构造小字与单色变化，模型收到可判断范围。Pi 无视觉能力时区分文字可用与视觉缺口，不能谎称已看图或擅自切模型。
- [ ] R16 / I2 · 分开报告无图完成、后台完成、可用控件却取图、模型往返、设备动作、像素、字节、真实用量与同端耗时。不可得为未知，不能用图片字节、RDP 带宽或压缩比例推算 Token。95% 不作通过门槛。
- [ ] X06–07、X13–15、X17.1、X18 · 查看、OCR 和只读图无点击授权。加入邻窗哨兵，换窗、重开、压缩与授权终止后旧基线和旧控制权零命中。模型结果不混邻窗，Coffee 实时显示、历史、诊断及回执不含图片原文、Base64 或凭据。未新增小模型、逐轮目录或后台连续采集。
- [ ] X11、X12、X16 · 交叉核对设备进程、命令/文件审计和应用事件。Shell、脚本或改文件代操 GUI 为零。生产 Linux Host 测试与回退执行为零。153 无模型客户端，不借原生 A 组代做或向 A 混入 Coffee。
- [ ] X15、X17.1–X17.3 · 核对脱敏输出、构建与激活差异。Coffee 展示、持久日志、回执和工单无截图、窗口标题、用户正文及凭据。新增小模型、手柄作业、MISHU 启用及调度均为零。

#### 实施说明

保留 Codex MCP 与 Pi 标准图片块接口。可对照隔离接收端的图片数与设备计数，不对原生历史作零留存承诺。O3 保留既有显式行为。O4 连续游戏采集、O5 新目标值、O7 非视觉模型的提示及自动切换策略均不在本票决定。

Server 候选 `d6f40b0`，Windows 设备仓 `awangs1986/pi-coffee` 候选 `0f4c86d`。保留现有工具接口和旧版调用能力。

已确认的公开验收边界为独立调用样例、实际 Codex MCP 与 Pi 扩展配模拟提供方、Web 与 Host 的 HTTP/WS 及设备独立事件。先复现失败，再以相关入口回查。合成证据不代替真机。

仅在获准隔离环境构建、测试和采证。Windows 真机限 153，使用 PowerShell。受管 GUI 从 `coffee_desktop.inspect` 或工具箱等价观察开始，按 `window` 选择，歧义用返回的 ID。编辑前设 `requestControl=true`，核对授权和新观察。SSH 只做命令、文件及已授权准备。

按适用的主、备用和兼容路径分别检查成功、失败、取消、恢复。用独立事件或前后快照证明零发生，缺证标未核验。此票不授权新付费批次、设备配置或系统设置变更、部署和重启。

#### Blocked by

- #241 · 自动连接窗口按需本地识字
- #242 · 局部读图和同范围差量
- #221 · Pi 接入与恢复

---

### [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) [Tool Registry v1 · 22] 候选版联合验收

#### Parent

#182 · PI Coffee 内置 Computer Use 与 Host 工具发现

#### What to build

对冻结的 153 候选版本汇总工具箱、远程环境、桌面主备、独立评分和安全回归。单独判断 B 组是否有资格参赛，不依赖原生 A 是否到达目标。

#### Acceptance criteria

- [ ] R00、R01 候选用两次独立服务器端 Codex 真实会话读取新盲码并单击一次，核实 gpt-6.1-terra、medium、standard。目标 153 不安装 Agent，用户要求不含工具名，证据来自真实桌面。
- [ ] D01–D09、W01–W09、F01–F08 的记录按同一候选版本核对。D04、D05、F01–F03 已有的同版本真模型记录复用，不重复计费。缺证和版本变更要标明复核范围。
- [ ] 检查真实 Host/Web 与 CLI 工具表、独立 Windows 证据、窗口与输入次数、匿名日志及停止链路。准备、摘要和重开不会带回旧输入权。
- [ ] 将旧缺口 N01、N10、N11、N12、N13 及 N03、N05 的困难初态写入冻结题本。列出 N09 和 G01–G06 的适用性、手势证据与必要预算，不在此处重复跑正式主榜。
- [ ] 保留缺口及受阻原因，不把合成提供方、单边完成、驱动替换或文档基准当作正式胜出。

在获准的隔离测试环境执行，生产 Linux Host 不跑测试。真模型任务按项目的批量执行约定单独核定，串行上限为 1。仅记录脱敏版本、结果和缺口。

##### Windows 桌面升级的增量验收

**依据**　《PI Coffee Windows 桌面升级执行方案》2026-12-18，`docs/development/desktop-session-visual-plan-20261218.md`，SHA-256 前缀 `781732bb88fc`。§2–6，TR10、U05–07、R12、R16，B1/B2、I1/I2、F9、V1。复用同版已有证据，不为本次补项重复启动付费样本。

- [ ] #240 · 关联会话变化、终止、匿名设备和应用事件，验证失效与查账。换登录、撤权、停止和丢回执后旧权输入、双写、重放、未经确认的自动接管均为零。借用桌面不被注销。
- [ ] #243 · 局部画面读取和单次命中分别有独立证据。只读、失效、遮挡、错窗和旧来源下邻窗泄露、旧坐标输入均为零。保留整窗基准。
- [ ] #244 · 对照实际 Codex 与 Pi 的工具回执、显示状态及独立事件。静默题抢焦点、指针干扰和模型收图为零。缺显示条件如实标明，不能用手动接管补分。
- [ ] #245 · 对照两客户端观察和批次取证的采集、上传与实际图片块。明确文字、局部、显式截图及未知用量，不能把字节推算成 Token 或将 95% 设成门槛。

对主、受支持的备用及旧兼容路径分别保留成功、失败、取消和恢复的观察。独立调用样例、真实 CLI 配模拟提供方、Web 与设备事件三层分别标记，替身不计入 153 真机。保持 SSH 仅命令、文件和授权准备，GUI 不以脚本代做。X12、X15、X16、X17.1–X17.3 核查生产 Host 测试、敏感材料进入 Coffee 历史或工单、目标侧模型客户端、额外小模型、手柄作业及 MISHU 启用均为零。原生 A 受阻不妨碍 B 单独验收。O1–O7 未定扩展不视为已批准。

#### Blocked by

- #217 · 04 独立评分器
- #225 · 12 原生菜单和另存为
- #226 · 13 跨应用复制粘贴
- #227 · 14 冷启动应用
- #228 · 15 跨应用计算与写回
- #229 · 16 读图与精确点击
- #230 · 17 批量操作与异步提交
- #233 · 20 主插件整体故障接管
- #234 · 21 收回旧提示与重复入口
- #240 · 会话变化撤权，重连后不补发
- #243 · 局部图准确定位并只点一次
- #244 · Codex 与 Pi 在两种显示条件下静默操作
- #245 · 两客户端核对每张图的用途与去向
