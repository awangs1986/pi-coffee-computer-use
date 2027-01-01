# R16 · 桌面归还与回执保留专项验证

Windows 153 · Node.js 22.23.5 · 基线 `28d1593` · [定向回归 48/48](lifecycle.tap)

| 风险 | 基线受控复现 | 修复后 |
|---|---|---|
| 原先断开且未锁定的同一登录被误报归还失败 | 关闭任务所建连接后，探针持续返回原登录、断开、未锁定。12 秒后 `displayReturned=false` | 认可同一登录恢复到明确断开、未锁定的状态。原先受锁屏保护的登录仍须核实锁回，异主登录仍拒绝确认。 |
| 正常关闭写权限会话后持续保存回执检查闭包 | 顺序开关 20 个会话。另一个 Provider 在同一账本范围产生未决操作后，旧 Provider 的退役被误报为 `pending_receipt` | 关闭时核对磁盘保留标记，干净账本从内存移除。仍未决或暂时读不到的账本按标记路径去重。退役前复查，关闭与派发重叠时保留原号证据。 |

专项用例使用受控显示探针和设备协议端点，运行实际 Provider 与本机文件账本。覆盖锁回、异主登录、关闭中断、停止确认、原号对账以及 Host 和设备 CLI。没有发起真实 RDP 登录，也没有测生产长周期堆占用。本批测试进程和临时目录均已清理。

生产 V2 2.1.0 的 `src/host/desktop-r16-display.ts` 有独立的归还判断。它目前只在确认同一登录已锁定时清理 RDP 归还记录和目标预约。V2 接收此 Provider 修复时，需要同样保留初始锁定状态，用一致的归还条件释放预约，然后在真实 Windows 上验证原登录断开、归还并可再次使用。现有生产制品未包含本次修复。

复现命令在获准的 Windows 测试机 `tools/r16` 目录运行。

```sh
node --test test/display.test.mjs test/retire.test.mjs test/lease-race.test.mjs test/recovery-audit.test.mjs test/host-cli.test.mjs test/command-channel.test.mjs test/continuation.test.mjs
```
