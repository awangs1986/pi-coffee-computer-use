<a id="proposal"></a>

# Desktop Runner：远程连接，目标机批量执行

2026-12-15 · **设计提案，未实现、未开放端口、未经真机测速。** 基于 Server 1.23 主线 [a9b18d9](https://github.com/awangs1986/pi-coffee-server/tree/a9b18d931a7c715fc8ffdf532203ec5e967741fb) 和 [Computer Use Pro v4](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/README.md)。本文更新[前次调研](#research)的传输选择，不改变线上 [SSHME](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/sshme.md) 和 [Test Runner](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/test-runners.md) 的约定。

**决定：模型负责判断，目标机负责操作和验证。** 鼠标单击不是网络请求的基本单位。一次请求可以是一段“打开设置 → 等待对话框 → 设值 → 应用 → 核对”的操作。中途有意外才提前交还模型。目标是同一脚本在本机和远程需要相同的模型决策次数，远程只多一次批次传输。

## 1. 到底开哪个端口

~~~text
浏览器 ──现有 Web── Host（用户、对话、设备授权与停止）
                     │  本机 IPC
原生 Codex ─stdio MCP─┤
其他引擎 ─本地 CLI────┴─ Desktop Bridge（Linux，独立可选模块）
                                  ▲
               一个内网 TLS 端口，示例 7443，设备主动建立双向 WSS
                    ┌─────────────┴─────────────┐
             Windows 登录桌面助手             Mac 登录桌面助手（后续）
               ├ 服务于本机的批次执行器       ├ 应用专用接口
               ├ 控件 / 本地 stdio v4        └ AX / GUI Bridge
               └ WGC / OCR / 应用测试接口
~~~

- **模型侧用标准 MCP。** 由当前任务的适配器启动一个本地 stdio 工具，转入同一个 Bridge。无对应 MCP 接入的引擎先用本机 CLI，参数、回执与验收标准相同。模型不能指定网络地址、其他用户或其他设备。
- **设备侧用应用自己的 WSS 连接**，由目标机在登录桌面发起，服务器回送指令；不把 WSS 说成标准 MCP 传输。[MCP 传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)列出 stdio 与 Streamable HTTP，允许定制传输。这里的 WSS 只承载限定的桌面批次、停止、回执和证据，不是通用隧道。设备上不用额外开放入站端口，也不依赖 SSH 登录、桌面版 Codex 或公网中继。
- **一台 VM、一个可配置监听端口。** 仅绑定指定内网接口，独立于 Web 和 Host 的现有地址；不沿用公网转发。控制流与按需图像下载分开，后者用同一端口的 HTTPS 短时授权请求，不把大图排在停止指令前面。用户界面沿用 Web 已有通道。目标机不连 Web 登录页，不持有模型账号。
- **备选对比。** 固定一台工作站可直接在该机提供标准 Streamable HTTP MCP，由 Host 连接；若 IP 变化、多个用户共用机器或需要多台设备，需逐台管理入站访问和授权。只用 SSH 也可持久复用，但[当前实现](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/runner-ssh.ts#L34)是一次命令、忽略 stdin、结束才回包、输出上限 1 MiB，[现有参数](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/runner-ssh.ts#L11)还清除端口转发。首版只实现反向连接，不维护三套桌面传输；保留 SSH 做原有命令和文件传输，桌面掉线不自动改走 SSH 重放。WSS 不保证比持久 SSH 快，主要收益来自本地执行。
- **实现归属。** Server 维护 Web 选机、Host 授权、Bridge 与薄适配器；设备助手和桌面能力留在 [pi-computer-use](http://gitea:3000/awangs/pi-computer-use)，按能力与协议版本握手。沿用[单机拓扑](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/architecture/topology.md)和[仓库分工](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/adr/0021-pi-only-source-authority.md)，不增加数据库、全局 Codex 配置或第二套模型循环。停用插件不影响原生任务。

## 2. 两个人如何使用

1. 用户在左上角「桌面设备」生成一次性配对码（建议 5 分钟有效），在已登录的电脑上打开助手，核对服务地址与证书指纹，双方确认设备名。首次配对换取可撤销的设备身份，后续走双向 TLS。配对码、密钥和下载凭据不进入提示词或聊天记录。改 IP 可重连，重装或换密钥需重新配对。
2. 在空闲对话中点「连接桌面」或使用建议新增的 `/desktop`，选设备、应用窗口和「仅查看 / 允许操作」。默认仅查看。设备端提供可共享的应用/窗口清单，先授权再取内容。普通 Chat 不注入设备信息。一个用户看不到另一个用户的设备，明确分享同一设备也不转移对话权限。SSHME 连接和测试机记录均不能自动授予桌面权。
3. Host 签发短期使用权，绑定账号、对话、设备、登录会话、进程启动标识、窗口代次及有效权限；只给该对话暴露工具。设备助手复核绑定，排除窗口句柄复用。一个物理桌面同一时间只有一个输入方；第二个请求返回忙碌，不排队等人离开后突然操作。多窗口只允许选定窗口及预先声明、核实归属的子对话框。
4. 助手显示控制方、目标窗口、停止按钮和本地急停键。默认拒绝抢占前台；需要物理输入时要有明确授权。切换登录用户、锁屏、目标被替换、用户接管或撤销立即停输入。设备授权不是可以无限重复的动作授权；覆盖文件、对外发送等额外后果必须在动作前停下，另行确认。
5. 关闭网页不终止服务器上的普通 Agent。交互控制需单独续期，首版建议前台控制有效期 15 秒、每 5 秒续期，浏览器断开/隐藏后不再续期；设备本地计时到期即停止。网页重新可见只查状态，不补发输入。**停止桌面**和**停止整个任务**是两个操作，后者也撤销前者。

[当前 Codex 适配器](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex-adapter.ts#L191)已有任务工具接入先例，[准备会话](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex-adapter.ts#L349)禁用 MCP；[Grok 等 ACP 接入](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/native/acp.ts#L74)目前传空的 MCP 列表。先支持显式授权的 Codex 工作流；已启动线程若无法按任务启用工具，就在本轮使用相同的 CLI 接口，绝不为此重启 Host 或把能力写进共享配置。Fork、handoff、后台摘要和跨对话转达不继承授权。

## 3. 两个模型工具，一个本地循环

| 工具 | 输入 | 结果 |
| --- | --- | --- |
| `desktop.inspect` | 可选的控件查询、变化基线、目标区域、证据偏好 | 已授权窗口的简短状态、可用动作、短引用、观察版本；默认没有图片 |
| `desktop.run` | 有效观察版本或已审定的目标绑定、按序的有限步骤、完成条件、时间与证据预算 | 完成到哪一步、结果是否证实、关键变化、耗时、需要判断时的局部图 |

初次面对未知窗口先 inspect。已绑定且目标可唯一确认时允许一次 run 在本地补齐观察。查询、停止、撤销与按需取图属于控制通道，不要求模型不断轮询。使用工具时以版本协商的能力表为准；不支持的动作在首次输入前拒绝。

**批次执行规则：**

1. **整批预检。** 首版默认最多 12 步、8 秒，硬上限 24 步、15 秒，均不得超过剩余授权。允许 `find / invoke / select / set / wait / check / capture` 和预注册的专用动作；按键、拖动仅在目标与能力允许时启用。没有任意脚本、无限循环或模型构造的系统命令。长导出单独触发一次，凭操作标识观察完成事件，不能为了等待而持续持有输入权。
2. **本地选路。** 先选应用自身接口、游戏调试事件或浏览器 DOM；其次按需读 UIA/AX 控件；再用窗口局部 OCR 或视觉定位。需要判断遮挡、渲染或颜色时直接走图像，不强行遍历空树。一次操作已可能送达时，不允许换通道再点一遍。
3. **逐步验证。** 输入前重新校验窗口、焦点要求、控件角色、状态及引用代次。能读到目标值且已经满足时跳过写入。用语义定位器在当前窗口唯一命中才执行；旧引用失效、重名或出现非预期模态窗则停止。不能预先假设下一页控件已经存在。
4. **等待也在目标机。** 先订阅目标事件再执行动作，事件只触发回读；无事件支持时按 50 → 100 → 200 → 400 ms 有界退避，只查相关子树或图像区域。控件可操作、值已生效、日志出现或画面达到条件即可继续。无需每步固定睡眠或重新问模型。
5. **只在决策点返回。** 正常路径只返回一份差异。遇到未知对话框、不可验证的后果、目标漂移、预算用尽或必须靠人/模型判断图像时，在下一次输入前停止。明确列出已执行与未执行步骤。模型重规划时只执行余下工作。

### 例：一次工具调用设置并验证

下列字段为提案，不是可直接发送给现有 v4 的命令。Host 注入已绑定的目标与操作编号，模型只提交目标操作。示例中的控件名称和角色来自假定的验证程序。

~~~json
{
  "base": "view-31",
  "steps": [
    {"op":"invoke","ref":"settings"},
    {"op":"wait","ownedDialog":"图形设置","as":"panel","timeoutMs":1500},
    {"op":"set","in":"panel","find":{"role":"checkbox","name":"垂直同步"},"checked":true},
    {"op":"invoke","in":"panel","find":{"role":"button","name":"应用"}},
    {"op":"wait","in":"panel","text":"已应用","timeoutMs":2500},
    {"op":"check","in":"panel","find":{"role":"checkbox","name":"垂直同步"},"checked":true}
  ],
  "evidence":"on_exception",
  "deadlineMs":7000
}
~~~

~~~json
{"id":"op-74","status":"verified","verifiedThrough":6,"nextView":"view-32",
 "changes":["图形设置已打开","垂直同步：关→开","已应用"],"images":0}
~~~

这是对 **UI 状态** 的验证；如果用户要求确认渲染器真正启用垂直同步，还要读取引擎实际呈现模式或运行指标。控件不暴露时不得伪造 `ref`。若第 4 步后出现“需要重启”，返回 `needs_decision`、已发出的第 4 步及对话框内容，不重复“应用”或自动重启。

### 真正落到我们的 v4

[当前 v4](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/server.ts#L79-L129)的 `computer.chain` 最多两项，只是一个句柄再加一个方法，不能充当任意长度批次。助手在同一桌面会话内保留一个 v4 子进程，在本地逐次调用结构化方法，合并为一次跨机回执。默认关闭 `computer_run` 和自动前台接管。先测这条路径；只有本地进程间开销显著时才把热点循环下沉到 v4 进程内。

## 4. 哪些数据留在目标机

| 情况 | 目标机做什么 | 给模型什么 |
| --- | --- | --- |
| 标准控件 | 按窗口和角色批量读取必要属性；缓存短引用；监听变化后定点刷新 | 控件值、是否可用、变化的文本与对话框 |
| 自绘 UI | 本地 OCR、已知模板或局部帧比较；动作前重新定位 | 唯一命中则返回结果，歧义时返回标注小图 |
| 游戏动画、视觉回归 | 用引擎事件触发短时窗口采样；本地挑有差异的关键帧 | 构建号、时间戳、相关日志及一张按需拼图 |
| 界面变化不明 | 先回读；仍不明确才截取选定窗口 | 停止原因与必要图像，不回传整段视频 |

- 不默认调用 Oh My Pi 的 [win.observe](https://github.com/can1357/oh-my-pi/blob/d38b8d5e20f9ebeaf2892fef4054d8edc92c2576/docs/computer-use.md#L183)，它会同时采图和取树。无障碍动作优先用 ax/find。像素输入必须绑定新鲜的原生帧、窗口、缩放和几何版本；[WGC 抓图坐标](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/README.md#L26-L42)不直接用于点击。最小化、黑帧、停绘或无法验证来源时明确报不可用。
- 默认回执 ≤8 KiB，超出给出摘要与可分页引用，停止原因和动作状态不可截断。每次决策最多自动交付 1 张 ≤256 KiB 的局部图，保真原图仅显式取用。差分基线不一致时补目标子树，不能拼错版本。可复用工作流只缓存经过验证的语义步骤和应用版本，不缓存坐标或过期控件。
- 建议设备端每个活动桌面的临时帧池按实际分配计费，最多 64 MiB、8 帧、30 秒，任一先到即逐出，超限单帧缩放后再入池；总池 128 MiB。未使用的图像引用 60 秒内失效；断开、停止、换人立即作废。默认不落盘；显式交付的原图另走[任务产物](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/task-storage.md)并受任务配额约束。不要把 Base64 塞进工具文本或日志：[Codex 投影](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex/translate.ts#L87)会序列化工具结果，[精简显示](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/conversation-delivery.md)不等于原生历史压缩，[Fork 有读取预算](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/task-preparation.md#large-fork-evidence-100)。

## 5. 断线时先查结果，不再点击一次

1. 每批携带 `protocolVersion / deviceId / desktopEpoch / grantId / operationId / planHash / deadline`。Host 在首次发出前记录映射，同一工具调用重连沿用原编号。设备先按身份、期限、编号和计划摘要检查；同号同内容只返回进度或原回执，同号不同内容拒绝。旧连接上的延迟消息不在新一代连接执行。
2. 助手在首个副作用前持久登记，在动作发出前标记执行中，回读后记录结果。区分未发送、已发送未证实和已验证；有副作用的步骤遇超时或崩溃，无法证明未发出时返回 `effect_unknown`，冻结后续写入，必须先重新观察和核对。新编号也不得自动绕过核对。去重记录不含截图或输入正文，建议最多 24 小时、每设备 16 MiB；不淘汰有效期内仍在执行的编号，满额拒绝新写入。过期授权下的旧批次不再接受。
3. 控制消息优先、动作串行、等待可中断。每 5 秒探活，断线即撤权，静默失联最迟由 15 秒本地期限兜底。停止时清空未发步骤，释放助手持有的按键、鼠标及捕获资源。已进入应用的动作可能无法撤销；不能把“已请求停止”显示成“已停止”。
4. 新连接先协商版本、能力和新代次，允许原授权用户按编号只读查回执，不恢复输入权。不把重连等同于重新配对，不自动唤醒 Agent。断线前没有操作时无须重开对话。


## 6. 性能与推出门槛

下列为设计目标，不是测速成绩。对同一台目标机、同一构建、同一模型配置、同一初始界面做三组对照：A 本机运行同一个执行器；B 远程逐步截图和点按；C 本设计。先用固定计划隔离模型抖动，再用相同任务对比真实 Agent 全流程。使用授权测试电脑，串行执行，不批量创建 Agent 对话。分别记录首次连接、热连接、模型耗时、设备执行、传输、图像编码及工具回执耗时；从提交到验证结束测端到端时间，不能把应用本身等待算成网络成本。

| 验收场景 | 要求 |
| --- | --- |
| 已绑定、控件完整的六步设置流程 | 1 次 run、1 次命令往返、0 张图回模型；未知窗口允许先做 1 次 inspect。心跳不计，后台取图及所有网络字节另计。 |
| 窗口化游戏 | 本地等待指定测试事件，返回同一时刻的日志和画面。动画帧不逐帧发模型；视觉不明才追加局部图。需要逐帧精度的输入使用游戏测试接口。 |
| Cubase 工程副本 | 优先使用已确定的走带命令；本地验证播放位置推进、停止后稳定。不以一张截图或“快捷键已发送”判定成功。不能把一次切换键当作幂等的停止命令。 |
| 两个账号、两个任务 | 同一桌面不交错输入；验证窗口重建、DPI 变化、用户急停、切用户、丢回包、设备和 Host 重启。零越权、零重复副作用、零假成功；故障必须可停止、可核对。 |

每个可重复的固定流程至少 30 次热运行，单列冷启动与失败，报告 p50、p95、成功率、模型决策次数、跨机往返、两端峰值内存、磁盘及原生历史增量。**建议通过线**：同局域网、已连接、无图批次 C 相比 A 的配对耗时增量 p95 ≤ 100 ms 且不增加模型决策；控件场景 C 相比 B 的模型决策次数和传输字节中位数分别减少 ≥ 50% 和 ≥ 80%，成功率不低于基线。单列视觉场景图像取回耗时，不能通过少检查来达标。额外模拟 50/150 ms RTT；无图批次延迟应只随一次往返增加。若性能目标未达标，先定位等待、取树、序列化或模型耗时，再决定优化位置。

按序交付：**Windows 只读配对和目标识别 → 单次可验证写入、急停和断线核对 → 本地批次及两类真机工作流 → Mac 与其他引擎**。任何越权、串台、重复发送或停不下来都阻止开放控制。首版不自动更新桌面引擎，不承诺实时视频或与 Skydive 等速。

## 7. 哪些开源实现改变了设计

以下为 2026-12-15 查阅的固定源码或官方文档。日期指采样提交日期，不代表功能发布日期；只借鉴机制，不把外部项目测试当成本产品实测。

| 项目 | 采纳与取舍 |
| --- | --- |
| [ReMCP · 12-15](https://github.com/getremcp/remcp/blob/2ecfb13cf6e61937c1e129b5dcffe36abe268434/packages/client/src/agent-relay-connection.mjs)、[SelfHostDesktopMCP](https://github.com/andyching168/SelfHostDesktopMCP/blob/0d67f39aef13ce8253e9a2b7a376e9799a465d22/README.md#L3-L11) | 设备主动连接、受控重连，分离客户端 MCP 与设备链路。只传桌面计划，沿用 PI Coffee 身份与 Host，不引入第三方托管。 |
| [AgentUplink · 12-14](https://github.com/andymac4182/agentuplink/blob/4dc46f031ae8c38bebc859b5c676f5a8fb39cc13/README.md#L7-L58) | 参考设备主动 mTLS、控制与数据分离；该说明中独立 CUA 仍在规划，不当成现成引擎。 |
| [Desktop Touch MCP · 12-14](https://github.com/Harusame64/desktop-touch-mcp/blob/496692dc69767463ac2ec2a3588ee8d41d195f95/src/tools/macro.ts)、[短期引用](https://github.com/Harusame64/desktop-touch-mcp/blob/496692dc69767463ac2ec2a3588ee8d41d195f95/src/engine/world-graph/lease-store.ts) | 宏批次、过期引用；本设计另外绑定窗口代次及用户授权，拒绝跨桌面重用。 |
| [pi-agent-computer-use · 12-12](https://github.com/alexshpunt/pi-agent-computer-use/blob/f0e7d7998e9bd6258dac91602d4bd3fad888d7a5/src/windows-ssh.ts#L7-L13)、[动作回执](https://github.com/alexshpunt/pi-agent-computer-use/blob/f0e7d7998e9bd6258dac91602d4bd3fad888d7a5/docs/semantic-actions.md#L5-L15) | 分离远程命令和交互桌面，区分送达与生效。保留语义，连接改用 WSS。 |
| [Codex Code Mode](https://github.com/openai/codex/blob/f03392deb3fbe16306b951378896e81e5c55b6e4/codex-rs/core/src/tools/code_mode/delegate.rs#L535-L558)、[OpenAI Computer Use](https://developers.openai.com/api/docs/guides/tools-computer-use) | 借鉴嵌套调用、取消和动作组结束后检查；公开 API 示例与 Codex 桌面内部实现分开看。只允许受限计划。 |
| [Grok Build 官方 MCP 桥](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/common/xai-computer-hub-mcp-adapter/src/bridge.rs#L1-L28)、[结构化结果去重](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/common/xai-tool-runtime/src/mcp_structured_content.rs#L1-L28) | 工具按会话绑定，同一结果不同时发大段文本和等价 JSON。 |
| Grok 社区插件 bo-516：[观察](https://github.com/bo-516/computer-use/blob/0cc9b4bb418ad4adc7b39281f578a7346208d406/servers/grok-computer-mcp/src/grok_computer_mcp/handlers/observe.py#L51-L82)、[变化](https://github.com/bo-516/computer-use/blob/0cc9b4bb418ad4adc7b39281f578a7346208d406/servers/grok-computer-mcp/src/grok_computer_mcp/observe/diff.py#L97-L146)、[等待](https://github.com/bo-516/computer-use/blob/0cc9b4bb418ad4adc7b39281f578a7346208d406/servers/grok-computer-mcp/src/grok_computer_mcp/handlers/wait.py#L60-L109) | 用文本、对话框变化和本地等待决定是否补图。该插件并非 xAI 官方桌面驱动。 |
| [Oh My Pi · 12-15](https://github.com/can1357/oh-my-pi/blob/d38b8d5e20f9ebeaf2892fef4054d8edc92c2576/docs/computer-use.md#L69-L75)、[最新主线 WGC](https://github.com/can1357/oh-my-pi/blob/d38b8d5e20f9ebeaf2892fef4054d8edc92c2576/crates/natives/src/desktop/win32/wgc.rs) | 常驻 worker、串行执行与等待。上游新增原生截图路径值得与已有 Python 辅助进程对照；[我们锁定的 19.4.3](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/package.json)不自动获得主线能力。 |
| [Microsoft HCU](https://github.com/microsoft/Hybrid-Computer-Use/blob/3dce91a97018837ea4bf5522924e6851ec2cb4a0/docs/MCP.md#L615-L658)、[Playwright](https://playwright.dev/docs/actionability)、[Windows UIA](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-cachingforclients) | 结合批内等待、首错停止、差异回执和属性批读；HCU 支持最多 64 步，我们先用更短批次。 |
| [Peekaboo · 12-13](https://github.com/openclaw/Peekaboo/blob/67080734f7e5b18527092e284fcdb2f8b013c0dd/docs/permissions.md#L61-L77) | Mac 通用能力优先评估已授权的 GUI Bridge；Logic Pro 保留专用路径。 |


---

<a id="research"></a>

# PI Coffee Desktop Runner 选型与验证方案

> **后续设计已调整传输方案。** [Desktop Runner 设计提案](#proposal)采用服务器单端口、设备主动连接和目标机批次执行。下文的 SSH 短命令方案保留作对照，非当前推荐的桌面通道。

2026-12-15 · 调研及选型建议，非上线记录。Server 以 [GitHub 与 Gitea 一致的主线 a9b18d9](https://github.com/awangs1986/pi-coffee-server/tree/a9b18d931a7c715fc8ffdf532203ec5e967741fb) 为准；`pi-computer-use` 引用的是内网 Gitea 上的固定提交。未连接用户设备、安装软件或执行桌面操作。下文的验收项均待实测。

## 决策

**保留 Linux Host 上的原生 Codex CLI 和 SSH 工作流。自写桌面桥接程序，Windows 优先封装已有的 [pi-computer-use v4](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/README.md)，Mac 先验证 [Peekaboo GUI Bridge](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/docs/permissions.md#bridge-and-subprocess-runners)。** 先让模型可靠看见指定窗口，再开放受控动作。暂不分叉 Codex，不重写整套截图、辅助功能和键鼠驱动。

**先做一个 Windows 验证版本。** 保留原有编译和文件传输路径，模型只在调试需要时向桌面助手请求窗口信息。对一次游戏故障排查，首个有用的交付物是同一时刻的目标窗口截图、构建号和客户端日志。对 Cubase，首个可验证的动作是在工程副本上启动和停止播放，并读回播放位置。两个场景都不需要先重建模型循环或语音界面。

首版不承诺实时语音、持续视频、后台玩游戏或 Skydive 的响应速度。以“从请求到拿到可核对结果”为计时单位，分开记录首次启动、后续操作、截图传输和模型耗时。只有在同任务复测表明 SSH 建连占主要时延时，才增加持久双向通道；不为未经测量的瓶颈改动所有 SSH 操作。

## OpenAI 公开了哪些接口

| 路线 | 公开证据与判断 |
| --- | --- |
| Skydive | [12 月 14 日公告](https://openai.com/index/meet-skydive/)和[使用说明](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac)描述了 macOS 版 ChatGPT 桌面应用的语音、文字和屏幕标注体验，公告将 Windows 列为后续计划。可借鉴随时停止和可见反馈。 |
| Computer Use 与远程连接 | [产品说明](https://learn.chatgpt.com/docs/computer-use)给出了桌面端 Any App 或插件入口。Windows 使用已解锁的前台桌面，Mac 需录屏和辅助功能权限。[官方远程连接](https://learn.chatgpt.com/docs/remote-connections)能使用已配对电脑的 Computer Use。该文另述的 SSH 项目连接由桌面应用经 SSH 启动远端 Codex app server，执行项目文件和 shell 操作。两条路径都没有给出从现有 Linux CLI 取得任意远端桌面控制句柄的接口。 |
| 开源 Codex | 核对 [rust-v0.177.4 发布物](https://github.com/openai/codex/releases/tag/rust-v0.177.4)、[源码树](https://github.com/openai/codex/tree/50c90d2e9294930c2a5ee77eb106498f1e2a096e/codex-rs)、[CLI 命令分派](https://github.com/openai/codex/blob/50c90d2e9294930c2a5ee77eb106498f1e2a096e/codex-rs/cli/src/main.rs#L168-L182)和[应用访问配置](https://github.com/openai/codex/blob/50c90d2e9294930c2a5ee77eb106498f1e2a096e/codex-rs/config/src/computer_use.rs#L9-L35)。可复用 [Apache-2.0](https://github.com/openai/codex/blob/50c90d2e9294930c2a5ee77eb106498f1e2a096e/LICENSE) 范围内的 CLI、MCP 和策略结构。[exec-server](https://github.com/openai/codex/blob/50c90d2e9294930c2a5ee77eb106498f1e2a096e/codex-rs/exec-server/README.md)负责进程、文件与传输；应用清单和桌面应用启动命令本身不执行截图或输入。 |
| Responses API | [Computer use](https://developers.openai.com/api/docs/guides/tools-computer-use) 支持把模型和开发者管理的桌面连接起来。OpenAI 确有可改写的 [MIT 示例](https://github.com/openai/openai-cua-sample-app/blob/6dd34b40acc1d002696ccd41aaf0a1f2f2be290c/LICENSE)，其中 [Python worker](https://github.com/openai/openai-cua-sample-app/blob/6dd34b40acc1d002696ccd41aaf0a1f2f2be290c/python-app/app/desktop/worker.py#L151-L169) 使用 PyAutoGUI。[README](https://github.com/openai/openai-cua-sample-app/blob/6dd34b40acc1d002696ccd41aaf0a1f2f2be290c/README.md#L5-L11)明确区分示例与产品内部实现。整套接入要增加 API 调用和另一套执行循环，当前优先保留原生 CLI。 |

**本次能确认的 CLI 扩展点是自有 MCP。** [Codex MCP 文档](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)说明 stdio 与 Streamable HTTP，[配置表](https://learn.chatgpt.com/docs/config-file/config-reference)列出工具筛选项。[插件文档](https://learn.chatgpt.com/docs/plugins)区分通用插件和桌面专用插件。再核对 OpenAI 的[公开插件示例范围](https://github.com/openai/plugins/blob/b81fd9eb0c96f5cfa06cab4479560bdec4c52592/README.md)、[默认目录](https://github.com/openai/plugins/blob/b81fd9eb0c96f5cfa06cab4479560bdec4c52592/.agents/plugins/marketplace.json)及 [API 登录目录](https://github.com/openai/plugins/blob/b81fd9eb0c96f5cfa06cab4479560bdec4c52592/.agents/plugins/api_marketplace.json)，未找到官方承诺可独立部署到目标机、由第三方 Linux CLI 通过 SSH 调用的 Skydive 或 Computer Use MCP。示例目录并非全量产品清单，结论仅限这些公开接口。将来若官方提供有版本、许可和远端会话约定的独立执行器，可按下文同一验收标准复评。

## 复用边界

### Windows 先用现有引擎

[pi-computer-use 的 6183e53 版本](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/package.json)已经把 Oh My Pi 19.4.3 包成 stdio MCP，运行依赖为 Bun 1.4.4 及以上，使用固定的上游 npm 发行包，本地附有[源码来源说明](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/vendor/oh-my-pi/UPSTREAM.md)和 [MIT 许可](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/LICENSE)。[服务入口](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/server.ts#L79-L129)提供结构化 `computer` 和 Windows 专用的 `capture_window_wgc`。[Windows 辅助进程](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/windows.ts#L60-L72)按 HWND 请求图像或 OCR，指定 `bring_to_front: false`，并报告最小化、窗口消失或捕获不可用。这个组合值得先在被遮挡的窗口化游戏上验证。

- **只读权限要落实到每次调用。** [服务代码](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/server.ts#L62-L101)按调用链计算读写属性。[上游方法表](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/vendor/oh-my-pi/packages/coding-agent/src/tools/computer/call.ts#L15-L94)在同一工具里允许按键、打开应用和剪贴板访问。只筛选 MCP 工具名仍过宽。首版由桥接程序构造调用，限定目标、方法和参数，不接受任意链，关闭脚本、剪贴板和全屏抓取。
- **能截图不代表能点击。** [v4 使用约定](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/README.md#L26-L42)明确区分 WGC 图像坐标和原生输入坐标，也说明默认拒绝自动前台接管，独立服务没有交互审批。优先使用新鲜的辅助功能元素引用。需要物理输入时，先获授权并在同一桌面重取原生帧，校验目标、焦点、缩放和几何变化。需要接管却无法取得授权时退回观察。
- **桌面进程留在已登录用户的会话。** Microsoft 的[交互式服务说明](https://learn.microsoft.com/en-us/windows/win32/services/interactive-services)建议用用户会话中的进程和受控进程间通信。对 [SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)，目标完整性级别不能高于调用者。SSH 认证成功后仍要检查桌面和目标可用性，锁屏、会话变化或权限不合时停止，不自动提权。

### Mac 先保留专用操作，通用桌面按需验证

Logic Pro 这类已有专用工作流的应用，优先用应用自身的工程、轨道和播放状态接口；只在缺少所需信号时补通用桌面观察。Mac 是第二阶段，不作为 Windows 试点的前置依赖。

v4 的[支持说明](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/README.md)列出 Windows 和 Linux。所附上游代码已有 [macOS AX 与输入模块](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/vendor/oh-my-pi/crates/natives/src/desktop/macos/mod.rs#L1-L18)、[ScreenCaptureKit](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/vendor/oh-my-pi/crates/natives/src/desktop/macos/capture/screen_capture_kit.rs#L1-L4)及[权限归属检查](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/vendor/oh-my-pi/crates/natives/src/desktop/macos/permission.rs#L1-L45)。这值得做同协议试验，尚不足以宣称整个 v4 包已在 Mac 上可用。

在 macOS 15+ 上，首选验证 [Peekaboo v4.9.12](https://github.com/openclaw/Peekaboo/releases/tag/v4.9.12)（[MIT](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/LICENSE)）。其[权限说明](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/docs/permissions.md#L21-L32)和 [SSH 专节](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/docs/permissions.md#L61-L77)指出，后台进程即使探测到权限，也可能只抓到壁纸。让同一用户按需运行的 CLI 显式选择已启动的 [GUI Bridge 本地套接字](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/docs/bridge-host.md#L9-L34)，沿用其[调用方校验](https://github.com/openclaw/Peekaboo/blob/80110f0e0a1fadba580446983150d4e49a93e17f/Core/PeekabooCore/Sources/PeekabooBridge/PeekabooBridgeHost+Clients.swift#L225-L266)。按 Apple 的[屏幕录制](https://support.apple.com/guide/mac-help/mchld6aa7d23/mac)和[辅助功能](https://support.apple.com/guide/mac-help/mh43185/mac)说明核对实际授权进程。以读取目标窗口中的已知文字或图案作为成功条件。

### 外部候选与切换条件

| 候选 | 适用场景与限制 |
| --- | --- |
| [CursorTouch Windows-MCP v0.9.1](https://github.com/CursorTouch/Windows-MCP/releases/tag/v0.9.1) · [MIT](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/LICENSE.md) | 用于常规 Windows 应用的 UIA 和多屏截图对照。[登录任务实现](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/src/windows_mcp/__main__.py#L1101-L1168)已有按用户登录触发的低权限计划任务，默认回环 Streamable HTTP，安装命令只传输协议、地址和端口。[截图参数](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/src/windows_mcp/tools/snapshot.py#L43-L82)中的 `display` 和 `region` 选显示器和矩形，不能据此选择另一登录会话，也不保证取得被遮挡窗口的内容。[上游限制](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/README.md#L1075-L1083)明确不支持玩电子游戏。 |
| [Microsoft winapp CLI v0.8.0](https://github.com/microsoft/winappCli/releases/tag/v0.8.0) · [MIT](https://github.com/microsoft/WinAppCli/blob/696222f72e80c669671845bd6c7b0286eefab987/LICENSE) | 若 v4 在标准控件上不稳定，先用 [`winapp ui`](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/ui-automation) 对照检查、调用和回读。它也有 [WGC](https://github.com/microsoft/WinAppCli/blob/696222f72e80c669671845bd6c7b0286eefab987/src/winapp-CLI/WinApp.UIAutomation/Capture/WgcWindowCapture.cs)，但[截图命令](https://github.com/microsoft/WinAppCli/blob/696222f72e80c669671845bd6c7b0286eefab987/src/winapp-CLI/WinApp.Cli/Commands/UiScreenshotCommand.cs#L58-L76)可能还原窗口或切到前台，不宜默认用作无干扰采集。 |
| [Microsoft Research Hybrid Computer Use v1.0.1](https://github.com/microsoft/Hybrid-Computer-Use/releases/tag/v1.0.1) · [MIT](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/LICENSE) 与[第三方声明](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/THIRD_PARTY_NOTICES.md) | 若双端维护成本成为主要问题，再评估其 [AX、GUI 和每桌面守护进程](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/docs/CODE.md#L106-L137)。该版本仅发布 Linux amd64 制品，Windows 和 Mac 需[自行构建](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/docs/PLATFORMS.md#L58-L127)，Mac 部分操作用私有 SkyLight 接口，Windows [抓取屏幕像素](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/computer-use/native/windows/ComputerUse.Windows.Runtime/NativeDesktop.Capture.cs#L21-L45)。[`mcp --attach`](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/computer-use/internal/transport/mcp_attach.go#L12-L28)使用固定的 `mcp` 会话且[连接失败会尝试启动进程](https://github.com/microsoft/Hybrid-Computer-Use/blob/00eaeebe8ac0d275e46f875bdb5347e5f326faa1/computer-use/internal/transport/daemon_client.go#L36-L49)，跨 SSH 接入仍需确认进程所在桌面和任务隔离。 |

Windows-MCP 对照试验应由受控启动器给 `serve` 传 [`--tools` 或 `WINDOWS_MCP_TOOLS`](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/src/windows_mcp/__main__.py#L682-L696)。例如只选 `DisplayInventory,Screenshot,Snapshot`，[源码仍保留 `ControlStatus`](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/src/windows_mcp/__main__.py#L539-L555)。禁止调用方提供 [`save_path`](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/src/windows_mcp/tools/snapshot.py#L107-L136) 或任意采集范围。其[控制倒计时](https://github.com/CursorTouch/Windows-MCP/blob/56c1a83e436abb7dd5c017d8b013c20dc8a6f3d3/README.md#L713-L724)在无人应答时会取得控制权，不能替代用户的明确授权。

## 接入与验收

沿用[当前 Host 分工](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/architecture/topology.md)、[用户明确触发 SSHME 的约定](https://github.com/awangs1986/pi-coffee-server/issues/42)和[凭据隔离要求](https://github.com/awangs1986/pi-coffee-server/issues/17)。第一版建议按以下路径工作。

```text
原生 Codex CLI → Linux 侧按任务授权的桌面 CLI → 已授权 SSH 短命令
  → 目标机同用户本地 IPC → 已登录桌面的助手 → v4 子进程或 Peekaboo GUI Bridge
  ← 小型结构化结果和图像引用，按需取回目标窗口图像
```

由用户在目标桌面按需启动助手。让助手维持本机引擎状态，SSH 每次只发送一个请求并取回结果。关闭助手即可停止新调用，默认不新增网络监听、登录任务或全局 MCP。目标机内部可直接使用 v4 的 MCP；Linux 上是否给 Codex 增加专用 MCP 工具，是独立的第二步。

### PI Coffee 侧：把「连接成功」拆成三件事

| 判据 | 现有证据与缺口 | 推荐接法（尚未实现） |
| --- | --- | --- |
| 选对电脑 | [Host 按账号选管理器，再按对话定位 SSHME](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/server.ts#L693)；[Web 命令](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/public/sshme.js#L1)和[现行约定](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/sshme.md#dispatch-and-agent-guidance)要求显式请求。[配置测试服务器](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/test-runners.md)是另一套记录。 | 先在现有 `/sshme` 确认页明确选「仅命令 / 查看窗口 / 允许操作」。Host 固定本次账号、任务、目标及权限；保存过连接不等于长期允许桌面控制。普通 Chat、Fork 准备、其他对话一律不自动挂载。 |
| 连到正确桌面 | [Runner CLI](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/runner-cli.ts#L5)只有 list、exec、upload、download。[SSH 实现](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/runner-ssh.ts#L10)清除端口转发，且[执行器](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/runner-ssh.ts#L34)忽略 stdin、进程结束才返回、stdout + stderr 合计限 1 MiB；[MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio)则要求双向收发。 | 先用短命令取状态和小回执。登录桌面中的助手持有 v4 子进程和引用，SSH 端仅请求它做一次有界操作；不得每次点按都重启 v4。图用现有文件通道按需取回。**不**放宽全局上限，不需要开放新的入站端口。 |
| 模型能用，操作可核实 | [原生 Codex 适配器](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex-adapter.ts#L191)启动时会注册本地 MCP，[准备阶段](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex-adapter.ts#L349)另行禁用工具。可参考 [peer-tool](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/peer-tool.ts#L28) 的接法；它是另一项功能，不共享授权。 | 第一阶段由明确请求携带桌面 CLI 使用说明，模型通过现有命令工具操作，先不要求原生会话热加载。第二阶段如有必要，才把相同能力包装成 Codex 可用的本地 stdio MCP，并验证已启动对话如何在安全边界生效和撤销。无需 fork Codex，也不更换模型登录方式。 |

**截图预算也是成功条件。** [Codex 转换器](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/src/host/codex/translate.ts#L87)会把 MCP 结果序列化成文本；[精简模式](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/conversation-delivery.md)只影响显示，不能保证原生记录变小。[主线 Fork](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/task-preparation.md#large-fork-evidence-100)还有单页 32 MiB、累计 256 MiB 的证据预算。首版建议优先返回窗口与控件摘要，仅在视觉判断需要时把限尺寸的目标窗口图交给模型；原图和连续帧不内嵌到命令回显。最终证据经[任务文件通道](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/spec/task-storage.md#ownership-and-layout)交付；临时图按总字节、数量和到期时间清理。验收时同时量原生历史增量与两端磁盘增量，不能只看 Web 流量。

[Codex App Server 官方协议](https://learn.chatgpt.com/docs/app-server)支持 `config/mcpServer/reload`（从磁盘重载并为已加载会话排队刷新）和带 `threadId` 的 `mcpServerStatus/list`。前者不是“只给这一个对话授权”，后者才可用于核对工具是否对具体对话可见。实验性 `dynamicTools` 还可能随线程元数据恢复。建议不要通过改所有用户共用的配置来切换桌面能力；**工具可见性与执行授权分开检查**。

### 如何拆分实现

- **目标机：** 在 `pi-computer-use` 旁增加独立启动器，持有一个桌面任务的 v4 stdio 会话。Windows 先由用户在正常桌面启动，通过本机 IPC 接收请求；如需免手动启动，再评估[只在用户已登录时运行](https://learn.microsoft.com/en-us/windows/win32/taskschd/principal-logontype)的交互任务。不能假定 SSH 进程与桌面进程处于同一登录会话；[命名管道权限](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights)与任务配对都需验证。若无法把请求绑定到已确认的桌面就停止，不能猜当前活动用户。
- **Linux 端：** 在 Server 侧做独立桌面适配模块，复用 SSHME 连接选择。首版只给出 `status → inspect → capture → release`，验证只读后才增加 `act → inspect`。能力按登录会话和目标窗口授权，窗口重建后旧引用失效；停止、断开和超时撤销桌面输入权，不终止普通 Agent 任务。建议与[独立插件先例](https://github.com/awangs1986/pi-coffee-server/blob/a9b18d931a7c715fc8ffdf532203ec5e967741fb/docs/adr/0025-independent-completion-speech.md)一致：Host 管路由和授权，引擎版本由桌面项目独立维护，Web 不代理持续视频。关闭插件后原有 SSH 命令仍可用。
- **别重复引入 Windows-MCP。** v4 的 [WGC/OCR 支持](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/computer-use/windows.ts#L19-L28)已经调用现有 Python 服务，后者[固定使用 Windows-MCP 0.9.0](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/server/requirements.txt)。对照试验的上游 0.9.1 不是当前依赖，不原地覆盖。[历史 v3.2 验证记录](http://gitea:3000/awangs/pi-computer-use/src/commit/6183e537991461c951f8e855e84f4f2482e9abce/handoff.md#L24-L38)包含遮挡抓帧与最小化结果，不能当作 v4 经 SSH 接入 PI Coffee 的验收证据。

### 真机验收顺序

| 阶段 | 进入下一阶段前必须拿到的证据 |
| --- | --- |
| 1. 只读观察 | 对照同一目标的正常、被遮挡、最小化、双屏不同缩放及窗口重建状态。在用户授权的测试窗口显示变化标记，证明截图来自该窗口及当前时刻。遮挡时不得返回遮挡者，无法验证时明确报不可用。记录耗时、图片大小及模型实际读到的标记。 |
| 2. 单步操作 | 将短时控制权绑定到用户、任务、设备、桌面会话和目标进程及窗口。同一桌面只许一个任务输入。窗口或焦点变化、锁屏、手动停止和授权到期后拒绝新动作。记录操作编号，模拟回包丢失和重连，结果未知时先重读状态，禁止自动重放动作。 |
| 3. 场景闭环 | 在窗口化游戏的测试构建复现一个菜单或画面故障，截图和日志能定位同一事件。连续时序操作交给引擎测试接口。Cubase 使用工程副本，核实实际版本和键位，优先用已配置的 [MIDI Remote](https://www.steinberg.help/r/cubase-pro/15.0/en/cubase_nuendo/topics/remote_control/remote_controlling_c.html) 或[走带快捷键](https://www.steinberg.help/r/cubase-pro/15.0/en/cubase_nuendo/topics/key_commands/key_commands_transport_category_c.html)，验证播放位置先推进再停止。截图不能验证声音，涉及混音时另验[导出音频](https://www.steinberg.help/r/cubase-pro/16.0/en/cubase_nuendo/topics/export_audio_mixdown/export_audio_mixdown_r.html)。 |
| 4. 接入原生工具 | 用两个用户和两个任务交叉验证权限、图像归属、断线恢复和撤销。核实工具输出、截图预览和用户停止均生效。任何越界取图、误操作、重复输入或不可停止都阻止开放控制，保留已验证的只读路径。 |

若只有某个应用缺少可读控件，先补该应用的专用接口。只有目标捕获、权限判断或输入可靠性在同一用例上持续失败，且现有替代项也不达标，才单独重写对应的系统适配模块。
