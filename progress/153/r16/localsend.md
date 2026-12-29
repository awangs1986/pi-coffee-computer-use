# R16 · V2 通用 LocalSend b04ce50 定向验证

2026-12-29 · Windows 153 · Node 22.23.5 · TypeScript 5.9.3 · [16 项通过，0 跳过](localsend.tap)

在 main 1451db8 基础上按 V2 b04ce50 指南修订[参考适配器](../../../tools/r16/integration/localsend.mts)。Provider 和 Windows 设备代码沿用 288282a。测试在专机临时目录执行，未切换网页服务、建立 RDP、启动真实 GUI 或安装 Codex。没有重跑原 136 项。

| 验证 | 结果 |
|---|---|
| [Host 适配器](../../../tools/r16/test/localsend-adapter.test.mjs) · 11 项 | 按需绑定，传递绝对路径、bytes、sha256 和 signal。发送前记录独立传输号与源文件元数据。拒绝错号、错长度和错摘要。丢回执只查原号一次。复核任务和目标，覆盖绑定中及发送后撤权、挂起查询、迟到回执、SCP 取消、服务关闭、120 秒上限及观察时限分配。 |
| [Windows 受管准备](../../../tools/r16/test/deploy-transfer.test.mjs) · 4 项 | 5 MiB 随机样本压成超过 4 MiB 的 ZIP。模拟直传落地后丢回执，查同号成功，后三级零调用。实际 PowerShell 校验、解压，独立复核安装内容。新会话复用，0 字节且零额外调用。同号 not_sent 时改用独立暂存地址，单次 SCP 回调通过。服务与原号查询均为 unknown 且原机无完整副本时，后三级调用为零。另做一次完整降级，见下。 |
| [离线证据检查](../../../tools/r16/test/evidence.test.mjs) · 1 项 | 直传专项要求冷启动同号回执、长度、服务摘要、首级 verified 和同一构建的缓存零传输。缺回执、SCP 完成及复用时仍有事件均不能通过。原普通交付检查的两个用例也已单独回归。 |

**从首级一直降到文本**　TAP 第 4 项。让服务返回 not_sent，SCP 回调抛错，把通过 SSH 替身写入的 ZIP 二进制截短至 64 字节。前三路各失败一次。Windows PowerShell 接收两次 Base64 文本输入，解码、拼接、核验后安装，解压出的 1200 KiB 随机样本与原件 SHA-256 一致。临时分块已清理。没有单独启动 sftp 客户端。

**测试边界**　运行实际 Provider 源码与 Windows PowerShell。SSH、通用 LocalSend、SCP、握手和窗口使用替身，仅在临时目录复制测试 ZIP。未传输真实发行包，未测 V2 工厂、实际直连网络或真实桌面。前一轮的[跨机 SCP](p0-p3.md)单独记录。

**红绿与收尾**　先复现提案版字段不匹配、缺摘要仍被接受、原号未决仍会进入后备、缺少发送前登记、单级预算超过 120 秒等问题，再修正包外适配器。上一轮提案版的 13 项结果已由本次同范围修订及新增用例覆盖。此次测试结束后相关进程、测试样本目录残留均为 0，本次远端工作目录已清理。

**复现**　在隔离 Windows 环境的 `tools/r16` 下运行。类型检查使用专机已有离线缓存中的编译器和 Node 22 类型。

```sh
tsc --strict --noEmit --module nodenext --target es2023 --exactOptionalPropertyTypes integration/localsend.mts
node --test --test-name-pattern="^(V2 |LocalSend evidence)" test/localsend-adapter.test.mjs test/deploy-transfer.test.mjs test/evidence.test.mjs
```

真实 O3 仍需 V2 用[实际服务和网页工厂](../../../tools/r16/integration/README.md)各取一次首次安装与缓存复用记录。独立日志与握手核对后方可签收。
