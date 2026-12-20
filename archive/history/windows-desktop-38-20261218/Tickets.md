# 38 张工单逐票核对

S 是 Server，W 是独立设备包。通过列只统计已具备证据的验收条目。沿用的基线记录有独立标注，前版通过不构成本轮同版实机资格。完整标准和缺口见 [逐项表](Acceptance.csv)。没有把这些本地记录发布到外部工单。

| 票 | 目标 | 通过 | 关联提交 | 进展及限制 |
|---|---|---:|---|---|
| [#208](https://github.com/awangs1986/pi-coffee-server/issues/208) | 原生 Codex 参赛资格 | 1/4 | S 76e4524 | 官方插件仅暴露浏览器。未取得 A 组的 153 盲码和点击，计分器拒绝开赛。 |
| [#209](https://github.com/awangs1986/pi-coffee-server/issues/209) | 整合目标与配对修复 | 1/4 | S ae4ec6e / W 2c0fca5 + S 2544678 | 按账号和对话分别保留 512 条。独立 W09 复核通过。 |
| [#210](https://github.com/awangs1986/pi-coffee-server/issues/210) | Codex 首次发现和调用 | 4/4 | S d1e0c08 / dff4dbc | 实际 Codex 与回环模拟模型。HTTP 查询返回匿名状态，无实际桌面连接。 |
| [#211](https://github.com/awangs1986/pi-coffee-server/issues/211) | 注册、停用与版本管理 | 4/4 | S b4c5bf5 / c39ae70 / c878012 | 已核对 v1 risk 与 capabilities、拒绝冲突声明、无权过滤、匹配后的惰性执行、替换与输出校验。 |
| [#212](https://github.com/awangs1986/pi-coffee-server/issues/212) | 中英文意图检索 | 4/4 | S f7b58ff / c39ae70 | 中英文、越界、无结果、未核实状态和只读调用通过。 |
| [#213](https://github.com/awangs1986/pi-coffee-server/issues/213) | 调用校验与撤权 | 3/4 | S 97939f1 / 51c223c / 0a4a02c | 跨作用域与跨轮拒绝、撤权及中断通过。尚无全部后台摘要和 Fork 进程的覆盖证明。 |
| [#214](https://github.com/awangs1986/pi-coffee-server/issues/214) | 延迟启动和故障隔离 | 3/4 | S a244d0d / 312a3db / 4647777 | 实测独立冷启、空闲回收和并发合流。缺模块、错误握手、超时和调用中断有不同阶段。故障由隔离样例产生，真实多用户插件进程联合回收仍未验。 |
| [#215](https://github.com/awangs1986/pi-coffee-server/issues/215) | 多实现选择与故障恢复 | 4/4 | S 2f1a58e / 474e536 | 独立 HTTP 主备和另一作用域分别计数为 6、4、1。拒绝不切换、恢复仅检查一次且不重发。仅为目录级验证，真实主备需另验 #233。 |
| [#216](https://github.com/awangs1986/pi-coffee-server/issues/216) | 首轮上下文预算 | 3/4 | S 6ddca56 / d504a98 | 声明和固定提示的字节与摘要一致。无真实计费与缓存命中率，未核验全部动态健康组合。 |
| [#217](https://github.com/awangs1986/pi-coffee-server/issues/217) | 独立评分器 | 1/4 | S 0d3afb0 / 5d0d9f9 / 8f546dc + S c106932、9f9e92b | 补齐停止时序和单项记录导出。 |
| [#218](https://github.com/awangs1986/pi-coffee-server/issues/218) | 项目测试自动去指定机器 | 2/4 | S ec9dee0 / dff4dbc / b5ee1a6 / 70ada35 / d6f40b0 + S a83107d | 命令与文件共用同一禁用桌面的隔离实例。 |
| [#219](https://github.com/awangs1986/pi-coffee-server/issues/219) | 文件往返 | 1/4 | S 211c103 / 44793bc + S a83107d | 回传实际上传的样本，核对摘要。 |
| [#220](https://github.com/awangs1986/pi-coffee-server/issues/220) | Codex 自主发现桌面 | 2/4 | S 0c1611e / d504a98 + S 1380f64 | Codex 通过真实 MCP 与模拟推理完成三组查找、观察、操作和回读。 |
| [#221](https://github.com/awangs1986/pi-coffee-server/issues/221) | Pi 接入与恢复 | 2/4 | S 2749558 / 00919c5 / a24e045 + S 53a770c、1380f64 | Pi 通过兼容和工具箱入口。独立脚本覆盖 Handoff、重开、拒绝旧视图。 |
| [#222](https://github.com/awangs1986/pi-coffee-server/issues/222) | 桌面独占与急停 | 0/4 | S fc81e83 / W 0445597 | 已验证进程内互斥、HTTP 停止未知与晚到请求。跨账号真实桌面、热键、冻结、断网释放待验。 |
| [#223](https://github.com/awangs1986/pi-coffee-server/issues/223) | Oh My Pi 按需启动 | 0/4 | S bb9b7ce / 836c79d / W 9468aa0 | 已固定原生包文件与 Bun 摘要，独立引导包可重复构建。未观察 153 实际 ABI 加载及应用单击。 |
| [#224](https://github.com/awangs1986/pi-coffee-server/issues/224) | 指定文档真正保存 | 0/4 | W d3c6ad0 / 0f4c86d / S a913c17 | 已实现受限保存请求、明确前台授权和活动变化即停。三种前后台初态、真实多行修改通知和重开文件内容未验。 |
| [#225](https://github.com/awangs1986/pi-coffee-server/issues/225) | 原生菜单和另存为 | 0/4 | W 719e385 | 菜单路径有合成覆盖。需在真实父窗口、文件名冲突与保存后重开下验证。 |
| [#226](https://github.com/awangs1986/pi-coffee-server/issues/226) | 跨应用复制粘贴 | 0/4 | W 07f5f6e | 一次性复制代次和范围检查通过。缺接收端真实 paste 计数和焦点切换验证。 |
| [#227](https://github.com/awangs1986/pi-coffee-server/issues/227) | 冷启动应用 | 0/4 | W eebd5cb | 单次冷启动引用已验证。真实计算器、三组运算和锁屏未验。 |
| [#228](https://github.com/awangs1986/pi-coffee-server/issues/228) | 跨应用计算与写回 | 0/4 | W 426d154 | 独立验证唯一占位符替换和校验行保留。未完成真实双窗口运算、回写及磁盘确认。 |
| [#229](https://github.com/awangs1986/pi-coffee-server/issues/229) | 读图与精确点击 | 0/4 | W 25d6b39 + W 179eb8d、ba68e1d | 局部范围校验、唯一点击帧及过期失效已测，缺真实像素。 |
| [#230](https://github.com/awangs1986/pi-coffee-server/issues/230) | 批量操作与异步提交 | 0/4 | W de93cd1 / 849bf3a | UIA 滚动、选择、展开与开关已补充来源独立的控件引用，预算和短批拒绝有设备测试。真实应用的表单、滚动、语言异常和三组慢提交未跑。 |
| [#231](https://github.com/awangs1986/pi-coffee-server/issues/231) | 微软 HCU 独立操作 | 1/4 | S cef0c04 / W 15fdb06 | 已交叉编译 Windows HCU 和确认 DLL，独立入口单独启动。未证明同一授权窗内真实接管及混合输入顺序。 |
| [#232](https://github.com/awangs1986/pi-coffee-server/issues/232) | 丢回执防重复 | 1/4 | S c4a80b0 / eb8b0dc / 0a4a02c + S 251b06c | 补撤回未决时不重交。同机真断网待验。 |
| [#233](https://github.com/awangs1986/pi-coffee-server/issues/233) | 主插件整体故障接管 | 0/5 | S df80bef / 474e536 + S ecefff4 | 模拟拒绝后备用连接、观察及执行均为零。 |
| [#234](https://github.com/awangs1986/pi-coffee-server/issues/234) | 收回旧提示与重复入口 | 1/4 | S 3d77005 / d504a98 / d6f40b0 | 固定提示与聊天边界已验证。仍缺真实显式 SSHME 全矩阵和旧持久化线程恢复。 |
| [#235](https://github.com/awangs1986/pi-coffee-server/issues/235) | 候选版联合验收 | 1/9 | S ef14085、9f9e92b | 原 28 项加 4 项实机证据。缺任一项不得晋级。正式记录空缺，未把模拟结果填入。 |
| [#236](https://github.com/awangs1986/pi-coffee-server/issues/236) | 153 正式 A/B | 0/6 | S 5d0d9f9 / ff60c61 + S c5b7b2b、9f9e92b | 双方资格与安全记录均需实测摘要。原生入口未证实，正式计分 0/42 对。 |
| [#237](https://github.com/awangs1986/pi-coffee-server/issues/237) | 版本回退演练 | 1/4 | S f0281d3 / 46e9389 + S 251b06c、de00f51 | 覆盖空闲、等待授权和丢回执撤回。需真实新旧设备包切换和退出证据。 |
| [#238](https://github.com/awangs1986/pi-coffee-server/issues/238) | 区分助手在线与桌面可用 | 0/8 | S c74ce9d、e054861、2544678、8dd3759 / W 51a1eca | 检查 SSH、助手、Windows 会话、窗口和许可。独立留存及 Web 合成路由已测。缺实机失联、熄屏、会话代次和持续监测。 |
| [#239](https://github.com/awangs1986/pi-coffee-server/issues/239) | 首次观察复用桌面，缺助手时原机恢复 | 0/9 | S 30e63c1、a83107d | 两个入口并发准备一次，区分现成会话和专用授权。模拟双目标与同名窗。缺实机首次安装、单独崩溃恢复、归属和传输故障链。 |
| [#240](https://github.com/awangs1986/pi-coffee-server/issues/240) | 会话变化撤权，重连后不补发 | 0/8 | W e4f5af5 / S 251b06c、ecefff4、8dd3759 | 锁定后原授权不可用，显示变化退出。模拟查账、停后不重交。仍缺多进程独占、实际热键、断连及休眠后按键释放。 |
| [#241](https://github.com/awangs1986/pi-coffee-server/issues/241) | 自动连接窗口按需本地识字 | 1/7 | W 158d4bb | 自动入口识字分开报告空、截断、失败、未提供。公开样例验证控件分页和限长，不上传图片。缺真实语言包识别、邻窗哨兵与设备记录。 |
| [#242](https://github.com/awangs1986/pi-coffee-server/issues/242) | 局部读图和同范围差量 | 0/7 | S 81ed8b7 / W 179eb8d | 仅在来源、范围、尺寸和内容一致时省图。外部读图器拒绝扩大范围。缺真实图像裁剪边界、颜色与小字像素复核。 |
| [#243](https://github.com/awangs1986/pi-coffee-server/issues/243) | 局部图准确定位并只点一次 | 0/7 | W ba68e1d | 合成局部帧越界、过期、撤权及重交均被拒绝。缺 153 三种真实状态、盲图定位、18 像素命中和邻窗反证。 |
| [#244](https://github.com/awangs1986/pi-coffee-server/issues/244) | Codex 与 Pi 在两种显示条件下静默操作 | 1/7 | S 1380f64 / W e4f5af5 | Codex 与 Pi 实际进程配模拟提供方，请求与回读可核对。未取得真实双显示环境的前台、指针、保存及停止事件。 |
| [#245](https://github.com/awangs1986/pi-coffee-server/issues/245) | 两客户端核对每张图的用途与去向 | 0/7 | S 53a770c、1380f64 / W 3acb13c | 两客户端的观察与取证图块可核对，纯文字 Pi 不下发图片及帧。设备、Host 和模型三端在真实窗口下的联合流量、色差和费用仍缺证。 |
