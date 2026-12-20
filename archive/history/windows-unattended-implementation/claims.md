# 测试审计 · 实际断言

每行对应一个新增或修改的测试定义。参数化场景合并描述。代码位置按本次两个集成提交记录，模拟通过只证明对应接口。

## Windows 助手

1. [batch.test.mjs 第 253 行] 控件有设置选项不等于已成功输入，观察本身不写入。
2. [batch.test.mjs 第 274 行] 窗口、局部图和文字识别分别报结果，图像失败只保留新读取的控件。
3. [batch.test.mjs 第 319 行] 图像或识字期间会话失效，旧权限不能继续读内容。
4. [batch.test.mjs 第 337 行] 窗口移动或缩放后，即使像素相同也不能沿用旧帧点击。
5. [batch.test.mjs 第 358 行] 部分回读不能把未返回的字段视为已删除。
6. [device-journal.test.mjs 第 15 行] 设备的第 4096 个名额可用，满额拒绝，已完成的过期项可以回收。
7. [device-journal.test.mjs 第 53 行] 满 24 小时前 1 毫秒仍可查，满 24 小时时只读与同号申请均不能返回旧成功，授权、操作号及计划需匹配。
8. [device-journal.test.mjs 第 80 行] 未决操作在到期前即使重启设备助手也不能重新取得执行名额。
9. [device-journal.test.mjs 第 92 行] 清理过期回执后，未核实和仅送达的原操作均不能重交，只能保留防重标记。
10. [engines.test.mjs 第 179 行] 仅接受唯一的关闭标签和打开菜单项，不误触退出或保存。
11. [on-demand.test.mjs 第 133 行] 只允许关闭已绑定测试文档一次，随后只能使用其所属的打开对话框。
12. [session-policy.test.mjs 第 49 行] PowerShell 7 在不启动图形界面时可加载会话与设备组件。
13. [session-policy.test.mjs 第 99 行] 已有登录断开时仍识别锁定，只有确认未锁时才被动复查。
14. [session-policy.test.mjs 第 116 行] 预检分别报告登录、外壳和显示状态，不读取被阻止的桌面。
15. [session-policy.test.mjs 第 155 行] 旧调用保留简短原因，显式详细查询只返回许可的会话事实。
16. [session-transitions.test.mjs 第 27 行] 系统及便携 PowerShell 在 750 毫秒被动复核后仅接受匹配原登录和外壳的有效状态，登录替换或无法确认时不复用。
## Server 与 Web

