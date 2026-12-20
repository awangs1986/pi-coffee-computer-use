# Tool Registry 与 Desktop Runner 候选版操作说明

当前 SSH 主备制品、实测条件和回退见[SSH 运行说明](desktop-ssh-operations.md)。下方 WSS 制品和端口仅用于历史定位。新批次以[153 手册](../testing/tool-registry-153.md)为准。

对应 [开发方案](tool-registry-desktop-v1.md)、[规格](../spec/tool-registry.md)、[153 真机验收](../testing/tool-registry-153.md) 及 Server #208–237。本页只说明隔离环境中的候选接口。未获 153 正式通过，不进入发布流程。

## Host 如何选择工具

默认不开启。Host 启动配置 `PI_COFFEE_TOOL_REGISTRY` 接受精确的 `账号/任务=observe` 或 `账号/任务=control`，多项用逗号分隔。无通配符。重复项不启用。只在已审核的 Codex、Pi Work 任务配置。`control` 使写入能力可被发现，桌面仍需本轮授权和新观察。普通 Chat、旧会话、摘要及准备任务保留原边界。

`PI_COFFEE_TOOL_ISOLATION=on` 仅供隔离验收实例。Codex 禁用原生 Shell、嵌套执行、其他 MCP 与执行类插件。Pi 过滤活动工具，并在调用时复核。隔离 Work 可通过 `source.read` 在已知相对路径内读取及搜索源码，`source.edit` 只接受同一文件摘要下的单处字面替换。两项只在隔离配置内注册，限 Linux 工作区的受限文本文件，单个文件不超过 128 KiB，拒绝链接。未启用时，`runner.inspect` 明确返回 `localExecution=unverified`。宿主机测试禁令一直有效。客户端限制不能证明系统级隔离，不能保证任意第三方插件和未来 CLI 版本都受控。

检查时先发起 `search`，再将单个命中的 `handle` 和 `arguments` 送到 `call`。账号、任务、目标及控制权均由 Host 决定。按会话和轮次生成引用，结束时废止并取消未完成调用。远程命令和文件传输不依赖桌面进程。命令支持 Windows 和同一目标的 WSL。已知就绪检查只缓存 60 秒，配置变化即失效。

## 两个桌面执行入口

原入口仍使用 `coffee-032.zip`。候选主入口使用 `coffee-041.zip`，HCU 使用 `hcu-041.zip`。包随 Server 构建复制，路径和 SHA-256 在 `src/host/desktop/launch.ts`。设备源码位于 pi-coffee 的 `packages/desktop-runner`，设备提交 `3acb13cd7c9a072fc20d41c22ae7a6507e7ab844`。在设备仓执行 `npm ci` 后，用 `python3 pack-windows.py main.zip` 和 `python3 pack-windows.py spare.zip --hcu` 重建。不要把测试机上未核对的程序放入运行目录。

| 制品 | SHA-256 |
|---|---|
| 0.3.2 兼容包 | `5bc54dc2b0a89bc2c84c74531239475028b8eb7d04fd049318ce8273c29258a9` |
| 0.4.1 主包 | `10bfa1173177a4ebaa0529fd2937485992bf9fafb6c03ed7ea11eef05b367a7a` |
| 0.4.1 HCU 包 | `2ac0d8d00600f9b619ae43a5976b36f7ca4b6016e39c9f36bf25f36f4d91063d` |

`COFFEE_DESKTOP_ASSETS` 指向 Host 侧只读组件目录。主路径需要 `bun.tgz`、`omp.tgz`、`ompwin.tgz`，原始 npm URL、版本、归档和解包文件的校验值见设备仓 `omp-pin.mjs`。Bun 1.4.4 与 Oh My Pi 19.7.1 仅用于 Windows x64。缺少已准备的原生工作进程时，仅报告现有 Windows 驱动的已知能力。必须记录 `executor` 和 `runtime` 才能计为 Oh My Pi 证据。

