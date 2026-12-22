# 给 V2 同事 · R11 接入增量

接入包 `@pi-coffee/desktop-provider` 0.9.0 内含 Windows 0.8.0，兼容 V2 38348df 的三个 desktop 工具。请在 [R10 分工](../r10/V2-TASK.md)基础上用本包替换旧包。保留 Work 与 Chat 的隔离、已有设备许可和正文不追加远程指导的要求。无需在目标机器安装或登录 Codex。

```sh
npm install --ignore-scripts --offline ./PI-Coffee-R11-Provider-0.9.0.tgz
```

## V2-05　设备与任务

1. Host 每个账号复用同一私有状态目录和提供方实例。每次实际投递才建立 DesktopBinding。仅按需打开桌面。保留 scope、task、generation、运行实例、turn、目标 revision 与 signal，取消时立即使绑定失效。由 Host 调用 taskMode 合并设备授权、用户原话与同任务上限。不要把临时控制权持久化。
2. 受信服务按目标构造并复用 createDisplayOperator。target 需要提供绑定到所选设备的 Windows 命令接口 runner.run 和 valid，详见 [声明](provider/display.d.mts)。FreeRDP 由 freeRdpConnector 在独立显示中运行。传入经核对的主机、账号、域、证书指纹、运行库和仅按需返回口令的回调。操作服务运行环境需要 Xvfb、xauth、FreeRDP 3 和现有 OpenSSH 依赖。若使用预置运行库，runtimeRoot 指向含 usr 的实际目录。RDP 负责维持显示。
3. 设备原登录接续和空机新登录分别由 allowReconnect、allowLogin 控制。将 prepareDisplay 放在 resolve 返回的 TurnDecision 中。未配置时沿用已有交互桌面。配套的大型离线组件仍由 COFFEE_DESKTOP_ASSETS 提供，缺少缓存时需要 node-22.23.2.exe、bun.tgz、omp.tgz、ompwin.tgz。凭据和离线组件不在本包内。
4. 中断后仅在同一目标、权限和用户意图仍有效时，以新 binding 调用 provider.resume(binding,{target,operationId})。返回 inspect 才可使用返回的新 session 重新观察。verify_only 表示必须先核验原结果。停止或人已接手时不要自动接回。只有 Host 才能选择目标、管理会话与创建检查点。

## V2-06　提醒 Agent 释放测试进程

```ts
const work = provider.work(binding)
// 仅用 Host 已验证的启动回执。命令、计划任务、核验器都要登记。
await work.register(launchRecord)
const session = await provider.open(binding)
try {
  for await (const call of desktopCalls) {
    const reply = await session.invoke(call)
    await returnToAgent(reply)
  }
  // 在 Agent 仍能使用工具时执行。若需要收尾，留出处理机会。
  const pending = await session.checkResources('finish')
  await handleCleanup(pending)
  await session.checkResources('verify')
} finally {
  await session.close()
}
```

- 启动记录使用 [LaunchRecord](provider/processes.d.mts)。创建时间使用 Windows UTC ticks 十进制字符串。计划任务须交付实际实例身份，身份不明用 unknown。不要让模型传入 PID 或用名字认领进程。设备直接启动且核实身份时自动登记。
- 对正在使用、用户要求保留、共享或未保存的程序调用 work.retain(ref,reason)。重新具备关闭条件后用 null 解除保留。只提醒 Agent 正常退出不用的实例。不要按名称批量结束。
- 首次桌面动作时自动检查上批记录，有持续桌面调用时每隔至少 30 秒检查内存压力。配置 onReminder 时，由 Host 把通知投递给当前 Agent，普通关闭前再核对一次。未配置时观察与操作结果可携带 result.reminder。清单无变化不重复提醒。Runner 单独运行时，在批次边界和压力事件调用 work.check({stage,snapshot})，无需启动 GUI。
- 用户明确停止、接管或撤权时直接撤回控制。不要为清理资源重新取得输入权。保留未处理记录，可在恢复时复核。

## V2-07　REPOR

- 按绑定注册 work.tools 中的 report，转交 work.invoke('report',args)。属于 Host 本地工具，与 desktop.status / inspect / run 分开。工具搜索或上报无需远端在线。
- 桌面调用自动记日志。调用被拒或失败时读取 result.eventId。打开失败时可读异常的 eventId。非桌面调用由 Host 调用 work.record(request,reply)。同一逻辑调用必须保留 operationId。不要对 report 自身的失败再次报错入库。
- 失败时填写 eventId。工具显示成功但业务未达成时填写 operationId。两者只能给一个。允许填写 expected、actual、cause、confidence、evidence、outcome、resolutionOperationId。把推测和已核实原因分开展示。同一事件的原始系统事实只读。
- 任务页使用 provider.events(binding,filters) 查询及导出脱敏 JSON。每任务保留最近 64 个事件、32 条可补报的成功调用，每事件保留首条和最近 15 条说明。不要上传原始截图、完整文本、命令、设备路径或凭据。日志写入失败要显示 reportUnavailable，不能改变桌面动作本身的结果。

## V2-08　交付结果

- 使用 inspect 的 result.guidance 决策。先按返回 ID 复核，有权限才 requestControl。优先后台控件。对已聚焦且提供窗口级快捷键的视图，shortcutRoute 仅说明可用通道。失焦、布局变化或过期时重新观察。windowRegion 用于下一次局部截图，点击直接使用新图片中的坐标。
- 若能独立确定预期文件摘要，Host 通过 saveTarget(binding,operationId) 返回 Windows 绝对路径 path 与预期 sha256。确认写前与写后内容发生变化且匹配后，回执进入 waiting_reopen。未知期望内容的业务不能凭按键送达判定保存成功。
- 在独立核实原文档已经关闭、实际从该路径重开、内容符合任务后，可信 Host 才能调用 session.confirmReopen(operationId,{path,sha256,closed:true,reopened:true,contentMatches:true})。禁止将此接口开放给模型自证。查询 session.receipt(operationId) 的 progress 取得 reopened，设备原始派发与停止记录保持原样。
- 请用真实 Web 的 Codex 和 Pi 分别验证工具发现、提醒投递、错误补报、普通消息正文不追加、停止和恢复。返回脱敏的任务结果与失败原因，不需要本机 A/B。
