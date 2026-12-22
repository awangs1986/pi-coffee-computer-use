# PI Coffee V2 · Windows R12 接入和上线核对单

2026-12-22 · Computer Use 交付候选 · PI-COFFEEV2 基准 `42d0e85de84191234bd33a0530cdf170b34185a6`

**目标**　用户只在 Work 中交代任务。已有本人许可的电脑可以按需接回桌面，Agent 对照实际应用和磁盘核实结果，主动释放用完的程序。普通 HI 保持原文，桌面连接数为零。验收要求见交付包内 goal.md。

## 1　接入独立测试环境

完整补丁 PI-Coffee-R12-V2-42d0e85.patch 含 12 个文件的变更，覆盖 Host、工具、服务端收尾、专项用例、package.json、package-lock.json、vendor 和接入说明。请在基准提交的全新独立工作树中使用。已有同名改动时先审差异。下例在 Windows 机使用 PowerShell，kit 为解压目录。

```powershell
git rev-parse HEAD
$patch = Join-Path $kit 'PI-Coffee-R12-V2-42d0e85.patch'
git apply --check $patch
git apply $patch
Get-FileHash vendor\pi-coffee-desktop-provider-0.10.0.tgz
npm.cmd ci --offline --ignore-scripts --no-audit --no-fund
node.exe -p "require('./node_modules/@pi-coffee/desktop-provider/package.json').version"
npm.cmd run check -- --r10-windows --without-mishu
```

每一步成功后再继续。153 复核使用 Node 22.23.5、npm 10.9.9、锁文件依赖缓存、Git for Windows 2.56.1.windows.2。将 Git 的 cmd 和 usr/bin 放在测试进程的 PATH。专项参数沿用 V2 旧名。没有缓存时使用原仓受信依赖源在新目录准备，勿用另一台机器上的 node_modules 覆盖现有环境。

仅有源码时，在同一基线将 tools/r12/v2 的 src、test、docs 按原路径合入，分别应用 host-server.patch 和 package-version.patch。把 PI-Coffee-R12-Provider-0.10.0.tgz 复制为 vendor/pi-coffee-desktop-provider-0.10.0.tgz。此途径和完整补丁任选其一。Windows 0.9.0 已包含在依赖包中。保留原 vendor 包和旧私有状态，便于回退。

## 2　对接任务生命周期

- 启用原有 COFFEE_DESKTOP_ASSETS，只放行测试任务 PI_COFFEE_DESKTOP_TASKS，核实当前 testing 的真实账号和设备。支持实名 scope 与未命名 @local。默认仍遵守 PI_COFFEE_DESKTOP_SSH=off。开始时保留既有设备许可、只读和不打扰选择。不要再给每条用户正文加路径和固定指导。
- 显示接续服务按 docs/r12-desktop.md 设 PI_COFFEE_DESKTOP_DISPLAY_FILE。可选 PI_COFFEE_DESKTOP_RDP_RUNTIME。凭据、离线资源、证书和账号配置单独保管。用户允许接续和允许无人登录后新建会话是两个选项。没有注册时保留活动桌面的正常路径。不得用当前用户输入填充受信注册。
- 工具返回图片时，Codex 和 Pi 必须都能看到原图和控制引用。已授权时不要为每个窗口重复弹确认。只读观察后，重名窗口按 ID 选定，修改前申请控制，动作后观察结果。任务停止、换目标、撤权或接管立即终止本轮。续接先查原号，结果未知只做核验。
- 默认 Host 已提供 `coffee.desktopWork(scope,task)`。在 begin 后从可信业务目标调用 `expectDocument({path,expectedText})`，或传独立的 sha256。保持原任务和许可，后续轮次重新取 work。真实启动器提供按路径重开的证据后，先观察新窗口，再用原 desktop.run 的 operationId 调用 `verifyReopenedText(operationId,{openedPath,ref})`。没有可信证据时保留已验证阶段。完成后 `expectDocument(null)` 清除目标。不要让模型填写验证结论。
- 将命令、核验器和计划任务的可信启动事件接至 `work.register(record)`。检查实际 PID、会话和创建时间。按请求用 `work.retain(ref,reason)` 保留实例。无法辨认则登记未知。用户原有程序不能因为同名被认领。让 Agent 在结束前用 `coffee.finish(scope,task)` 得到提醒并正常退出无需保留的实例。服务端正常结束时 settle 再核对，明确中止直接 end。若希望最后一条提醒在本轮送达，在模型仍可响应时接入 onReminder。无回调时留给同一任务同一目标的下次桌面调用。
- Codex 用 search 和命名 report，Pi 用 search 与 call。展示 work.report 的 eventId、系统原始原因、Agent 补充依据和处理结果。按账号和任务取 events、insights。Web 的查询、展示与导出仍由 V2 完成，不传完整文档、原始截图或凭据。

## 3　签收与回退

| 真实 Work 验收 | 需要拿到的证据 |
|---|---|
| 普通消息和已有许可 | HI 本文不变、零桌面连接。已有许可的窗口操作无人工代答。记录客户端是否另有审批。 |
| 两种引擎分别交付文件 | 只给真实业务目的。自主取图、区分相似窗、编辑、保存一次、关闭、重开，读出正确文字，保留干扰窗。验证方独立比对。不要安装 153 本地 Codex。 |
| 中断和无人值守 | 主动锁屏、自动锁屏、中断、用户接管和重启后无人登录分别记录。独立核对操作次数、旧视图作废、停止与归还。正式 17–19 另立现场。 |
| 收尾与报告 | 确认 Agent 收到提醒，程序已退出或有保留理由。制造一次明确未派发的错误，网页任务能查到 Agent 补报。 |
| 多屏操作 | 实际异 DPI 显示器之间移动窗口，旧图失效，新局部图点击一次并回读。 |

先在隔离环境验收。回退时先停止接收新桌面工作，核对正在写入的任务、已派发结果与显示归还，保留未决记录。将 V2 代码、锁文件和依赖包一起切回原基线。不得用另一版本重复派发未知结果。此交付未修改 V2 主仓或线上配置。