17. [desktop-bundle-receipts.test.ts 第 13 行] 主备压缩包的摘要和清单与声明一致，包内的回执逻辑经清理及重启后仍拦截过期未决动作。
18. [desktop-client-continuity.test.ts 第 40 行] MCP 真实进程经过十轮、离线和重开后只读取选中目标，模拟调用方不会自动改投设备。
19. [desktop-client-continuity.test.ts 第 73 行] 同名窗口必须消歧，交接使旧写权失效，故障插件不会阻塞其他工具。
20. [desktop-client-pi.test.ts 第 13 行] Pi 扩展在新 Work、后续提示、原生压缩及重开中读到新标记，普通 Chat 无桌面工具，工具结束会发出交接通知。
21. [desktop-connections.test.ts 第 36 行] 区分退出前人工连接与受管连接的数量、时长和流量。
22. [desktop-connections.test.ts 第 47 行] 过早出题、隐藏或重新连接人工客户端、一次人为代操作都不得通过。
23. [desktop-connections.test.ts 第 63 行] 任意一方事件缺失、中断或不匹配时，不能证明无人值守。
24. [desktop-connections.test.ts 第 85 行] 断开后仍登录、健康控制台和空机三种起点不能互相替代。
25. [desktop-connections.test.ts 第 105 行] 只有证实退出并核对好任务前时间线后才能生成独立新码。
26. [desktop-console-rdp.test.ts 第 50 行] 已有服务经两步独立复核后仅连接一次。
27. [desktop-console-rdp.test.ts 第 58 行] 只有经批准的模拟管理通道能申请启用，先回读再连接。
28. [desktop-console-rdp.test.ts 第 66 行] 忙碌、不可达或未经批准时不发送管理变更。
29. [desktop-console-rdp.test.ts 第 75 行] 管理回读或状态未确认时不得连接。
30. [desktop-console-rdp.test.ts 第 87 行] 回包丢失后既不能换号重试，也不能直接跳过核验。
31. [desktop-console-rdp.test.ts 第 101 行] 重新核对调用方仍获许可后才能执行下一项管理操作。
32. [desktop-console-recovery.test.ts 第 36 行] 服务重启后仅核验原预约，旧实例或新任务不能抢占。
33. [desktop-console-recovery.test.ts 第 53 行] 准备或归还失联要维持隔离，核对前不得再次申请。
34. [desktop-console-recovery.test.ts 第 73 行] 按资源归属和批准范围释放，借用的桌面不得被注销。
35. [desktop-console-recovery.test.ts 第 86 行] 心跳丢失、撤权或到期后，迟到的健康结果不能恢复控制，记录只保留汇总。
36. [desktop-console-recovery.test.ts 第 115 行] 经授权的启用动作派发前已留记录，结果未知时不能重复申请。
37. [desktop-console-recovery.test.ts 第 130 行] 停机期间过期的作业可在重启后核对，不能借机重新登录。
38. [desktop-console-recovery.test.ts 第 142 行] 服务替换不能清除已记录的健康故障。
39. [desktop-console-restart.test.ts 第 16 行] 申请或启用回执丢失后，重启的 Host 只能用原请求号核验，不得再次派发管理操作。
40. [desktop-console-restart.test.ts 第 48 行] 重启后仅原任务可查看原预约，查询不能续期或恢复控制权。
41. [desktop-console-restart.test.ts 第 87 行] 归还回执丢失后即使替换 Host 也不得再次归还，结果保留未知。
42. [desktop-console-restart.test.ts 第 120 行] 同一任务切到新代次，在同进程或重建之后都只能查询原预约。只有已归还时才报告成功。
43. [desktop-console-service.test.ts 第 38 行] 临时客户端离开后仍能查询同一预约，明确归还才终结。
44. [desktop-console-service.test.ts 第 57 行] 每项预约请求都要符合调用方、任务和批准范围。
45. [desktop-console-service.test.ts 第 88 行] 相同请求并发只准备一次，其他请求不能复用已消费的许可。
46. [desktop-console-service.test.ts 第 101 行] 超过两小时的许可拒绝，原期限到时独立收尾。
47. [desktop-console-service.test.ts 第 120 行] 错误的显示证明不外泄，健康检查已失败的会话不能自行复活。
48. [desktop-console-service.test.ts 第 137 行] 助手握手卡住时总预算仍为 30 秒并触发释放。
49. [desktop-console-service.test.ts 第 163 行] 准备超过 20 秒后，迟到的独立显示环境只归还一次。
50. [desktop-delivery.test.ts 第 132 行] 未配对也能准备离线助手，锁定时不能启动操作。
51. [desktop-diagnostics.test.ts 第 3 行] 仅保留同一任务最近 512 条诊断，清除其他对话不会改变该任务记录。
52. [desktop-diagnostics.test.ts 第 20 行] 每条诊断从自身时间起满 24 小时失效，不受下一次批量清理时间影响。
53. [desktop-handoff.test.ts 第 95 行] 主备交接需要旧方停止确认和新观察，交接不额外创建预约。
54. [desktop-handoff.test.ts 第 115 行] 主组件还未派发就失败时，备用可接续同一授权环境。
55. [desktop-handoff.test.ts 第 123 行] 读取短连接断开后复核同一桌面，Web 明确停止时只归还一次。
56. [desktop-handoff.test.ts 第 138 行] 丢失写入回执后即使主进程失效也不能换路重试。
57. [desktop-handoff.test.ts 第 149 行] 服务无法证明同一登录时，交接与旧输入都应拒绝。
58. [desktop-notepad.test.ts 第 8 行] 新文档只能写入干净目录，写入者、内容和保存次数须独立一致。
59. [desktop-notepad.test.ts 第 36 行] 实际关闭、从磁盘打开、新视图、核对码和文件内容必须按顺序一致。
60. [desktop-pi-continuity.test.ts 第 15 行] 真实 Pi 手动交接前后及重开后应重新读到当前标记，摘要不得取得窗口权限。Windows 上手动交接未成功，交接后的断言尚未执行。
61. [desktop-receipt-fence.test.ts 第 39 行] 进入新任务代次后，未核准的批次仍受保护，不向另一台电脑查询旧结果。
62. [desktop-receipt-fence.test.ts 第 61 行] 升级与重开保留可匹配的旧回执。
63. [desktop-receipt-fence.test.ts 第 78 行] 未得到独立保存确认前不能按已完成继续下一步。
64. [desktop-receipt-fence.test.ts 第 109 行] 确认控件动作不能证明文件已写入。独立确认后允许新工作，13 步批次整体拒绝。
65. [desktop-receipt-fence.test.ts 第 130 行] 仅确认送达的提交仍须核对，不能再次提交。
66. [desktop-receipt-fence.test.ts 第 141 行] 持久化回执的非法状态或进度不能原样返回、外查或解除未决保护，不影响另一账号。
67. [desktop-receipt-fence.test.ts 第 162 行] 升级后首次打开已进入新代次时，使用可信归属索引核对旧代次未决记录。
68. [desktop-receipt-fence.test.ts 第 190 行] 仅确认送达的提交在重启、换视图或换执行器后仍不得重复提交，须先核验原号。
69. [desktop-receipt-fence.test.ts 第 212 行] 已识别的中间步骤在任务换代时不应永久阻止下一次提交。
70. [desktop-receipt-fence.test.ts 第 224 行] 第 4096 条回执允许保留，容量满后在派发前拒绝，过期的未决记录仍然防止重交。
71. [desktop-rollback.test.ts 第 87 行] 单独收到设备停止回执而管理端未确认归还时，不报告回退成功。
72. [desktop-rollback.test.ts 第 146 行] 在五种初态下恢复旧版手动分享时，原配对和未决回执保留。
73. [desktop-rollback.test.ts 第 181 行] 只有 PowerShell 7 时也能独立完成普通命令及文件往返，不启动 GUI。
74. [desktop-rollback.test.ts 第 232 行] 工具箱关闭通道后仍须核对原保存或归还结果，不得推定已收尾。
75. [desktop-rollback.test.ts 第 250 行] 工具箱先销毁再首次撤回，也要单独保留未确认归还和保存状态。
76. [desktop-rollback.test.ts 第 266 行] Host 重建后首次查询时按原记录区分已停止、停止未确认和已保存但回包丢失。
77. [desktop-route.test.ts 第 121 行] 同一台 Windows 的不同别名共享同一写入归属。
78. [desktop-runner-http.test.ts 第 15 行] 配对只能通过当前用户的 Web 路由，不向其他账号公开凭据。
79. [desktop-runner-http.test.ts 第 45 行] 默认不监听桌面服务时，发布信息仍能区分已安装和已启用。
80. [desktop-runner-ui.test.ts 第 198 行] 切换窗口需要已有的逐轮明确控制确认。
81. [desktop-runner-ui.test.ts 第 240 行] 锁定、断开、显示和归属独立展示，不能叠加同一故障。
82. [desktop-runner-ui.test.ts 第 270 行] 可以原位显示保存进度，切换对话时忽略迟到的结果。
83. [desktop-runner-ui.test.ts 第 295 行] 锁定和停止未确认同时存在时两者均可见，不建议新建登录。
84. [desktop-runner-ui.test.ts 第 308 行] 切换账号后不得显示前一个账号的迟到停止警告。
85. [desktop-score.test.ts 第 75 行] 确认的调用端和资源用量可进入离线对照，任意自由文本不进入。
86. [desktop-ssh-windows.test.ts 第 15 行] 两种 PowerShell 均能预检打包助手，拦截损坏的缓存。
87. [desktop-ssh.test.ts 第 179 行] 未取得独立写盘证据时，同一保存即使收到控件确认或重复请求也只派发一次。
88. [desktop-ssh.test.ts 第 447 行] 打包助手可在模拟应用中写入、保存、关闭并重新打开本轮文档。
89. [desktop-ssh.test.ts 第 521 行] 未获前台许可不启动，无法核实归属的保存弹窗不操作。
90. [desktop-ssh.test.ts 第 570 行] 主备都能同时报告断开和锁定，不返回身份信息。
91. [desktop-ssh.test.ts 第 595 行] 只为确认空闲且授权匹配的目标申请管理连接。
92. [desktop-ssh.test.ts 第 634 行] 仅当事先批准的原登录和外壳都匹配，才允许测试提供方模拟恢复。
93. [desktop-ssh.test.ts 第 673 行] 并发首次调用只启动一次，助手退出后在同一实例重新观察。
94. [desktop-ssh.test.ts 第 692 行] 预检信息矛盾或缺失时不启动助手。
95. [desktop-ssh.test.ts 第 704 行] 桌面拒绝后，原设备上的命令与文件摘要核验仍可用。
96. [desktop-ssh.test.ts 第 749 行] 观察后失去服务许可，输入前应立即停止。
97. [desktop-ssh.test.ts 第 769 行] 即使是同一台设备和同一账号，也不向另一个登录实例询问原操作结果。
98. [desktop-ssh.test.ts 第 783 行] 刷新仅恢复所选任务的记录，不联系旧设备。
99. [desktop-ssh.test.ts 第 803 行] 原登录恢复失败时不引导重复创建登录。
100. [desktop-ssh.test.ts 第 818 行] “另存为”使用来自设备的按钮身份。取消与保存分开处理，无法识别的按钮不得被当作保存成功。
101. [desktop-ssh.test.ts 第 847 行] 已观察确认的标签页导航可继续，其他只收到送达确认的提交不得通过换视图重发。
102. [desktop-verdict.test.ts 第 101 行] 复用证据或缺少记录时不能胜出。
103. [desktop-verdict.test.ts 第 154 行] 发布评分同时检查三种初态的独立结果，不能拿连接成功代替业务成功。
104. [desktop-verdict.test.ts 第 169 行] 混入其他调用端、替换初态、条件不配对、重复使用证据或资格缺项都不能通过。
105. [desktop-verdict.test.ts 第 193 行] 正向题与新增无人值守组单列费用、模型图片和流量，不暴露答案和原始证据。
106. [desktop-verdict.test.ts 第 219 行] 评分结果没有发布授权含义，异常输入不泄露测试材料。
107. [desktop-verdict.test.ts 第 225 行] 文件重开后字节摘要不一致时，该任务失败，原 A/B 分数保持不变。
108. [desktop-windows-observation.test.ts 第 11 行] 候选主备包均能在实际 Windows 预检中分开报告连接和锁定。
109. [desktop-writer.test.ts 第 76 行] 多个账号、用途、代次和执行器争用同一台电脑时只有一个写入者。
110. [desktop-writer.test.ts 第 92 行] 观察者离开不等于撤销写权，停止未确认时两路都被隔离。
111. [desktop-writer.test.ts 第 109 行] 旧许可到期或撤回后，下一位才可以申请写入。
112. [desktop-writer.test.ts 第 132 行] 主备端点超时清理后，原账号和任务仍应看到停止未确认。
113. [desktop-writer.test.ts 第 154 行] 重建 Host 后若上次停止未经设备确认，其他账号也不得读取或接管同一物理桌面。
114. [desktop-writer.test.ts 第 167 行] 首次推送起就显示停止未确认，只有同一请求的停止回执可更新结果，过期通知不得覆盖新轮次。
115. [desktop-writer.test.ts 第 192 行] 若状态查询发现控制权已失效，不能再向 Web 或模型报告旧控制权。
116. [desktop-writer.test.ts 第 203 行] 被中断的模型请求在设备确认前不能报告已经停止。

请把这些断言当作业务规则来读，其中有哪条不符合预期？

## 解释边界

原生手动 Handoff 在 Windows 上的文件同步错误没有改写成通过。桌面模拟输入与正式真机结果分列。超出本次授权的实际登录、真实桌面写入、设备急停和模型比试没有由测试替身代验。
