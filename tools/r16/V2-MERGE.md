可业务联调

# 给 PI Coffee V2 的 R16 合并建议书

**2026-12-29 传输修订，待实现。** V2 适配器优先调用 PI Coffee 的通用 LocalSend，失败后使用同一目标的原生 OpenSSH `scp`。再失败依次使用 SSH 二进制流、PowerShell 分块。按[接入架构与 C1 验收](../../ARCHITECTURE.md)核对。具体 LocalSend 调用接口待提供。以下 `f440cbd` 的安装与排障说明仅适用于当前单一 SSH 二进制流实现。

**[P3 运行时 CLI](../../ARCHITECTURE.md#cli)待实现。** Computer Use 团队交付 Host CLI 与设备端 CLI。V2 负责绑定已有目标和授权、传递取消信号、提供 SSH 单次命令通道并投递结果。外部 MCP 不可用时 Agent 可直接调用 Host CLI。双向 RPC 不可用时 Provider 可经 SSH 调用设备端 CLI。切换沿用同一操作账本，结果未明只查原号。当前 `f440cbd` 不提供这两项入口，不能据此签收 [P3-1、P3-2](TICKETS.md#cli)。

**建议先合并默认关闭的 Windows 适配器。** 只在隔离候选上指向 153，先用修复版 full 完成一次只读接入，再用同一套包开放获准的业务操作。暂时保留原默认版本。网页实测、个人协助隔离与真实回退尚未签收，当前不建议切换生产。

| 交接项 | 接收依据 |
|---|---|
| 源码 | [pi-coffee-computer-use · r16/integration](http://gitea:3000/awangs/pi-coffee-computer-use/src/branch/r16/integration) · [生成修复包的提交 f440cbd](http://gitea:3000/awangs/pi-coffee-computer-use/src/commit/f440cbd789f1926a6e33555f84f1bb025a5d450a/tools/r16) |
| 接口 | [公共类型](provider/index.d.mts) · [兼容映射](COMPATIBILITY.md) · [最小只读调用方](examples/consumer.mts) |
| 验收 | [双方共用清单](ACCEPTANCE.csv) · [153 自动化与首次网页失败](../../progress/153/r16/README.md) · [独立实机及修复记录](../../progress/153/r16/field.md) |
| 范围 | [原任务书](http://gitea:3000/awangs/pi-coffee-computer-use/src/commit/0aa419923f3481d3da7e3e901bc0b45161719c5a/docs/development/rust-computer-use-task-v1.md)及[后续接口分工](PLAN.md)。V2 文件名与旧版本按 [2.0.11 委托基线 ea1177b](http://gitea:3000/awangs/PI-COFFEEV2/src/commit/ea1177b365b832ac5d38ff132be7cc9400a78771/src/host/desktop-artifacts.ts)定位，接入时记录实际 Host 提交 |

## 一、建议在 V2 拆成两个可独立审查的改动

1. **依赖与只读接入。** 在 V2 的依赖锁、安装清单和 `src/host/desktop-artifacts.ts` 登记下表组合。保留旧组合，在 `desktop-provider.ts` 的 Windows 路由增加可关闭的适配器。只在明确选中的测试关系上启用，先以 `mode: 'view'` 打通版本握手、单窗与同名观察。关闭开关或缺少新包时，普通 SSH、文件和非桌面任务继续可用。Linux 与 macOS 维持现有路由。
2. **业务与收尾。** 在 `desktop-r10.ts`、`desktop-authority.ts` 和工具注册层接入现有授权、文档、显示、回执、报告和归还。按已授范围新开业务会话，重新观察取权。先完成下文 J1 和 J2，再演练撤销及整套回退。把默认切换留给单独的发布决定。

V2 只消费发行包，在自己的仓库兼容原有 `desktop-runner`、`createDesktopProvider`、`createReports`、`session.invoke` 等入口。无需合并本仓历史、复制内部源码或让独立包依赖 PI Coffee。Rust 负责窗口匹配排序、动作方法选择和单次调度，Cua 执行操作。Node 沿用 R14.1 的窗口身份、协议、账本、写锁、文件和进程核验。保留包内 Node、Cua、Rust 许可与第三方声明，依赖来源见[交付说明](DELIVERY.md)和 [Cargo.lock](rust/Cargo.lock)。

## 二、仅接收这一套修复包

通过私有制品渠道取得 `R16-full-f440cbd.zip`，解压后使用 `full-f440cbd/`。Host Node ≥ 22.19，Windows x64，设备 Node 26.14.0，Cua 0.84.1，协议 1，Provider 和助手均为 `0.16.0-rc.1`。原版和修复版的版本号相同，必须同时锁定构建号和摘要。旧 read、business 和 full 均不可混入。

| 项目 | 构建号或 SHA-256 |
|---|---|
| buildId | `5a8360d08c8e38d670bfa7d71aa6dd7c1ee97089e9dbe35510b96151e4fbca02` |
| 外层 ZIP | `78507dc345888faab6c617bea0bbf45b32cf0e024ca67414f06305dfa5394554` |
| `computer-use-provider-0.16.0-rc.1.tgz` | `b0e344f20b749760a2c026017e7f5c1ea641c2638b9fffef98953c64007936e3` |
| `computer-use-0.16.0-rc.1.zip` | `cac2f798160c8ae5917f2609eee7ab51b8ea438db58a2fad3266fdc4d8d4b884` |
| `release.json` | `0de23eec99ae29cff988aff3e25f79b3171783aee86aaef071a8523d99b8ebb5` |

在获准的隔离构建环境中，从本仓根目录运行[离线核对工具](check-pair.mjs)。把第一项路径换成解压目录。核对输出的 buildId，并保留 `pins.json`、`files.json` 和 `SHA256SUMS`。实际握手还要再次匹配该构建。

```sh
node tools/r16/check-pair.mjs /path/to/full-f440cbd full \
  f440cbd789f1926a6e33555f84f1bb025a5d450a \
  b0e344f20b749760a2c026017e7f5c1ea641c2638b9fffef98953c64007936e3 \
  cac2f798160c8ae5917f2609eee7ab51b8ea438db58a2fad3266fdc4d8d4b884 \
  0de23eec99ae29cff988aff3e25f79b3171783aee86aaef071a8523d99b8ebb5
```

## 三、适配器必须保留的行为

| V2 边界 | 接入方式与判据 |
|---|---|
| 工具与发现 | 从 `@computer-use/provider` 导入 `createComputerUse`。用 `provider.describe()` 发现能力，`session.status()` 查本地状态。沿用 Codex 按名授权和 Pi 的 search/call，只暴露 `desktop.status`、`desktop.inspect`、`desktop.run`。普通聊天不注入指导，不连远端，不增加用户配对步骤。 |
| 身份与权限 | 将 `current(binding)`、撤销用 `signal`、持久私有 `root` 和 `extensions` 绑定到同一授权。调用 `await provider.open({scope, task, generation, target: {domain, revision}, mode})`。旧 purpose 映射到 domain，保持原账本身份。按授权选择 view、background、control。账号、目标、权限和操作号由 Host 持有。 |
| f440cbd 现有通道 | 提供 `assets` 设备 ZIP 绝对目录、`execute(command, input, {context, signal})` 和 `launch(command, {context, signal})`。前者原样写入二进制并结束 stdin，返回 `{code, stdout}`，后者返回双向长连接。已有预备流可用 `channel` 代替这三项。首次合规 inspect 才准备，匹配则复用，不匹配时自动部署已锁定的兼容包。 |
| 选窗与输入 | `session.inspect({window})` 先只读。同名时按返回 ID 分别读，选定后用 ID 加 `requestControl: true` 重观。用最新 `result.view` 作为 base 调用 `session.run({base, steps}, operationId)`。后台优先，只有确认未派发且允许前台时才能改走前台。用户要求不打扰时禁止前台。 |
| 局部图 | 顶层 `image` 与对应 `result.frame` 一同交付。仅当图已送达且 `result.visual.clickable` 为真，才可用局部图内坐标点击。纯文本接收端设 `extensions.images: false`。 |
| 回执与重开 | 原样传递 `status/reason/phase/result`。顶层 ok 也可能只是 observed 或 delivered。保存需核实磁盘，重开需核实原路径及完整应用内容。专机用 `extensions.saveTarget(context, id?)` 提供受信路径，观察时 id 可省略。获准启动时使用 control 和 `allowLaunch`，确认保存及关窗后由 Host 调用 `reopen(saveId)` 和 `verifyReopenedText(saveId, {openedPath, ref})`。 |
| 断线与撤销 | 遇到 `effect_unknown` 或 `verify_only`，只在原绑定下用原号调用 `receipt`、`reconcile` 或 `resumeReceipt`。禁止自动补发、改用旧执行器再做、换机重试。撤销触发 signal，确认设备停止。 |
| 显示与个人协助 | 专机按现有授权接入 `extensions.display`。活动桌面直接复用，锁屏或断开时由 V2 经既有认证接回，核对原登录、外壳与客户端。只释放自建显示连接。个人协助隔离，不继承专机自动登录、文档证明、指定程序或进程管理权限。 |
| 报告与资源 | 用 `events/report`、`onEvent` 记录脱敏事实和 Agent 补报。用 `checkResources`、`onReminder` 提醒释放本任务资源。正常结束核对 `await session.close()` 的 confirmed、适用的 displayReturned 和资源摘要，保留原 SSH 关系。 |

## 四、先查网页入口，再做两项联合任务

此前网页首次观察返回 `inspect / desktop_ssh_failed / not_sent`，未取得握手。同期普通 SSH 可用，旧版目录有零字节临时 ZIP。**尚不能判断网页加载了哪一版，也无法据此判断是否发起 RDP。** 请按顺序记录实际 Host 提交、Provider 解析路径与摘要、目标别名和工作目录、设备 ZIP 名与摘要、准备阶段及握手。需要传包时，核对修复版 ZIP 的 62,926,890 字节、stdin 完成与 EOF、远端退出码和分阶段超时。命中复用时记录零传输。若确认加载了 R16，先查 [Provider 入口](provider/index.mjs) 的 execute 回调。回调抛错、返回的 code 不是整数或 stdout 不是字符串，都可能映射为同一错误。请在 Host 边界保留脱敏阶段与返回类型。

**真实样本摘要均来自 153 的原 full `772c767`，用于对照字段。** 该构建的 buildId 为 `19ed50ae660badd05fc10d9e0e86542699d71ac0973e529d7b99c3758cfa3946`。修复版接收时应匹配第二节的新值。

| 153 原包实测 | 脱敏结果 |
|---|---|
| 运行握手 | Windows，助手及 Rust 均为 0.16.0-rc.1，Cua 0.84.1，协议 1，两次握手命中原 full |
| 单窗只读 | 自绘窗唯一命中，`ok / observed`，`access=view`，`dispatch=not_sent` |
| 同名歧义 | `refused / ambiguous_window / not_sent`，返回两个不同 ID，按 ID 分别读到 B、A。关闭后旧 ID 返回 `window_changed` |
| 写入与归还 | B 后台中文改值 178 ms、提交 167 ms，文件逐字匹配，A 保持前台。400×220 局部图单击命中一次。接回原登录并锁回，最终 confirmed、displayReturned、retire.ready 均为真。7 个动作，0 个未决，相关进程残留 0 |

原套件 97/97。修复版仅补测停止确认 6/6、真实断开状态下拒绝且零派发、构建与双包核对，未重跑交互 GUI。首次显示归还曾出现 `display_return_unconfirmed`，原因尚未确定，短暂缺少身份信息时只等待并复核。仅 pwsh 的实机路径仍待验证。映射未知结果和停止可用[合成回执](examples/replies.json)、[丢回执用例](test/continuation.test.mjs)和[退役用例](test/retire.test.mjs)，与现场结果分列。

| 责任方 | 最少需要补的证据 |
|---|---|
| V2 · V1–V3 | 两个 Agent 普通消息零注入、零连接。专机、个人协助和普通 SSH 跨轮不串目标。自主发现工具，核对修复版握手、只读选窗和权限映射。可随联合任务取证。 |
| 双方 · C4/J1 | Codex 通过网页操作 153 的指定记事本文档，追加本次核对码，保存一次，只关目标文档，从原路径重开并报告末行。独立核对磁盘和应用回读。两项共用一次操作。 |
| 双方 · J2 | Pi 在隔离的个人协助关系中读测试窗随机编号，下一轮继续填入同窗备注并核对。无真实关系时先测替身，单列真机缺口。 |
| V2 · V4–V5 | 缺包、协议错误或助手退出时网页与 SSH 可用。撤销能停止输入，未知结果不重放。回退后只读观察，验证没有双写。 |

## 五、回退与签收

**先保留可恢复的旧组合。** 委托基线为 R14.2 `4c9cdb8`、`@pi-coffee/desktop-provider 0.13.2`、`coffee-094.zip 0.9.4` 和 Cua 0.84.1。请 V2 核实实际在用版本并保留配套适配器、依赖锁、Provider 和设备包。原 0.9.4 ZIP 期望 SHA-256 为 `9d999d8c72c02d8a35262553ac15664e9fcb36b4bdfee5dabe914c41a86e1d16`，本仓尚缺该实物和对应源码差异证明。不得用 R14.1 代签。

切换前停止接单，逐实例 `await provider.retire()`，核实 ready、全部外部写入者、未决操作、停止及显示归还。任何一项不明，暂停新写并按原号核查。全部确认后才可整套回切，先只读重观，再按新任务取权。写错目标、越权、重放、误报成功、影响普通 SSH 或无法确认归还，均阻止替换。

请在[同一份验收表](ACCEPTANCE.csv)补签 V1–V5、J1、J2，并将 C4 指向 J1。每条保留 Host 提交、buildId、双包摘要、环境及接收方、操作号脱敏引用、实际结果与耗时、人工介入、未决及收尾。若接入失败，附首个失败阶段、预期与实际字段、最小复现及影响范围。无需提交账号、原始画面或私有会话。
