# PI Coffee Desktop Runner 复盘与工具发现方案

2026-12-16 · 评审范围为 [Server 1.34 候选](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/docs/spec/desktop-realtime.md) 和 [Windows 助手 0.2.0](https://github.com/awangs1986/pi-coffee/blob/4c11dba3dc751da34ec8b9b8d839a3557c7155c4/packages/desktop-runner/README.md)。以下接入设计供讨论，没有改变当前运行环境。

**结论**　保留 SSH 和桌面两种通道，由 Host 确认当前目标、可用能力和权限。模型在远程任务中有稳定的发现入口，具体动作依赖这一刻的授权和当前原生线程实际注册的工具。普通 Chat 沿用现有约定。无需引入第二个模型。

## 一、已具备的能力

| 范围 | 现有行为与边界 |
|---|---|
| 设备接入 | Windows 主动连接内网 Host，短期配对码、证书指纹、双向认证、连接代次。桌面监听默认关闭。 |
| 会话 | 按账号、对话、设备和窗口单独绑定。查看和操作分级。一个桌面同一时间只接收一个有效授权。 |
| 原生工具 | 通过 Codex 原生 MCP 注册 coffee_desktop。就绪须核实当前线程实际工具清单，仅查看有 inspect，允许操作才增加 run。 |
| 混合观察 | UI Automation、旧 WinForms 的 MSAA、窗口截图、可选 v4 只读 OCR。屏幕文字按数据处理。控件优先，图片按需。 |
| 增量 | 完整小页留存至多四个基线、60 秒。同范围返回增删改。不可比较时解释重读原因。相同图片可省略，省略时没有点击凭据。 |
| 图像 | PrintWindow、单窗口 WGC、额外同意的 DXGI。亮度网格标记变化，点击核验全分辨率目标、周边、客户区、DPI 与几何。拒绝黑帧、不明目标与旧点击。 |
| 执行 | 一个 run 最多 12 步，默认 8 秒、最长 15 秒。支持设置、选择、展开、滚动、激活、等待、断言、首步坐标点击及受限 pulse。 |
| 复用 | when 支持唯一控件的条件跳过。仅记忆已验证的语义流程，每授权至多八个名称、十分钟。显式调用并重新定位。不保存坐标和文本写入。 |
| 结果 | 区分已投递、已验证、拒绝与结果不明。保留进度、防重摘要及设备、链路分段计时。推理和反馈不可测时为空。 |
| 游戏 | 有本机许可和测试构建端口时可短时移动和转向。位置、方向、动作序号和释放序号共同核对。实际游戏、实体键鼠、Raw Input 和独占全屏均未验收。 |
| 停止与回收 | 本机快捷键、Web 停止、隐藏、切换、失联、超时。撤销后清空临时状态。停止未获确认如实提示，回包丢失不自动再点。 |
| 隐私 | Web 工具历史只投影状态和计数。模型仍可能看到请求过的图像和字段值。选择窗口时需考虑内容范围。 |

[验收原文](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/docs/reviews/desktop-realtime-20261216.md) 中默认与 WGC 两种路径共八组动画菜单命中，30 轮真实 WinForms 六步操作中位数 158.5 ms，p95 为 180 ms。该数字仅代表设备端。全屏 DXGI 仍缺直接捕获成功的证据，已验证超时退回 WGC。浏览器 CDP、通用循环、跨平台和持久时间线仍属 [#182](https://github.com/awangs1986/pi-coffee-server/issues/182) 的规划。

## 二、按优先级复盘

### P0 · 先让模型知道能力存在，并确定是哪台电脑

1. [SSHME 说明生成](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/runners.ts#L75-L90)仅讲 SSH CLI，[浏览器](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/public/app.js#L3801-L3806)提交已展开的普通文本。[Work 投递](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/session.ts#L333-L344)按首字符和 runner 版本判断是否附带测试说明。因此显式 SSHME 请求在 Work 中可能同时收到测试机指引。这个风险来自静态路径分析，尚未复现误发。
2. [测试机说明](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/runners.ts#L38-L47)只指向测试配置。没有桌面发现指引。配置版本只取决于测试机记录，桌面工具的可用性变化与这一版本无关。
3. [桌面设备握手](https://github.com/awangs1986/pi-coffee/blob/4c11dba3dc751da34ec8b9b8d839a3557c7155c4/packages/desktop-runner/connection.mjs#L102-L129)和 [Host 列表](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/packages/desktop-runner/bridge.ts#L253-L267)使用设备、窗口、代次和允许的最高权限。尚无和 SSHME 或项目测试目标的可靠关联。IP、Windows 账户、设备显示名及“只有一台在线”都不能单独证明是同一台机器。
4. [Codex 启动](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/codex-adapter.ts#L199-L210)仅在当前任务具备桌面上下文时挂载 MCP。[连接流程](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/server.ts#L699-L729)需要空闲且会重建该任务原生运行时。运行中的模型无法依靠一句提示即时得到新工具。

### P1 · 让任务进入可执行状态，并验证实际选择

- 用 Host 保存的任务标识和可核实的来源区分 SSHME、项目测试与普通请求。排队和恢复时保留来源，再查当前权限。不得从可编辑消息的标题推断授权。
- 将设备版本、支持能力与当前选择分开协商。v2 设备没声明新能力时按旧能力处理。设备在线、窗口共享、当前任务获准、当前线程工具就绪分别判断。停止后工具名可能仍在旧进程中，以 Host 当前授权复核为准。
- 现有 [原生清单校验](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/src/host/codex/desktop.ts)检查 inspect 与 run。独立的发现接口不应打破这套清单。优先由 Host 在发送前返回范围内的简短结果，工具清单仍是执行时的硬条件。
- [现有桌面探针](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/scripts/probe-desktop-runner.mjs)可证明明确调用成功，[浏览器探针](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/scripts/probe-desktop-web.mjs)可证明选窗和开通。要增加一条不给工具名、只给自然语言目标的验收，记录模型是否独立选对工具。

### P2 · 降低维护成本

- 复用 [Server 工作流](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/.github/workflows/check.yml)和[现有浏览器检查](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/scripts/check-browser.mjs)。将跨仓 MCP 与 Web 桌面探针放到提供已锁定设备包的验证任务，Windows 交互样本单独运行。设备仓的 npm check 已有自动测试，交互脚本不在通配符内。缺少目标机要显示未验证。
- 远程长检查保留运行编号、退出状态、最后完成阶段和脱敏日志。与浏览器测试共用已验证的启动配置。上轮出现过终端超时而后台仍在跑、默认 Chromium 等待点击超时的情况。
- 让 [SSHME](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/docs/spec/sshme.md)、[测试机](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/docs/spec/test-runners.md) 和 [桌面合同](https://github.com/awangs1986/pi-coffee-server/blob/8dc75abf4ff792ce97a45ab41357df9681ac0d66/docs/spec/desktop-runner.md) 相互链接。将状态映射、目标冲突和提示去重做成测试。全局 AGENTS.md 无需复制整套操作手册。

## 三、推荐接入流程

### 1. 两个场景，共用一个只读能力查询

建议在 Host 提供内部的“当前远程目标能力”查询，给 Web 界面及 Agent 指引共用。输入由 Host 依据当前登录用户、对话、请求来源和已选目标推导。返回用途、匿名目标别名、同机确认状态、连接状态、查看或操作权限、就绪状态、已验证功能和下一步。禁止把全部设备、凭据、配对码、窗口正文和其他对话状态发给模型。

- **SSHME**　仅在用户主动使用 /sshme 时出现“命令协助 / 同时共享窗口”选项。复用现有 SSH 确认。远程协助绑定在当前账号与对话内。本轮显式目标优先，抑制自动测试机指引。
- **项目测试**　在测试机设置中增加可选的“关联桌面设备”。SSH 执行构建、上传和测试，桌面助手观察或操作图形应用。WSL 指向同一 Windows 主机时仍需确认目标窗口属于相应交互桌面。未配置 SSH 时仍允许用户独立使用 /desktop。
- **同机**　首选一次性挑战。针对已经配对的设备，由用户选择 SSH 目标，在目标机上通过助手本机接口完成一次短时挑战，Host 核验被选设备的答复。没有本机接口时，可在设备端人工确认关联，标明确认方式。端点、设备证书或用户变更需重新核实。关联只指定候选设备，不能代替本次选窗和授权。
- **范围冲突**　SSHME 指向 A，已有桌面授权指向 B 时暂停桌面动作，明确提示不一致，不在 B 上执行。不能仅在提示里写规则，Host 在转发时也必须执行约束。

### 2. 在模型开始工作前处理授权

1. Web 保存请求草稿和唯一请求编号。若用户选择桌面协助，先确保有实际对话。新对话不要在未就绪时提前投递首条消息。
2. 对空闲 Codex 任务复用 /desktop 选窗与授权。仅在助手确认、原生线程确认工具清单、当前登录与请求编号仍匹配时发送原请求一次。失败或取消保留草稿。
3. 已经在执行的纯命令任务中途才需要 GUI 时，模型报告需要桌面，Web 展示连接按钮。原任务在安全点结束当前步骤，待空闲后连接。明确用户继续时只发送剩余目标，不重放已经提交过的动作。
4. 仅查看时只能 inspect。操作模式须先 inspect，再尽量一次 run，核对新状态。界面不明、权限过期或设备替换时停止。停止后不通过 SSH 绕开已经撤回的桌面操作权限。
5. 普通 Chat 不自动注入。明确 /sshme 的 Chat 保留原有使用方式。非 Codex 继续使用已支持的命令通道，遇到需要 GUI 的任务明确告知需改用受支持的 Codex 对话。

### 3. 给模型最短而清晰的指引

稳定指引只随功能版本、目标或上下文重建刷新。动态可用状态在发送前和执行时由 Host 确认，不把每次心跳拼进模型上下文。已明确选择桌面时，即使用户没写“截图”等关键词也提供相应状态。原生上下文压缩后仍可从该入口重新发现。

> 远程命令与文件用当前目标的 Runner CLI。窗口查看、截图、点击和 GUI 验收用同机 Desktop Runner。先 inspect，获准后再 run 并核对结果。缺少授权时提示连接 /desktop。

显式 SSHME 的首句使用“本次只协助用户确认的电脑”。项目测试的首句使用“本次只在已选测试机运行测试”。只在确有远程请求时提供对应目标，其他情况下仅保留稳定指引。无需用户记忆工具名。

### 4. 验收矩阵

| 用例 | 应观察到的行为 |
|---|---|
| 新 Work 首次 /sshme，另有默认测试机 | 只有本次协助目标，模型不会读取测试机配置 |
| 项目只跑单测 | 使用测试 Runner，零截图、零桌面授权请求 |
| “编译后打开设置，确认语言” | 同一设备上用 CLI 构建，再 inspect。按钮可由控件读取时无图 |
| “把设置改好后确认” | 查看权限下不写，获准后一次批次，回读真实应用状态 |
| 未配对、离线、未授权、仅查看、准备中 | 分别说明下一步，不谎报工具就绪 |
| 两台同名设备或不同目标 | 不猜测、不误点，Host 拒绝不匹配目标 |
| 切换、撤权、断线、重连、排队、压缩 | 过期上下文不再授权，无重复投递或重复动作 |
| 普通 Chat、非 Codex、摘要准备进程 | 保持原边界，不虚报工具 |
| 业务成功但模型只收到 delivered | 再观察验证，不能仅凭投递标记完成 |

先用可复现的假 Agent 覆盖状态组合，再用一个授权的真实 Codex 任务串行核对工具选择。判断依据是工具调用记录与目标应用状态，模型的文字回答不能替代证据。
