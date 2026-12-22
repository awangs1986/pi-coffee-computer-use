# R12 · Windows 发布候选

2026-12-22 · [产品目标原文](../../goal.md) · [153 报告](../../progress/153/r12/README.md) · [V2 集成与验收](V2-TASK.md)

用户在网页交代本地工作，Agent 负责选对窗口、操作、核实文件和清理自己启动的程序。R12 交付 Windows 助手 0.9.0、`@pi-coffee/desktop-provider` 0.10.0 和适配 PI-COFFEEV2 42d0e85 的补丁。153 已验证真实应用和 V2 工具链，生产网页验收仍开放。

## 相对 R11 的变化

| 场景 | 实现与限制 |
|---|---|
| 由 Work 调用助手 | [V2 增量](v2/docs/r12-desktop.md)等待异步工厂，沿用原授权对象。提供方冻结执行参数。账号、任务、代次和实际目标分开校验。桌面依旧只有 status、inspect、run。普通消息无需附加操作指导。 |
| 用户已离开电脑 | [显示接续](provider/display.mjs)可由同一账号的受信注册驱动。按原认证策略恢复当前桌面，换登录或撤权后旧视图作废。停止回执异常时也尝试归还自建客户端，停止状态独立记为未知。重新观察只接受最新可核实的写入检查点。 |
| 操作不同软件 | [设备增量](device/)在空文本控件没有旧值时使用可写的 Windows 控件能力。单次控件快捷键先核对视图、焦点和授权。用观察返回的系统关闭控件退出目标窗口，另查进程，不按名称杀进程。没有新增软件专属步骤。 |
| 证明结果 | [文件核验](provider/files.mjs)支持预期字节摘要或逻辑文本。文本覆盖 UTF-8、有无 BOM、带 BOM 的 UTF-16 双字节序、LF 和 CRLF。只给路径仅证明变化。文件匹配后进入 waiting_reopen。[重开证据](provider/receipts.mjs)要求原保存号、原窗已关、新窗口、可信路径、完整控件和磁盘一致。未知写入不可重放。 |
| 进程和故障 | [进程](provider/processes.mjs)依据可信启动记录提示释放。Host 提供保留与退出核对。正常结束先收尾，用户中断立即撤销。[work.report](provider/reports.mjs)按事件追加判断，保留系统事实。[insights](provider/insights.mjs)按任务汇总错误，并保留同账号同设备最近 32 个任务的内存和实例趋势。 |

## 在原生 Windows 还原

本仓 R11 提交 1ab28ab 是研发基线。设备增量相对 [R9](../r9/README.md) 主包提供，已含所需 R11 变更。准备 R9 ce8b67a 的 Server dist 与锁定依赖，含 ws 8.21.3、TypeScript 5.9.3。使用 Node.js v22.23.5 和 npm 10.9.9。在 tools/r12 下执行，serverDist 和 deps 为上述绝对路径，所有输出目录均须为空或未创建。

```powershell
$release = Join-Path $PWD 'release'
$out = Join-Path $PWD 'output'
node.exe pack-device.mjs "$serverDist\packages\desktop-runner\coffee-070.zip" $release
node.exe build.mjs $serverDist $deps $out $release
node.exe test/pack-check.mjs $out
Push-Location $out
npm.cmd pack --offline --ignore-scripts
Pop-Location
```

构建时校验 R9 主包、清单和文件，按固定顺序重建不可变 ZIP，再把版本、清单、握手和代码一起打包。Host 包已内含 Windows ZIP。独立 ZIP 便于核验，不需要交给用户手工安装。用户配置、登录凭据、离线运行库及测试应用不在包里。

## 从交付包复核

在独立 Windows 目录内复制 test、contract 和 v2，准备 PI-COFFEEV2 固定版源树和已安装 TypeScript、typebox、@types/node 的依赖目录。先设好 packageFile、v2Source、deps 绝对路径。目录联接只用于访问新安装的包。

```powershell
$env:PI_COFFEE_V2_SOURCE = $v2Source
$env:PI_COFFEE_V2_DEPS = $deps
Set-Content -Encoding ascii package.json '{"name":"r12-consumer","type":"module","version":"1.0.0","private":true}'
npm.cmd install --offline --ignore-scripts --no-audit --no-fund $packageFile
node.exe "$deps\typescript\bin\tsc" --strict --noEmit --module NodeNext --moduleResolution NodeNext --target ES2022 test/v2-consumer.mts
New-Item -ItemType Junction -Path provider -Target "$PWD\node_modules\@pi-coffee\desktop-provider"
node.exe --experimental-strip-types --test --test-concurrency=2 --test-reporter=tap test/*.test.mjs
```

[实机准备](fixture/README.md)使用不会定时退出的真实应用。自动化、研发方分步操作、网页模型自主执行和正式 17–19 各自取证。当前没有 A/B 任务。
