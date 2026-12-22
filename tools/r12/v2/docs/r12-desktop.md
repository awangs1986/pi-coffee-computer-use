# PI Coffee V2 接入 R12

以 PI-COFFEEV2 main 提交 `42d0e85de84191234bd33a0530cdf170b34185a6` 为对照。沿用 `src/host/desktop-r10.ts` 的路径，保留现有 Host 导入和 Windows 专项入口。V2 的三个 DesktopProvider 工具接口保持不变。完整补丁含源码增量、0.10.0 依赖包和锁文件，不会自动更新线上服务。

## 安装和授权

1. 在固定提交的独立干净工作树执行 `git apply --check /path/to/PI-Coffee-R12-V2-42d0e85.patch`，再执行 `git apply /path/to/PI-Coffee-R12-V2-42d0e85.patch`。补丁包含 server.ts、工具、vendor 及依赖版本。只应用一次。没有完整补丁时按交付包 V2-TASK.md 从分拆文件还原。
2. 延续已有的 `COFFEE_DESKTOP_ASSETS`、`PI_COFFEE_DESKTOP_TASKS` 与 `PI_COFFEE_DESKTOP_SSH` 配置。先在已授权的单个 Windows testing 任务启用。保留现有用户状态目录、设备行版本、读写权限、停止与操作记录。桌面插件缺席时，其他 Runner 命令和文件能力继续可用。
3. `createV2DesktopProvider` 等待异步提供方完成创建。Host 为原始 DesktopBinding 对象授权。新建的副本不能取得授权。退回桌面或关闭未观察过的会话时，原授权只失效一次。
4. 如需受管接续，从私有 Host 凭据模块向 `configuredDesktopProvider(root,transfer,initializeTurn,onReminder)` 注入第三、第四个可选参数，或在直接调用 `createV2DesktopProvider` 时传入同名选项。没有显式注册时，默认入口不会获取 RDP 密码或开启空机登录。

```ts
// 示例中 approvedDisplayFor 和 trustedTargetFor 由 Host 私有服务实现。
const initializeTurn: InitializeTurn = async (binding, grant) => {
  const prepareDisplay = await approvedDisplayFor(binding, grant.runnerRoot)
  return {
    prepareDisplay,
    saveTarget: (b, operationId) => trustedTargetFor(b, operationId)
  }
}
```

每个账号、目标和设备版本复用一个已授权的显示服务。受信端可使用包的 `createWindowsDisplay` 和 `freeRdpConnector`。重连权限与新登录权限分别判定。用户明确停止、撤权和接管时立即终止当前轮次。不得从工具参数、窗口文案或用户聊天内容获取登录凭据、目标注册信息或可信保存证明。

## 服务端业务证据

在 CoffeeTools.begin 成功后，任务控制器按原账号和任务取得 `coffee.desktopWork(scope,task)`。未授权、个人协助及停止后没有此入口。仅在受信 Host 代码中使用，不能注册为模型工具。业务方需提供独立的目标、启动回执及按路径重开事件。普通对话没有这些输入时不会推断文档已保存。

```ts
const work = coffee.desktopWork(scope,task)
if (!work) throw Error('desktop_authorization_required')
await work.expectDocument({path,expectedText})
const {ref} = await work.register(verifiedLaunch)
await work.retain(ref,'active')
// 不再使用且确认可以安全退出后，解除保留。
await work.retain(ref,null)
```

用相同设备和许可的后续轮次要重新取得 work。文档目标只在本次运行实例内存中保留，可以用 `expectDocument(null)` 清除。换任务、许可或设备后不能复用。注入的 saveTarget 有更高优先级。

保存后保存号取自该次 desktop.run 的 operationId。确认原窗已正常退出、从原路径打开新窗并观察到完整文本控件后，用当前 work 调用 `verifyReopenedText(operationId,{openedPath,ref:controlId})`，返回 true 才有内容重开证据。控件 ID 和进程引用分别取自新观察与登记回执。无法获得可信重开路径时保留 waiting_reopen。

## 报告、持久化与收尾

