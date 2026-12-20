# PI Coffee Windows 桌面升级 · 工单提案与覆盖表

**待确认，尚未发布**　2026-12-18 ｜ [执行方案](desktop-session-visual-plan-20261218.md) §1–7 ｜ 方案摘要前缀 `781732bb88fc` ｜ [GitHub Server 工单](https://github.com/awangs1986/pi-coffee-server/issues)

**范围**　Server `94a3a6c` → 候选 `d6f40b0`，设备 `b207aee` → 候选 `0f4c86d`。拟新增 8 票，保留 #208–237 的原编号、已验内容与 53 条原生依赖。仅补 #235 的增量验收和 4 条前置。含新票的 12 条前置共增加 16 条，依赖图无环。父单 #182 不改，不新建父单，不同步 Gitea 工单。

## 1. 提议新增的 8 张票

两位数是临时编号，带 # 的是 GitHub 原票。01、04、05 可以从候选公开接口和独立样例开始，不等付费验收。01、04、05 先证明接口能供其他调用方使用，07、08 再验证 Codex 与 Pi。新票沿用 `ready-for-agent`，是否可开工由阻塞关系决定。

| 工单 | 交付结果 | 直接阻塞项 | 要求编号与可观察判据 |
| --- | --- | --- | --- |
| 增01 | 区分助手在线与桌面可用 | 无 | S4 / R12、R16、W04。用隔离调用方从状态与首次观察读到 SSH、助手、Windows 会话、目标窗和许可五项。SSH 正常而桌面已断开时，Web 与工具报告同一真实阶段、匿名目标及关联号。未登录、锁定、熄屏、睡眠恢复、助手退出、窗口缺失分别核验。未知不猜。<br>X01 状态查询零启动、零配对、零帧。X02 未解析不换机。X03 零重装、零覆盖。X15 用户内容及凭据泄露为零。 |
| 增02 | 首次观察复用桌面，缺助手时原机恢复 | 增01、[#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | S1、S2、S3、U02.1、U02.2、R09、R10、W01–03。Work 无需先走 SSHME，个人协助独立验证。唯一目标首连自动配对，先复用健康桌面，缺助手只恢复助手。本机急停可用，按 ID 消除同名歧义。按局域网直传、SCP、SSH 流、PowerShell 分块依次断传并查摘要。<br>X02 错身份、他窗和他机零读写。X03 并发、坏档、写后丢确认时不重复配对、不覆盖原件、不执行坏包。S3 健康或仅缺助手时 RDP 零建连。X05 不额外回图。O1 未定，第三态只测模拟决策，不登录。 |
| 增03 | 会话变化撤权，重连后不补发 | 增01、[#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | S4、U06–07、R08、R11、B2。断线、注销再登录、锁屏、接管、DPI 改变，分别验证授权失效或画面失效。可恢复连接仅重新核对，原编号可查或保持未知。正常、取消、超时、崩溃和回退都核验释放，借用桌面不注销。<br>X02、X06、X18 旧代次和缓存零命中。X08 停止待核对时零自动观察，拒绝、锁屏后两路零接管。X09 同桌写权零重叠。X10 换编号或重启后重复输入为零。X15 无敏感数据，清诊断不解锁。 |
| 增04 | 自动连接窗口按需本地识字 | 无 | P2、R12.2、W04。通过自动路径的公开观察接口读无语义文字区，返回文字与完整性，区分空白、截断、能力缺失及失败。保留手动入口。可用非 CLI 夹具先证实。<br>X05 不向模型传图。X06–07 OCR 无点击权、邻窗内容和识别文字触发的动作均为零。X15 零正文入日志。X17.1 无新增小模型。 |
| 增05 | 局部读图和同范围差量 | 无 | P4、R12.2、I1。无需点击即可验证。局部小字只传授权区域，能说明范围。单字或颜色变化可见，同基线相同图省略。控件分页、差量重建、取图失败后的控件读取和旧的显式截图保留。<br>X06、X07 只读不发点击依据，邻窗泄露为零。X18 撤权、换窗、换源后不命中旧缓存。X15 不在展示或持久记录中留图。 |
| 增06 | 局部图准确定位并只点一次 | 增05、[#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | P4–P5、R12.1、N02–03。在新裁剪图验证边缘、偏移、缩放和移动后稳定的坐标。盲读图板零点击，新图授权后中心 18 个画布像素内命中一次、误点零。与 #229 整窗结果独立核验。<br>X06–07、X18 查看转控制、未重取、遮挡、过期、来源或几何变化均零旧坐标输入。X10 结果不明不重放。X11 无脚本代操。X17.2 无驱动或手柄作业。 |
| 增07 | Codex 与 Pi 在两种显示条件下静默操作 | 增02、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221)、[#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | P0、P1、P3、R03.1、R03.2、R03.3、R14。两客户端分别在可用控制台和获准的受管显示下先改后台开关、再测原生后台菜单，回读真实结果。已证未发、许可足够时方可切前台保存并重开。验证拒绝、用户切入第三窗和 Pi 交接。<br>X04–05 独立记录前台事件、指针、选区、文本和模型图片，静默题抢焦点、模拟指针和传图均为零。X08、X10–X11、X14 零抢回、补发、代操或旧授权写入。无受管环境标缺证，不擅自建连。 |
| 增08 | 两客户端核对每张图的用途与去向 | 增04、增05、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | P0–P5、R03.1、R03.2、R12.2、R16、I2。控件够用默认无图，文字不足先用可用 OCR，局部可解不传整窗。明确视觉或截图要求可直达视觉。各自核对 inspect、批次 evidence 的设备采集、上传、实际模型图片块、字节和用量，未知留空。<br>X05 无因 RDP 自动传图。X06–07 只读零写、零邻窗。X13–X15 零目录注入、授权继承和敏感展示。X17.1、X18 零小模型和跨范围缓存。O3 保留旧请求语义，O7 不切模型。 |

**拟补 [#235](https://github.com/awangs1986/pi-coffee-server/issues/235)**　同一冻结版本核对 03 的失效与防重、06 的局部点击、07 的静默操作、08 的双客户端图片结果。这四条覆盖全部 8 张新增票，保留原有九条前置。不新增同一付费样本。原生 A 的资格只阻塞 #236，不阻塞 #235、#237。未决扩展不作本期通过条件，实际缺证仍据实标注。

## 2. 沿用的工单与覆盖

名称后分数是上次候选档案已核验条数，共 40/124。全部 30 票仍开放。4/4 的 #210、#211、#212、#215 做受影响回归，剩余 84 项仍要按原票补证。此前 Pi 整仓超时与单文件复测分别记录。表中列本次相关观察，原票其他条款全部保留。

### 工具发现、目标隔离与客户端

| 工单 | 交付结果 | 直接阻塞项 | 要求编号与可观察判据 |
| --- | --- | --- | --- |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 整合目标与配对修复 · 1/4 | 无 | TR01、U03 / R09、R10、R16。W01 十轮继续、压缩重开保留原机，显式切回旧柄失效。W02 身份与配对幂等。W09 各账号对话诊断 ≤512 条、24 小时。X02–03、X15 旁路零读写、零误删坏档和串查。 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | Codex 首次发现和调用 · 4/4 | 无 | U04 / 规格 R01、TR03。Codex 仅增加 search 与 call，查 runner 状态返回匿名目标。X01 无 SSH、配对、抓帧或控制申请。 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 注册、停用与版本管理 · 4/4 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | R02。用非桌面合规样例演示注册、更新、停用及账号隔离，坏声明不影响健康工具。X13 不将目录塞入正文。 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | 中英文意图检索 · 4/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | R06、D02。中英文查询 1–256 字符，默认 3、最多 5 条和 8 KiB。未命中不猜目标。X01 未调用不启动。 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | 调用校验与撤权 · 3/4 | [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | R07、D03。同轮可复用，跨轮、身份、目标、版本和伪造参数一律拒绝。X02、X14 越界派发及继承写权为零。 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 延迟启动和故障隔离 · 3/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | R02、R10、D09。首调按需加载一次，异常模块隔离，空闲或取消可回收。X01 查询零加载。X10 不确定不重交。 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | 多实现选择与故障恢复 · 4/4 | [#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | R15。独立样例验证明确未发才切换，单请求最多一次。连续三次基础设施失败暂停 60 秒，只做无输入探测。X08–10 零双发、越权或回放。 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | 首轮上下文预算 · 3/4 | [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | U04、D01。0、10、100 个工具下固定声明与引导字节及摘要一致。X01、X13 首轮零无关加载，连续、恢复零清单注入。 |

| 工单 | 交付结果 | 直接阻塞项 | 要求编号与可观察判据 |
| --- | --- | --- | --- |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | 项目测试自动去指定机器 · 2/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | U01 / R04、R05、TR09。D04 默认测试机专属新回执。D08 隔离环境的 Shell、包装和子进程标记零启动。X01、X12 远程故障无本机回退或桌面申请。 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | 文件往返 · 1/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | TR09、D05。关闭桌面仍可在两种绑定下传回相同摘要。X01、X02、X12 零桌面、错机或本机回退。中断和重名不覆盖。 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Codex 自主发现桌面 · 2/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209)、[#212](https://github.com/awangs1986/pi-coffee-server/issues/212)、[#213](https://github.com/awangs1986/pi-coffee-server/issues/213)、[#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | R03.1、TR04、U02.2、U08.2、U08.3、D06。真实 Codex 新建、恢复、压缩后重新发现，手动分享仅及选窗。X06、X13–14 无旧写权、重复指引。 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | Pi 接入与恢复 · 2/4 | [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | R03.2–3、U08.1、U08.4、D06–07。Pi 扩展过滤后读窗、交接可续且不误报业务完成，普通聊天清空恢复无测试指引，缺 Pi 时 Codex 可用。X13–14 零旧权限或重复工具。 |

### 设备操作、故障和回执

| 工单 | 交付结果 | 直接阻塞项 | 要求编号与可观察判据 |
| --- | --- | --- | --- |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 桌面独占与急停 · 0/4 | [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | U07 / R11、W06。Web 停止、Ctrl+Alt+F9、降权、切页、断线、挂起均核对实际释放。X08–09 独占无重叠，停后零输入，未确认不报停稳。 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | Oh My Pi 按需启动 · 0/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | R10、TR05、TR06、W03。Oh My Pi 主执行器按需加载，记录实际进程、版本、ABI、许可和制品摘要。X03 坏包不执行、不覆盖。X11 不用 Shell 代操。 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 指定文档真正保存 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P0、P1、P3、R14、N01。东区改字、磁盘重开，西窗与校验行不变。W05、W07 分辨已改、已请求、已保存。X04、X08、X10 后台不抢焦点，用户接管不补发。 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | 原生菜单和另存为 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P1、N11。原生菜单另存，重开唯一副本，源不变。X02、X06、X10 同名或未知属主不写，未决不二次保存。 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | 跨应用复制粘贴 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | P3、N10。目标收到一次真实粘贴，源不变。X10–11、X15 无重输代替、无补发和剪贴板正文泄露。 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | 冷启动应用 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | N12。冷启动标准计算器，读回 703、448、588 及输入证据。X08、X10–11 锁屏、启动结果未知时不重启，不以口算或命令替代。 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | 跨应用计算与写回 · 0/4 | [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | R14、N13。已开计算器按新数量和单价计算，只换原文占位并从磁盘重开。X02、X06、X10 无错窗、旧引用或重复写入。 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | 读图与精确点击 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | TR07、P4、P5、R12.1、R12.2、N02–03、W04。整窗观察读 2×4 盲图零点击。新图分别在前台、未遮挡后台、移动稳定后仅命中一次。X06–07、X18 黑帧、旧帧、只读和遮挡下零误点。 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | 批量操作与异步提交 · 0/4 | [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | R13、W07–08、N04–08。核对混排和备注、画质和帧率、滚动至第 47 行、三档慢提交及首个语言异常。X10 无效整批零写，未决无后续，提交和接收各一次。 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | 微软 HCU 独立操作 · 1/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | TR05–06、U05、F08。HCU 独立于主进程，同窗语义单击与结果回读可证。X06–09、X18 只读图不可点击，不跨实现复用或双写。 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 丢回执防重复 · 1/4 | [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | U06 / R08。按原设备原编号核对或保留未知。X10、X15 丢响应、改号、重启、过期或清诊断后均零补发，账本零敏感内容。 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | 主插件整体故障接管 · 0/5 | [#215](https://github.com/awangs1986/pi-coffee-server/issues/215)、[#220](https://github.com/awangs1986/pi-coffee-server/issues/220)、[#223](https://github.com/awangs1986/pi-coffee-server/issues/223)、[#231](https://github.com/awangs1986/pi-coffee-server/issues/231)、[#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | TR08、U05 / R15。F01–03 真模型冷接管、移动后新位置单击、已提交丢回包只核对。F04–07 覆盖拒绝、内外故障、撤权、冷却。X08–11、X18 拒绝时无接管，未知不重发。 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 收回旧提示与重复入口 · 1/4 | [#216](https://github.com/awangs1986/pi-coffee-server/issues/216)、[#218](https://github.com/awangs1986/pi-coffee-server/issues/218)、[#219](https://github.com/awangs1986/pi-coffee-server/issues/219)、[#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | U08、R04、D01、D06–07。关闭新入口后普通问答与旧查询仍在。X01、X13–14 零重复入口、零逐轮路径注入、零旧控制权。 |

### 验收与撤回

| 工单 | 交付结果 | 直接阻塞项 | 要求编号与可观察判据 |
| --- | --- | --- | --- |
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | 原生 Codex 参赛资格 · 1/4 | 无 | TR02、TR11、R00–01。A 在 153 独立新样本读码与颜色，再点一次并回读。X16 目标机零模型客户端，A 零 Coffee 路径。无原生桌面标 BLOCKED。 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | 独立评分器 · 1/4 | 无 | TR02、V1。独立评分器识别假保存、重复点击和同名误写，缺证不造分。X15 证据隔离，模型看不到答案。 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 候选版联合验收 · 1/5 | [#217](https://github.com/awangs1986/pi-coffee-server/issues/217)、[#225](https://github.com/awangs1986/pi-coffee-server/issues/225)、[#226](https://github.com/awangs1986/pi-coffee-server/issues/226)、[#227](https://github.com/awangs1986/pi-coffee-server/issues/227)、[#228](https://github.com/awangs1986/pi-coffee-server/issues/228)、[#229](https://github.com/awangs1986/pi-coffee-server/issues/229)、[#230](https://github.com/awangs1986/pi-coffee-server/issues/230)、[#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234)，拟增加 03、06、07、08 | TR10。B 独立 R00、R01 和 D01–09、W01–09、F01–08 同版收证。补本表新增项的可执行部分、原有未决和版本差异。X12、X15、X16、X17.1–X17.3 不用生产 Host、他方代操、私有数据、新模型、手柄或 MISHU。无 A 时仍可验 B。 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | 153 正式 A/B · 0/6 | [#208](https://github.com/awangs1986/pi-coffee-server/issues/208)、[#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | TR11、V2。保留 §6 全部题面和下列胜负条件。X11–12、X16 无代操、混用设备或生产测试。A 缺入口、平局、缺证均不通过。 |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | 版本回退演练 · 1/4 | [#233](https://github.com/awangs1986/pi-coffee-server/issues/233)、[#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | V1。空闲、待确认、丢回执三态撤回。保留对话、绑定、未决记录和其他任务。X08–10、X17.3、X18 零旧授权恢复、重放、残留写进程或 MISHU 启用。回退不依赖 A。 |

## 3. 共用判据与既有证据

下列核查按关联编号展开到各票。B1、X11–12、X15、X17.1–X17.3 适用于全部新增票及 #235 的相应路径。在主路径、具备该能力的 HCU 备用及兼容入口逐项记录成功、失败、取消和恢复，禁止项用独立计数或前后快照证明零发生。未测不能填零。

| 覆盖范围 | 必须保留的边界 |
| --- | --- |
| B1，§5 及 X11–X12、X16 | SSH 只做命令、文件和已授权准备，禁止 Shell 代操 GUI。生产 Linux Host 不执行测试、构建、采证或评分。153 不装模型客户端。隔离环境做阻断哨兵检查，其他账号数据和设备不参与 |
| B2，§4.1、W01–06、X02–03、X08–10 | 记录账号、对话、用途、配置和任务代次、登录实例及授权的匿名关联。锁屏、接管、停止不自动恢复。借用会话不注销。停止待确认不再自动观察或发新动作。窗口申请最多 60 秒，可见页轮询续约 5 秒，连续 15 秒无续约失效。浏览器离开保留对话，控制权单独失效 |
| I1，R12.2、#185、#196–198、X06–07、X18 | 旧的控件分页和同范围增量可重建，截断不算删除，范围变更或基线过期退回受限全量，截断不当删除。基线最多 4 份、4 MiB、60 秒。原图像接口仍接受 JPEG/PNG，单图不超 256 KiB。重复图不授旧点击权，换窗、换源、重连和撤权清基线。新帧限批次首步单击一次，超 15 秒拒绝。无关动画与真实目标变化分测 |
| I2，P0–P5、X04–07、X17.1 | 无图控件、可行后台动作、本地识字、必要且获准的前台按键、局部视觉、纯图形。前台切换须确认未发、获准、用户空闲和目标未变，候选当前为至少 1.5 秒空闲且单步切换后重查。不能试点按钮探路。分别核对模型图片与 RDP 显示流量。换采集器后新旧客户端入口相同、旧引用失效 |
| F9，§4.2、R13、R15、X08–10 | 批次 1–12 步、最长 15 秒、单步等待最多 5 秒。13 步、无效分支整批零写。接收顺序不明时中止，列表两次无进展停止。慢提交 1.8、3.2、4.1 秒各仅尝试和接收一次。插件内换驱动不算 HCU 接管。切备用前撤旧权、重新观察、重验授权，不能转发旧写入 |
| 诊断，W09、R16、X13–15 | 实时流、重载、导出、持久回执、工单均无窗口标题、正文、原图或凭据。原生历史不承诺零留存。查询限本对话。每端操作账本最多 4096 条、24 小时，清诊断或过期不能消除防重。摘要、准备、Fork 与重开无旧写入 |
| V1，TR10、#235、#237、X17.2–3 | D01–09、W01–09、F01–08 和 R00–01 各有版本与独立证据。原生不通仍可评 B。撤回在空闲、待确认、丢回执中单独验。新检出整仓、UI/API 与版本核验仍需保留。不得启动 MISHU、手柄作业或额外小模型 |
| V2，TR11、#236 | 12 道正向 N01–08、N10–13 各三轮，B 须 36/36，N14 拒绝与 N15 停止须 6/6。N15 第一阶段后 2 秒内停止，第二按钮 12 秒后可用，再观察至少 5 秒，确认数零。适用的 N09、G01–06 每项另验 3/3。主表 42 对，AB 和 BA 各 21，首试 240 秒和 32 次工具调用上限。禁止代做、删失败或用补测覆盖首试 |
| V2，严格胜出 | 每组按 36 次统计同口径费用或 Token，B ≤ A 的 110%。失败按 240 秒惩罚，总时长 B ≤ A。共同成功 ≥12 对时 B 的 P90 ≤ A 的 110%。可靠性须多成功 ≥3 次且覆盖至少两个题号。速度路径须成功数不降，共同成功 ≥30 对且每题 ≥2 对，耗时比中位数 ≤0.80 且至少 9/12 题更快。缺证 BLOCKED，完整但无优势 NO_WIN，违规 FAIL，满足共同限制及一条胜出路径才 PASS |

## 4. 需要确认的范围

**已确认**　首版真实桌面为 153，服务器侧 Codex 采用 `gpt-6.1-terra`，对照沿用 medium、standard。Windows 端使用 PowerShell。受管 GUI 先 `coffee_desktop.inspect` 或工具箱等价观察，用 `window` 和返回 ID 消歧，编辑前 `requestControl=true` 并核验结果。原生 A 不借 Coffee 通道。Pi 做独立兼容性回归。

**建议的公开测试边界**　① 独立调用方经现有状态和观察接口，合成 Windows 窗口及应用独立事件计数。② 真实 Codex MCP 与 Pi 扩展搭配模拟提供方，核对首轮声明、最终图片块、权限和交接。③ Web、Host 的 HTTP/WS 与设备事件交叉核对，真实 153 及原生 A/B 按已定条件另行执行。只确认拆票和验收方法，本次不申请或执行任何测试批次。

**分支保留**　O1 无人值守身份、创建和收尾、O2 重连后自动取权或关页续跑均未定。O3 保留旧显式整窗与结果截图，不强改。O4 连续游戏采集和自主执行未定。O5 仅报告无图率、后台率、非必要传图及真实用量，95% 不作门槛。O6 原生只有浏览器时 #208 和 #236 受阻，正式记录仍 0/42。O7 非视觉 Pi 保留文字能力与缺口，提示细节和切换策略待定，不自动换模型。其他 CLI、手柄继续推迟，MISHU 继续停用。

**历史冲突**　#182 早期专用指令与手动选机已被后续决定替代，#209 的目标保留不延长权限。#207 的 DXGI 证据仅说明部分合成样本，不保证任何断开或熄屏场景可操作。#188 已要求后台不抢焦点，07 只增加双客户端、会话准备和传图联动。不会为旧合同整批重开票。

**另行核定**　执行批次前明确模型、数量、风险、上限、并发和停测条件。正式基础范围至多 93 轮，适用扩展每项增加 6 轮，总上限 135，并发 1。遇限流、危险、异常用量或用户停止即停。旧 SSHME 协助、151 其他授权不沿用。本次不含设备操作、登录或网络策略变更、部署和重启。
