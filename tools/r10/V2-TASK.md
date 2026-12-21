# PI Coffee V2 接入桌面助手 · 开发任务书

交付对象为 V2 Host、Web 和 Codex、Pi 适配器维护者。基线为 [V2 38348df](http://gitea:3000/awangs/PI-COFFEEV2/src/commit/38348dfc3b6877e028e70e0ba371060a4ee489ff/src/host/desktop-provider.ts) 和 [Computer Use R9 ce8b67a](http://gitea:3000/awangs/pi-coffee-computer-use/commit/ce8b67a3ba9ca424f6dcad6daa3f5aeabce046cd)。以[用户原话](http://gitea:3000/awangs/pi-coffee-computer-use/src/commit/ce8b67a3ba9ca424f6dcad6daa3f5aeabce046cd/goal.md)核对验收目标。以下用例是工程建议。

## 交付目标

用户只配置、授权一次。在网页把任务交给 Codex 或 Pi，Agent 自主找到正确设备并完成操作，向用户交付可核实的结果。给普通 Work 发 HI 时，消息里不再追加 Runner 指导、主机信息或配置文件路径，也不建立远程连接。桌面助手缺席时，普通编辑、远程命令和传文件继续工作。

## 双方分工

| V2 维护者负责 | Computer Use R10 负责 |
|---|---|
| Web 设备选择、一次授权与撤销、任务限制、账号和对话归属 | 适配既有 DesktopProvider，复用 Windows 助手、SSH 桌面通道和窗口授权 |
| Codex、Pi 工具发现与审批，Chat 与 Work 隔离，普通 SSH 命令及文件 | status、inspect、run，局部图及动作回读，同一设备的版本、窗口和操作记录 |
| 正文投递、队列、插话、恢复、个人协助请求、任务生命周期 | 绑定复核，旧会话失效，动作去重，停止与最后一笔操作回执，桌面恢复及文件证据 |
| Web 结果展示、真实双引擎验收、按任务切换与回退 | 提供版本化包、接口用例和独立 Windows 验证记录。产品代码不带应用题面、坐标和操作预设 |

## 开发包与先决条件

第一批接入包为 `@pi-coffee/desktop-provider` 0.8.0，Windows 助手沿用 0.7.0。两个版本独立。请从随附的 `PI-Coffee-R10-Provider-0.8.0.tgz` 安装，SHA-256 为 `441c76a905b88d7c9dfe646effc4fcbb1676c446400dc69c3ae6333aa0a5b14a`。先用 153 的隔离配置联调，保持线上默认目标不变。测试机和线上用户配置不随包发送。

```sh
npm install --offline --ignore-scripts ./PI-Coffee-R10-Provider-0.8.0.tgz
```

- 接入包采用 ESM，要求 Node.js 22.19 或更高版本。Host 沿用已有 OpenSSH 和凭据读取路径。包内包含旧 Server 所需的最小运行依赖、ws、类型和 Windows 助手主包。请使用账号私有的实际目录，避免使用软链接替代设备配置目录。
- Host 设置 `COFFEE_DESKTOP_ASSETS` 指向受信组件目录。R9 会核验设备缓存，缺件时需要目录提供 node-22.23.2.exe、bun.tgz、omp.tgz 和 ompwin.tgz。上述大文件独立提供。运行时组件缺失应单独报错。接入包也不附带 RDP 服务、设备凭据或 Windows 登录授权。
- 首次联调先用已经登录的 Windows 桌面跑通工具回路，随后接入授权的显示接续服务。R10 在 153 已实测独立提供方与临时显示服务，Web 和两种模型引擎仍由 V2 验收。

## 第一批提交顺序

### V2-01　先分开正文和每轮授权

- 从 src/host/session.ts 的 deliverWithRunnerGuidance 和 src/host/server.ts 的 runnerGuidance 入手。把投递前目标核验、个人协助一次消费、上一轮取消与回收独立保留。仅移走拼入 user 的远程指导。保留附件、链接、任务回执和原有队列语义。
- Codex Work 通过 plugin/runtime/codex/codex-adapter.ts 的开发者指令，Pi Work 通过 plugin/runtime/pi/pi-environment-extension.ts 的系统上下文，各保留一条可去重的短规则。可用文案为“远程命令、文件和 GUI 请从 Coffee Tools 查找。测试只在任务绑定的测试机执行。目标不可用时报告原因。”Pi Chat 继续沿用现有过滤。旧历史不批量改写。
- 普通消息不根据关键词启动设备。先让新路径在隔离任务生效，工具可用后再切换旧路径。失败不得在同一任务自动退回旧注入或另一写入通道。

### V2-02　接通 Work 的远程工具

- 优先复用 search/call 的发现方式。搜索、查本地状态与调用分开。runner.inspect、runner.exec、runner.transfer 由 V2 Runner 执行，固定目标及版本，无目标时不改投本机或其他设备。命令、文件、只读、后台、前台分别裁决。普通 shell 尚可运行任意命令时，不把提示词当作执行隔离证明。
- 同一任务每次实际投递时重取有效限制。只读或不抢鼠标要跨“继续”、恢复和压缩保留。保存的是限制，不复用旧票据、旧帧或旧窗口写权。明确结束或解除限制时才放宽。换机、撤权、换运行实例或结束轮次时，先废止旧句柄，取消并等待旧会话关闭。
- /sshme 保留独立的一次请求。校验账号、任务、请求 ID、到期、目标版本、正文摘要和 Host 确认的附件清单。排队后以实际投递时的绑定复核。模型只收用户请求。保留已有非 Windows 命令、文件路径。首批 Windows 测试机接入不自动扩大到个人协助。

### V2-03　按现有接口接入真实 Provider

保留 src/host/desktop-provider.ts 现有类型。以下工厂位于独立包，连接参数只允许受信 Host 创建。首批仅 Windows testing。示例中的用户授权、轮次、事件流及结果投递由 V2 实现。

```ts
import { createDesktopProvider, taskMode } from '@pi-coffee/desktop-provider'

const provider = await createDesktopProvider({
  root: privateDesktopStateRoot,
  resolve: resolveAuthorizedWindowsTurn,
  onStop: recordWithdrawal
})
// 目录读取 provider.capabilities。第一次桌面调用时按当前轮次打开。
const session = await provider.open(binding)
try {
  for await (const invocation of invocationsForThisTurn) {
    const reply = await session.invoke(invocation)
    await returnToClient(reply)
  }
} finally {
  await session.close()
}
// 仅在 Host 退出或卸载插件时 await provider.shutdown()。
```

- Host 进程只建一个提供方，共享原有私有回执目录。binding 由 Host 提供 scope、task、generation、engine、runtimeId、turn、target、signal、current()。target 含 purpose、alias、revision。Windows 测试机 alias 沿用设备 ID 前八位，revision 取已保存原始设备行 JSON 的完整 SHA-256。展示名不能单独决定目标。
- resolve(binding) 只查询本地授权，返回 {runnerRoot, grantId, mode, current, stopped?, prepareDisplay?} 或 undefined。runnerRoot 是本账号测试机配置目录，不能来自模型。mode 为 view、background 或 control，取持久授权与任务限制的交集。current() 复核授权仍有效，stopped() 撤销本轮执行权。Host 不将目录、票据、凭据或绑定身份发给模型。
- 复用 `taskMode(设备授权, 本轮用户原文, 同任务已有上限)`，将返回的上限放入任务状态。同一任务中“继续”不能自动放宽。显式停止仍走 Host 取消路径。只读和不抢鼠标二者分别为 view 和 background。control 是可用前台的上限，实际操作依然优先后台。
- 只有在设备具备无人值守授权时才交给提供方 `prepareDisplay(binding, signal)`。首次有效只读观察时调用一次。返回 `{ready:true,release:async()=>boolean}` 或 `{ready:false,reason}`。未提供时沿用已有桌面。显示服务负责验证登录身份、处理取消、仅结束自建连接，并独立确认归还。未确认停止时不能擅自断开他人的桌面。
- 工具仅用 desktop.status、desktop.inspect、desktop.run。界面只读观察后按返回 ID 复核。即使 inspect 描述为 observe，requestControl=true 也要核验申请控制资格。run 须使用本轮最新的 control 视图。禁止前台时不能激活、模拟键鼠或启动软件。
- Host 为每次逻辑调用生成稳定 operationId。网络重复投递须保留原号。把图像以客户端的图片块交付，保留 result 中的状态、视图和回执。仅文本模型不可得到据图点击能力。禁止把图片或操作正文写进常规诊断。
- 只有 Host 可以调用接入包的 `session.receipt(operationId)` 查询本地摘要。相同 scope、task、generation 与设备版本下可重新打开轮次后查原号。缺失回执返回 effect_unknown。通过接口保留原始结果编号 result.id。不要把查询包装成第二次 run。摘要记录调用时的结果，独立落盘核验后续接入。
- onStop(binding, receipt) 分别记录 confirmed、lastOperation 和使用显示接续服务时的 displayReturned。close() 完成、输入送达、局部变化、业务核实各有独立含义。effect_unknown 只查原号，不重发。保存与重开分别验收。

### V2-04　证明客户端真的可用

R9 成功的 Codex 直连与注册表的原生审批行为不同。保留 V2 的原生 GUI 禁用策略。受信工具必须按来源、绑定和实际动作授权。不要整体自动批准通用 call 或全局修改审批。若通用入口会反复询问，改用同一提供方的受限内建工具声明，保持一个写入者。恢复线程后再次检查实际工具与权限。

## TDD 与交付验收

每行先复现一个失败，修到通过再进入下一项。测试入口选实际 Web 到原生客户端的投递和工具返回；外部设备可先用替身，最终两种引擎都要实测。不要在共享 Linux Host 或 WSL 执行测试。

| 优先级 | 使用场景 | 合入证据 |
|---|---|---|
| P0 | Codex 与 Pi 的 HI、重复、恢复、切换目标；Chat 与 Work 切换 | 实际送达的 user 中 Runner 追加 0 字节，普通问答远程连接 0 次。Work 指令不叠加，Chat 不出现 Work 工具 |
| P0 | 插件未挂载和已挂载时分别执行一次远程命令、传一个小文件 | 目标与回执一致。无目标时不在 Host 执行；插件缺失只影响桌面 |
| P0 | 真实 Codex、Pi 各自完成独立的窗口局部取图和一次点击 | 可用 R9 自绘样本。前后随机编号与应用日志匹配，按下一次、释放一次，已有许可内无人工确认 |
| P0 | “只看／不抢鼠标 → 继续”，含插话、排队后换机、恢复及撤权 | 不放宽，旧句柄无效，旧目标不再收到输入。故障后无自动重放 |
| P0 | 个人协助与普通 Work 交替，过期、重复消费、附件变化 | 只在明确的目标和请求生效。个人目标不可用时不回落测试机 |
| P0 | 动作已派发时断线，用户停止 | 业务结果与停止确认分列。未决写入按原号查询，不能靠新会话清除 |
| P1 | 同一任务从远程构建到图形冒烟，文件保存和重开 | 绑定不变；只报告实际验证的结果。17–19 按原验收安排单独记录 |

先提交可独立回退的 V2-01 与 V2-02，再联调 V2-03 和 V2-04。交付 V2 提交号、提供方和设备实际版本、两引擎的脱敏结果、尚存限制及回退办法。回退先停止新任务，核清写权和未决结果，保留设备配置及原操作记录。未经另行安排不切生产。
