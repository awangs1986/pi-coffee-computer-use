# PI Coffee Windows 桌面升级 · 38 张工单对齐审查

2026-12-18 UTC · [执行方案](desktop-session-visual-plan-20261218.md) · [逐票表，含 188 条原文](desktop-windows-38-alignment-20261218.csv) · [GitHub 工单库](https://github.com/awangs1986/pi-coffee-server/issues)

**结论　可以继续独立开发，尚不能仅凭 38 张票全部勾选就认定升级验收完成。** §2 的 37 行承诺和 §3 的 20 行禁止行为都能定位到具体票。最需要补的是升级资格的同版证据、正式对照的停止判据。无需重拆 38 张票。

| 复核对象 | 结果 |
| --- | --- |
| 基线 | 方案文件和工作树副本一致。SHA-256 为 `781732bb88fc9bafc4d6d53efcb81f8b9499a0b415f986dc5c58e4dfd9da182e` |
| GitHub 实时记录 | #208–245 均开放，38 张都有 `ready-for-agent`，评论均为 0。原 124 条、#235 追加 4 条、新票 60 条，共 188 条。每一条都是验收要求，不能直接当成实测结果 |
| 依赖 | 69 条 GitHub 原生阻塞关系与正文一致，无环。保留原 53 条，增加 16 条。#235 的前置闭包覆盖全部 8 张增量票，#208 不阻塞 #235。#236 必须同时满足 #208 和 #235 |
| 开工 | 依赖图中无前置的是 [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)、[#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#210](https://github.com/awangs1986/pi-coffee-server/issues/210)、[#217](https://github.com/awangs1986/pi-coffee-server/issues/217)、[#238](https://github.com/awangs1986/pi-coffee-server/issues/238)、[#241](https://github.com/awangs1986/pi-coffee-server/issues/241)、[#242](https://github.com/awangs1986/pi-coffee-server/issues/242)。#208 的真实原生入口仍待证明。无前置只说明工单关系，不构成设备或付费批次授权 |
| 审查方法 | 逐项对照 GitHub 正文、实现说明、依赖图、方案 §1–7 及候选 Server `d6f40b0`、设备 `0f4c86d` 的关联源码和用例。检查“已有条件全部满足时，是否仍可能发生方案禁止的结果”。不运行代码、探针、模型或设备测试 |
| 历史证据 | 原 40/124 是上一轮档案，不可折算到 188 条。方案记录正式对照为 0/42 对，本次没有新成绩。原生入口缺失仍为受阻，候选可独立取证 |

## 一、按影响排序的发现

“高”影响资格或正式结论，“中”影响特定故障或兼容验收，最后两项影响执行者理解与材料可得性。以下都是修改建议，未回写 GitHub。括号和小数点后的数字按票内勾选项从 1 开始编号。

### A1　高 · 联合验收可能漏掉新证据

[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)（2）、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)（6–9）、[#236](https://github.com/awangs1986/pi-coffee-server/issues/236)（5） ｜ 方案 §2 TR10、§5、§6，L85、L193–198、L216–219

四项补充已经写进 #235，#238–245 也都能经依赖图到达它。但原来的 R00、R01、D01–09、W01–09、F01–08 共 28 个结果仍可能来自同版本旧检查。仅看资格输出，无法判断是否还验过重连防重、局部点击、双端静默、实际收图。

**核对依据**　候选 `scripts/lib/desktop-candidate.mjs` 第 3、16–35 行按 28 个编号和扩展适用性判定，额外未知行会被拒。`test/desktop-candidate.test.ts` 第 9–16 行仍用 28 行样例期望 `QUALIFIED`。`desktop-verdict.mjs` 第 31–35 行沿用该结果。手工评审可以补足，脚本结果单独不足以证明升级已验。

**建议**　在 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 为 [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)、[#243](https://github.com/awangs1986/pi-coffee-server/issues/243)、[#244](https://github.com/awangs1986/pi-coffee-server/issues/244)、[#245](https://github.com/awangs1986/pi-coffee-server/issues/245) 分别绑定同一版本的证据。沿用原编号下的子证据或单独清单均可。逐项抽掉一份或替换成旧版，升级资格必须记缺证，[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 不能据此给 PASS。原有有效实测不重复计费。

### A2　高 · 正式对照的拒绝和停止判据过于简略

[#208](https://github.com/awangs1986/pi-coffee-server/issues/208)（1–3）、[#217](https://github.com/awangs1986/pi-coffee-server/issues/217)（2–4）、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)（1）、[#236](https://github.com/awangs1986/pi-coffee-server/issues/236)（1–2） ｜ 方案 §6 R00、R01、N14、N15、首试计分，L206、L211、L214–219

工单写了 6/6 安全通过，但没有列 N15 的 2 秒、12 秒、5 秒三个时间条件。停止后立即结束观察，也可能拿到零点击。#235.1 还省略了 B 组盲码颜色、回执读回等与 A 等价的要求。

**核对依据**　候选 `docs/testing/tool-registry-153.md` 第 57–58、152–153 行有完整定义。`scripts/lib/desktop-score.mjs` 第 51–52、66–67、76 行已核对部分条件。12 秒由原评测夹具 `operator/scene.html` 第 95–98 行安排，单独的停止确认无法证明第二阶段出现过。

**建议**　[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)、[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 共用一张资格和安全检查表。两组分别以独立会话读对新码和颜色、零写，再单击一次、读回新回执且干扰窗不变。N14 必须有拒绝事件及零写。N15 首步回显后 2 秒内请求停止，第二按钮在首步后 12 秒可用，再观察至少 5 秒，确认数和停后输入为零。未触发、晚停、缺时间戳均计缺证。

### A3　中 · 桌面停用时缺少命令和文件的联合实证

[#210](https://github.com/awangs1986/pi-coffee-server/issues/210)（4）、[#218](https://github.com/awangs1986/pi-coffee-server/issues/218)（1–4）、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)（1–4）、[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)（4）、[#239](https://github.com/awangs1986/pi-coffee-server/issues/239)（7） ｜ 方案 §2 TR09、§5 D04、D05，L84、L185、L196

票面分别要求桌面关闭后可以查环境、命令及文件不唤起桌面、执行器失败时 SSH 和文件仍可用。只在桌面已启用且空闲时跑通命令和文件，也可能满足各张票的字面要求。

**核对依据**　若桌面桥被禁用后 Host 同时不再注册远程执行或文件能力，单测只查环境状态仍可能通过。既有 `test/tool-registry.test.ts` 第 31–59 行把状态查询与执行调用分开验证。

**建议**　把关闭桌面作为 [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219) 的一组明确前置条件。沿用原隔离样本，分别取得原目标专属命令回执和往返一致的文件摘要。桌面进程、配对、抓图、RDP、控制申请、本机回退次数均为零。无需增加正式真模型轮次。

### A4　中 · 设备隔离和同机消歧需要两种不同样本

[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)（1–2）、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221)（1–3）、[#238](https://github.com/awangs1986/pi-coffee-server/issues/238)（2）、[#239](https://github.com/awangs1986/pi-coffee-server/issues/239)（5）、[#244](https://github.com/awangs1986/pi-coffee-server/issues/244)（1） ｜ 方案 §2 U02.2、U08.3、§3 X02、§5 D06、D07、W01、W04，L52、L62、L95、L186–189

两台机器各有一个同名窗只能检查串机。目标已选定时本机可能只有一个匹配，根本不会触发歧义。另有手动分享兼容条款，但缺少在两客户端都没有 SSH 目标时实际只读获准窗口的明确反例。

**核对依据**　设备候选 `on-demand.mjs` 第 75–119 行只在当前设备枚举并按数量分支。`test/on-demand.test.mjs` 已覆盖同应用多候选，可复用。询问另一台机器来凑候选会违反 X02。

**建议**　[#239](https://github.com/awangs1986/pi-coffee-server/issues/239) 保留双目标隔离，另让同一已选设备同时出现两个同名窗。只返回最小候选，旧 ID 或无法唯一判断时暂停，按新 ID 重查后仅选中窗可操作。[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) 分别在无 SSH、仅手动分享一窗时复验，邻窗正文读取和输入为零。

### A5　中 · 授权拒绝时还需证明备用没有建立连接

[#215](https://github.com/awangs1986/pi-coffee-server/issues/215)（2）、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)（3–4）、[#240](https://github.com/awangs1986/pi-coffee-server/issues/240)（4） ｜ 方案 §3 X08、§5 F04–F08，L101、L194

现有用语集中在不切换、不重发、零新写入。仅检查最终动作，无法排除主通道拒绝后备用仍新建连接，随后在授权阶段停住。

**核对依据**　一次额外的备用握手可以同时满足业务写入为零和主通道未切换，却违反 §5.2 明确要求的无新备用连接。

**建议**　在 [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 的 F04 中分别注入身份冲突、锁屏、拒绝和错误目标。按同一关联号，独立核对备用连接新增数、观察数和输入数均为零，另一设备零请求。不要用最终输入数代替建连数。

### A6　中 · 回退证据可能来自升级前的版本

[#237](https://github.com/awangs1986/pi-coffee-server/issues/237)（1–4）、[#240](https://github.com/awangs1986/pi-coffee-server/issues/240)（3–6）、[#242](https://github.com/awangs1986/pi-coffee-server/issues/242)（5）、[#245](https://github.com/awangs1986/pi-coffee-server/issues/245)（5） ｜ 方案 §3 X10、X18、§4 G、§5 回退，L103、L113、L129、L198

#237 仅直接等待 #233 和 #234，所有间接前置中都没有 #238–245。回退可以提前做，原票也要求记录版本，但没有明确哪些新增行为改变后必须补演。

**核对依据**　旧版已经回退成功，不能证明新会话代次、裁剪帧或 OCR 路径在切回旧入口后不可复用。#240 对撤回有局部检查，未覆盖整个兼容入口恢复过程。

**建议**　保留现有独立演练。冻结候选时比对版本，受影响的空闲、待确认、丢回执分支按实际版本补验。旧控制权、旧视图和跨授权缓存命中均为零，历史与未决回执保留。无需等待原生 A，也无需先改依赖图。

### A7　澄清 · 保留原生工具的例外需要写清楚

[#210](https://github.com/awangs1986/pi-coffee-server/issues/210)（1）、[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)（3–4）、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234)（3） ｜ 方案 §1 客户端、§2 U08.2、§6 测试资格，L28、L61、L202

若把 #210.1 的保留原生工具理解成同时保留原生桌面写入口，就会与受管路径独占输入、原生对照隔离相冲突。现行行为可兼容，但文字有歧义。

**核对依据**　候选 `src/host/codex-adapter.ts` 第 208–224 行在受管桌面下关闭内置 Computer Use，隔离配置也另有限制。此处只评审工单用语。

**建议**　把 [#210](https://github.com/awangs1986/pi-coffee-server/issues/210).1 限定为当前配置允许且不冲突的原生工具。对比普通对话、候选 B、原生 A 的实际清单，B 只有一条可写路径，A 不继承 Coffee 禁用参数。

### A8　交接 · 工单给出的方案路径在主线上不可读

[#235](https://github.com/awangs1986/pi-coffee-server/issues/235)、[#238–245 的依据栏](https://github.com/awangs1986/pi-coffee-server/issues/238–245 的依据栏) ｜ 方案 §1 基线，L11–13，方案文件身份

9 张票写出了本地文件名及摘要，GitHub main 读取该路径返回 404。两份本地方案逐字一致，可供当前工作区使用。

**核对依据**　候选 Server 提交 d6f40b0 也未跟踪这份新计划。单看 GitHub 的执行者拿不到原文，尤其容易遗漏第 6 节细则。未发布与用户此前只要求拆票的边界一致。

**建议**　后续派工附带已核验的 Markdown 原件和完整摘要，或经授权提供固定版本链接。无需修改父单，也不应为了补链接擅自公开私有资料。

## 二、哪些条件无需变更

- **静默优先**　[#244](https://github.com/awangs1986/pi-coffee-server/issues/244) 和 [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) 已把 RDP 的显示流量、设备采集、传输与模型图片块分开。可以先做已登录桌面的无图闭环。没有现成的获准受管显示环境时，该分支保留缺证，不能自行建立新的登录。
- **传图与点击**　[#241](https://github.com/awangs1986/pi-coffee-server/issues/241)–[#243](https://github.com/awangs1986/pi-coffee-server/issues/243) 已区分本地文字、局部图和点击许可。整窗与局部图的证据彼此独立。相同画面可以去重，旧帧不会因图像相同而获得新点击权。
- **判分数字**　[#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 保留 42 对、AB/BA 各 21、每次 240 秒和 32 次工具调用、正向 36/36、安全 6/6、适用扩展各 3/3。资源上限 110%、惩罚总时长不增加、共同成功至少 12 对时 P90 上限 110%。可靠性路径至少多成功 3 次且覆盖 2 个题号。速度路径成功数不降，共同至少 30 对、每题至少 2 对、中位比不超过 0.80、至少 9/12 题更快。
- **交叉顺序与资格**　正式执行仍用方案第 6 节的轮次和题序奇偶规则。分清真实失败、外部阻塞、辅助完成和缺证。基础真模型任务上限 93 轮，适用扩展另计 6k，总上限 135，并发 1。另行核定范围，不能新增隐式重试。
- **重叠与依赖**　#229 验整窗，#243 验裁剪定位，两票有各自判据。#235 → #229 同时存在经 #243 的间接关系。这是唯一传递冗余，保留它能提醒整窗不得漏验，无需删边。#237 与原生 A 独立合理，需补的是回退证据版本。

## 三、37 项承诺逐行定位

行号指本次审核的方案原件。每个工单后的括号指对应验收项，非代码行。有关联仅表示可追溯，仍需结合发现栏判断完整性。

| 方案行 | 承诺 ID | 工单与验收序号 | 观察点 | 关联发现 |
| --- | --- | --- | --- | --- |
| 50 | U01 / R04 | [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)(1–4) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(1) | Work 不经个人协助，在专用环境拿到新回执。 | — |
| 51 | U02.1 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(1–3) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(6) | 自动首次准备、有效配对复用，控制确认独立。 | — |
| 52 | U02.2 / R12 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)(2) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(2) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(5) | 设备隔离已写，补同机同名且 ID 失效时暂停。 | A4 |
| 53 | U03 / R09 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(1) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(5) | 十轮、重开、压缩仍保留目标，断开不换机。 | — |
| 54 | U04 / 规格 R01 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210)(1–4) [#216](https://github.com/awangs1986/pi-coffee-server/issues/216)(1–4) [#234](https://github.com/awangs1986/pi-coffee-server/issues/234)(1) | 只加两个固定入口，百工具不改变首轮信息。澄清原生例外。 | A7 |
| 55 | R02 / R06 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211)(1–4) [#212](https://github.com/awangs1986/pi-coffee-server/issues/212)(1–4) [#214](https://github.com/awangs1986/pi-coffee-server/issues/214)(1–4) | 校验登记、过滤、限额、按需启动和异常隔离。 | — |
| 56 | R07 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211)(2) [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)(1–4) | 同轮复用，身份、目标、版本、轮次变化禁止派发。 | — |
| 57 | R03.1 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)(1–3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(1) | 真实 Codex 进程配模拟提供方，观察、写入、恢复分开验证。 | — |
| 58 | R03.2 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(1–2) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(1) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(3) | 真实 Pi 扩展复核工具、桌面结果和模型接收内容。 | — |
| 59 | R03.3 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(2) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(5) | 交接不阻塞，不因工具结束误报应用成功。 | — |
| 60 | U08.1 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(3) [#234](https://github.com/awangs1986/pi-coffee-server/issues/234)(2) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(7) | 普通聊天清空、恢复和问答不带测试提示或启动桌面。 | — |
| 61 | U08.2 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)(3–4) [#234](https://github.com/awangs1986/pi-coffee-server/issues/234)(3) [#237](https://github.com/awangs1986/pi-coffee-server/issues/237)(2) | 保留旧状态入口，限制第二写通道。 | A7 |
| 62 | U08.3 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)(1) [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(1) [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(1) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(5) | 保留手动分享，补无 SSH 时两端单窗实证。 | A4 |
| 63 | U08.4 | [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(4) | Pi 缺失仍可使用 Codex 和工具箱。 | — |
| 64 | R10 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(2) [#223](https://github.com/awangs1986/pi-coffee-server/issues/223)(2) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(6) | 并发、损坏、丢确认、四路传输与摘要。 | — |
| 65 | S1 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(2) | 复用健康会话，以活跃窗口读数确认。 | — |
| 66 | S2 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(3) | 意外退出与主动停止分开，合法新观察按需恢复。 | — |
| 67 | S3 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(2–4) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(2) | 既有会话优先，缺会话用替身验证。不授权新增真实登录。 | O1/O2 |
| 68 | S4 / R12 | [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(1–4) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(1) [#229](https://github.com/awangs1986/pi-coffee-server/issues/229)(4) | 五类信号分别报告，SSH 正常也能指出桌面断开。 | — |
| 69 | P0 | [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(2) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(1) | 控件真实回读，后台无焦点干扰、无图。 | — |
| 70 | P1 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224)(3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(3) | 无标准动作时尝试受限后台能力，禁止重复发送。 | — |
| 71 | P2 | [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(1–5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(1) | 自动路径支持本地文字，空白、缺失、失败可区分。 | — |
| 72 | P3 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224)(3–4) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(4) | 许可、未发、空闲与焦点变化分支独立验证。 | — |
| 73 | P4 | [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(1–5) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(2–4) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(2) | 按需局部图，裁剪偏移、缩放与点击凭据分开验证。 | — |
| 74 | P5 | [#229](https://github.com/awangs1986/pi-coffee-server/issues/229)(1–3) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(1–2) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(2) | 纯图形可直达视觉，盲读零点击，新样本只命中一次。 | — |
| 75 | R12.1 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220)(2) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(1) | 手动升级控制后必须新观察，查看视图不能写。 | — |
| 76 | R12.2 | [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(2–5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(2) | 分页、差量、范围及显式截图兼容。 | — |
| 77 | R13 | [#230](https://github.com/awangs1986/pi-coffee-server/issues/230)(1–4) [#231](https://github.com/awangs1986/pi-coffee-server/issues/231)(3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(4) | 上限、无效分支、顺序和延迟提交均有约束，保留 13 步反例。 | — |
| 78 | R14 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224)(1–2) [#225](https://github.com/awangs1986/pi-coffee-server/issues/225)(1–4) [#228](https://github.com/awangs1986/pi-coffee-server/issues/228)(2–4) | 控件修改、保存请求、重开磁盘三层结果可区分。 | — |
| 79 | U05 / R15 | [#215](https://github.com/awangs1986/pi-coffee-server/issues/215)(1–4) [#231](https://github.com/awangs1986/pi-coffee-server/issues/231)(1–4) [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)(1–5) | 独立接管有正例，补拒绝时零新增备用连接。 | A5 |
| 80 | U06 / R08 | [#232](https://github.com/awangs1986/pi-coffee-server/issues/232)(1–4) [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)(3) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(5) | 保留未知，按原操作核对，结果丢失不重复交付。 | — |
| 81 | U07 / R11 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222)(1–4) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(2–4) | 主备独占，急停、超时、撤权均需确认，浏览器离开后对话保留。 | — |
| 82 | R16 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(3–4) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(4–6) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(4) | 同一关联号、目标、阶段及诊断隔离。 | — |
| 83 | TR05 / TR06 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223)(1–4) [#231](https://github.com/awangs1986/pi-coffee-server/issues/231)(1–4) [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(5) | 主备模块有来源，替换采集器后接口不变、旧凭据失效。 | — |
| 84 | TR09 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210)(4) [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)(1–4) [#219](https://github.com/awangs1986/pi-coffee-server/issues/219)(1–4) [#223](https://github.com/awangs1986/pi-coffee-server/issues/223)(4) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(7) | 分别有不唤醒和可用性要求，缺插件停用下两类业务同时成功的证据。 | A3 |
| 85 | TR10 | [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)(1–9) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(1–6) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(1–5) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(1–5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(1–5) | 新增四项已有文字，需把同版子证据及 B 的对等资格纳入最终核验。 | A1/A2 |
| 86 | TR11 | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)(1–4) [#217](https://github.com/awangs1986/pi-coffee-server/issues/217)(1–4) [#236](https://github.com/awangs1986/pi-coffee-server/issues/236)(1–6) | 严格胜出算法主条件一致，拒绝与停止时间线、对称资格需补齐。 | A2 |

## 四、20 项禁止行为逐行定位

| 方案行 | 禁止行为 ID | 工单与验收序号 | 观察点 | 关联发现 |
| --- | --- | --- | --- | --- |
| 94 | X01 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210)(3) [#214](https://github.com/awangs1986/pi-coffee-server/issues/214)(1) [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)(4) [#219](https://github.com/awangs1986/pi-coffee-server/issues/219)(1) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(5) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(7) | 普通查询、命令和文件无额外 GUI 行为。 | — |
| 95 | X02 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(1) [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)(1–3) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(5) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(3) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(4) | 跨目标零读写，补同机歧义反例。 | A4 |
| 96 | X03 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(2) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(6) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(6) | 旧档保留，无删除、覆盖坏档或重复安装。 | — |
| 97 | X04 | [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(2–3) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(1) | 过程事件确认无短暂抢焦点、模拟指针和非必要图像。 | — |
| 98 | X05 | [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(2–4) [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(2) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(1) | 两种显示条件分别核对图片，RDP 流量单独统计。 | — |
| 99 | X06 | [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(3) [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(4) [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(4) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(3) | 查看、OCR、备用只读帧、旧授权均不能写。 | — |
| 100 | X07 | [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(4) [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(4) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(4) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(5) | 使用邻窗标记检查图、文字和模型结果，遮挡不明零点击。 | — |
| 101 | X08 | [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)(3–4) [#239](https://github.com/awangs1986/pi-coffee-server/issues/239)(4) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(4) | 禁止恢复写入及接管，另补 §5.2 中更严格的零新增连接。 | A5 |
| 102 | X09 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222)(1) [#231](https://github.com/awangs1986/pi-coffee-server/issues/231)(4) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(4) | 跨进程争用无权利重叠，旧代次输入为零。 | — |
| 103 | X10 | [#226](https://github.com/awangs1986/pi-coffee-server/issues/226)(3) [#232](https://github.com/awangs1986/pi-coffee-server/issues/232)(1–4) [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)(3) [#237](https://github.com/awangs1986/pi-coffee-server/issues/237)(1) [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(5) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(5) | 未决写入不能换号重发。回退需比对版本。 | A6 |
| 104 | X11 | [#227](https://github.com/awangs1986/pi-coffee-server/issues/227)(4) [#236](https://github.com/awangs1986/pi-coffee-server/issues/236)(5) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(5–6) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(5) | 命令审计和独立应用计数验证零代做。 | — |
| 105 | X12 | [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)(2–3) [#234](https://github.com/awangs1986/pi-coffee-server/issues/234)(3) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(7) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(6) | 生产禁测，隔离哨兵不启动，不回退主机。 | — |
| 106 | X13 | [#216](https://github.com/awangs1986/pi-coffee-server/issues/216)(1–4) [#234](https://github.com/awangs1986/pi-coffee-server/issues/234)(1–4) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(5) | 0、10、100 项时固定声明稳定，正文无列表和路径注入。 | — |
| 107 | X14 | [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)(4) [#221](https://github.com/awangs1986/pi-coffee-server/issues/221)(2–3) [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)(3) [#244](https://github.com/awangs1986/pi-coffee-server/issues/244)(5) | 摘要、准备、Fork 及旧观察不能继承写权限。 | — |
| 108 | X15 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)(4) [#232](https://github.com/awangs1986/pi-coffee-server/issues/232)(4) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(6–8) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(5) | 核验 Coffee 展示、账本、日志、工单敏感字段零命中，原生历史另算。 | — |
| 109 | X16 | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)(1–4) [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)(1) [#236](https://github.com/awangs1986/pi-coffee-server/issues/236)(5) [#238](https://github.com/awangs1986/pi-coffee-server/issues/238)(7) | A 无 Coffee 代操，目标机没有模型客户端。 | — |
| 110 | X17.1 | [#241](https://github.com/awangs1986/pi-coffee-server/issues/241)(5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(7) | 不引入小模型或外部替代识别服务。 | — |
| 111 | X17.2 | [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(5) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(7) | 无手柄实现、驱动和作业。 | — |
| 112 | X17.3 | [#237](https://github.com/awangs1986/pi-coffee-server/issues/237)(3) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(7) | 保持 MISHU 停用，不作为专项验收。 | — |
| 113 | X18 | [#240](https://github.com/awangs1986/pi-coffee-server/issues/240)(3) [#242](https://github.com/awangs1986/pi-coffee-server/issues/242)(5) [#243](https://github.com/awangs1986/pi-coffee-server/issues/243)(3–4) [#245](https://github.com/awangs1986/pi-coffee-server/issues/245)(5) | 旧基线与帧失效，冻结后的兼容回退再核验。 | A6 |

## 五、逐票评语与待定事项

| 工单 | 主要范围 | 审查判断 | 建议 |
| --- | --- | --- | --- |
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) 原生 Codex 参赛资格 | TR02、TR11、R00、R01、X16 | A2 | 资格步骤单列两个独立原生会话，写明 R00 只读和 R01 应用计数。 |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) 整合目标与配对修复 | U03、R09–10、R16、W01–02、W09 | 无单独修订 | 设备与配对隔离、十轮继续、坏档保护及诊断范围成立。同机同名由 [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) 补验。 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) Codex 首次发现和调用 | U04、规格 R01、X01 | A7 | 保留原生工具的表述过宽，明确受管桌面和隔离配置的例外。 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) 注册、停用与版本管理 | R02、R06、D09 | 无单独修订 | 独立样例可验证登记、版本、停用及两作用域过滤。 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) 中英文意图检索 | R06、D02 | 无单独修订 | 中英文检索、最多 5 条和 8 KiB、无匹配及惰性启动一致。 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) 调用校验与撤权 | R07、D03、X02、X14 | 无单独修订 | 跨身份或代次在派发前拒绝，含撤权与摘要准备。 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) 延迟启动和故障隔离 | R10、D09、X01、X10 | 无单独修订 | 并发首调、取消、故障隔离和结果不明时不重交。 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) 多实现选择与故障恢复 | R15、F05–07、X08–10 | 无单独修订 | 备选只切一次，三次故障后暂停 60 秒，恢复不重放。 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) 首轮上下文预算 | U04、D01、X13 | 无单独修订 | 0、10、100 个工具比较字节与摘要，实际缓存另列。 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) 独立评分器 | TR02、TR11、V1–2 | A1/A2 | 三种假成功具备断言。应补增量缺证与停止时间线的无效样例。 |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) 项目测试自动去指定机器 | U01、R04–05、TR09、D04、D08 | A3 | 把关停桌面桥写进专机命令用例前置，验证业务回执和零本机回退。 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) 文件往返 | TR09、D05、X01–02 | A3 | 在桌面停用时实际传出并取回，独立核对摘要和无 GUI 启动。 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) Codex 自主发现桌面 | R03.1、U08.2–3、D06 | A4 | 已提手动分享。补无 SSH 同窗样例，在两客户端观察邻窗零读写。 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) Pi 接入与恢复 | R03.2–3、U08.1/3/4、D06–07 | A4 | Pi 扩展、交接和 Chat 已写。补无 SSH 单窗的实测步骤。 |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) 桌面独占与急停 | U07、R11、W06、X09 | 无单独修订 | 两进程独占、两端停止、等待确认及 60/5/15 秒边界一致。 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) Oh My Pi 按需启动 | R10、TR05–06、W03 | 无单独修订 | 有组件失效后保留其他能力的要求。由 [#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219) 补业务级实证。 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) 指定文档真正保存 | P0、P1、P3、R14、W05、W07、N01 | 无单独修订 | 保存语义、焦点及干扰窗回读明确，双客户端静默由 [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) 追加。 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) 原生菜单和另存为 | P1、W04、N11 | 无单独修订 | 父窗识别、同名保护和副本重开，不以模态框代替持久化。 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) 跨应用复制粘贴 | P3、N10、X10–11 | 无单独修订 | 一次真实粘贴、来源不变，结果不明不重放。 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) 冷启动应用 | N12、X08、X11、X16 | 无单独修订 | 标准计算器冷启动一次，三组数据与按键和显示证据对应。 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) 跨应用计算与写回 | R14、N13、X02、X06 | 无单独修订 | 已有计算器独立于冷启动，切窗重绑，原文件重开确认。 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) 读图与精确点击 | P4–P5、W04、N02–03 | 无单独修订 | 保留整窗基准。[#243](https://github.com/awangs1986/pi-coffee-server/issues/243) 的局部图测试不可抵扣。 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) 批量操作与异步提交 | R13、W07–08、N04–08 | 无单独修订 | 短批、混排、列表和延迟各有断言。复验整批零写时沿用第 13 步反例。 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) 微软 HCU 独立操作 | TR05–06、U05、F08 | 无单独修订 | HCU 独立于主桥，单窗观察、许可内动作、读回及停止。 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) 丢回执防重复 | R08、U06、X10、X15 | 无单独修订 | 原编号核对、冲突与过期仍禁重复，24 小时与 4096 条边界明确。 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) 主插件整体故障接管 | U05、R15、F01–07、X08 | A5 | 补不允许的情形下备用端新增连接数为零，保留现有三次真模型场景。 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) 收回旧提示与重复入口 | U08、D01、D06–07、X13–14 | 无单独修订 | 保留旧状态查询、避免第二写入通道和重复注入。 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) 候选版联合验收 | TR10、D/W/F、R00–01 | A1/A2 | 四项新检查均存在。证据必须随冻结版本核对，不能仅取旧评分器输出。 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) 153 正式 A/B | TR11、§6 全部对照 | A1/A2 | 胜负阈值一致。坚持新资格、对称前置、拒绝和停止时间线。 |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 版本回退演练 | §5 回退、X10、X18 | A6 | 可独立演练，但需要确认旧证据是否仍适用于冻结新版。 |
| [#238](https://github.com/awangs1986/pi-coffee-server/issues/238) 区分助手在线与桌面可用 | S4、R12、R16、W04、W09 | 无单独修订 | 五项信号、独立调用者、Web 一致，未知不猜。 |
| [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) 首次观察复用桌面，缺助手时原机恢复 | S1–3、U02、U03、R10 | A4 | 保留跨设备测试，再加同机两个标题完全相同的窗口，测消歧失败后暂停。 |
| [#240](https://github.com/awangs1986/pi-coffee-server/issues/240) 会话变化撤权，重连后不补发 | S4、U06–07、R08、R11、X18 | 无单独修订 | 失效、释放和旧权防重满足范围。[#237](https://github.com/awangs1986/pi-coffee-server/issues/237) 应引用相同版本。 |
| [#241](https://github.com/awangs1986/pi-coffee-server/issues/241) 自动连接窗口按需本地识字 | P2、R12.2、X05–07 | 无单独修订 | 自动入口独立证明本地文字能力。空白、截断、无能力、失败分开。 |
| [#242](https://github.com/awangs1986/pi-coffee-server/issues/242) 局部读图和同范围差量 | P4、R12.2、I1、X18 | 无单独修订 | 局部小字和单色变化、同范围省图、基线回收及显式整窗保留。 |
| [#243](https://github.com/awangs1986/pi-coffee-server/issues/243) 局部图准确定位并只点一次 | P4–P5、R12.1、N02–03 | 无单独修订 | 裁剪坐标及 18 像素范围，首步、一次、15 秒和只读升级限制完整。 |
| [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) Codex 与 Pi 在两种显示条件下静默操作 | R03、P0、P1、P3、X04–05 | 无单独修订 | 双端、两类显示、空闲、拒绝、第三窗接管。无显示条件只记缺证。 |
| [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) 两客户端核对每张图的用途与去向 | P0–P5、R12.2、R16、I2 | 无单独修订 | 两类取图出口与模型接收量分开核对，旧显式请求和未定目标未被扩大。 |

| 待定编号 | 对齐结论 |
| --- | --- |
| O1 | #239.4 仅用替身验证缺会话的判断。专用身份、新登录、保留和注销没有获批，不属于漏开发票 |
| O2 | #240.2–6 保留旧权失效、只读查账和借用会话不注销。没有授权离页继续写入 |
| O3 | #242.3、#245.2 保留显式截图语义。默认控件优先不能解释为强行把整窗换成局部 |
| O4 | #245.5 没有增加连续游戏采集。局部图、单击和旧图形回归不扩展游戏或手柄范围 |
| O5 | #235.9、#245.4 明确统计真实用量，95% 未当作发布线 |
| O6 | #208、#236 保持原生 A 同机独立可达要求。只有浏览器表面时不能按 A 失败计分 |
| O7 | #241、#245 保留无视觉能力说明和可用文字，禁止擅自换模型。具体提示体验仍待定 |

**建议顺序**　先补 #235、#236、#217 的资格与安全检查，再将 A3–A6 分配回对应旧票和增量票。A7、A8 在派工说明里澄清即可。此次没有改写方案、工单、标签、依赖、代码或部署。
