# 工单与集成证据

每一行的编号指向 GitHub 对应工单。S 是 Server 集成提交，W 是设备仓集成提交。通过量只统计已核验条目。缺证项未打勾，未关闭线上工单。规则编号指向 Test-Audit.md。

| 工单 | 提交 | 验收证据 | 规则 | 当前边界 |
|---|---|---|---|---|
| [#208 原生 Codex 参赛资格](https://github.com/awangs1986/pi-coffee-server/issues/208) | S 76e4524 | 1/4 | 9 | 官方插件仅暴露浏览器。未取得 A 组的 153 盲码和点击，计分器拒绝开赛。 |
| [#209 整合目标与配对修复](https://github.com/awangs1986/pi-coffee-server/issues/209) | S ae4ec6e / W 2c0fca5 | 1/4 | 12–14、26、34、35、57、73、74 | 双目标路由、诊断的跨作用域拒绝、512 条上限、24 小时与清空不解锁已实测。仍缺两个真实 Windows 目标的复验，以及未解析目标的全链路展示。 |
| [#210 Codex 首次发现和调用](https://github.com/awangs1986/pi-coffee-server/issues/210) | S d1e0c08 / dff4dbc | 4/4 | 39、42、59 | 实际 Codex 与回环模拟模型。HTTP 查询返回匿名状态，无实际桌面连接。 |
| [#211 注册、停用与版本管理](https://github.com/awangs1986/pi-coffee-server/issues/211) | S b4c5bf5 / c39ae70 / c878012 | 4/4 | 1、7、23、39、62 | 已核对 v1 risk 与 capabilities、拒绝冲突声明、无权过滤、匹配后的惰性执行、替换与输出校验。 |
| [#212 中英文意图检索](https://github.com/awangs1986/pi-coffee-server/issues/212) | S f7b58ff / c39ae70 | 4/4 | 2、39、40、41、59 | 中英文、越界、无结果、未核实状态和只读调用通过。 |
| [#213 调用校验与撤权](https://github.com/awangs1986/pi-coffee-server/issues/213) | S 97939f1 / 51c223c / 0a4a02c | 3/4 | 3、8、15、38、39 | 跨作用域与跨轮拒绝、撤权及中断通过。尚无全部后台摘要和 Fork 进程的覆盖证明。 |
| [#214 延迟启动和故障隔离](https://github.com/awangs1986/pi-coffee-server/issues/214) | S a244d0d / 312a3db / 4647777 | 3/4 | 4、45、61、63、75 | 实测独立冷启、空闲回收和并发合流。缺模块、错误握手、超时和调用中断有不同阶段。故障由隔离样例产生，真实多用户插件进程联合回收仍未验。 |
| [#215 多实现选择与故障恢复](https://github.com/awangs1986/pi-coffee-server/issues/215) | S 2f1a58e / 474e536 | 4/4 | 5、6、29、30、75 | 独立 HTTP 主备和另一作用域分别计数为 6、4、1。拒绝不切换、恢复仅检查一次且不重发。仅为目录级验证，真实主备需另验 #233。 |
| [#216 首轮上下文预算](https://github.com/awangs1986/pi-coffee-server/issues/216) | S 6ddca56 / d504a98 | 3/4 | 59 | 声明和固定提示的字节与摘要一致。无真实计费与缓存命中率，未核验全部动态健康组合。 |
| [#217 独立评分器](https://github.com/awangs1986/pi-coffee-server/issues/217) | S 0d3afb0 / 5d0d9f9 / 8f546dc | 1/4 | 27、28、69、72 | 评测附件另含 18 个动态样本。缺证、人工介入、补测编号和脱敏输出已核对。仍需 153 独立应用事件、原生应用重开及真实正例。 |
| [#218 项目测试自动去指定机器](https://github.com/awangs1986/pi-coffee-server/issues/218) | S ec9dee0 / dff4dbc / b5ee1a6 / 70ada35 / d6f40b0 | 2/4 | 23、40、42、44、45、60、64 | 专用 Codex 配置下三种进程请求均未执行，源码读写、未知命令重开后拒绝重发通过。缺 153 真实 Terra D04 以及真实目标失联回执。 |
| [#219 文件往返](https://github.com/awangs1986/pi-coffee-server/issues/219) | S 211c103 / 44793bc | 1/4 | 41、43 | 文件摘要、重名保护、来源替换和校验失败路径使用传输替身。真实 SSHME、D05 和中断仍需独立验证。 |
| [#220 Codex 自主发现桌面](https://github.com/awangs1986/pi-coffee-server/issues/220) | S 0c1611e / d504a98 | 2/4 | 14、15、17、37、59 | 真实 CLI 经模拟推理完成搜索和压缩后观察。手动分享与 SSHME 的完整实机授权尚缺。 |
| [#221 Pi 接入与恢复](https://github.com/awangs1986/pi-coffee-server/issues/221) | S 2749558 / 00919c5 / a24e045 | 2/4 | 20、23、33、38 | 真实 Pi 配模拟模型经过 Handoff 和恢复。需继续验证显式 SSHME、清空历史及 Pi 完全缺失。 |
| [#222 桌面独占与急停](https://github.com/awangs1986/pi-coffee-server/issues/222) | S fc81e83 / W 0445597 | 0/4 | 16、25、55 | 已验证进程内互斥、HTTP 停止未知与晚到请求。跨账号真实桌面、热键、冻结、断网释放待验。 |
| [#223 Oh My Pi 按需启动](https://github.com/awangs1986/pi-coffee-server/issues/223) | S bb9b7ce / 836c79d / W 9468aa0 | 0/4 | 11、48、49 | 已固定原生包文件与 Bun 摘要，独立引导包可重复构建。未观察 153 实际 ABI 加载及应用单击。 |
| [#224 指定文档真正保存](https://github.com/awangs1986/pi-coffee-server/issues/224) | W d3c6ad0 / 0f4c86d / S a913c17 | 0/4 | 50、65–67、74 | 已实现受限保存请求、明确前台授权和活动变化即停。三种前后台初态、真实多行修改通知和重开文件内容未验。 |
| [#225 原生菜单和另存为](https://github.com/awangs1986/pi-coffee-server/issues/225) | W 719e385 | 0/4 | 51 | 菜单路径有合成覆盖。需在真实父窗口、文件名冲突与保存后重开下验证。 |
| [#226 跨应用复制粘贴](https://github.com/awangs1986/pi-coffee-server/issues/226) | W 07f5f6e | 0/4 | 52 | 一次性复制代次和范围检查通过。缺接收端真实 paste 计数和焦点切换验证。 |
| [#227 冷启动应用](https://github.com/awangs1986/pi-coffee-server/issues/227) | W eebd5cb | 0/4 | 56 | 单次冷启动引用已验证。真实计算器、三组运算和锁屏未验。 |
| [#228 跨应用计算与写回](https://github.com/awangs1986/pi-coffee-server/issues/228) | W 426d154 | 0/4 | 53 | 独立验证唯一占位符替换和校验行保留。未完成真实双窗口运算、回写及磁盘确认。 |
| [#229 读图与精确点击](https://github.com/awangs1986/pi-coffee-server/issues/229) | W 25d6b39 | 0/4 | 58 | 只读帧不能用于点击。盲图、遮挡和 DPI 变动需要 Windows 实机图像及点击计数。 |
| [#230 批量操作与异步提交](https://github.com/awangs1986/pi-coffee-server/issues/230) | W de93cd1 / 849bf3a | 0/4 | 46、47、68 | UIA 滚动、选择、展开与开关已补充来源独立的控件引用，预算和短批拒绝有设备测试。真实应用的表单、滚动、语言异常和三组慢提交未跑。 |
| [#231 微软 HCU 独立操作](https://github.com/awangs1986/pi-coffee-server/issues/231) | S cef0c04 / W 15fdb06 | 1/4 | 19、54、55 | 已交叉编译 Windows HCU 和确认 DLL，独立入口单独启动。未证明同一授权窗内真实接管及混合输入顺序。 |
| [#232 丢回执防重复](https://github.com/awangs1986/pi-coffee-server/issues/232) | S c4a80b0 / eb8b0dc / 0a4a02c | 1/4 | 8、16、21、22、38 | 重开、丢回执、原编号查回、未知过期仍阻止写入均已检查。完整故障矩阵、容量边界及设备联合复验尚缺。 |
| [#233 主插件整体故障接管](https://github.com/awangs1986/pi-coffee-server/issues/233) | S df80bef / 474e536 | 0/5 | 5、16、21、29、30 | 两个隔离 HTTP 端点验证失败切换和拒绝路径。没有真实 F01–F03、断电、锁屏及跨进程故障数据。 |
| [#234 收回旧提示与重复入口](https://github.com/awangs1986/pi-coffee-server/issues/234) | S 3d77005 / d504a98 / d6f40b0 | 1/4 | 14、20、23、34、36、37、59 | 固定提示与聊天边界已验证。仍缺真实显式 SSHME 全矩阵和旧持久化线程恢复。 |
| [#235 候选版联合验收](https://github.com/awangs1986/pi-coffee-server/issues/235) | S 4e494f4 / 46e9389 / 057346c / ff60c61 | 1/5 | 10、31、70、74、76 | 已有候选资格、版本、重复计费样本检查与冻结题表。B 资格和完整 D、W、F 及条件动作均未签收。 |
| [#236 153 正式 A/B](https://github.com/awangs1986/pi-coffee-server/issues/236) | S 5d0d9f9 / ff60c61 | 0/6 | 9、10、31、32、71 | 评分算法已用合成数据验证。A 组无真实桌面资格，实际配对 0/42，未执行正式胜负判断。 |
| [#237 版本回退演练](https://github.com/awangs1986/pi-coffee-server/issues/237) | S f0281d3 / 46e9389 | 1/4 | 17、18、21、24 | 已在隔离 Host 演练撤回待确认会话，登记新旧包哈希。尚未在 153 验证双通道回退及重开。 |

按严格验收口径，共 124 项，通过 40 项，缺证 84 项。未执行或条件不具备的项目不计通过。