- Codex 以 search 获取 `work.report` 的句柄，再用 `report` 调用。Pi 仍经 search 和 call。报告只允许 Agent 传入事件或操作引用和脱敏说明。调用本身不会建立桌面连接、重试原动作或授予写权限。普通 Work 不追加指导词。个人协助不接受此任务日志的写入。
- 桌面工具失败时返回原 eventId。Runner 错误与发生在工具授权层的拒绝也可补充原因。报告写入失败会保留原操作结果。任务事件检索与用户可见的列表、导出需另在 Web 以认证后的账号与任务调用提供方接口。
- 只在提供方返回 ok、原始设备保存动作明确已派发且同号写入已获得独立落盘证明时，将该次挂起的保存转为 verified。原始状态与原因保留在 deviceStatus 和 deviceReason。waiting_reopen 尚无重开证据。新窗口的可信路径由任务控制器提供，控件值和磁盘内容由提供方比对。
- 未配置 onReminder 时，任务资源提示随桌面工具结果送达模型。若由调度端提供 onReminder，回调只投递给原任务中仍活动的 Agent，投递失败应抛错，以便回退至工具结果。正常结束前，在模型仍能处理收尾时调用 `await coffee.finish(scope,task)` 获取检查结果。它不会创建新的桌面会话。现有 `end()` 是立即取消路径，不能用来补发 GUI 输入，server.ts 将正常结束事件接入 settle()，明确中止和撤权仍立即走 end()。没有回调时，结束检查发现的新提醒只在原运行实例、同一目标下的下一次桌面调用中补发。
- 由任务控制器登记可独立确认身份的命令启动实例。Runner 任意命令的 stdout、模糊进程名和模型提供的 PID 都不能作为启动归属证明。此适配不推断任意命令的子进程归属。

## 验证边界

153 上的 `test/vtwo.test.mjs` 使用真实 V2 入口、RunnerManager、CoffeeTools、本机环回 HTTP 端点与提供方。它检查 Codex 和 Pi 的请求形式、权限、资源提醒、错误记录和六个改动模块的 TypeScript 类型。运行前将 `PI_COFFEE_V2_SOURCE` 指向固定提交的 Windows 检出目录，`PI_COFFEE_V2_DEPS` 指向已安装 TypeScript、typebox 和 @types/node 的 node_modules。测试工作目录包含 provider、contract、test 和 v2。使用开发源码时需先按提供方构建说明准备 dist 依赖。也可将 provider 目录指向已安装的版本。

这些验证不调用真实模型，不代表浏览器、Web 事件、生产调度或整仓发布检查已经通过。上线前要独立核实普通消息、用户已有授权、启动声明、真实模型接收图片、取消和收尾投递。回退前核实无在途写入，保存未决回执，按依赖和代码的同一批次切回旧包。

## Host 私有显示注册

默认 V2 入口在未传 initializeTurn 时可通过 Host 环境变量 `PI_COFFEE_DESKTOP_DISPLAY_FILE` 指向工作区外的私有 JSON 文件。Linux 要求该文件、Runner 配置和所选凭据文件为当前 Host 用户独占的普通文件，不使用符号链接或硬链接。使用已验证的离线运行库时，`PI_COFFEE_DESKTOP_RDP_RUNTIME` 指向包含 usr 的目录。未配置离线运行库时使用受信 Host 的系统 FreeRDP。受管 profile 保持原有禁用策略。

以下为格式示意，禁止把真实注册、证书或口令提交到项目中。

```json
{
  "version": 1,
  "devices": [{
    "scope": "ACCOUNT",
    "revision": "FULL_SHA256_OF_SELECTED_RUNNER_ROW",
    "domain": "WINDOWS_DOMAIN",
    "fingerprint": "RDP_CERTIFICATE_SHA256",
    "allowReconnect": true,
    "allowLogin": false,
    "reuseRunnerCredential": true
  }]
}
```

- 未命名 Host 账号使用 `@local`。具名账号原名以 @ 开头时，在开头额外加一个 @。作用域转换仅供提供方、任务白名单和显示注册使用。
- revision 必须使用已保存设备整行 JSON 的 SHA-256（含 generation）。选中记录唯一匹配账号和版本，并且既有 Windows 任务权限仍有效时才会生成接续操作器。身份、主机和凭据文件只能来自匹配的 Runner。注册内容不得指定程序、模型参数、凭据文件或明文口令。
- 仅该账号已明确允许复用现有 Runner 认证且授权接续或新登录时才设置对应布尔值。密钥登录或分离凭据环境请由自己的可信 initializeTurn 回调实现。普通活动桌面无需 RDP 登录。allowLogin 保持独立，不可由接续权限推导。
- 每次使用前核实注册和当前绑定。复用原目标操作器。更换策略时先核清未决动作与显示归还，再重新加载 Host 配置。禁用开关、撤权和用户中止优先。
- 此私有配置仅接入受管显示。业务层通过 desktopWork 绑定文件与登记后台任务，实时提醒转发与 Web 日志列表需接入项目自己的调度和界面。