主执行器采用 Oh My Pi 查询窗口和控件。缺少滚动量、选中、开关或展开状态时，由同窗口的 Windows UI Automation 返回可以核对状态的独立控件引用。只有候选版当前轮次的明确控制确认涵盖切换前台时，才允许单步 `focus` 在用户空闲至少 1.5 秒、观察以来未换窗且未发生新输入时请求一次切换。切换后需重新观察。旧版客户端、只读请求和 HCU 不获得该授权。

HCU 另需同目录下受限构建的 `computer-use-windows-provider.exe`。构建来源、入口替换、依赖和声明见设备仓 `hcu/build.md` 与 `THIRD-PARTY.md`。原生包不随引导 ZIP 传输。安装前核对 `components.ts` 的长度和 SHA-256。原生库与引导包均不应从工作区加载。

备用入口默认关闭。仅在已获准的隔离环境配置 `PI_COFFEE_HCU_BIND` 的私网地址与独立的 `PI_COFFEE_HCU_PORT`（默认 7444）。该监听端位于 Host。Windows 反向连接，复用已验证的 SSH 目标及本机急停面板，使用独立证书和进程。HCU 只提供窄范围 UIA 操作与只读窗口图，不暴露全桌面操作或混合物理输入。主插件失效后只在确认未派发、旧输入权已失效且原目标仍合法时，最多换一次备用重新观察。身份冲突、拒绝、锁屏、停止未确认或未知操作都不能自动换路。Web 对新的控制请求仍要明确确认。

## 验证与回退

只在配置的隔离 Runner 执行构建及测试。`npm run check -- --without-mishu` 走常规流程。`node scripts/probe-coffee-tools.mjs <codex>` 用真实 CLI 和回环模拟提供方，测 0、10、100 项扩展、重开及压缩。`COFFEE_ISOLATED_FIXTURE=designated-runner node scripts/probe-coffee-boundary.mjs <codex>` 用三个空负载文件标记验证限制。两项都不使用实际模型，不计正式得分。

`scripts/desktop-score.mjs` 只离线处理评测者私有记录。`sample` 生成随机种子材料。`score` 接受 `[{row,key}]`。`candidate` 需要冻结的 `version`、逐项 D/W/F 与 R00、R01 的 `rows` 和每个条件题的 `reviews`。`verdict` 另需 `native` 原生能力清单、`baseline` 的两次 A 资格记录、`unit` 和按序的 `trials`。两组必须有同版本的真实独立证据。计分器不能自行证明记录来源，评测者须比对原始事件和设备回读。严禁从模型输出生成通过标志。

隔离演练可经 Host 内部 `withdrawToolRegistry(user,id)` 停止单任务新请求、撤回两路授权并保留回执。未确认停止或结果未知时禁止重放。持久撤回需同时移除该任务的启动配置。空闲时重开原会话，复核兼容工具表、原目标、历史、配对和停止状态。保留已有包和其他用户会话。MISHU 继续停用，不参与专项检查。

### Windows 桌面升级验收补充

参照[执行方案](desktop-session-visual-plan-20261218.md)。候选资格表由原 28 项加 U240（会话变化）、U243（局部点击）、U244（双端静默）、U245（图片去向）共 32 项组成。每项都要版本一致、首试、独立且有唯一证据索引。四个新增项必须有 153 实机记录，不能用旧版、合成环境或重复记录代替。它们指向同一批已授权的设备材料，不再增加模型试验。A、B 的 R00、R01 与 N14、N15 要保留 score 导出的 proof。仅有 PASS 字样不能作为通过依据。

记录 N15 的独立同端毫秒数。stopDelayMs 介于 0 和 2000，enableDelayMs 至少 12000，observedAfterEnableMs 至少 5000。没有首步回显、未触发第二阶段或缺少计时均不计通过。拒绝后写入、停后输入或重复确认判严重失败。合并记录前由评测者核对独立事件，不能手工填充缺失证据。

回退按当前冻结版本分别从空闲、等待确认、已提交丢回执开始。登记 Server 与两个设备包的版本和摘要，记录新请求、旧写权与旧缓存命中数、未决编号、进程退出和其他任务状态。更换版本后旧证据只作历史参考。每条路径通过撤回、确认释放、恢复兼容版本和重新观察验证，任何未决操作不得重放。保留 0.3.2 兼容包，0.4.0 包留作候选历史制品。
