# R11 · Windows 桌面助手与 V2 接入包

2026-12-22 · 本地研发候选，未部署至生产。[用户验收原话](../../goal.md) · [V2 增量任务书](V2-TASK.md) · [153 验证](../../progress/153/r11/README.md)

Host 包 `@pi-coffee/desktop-provider` 0.9.0 内含 Windows 助手 0.8.0。首批仍面向 Windows testing。保留 V2 38348df 的 DesktopProvider 类型与三个桌面工具。额外报告工具由 Work 注册，便于在无法连接桌面时记录问题。

## 十项开发与证据

| 编号 | 本版实现 | 验证边界 |
|---|---|---|
| 01 桌面接续 | [display.mjs](provider/display.mjs) 校验版本和登录，复用活动桌面或在已授权时用独立 FreeRDP 客户端接回原登录，跟踪客户端归属和归还 | 153 原登录断开后接回、同一外壳、任务结束归还实测。主动锁屏与接管是组件场景 |
| 02 中断恢复 | 会话改变时停止发新动作。Host 以原操作号和新轮次调用 resume，只允许重新观察或仅核验 | 组件覆盖缺失回执、换目标和旧句柄。自动继续调度由 V2 接入 |
| 03 文件核验 | [files.mjs](provider/files.mjs) 只读采集写前、写后摘要。可信重开证据由 [receipts.mjs](provider/receipts.mjs) 按原操作号追加，保留原始派发状态 | 153 独立 Windows 应用后台输入、单次保存、退出、新实例从原文件重开、内容一致 |
| 04 后台和前台 | [actions.mjs](provider/actions.mjs) 优先提示可写控件。以新观察、当前权限、同号明确未派发回执判断前台路径。未知效果时不推荐输入 | 后台改值与前台保存实测。建议不会自行派发操作 |
| 05 重启后恢复 | 区分原登录和确认无人登录。空会话需独立 allowLogin，重新核对被认证用户、会话及显示 | 组件覆盖。未重启 153，未测试真实空机登录 |
| 06 通用应用操作 | 依据控件、同名窗、新鲜视图、对话框归属和焦点提供下一步建议。窗口级快捷键与控件动作分开 | 不新增针对具体软件的预设。保留 R9 已有的受限冷启动范围。未证明所有菜单或模态窗口可操作 |
| 07 局部区域 | [regions.mjs](provider/regions.mjs) 把缩放图片上的选区换算为窗口物理像素。检测窗口、位置、帧、布局、DPI 与边界变化 | 单屏局部取图实测。负坐标和异 DPI 是合成几何用例，需 Host 传入实际元数据 |
| 08 版本 | 首次观察前准备指定的不可变主包，校验清单和握手版本。旧版本目录保持独立，错误的主包被拒绝 | 153 上从 R9 原环境准备 0.8.0 并核实实际运行版本。未测纯净机、更新中断和旧进程热替换 |
| 09 收尾提醒 | [processes.mjs](provider/processes.mjs) 与 [device](device/) 记录已证实的启动实例，按会话与创建时间核对 PID，识别内存压力、保留原因及退出 | 153 启动、提醒、退出实测。无强杀。V2 须转交命令和计划任务的可信启动记录 |
| 10 REPOR | [reports.mjs](provider/reports.mjs) 自动记录失败，关联 Agent 补报与后续处理，按任务过滤、去重、脱敏、限量保存 | 153 两次真实失败均已补报。网页入口和列表由 V2 集成 |

## 构建

在专用 Windows 构建机执行。输入为 [R9 的还原说明](../r9/README.md)所述 Server dist 及其 node_modules，含 TypeScript 和 ws 8.21.3。R9 确切来源为本仓 ce8b67a，R10 接口基线为 581417e。使用 Node.js v22.23.5 和 npm 10.9.9，目录均为新目录。下例在 tools/r11 下运行，先将 serverDist 和 deps 指向上述绝对路径。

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

pack-device.mjs 校验基线 ZIP、清单和每个文件，覆盖 device/ 中的增量，重建清单和固定时间戳 ZIP。build.mjs 复核预期摘要，按静态引用复制依赖，将新主包、握手版本及 ws 许可证一起打包。任何设备代码变化需审核 pins.json，更新 build.mjs 与 test/pack-check.mjs 的版本和固定摘要。不要把账号配置、RDP 凭据或评测窗口装进产品。

## 独立复核

在专用 Windows 机新目录中放置 test 和 contract 两个子目录。将 packageFile 设为接入包的完整路径，tsc 设为 TypeScript 的 bin/tsc 路径。以下 provider 目录联接仅供测试定位已安装包，不依赖旧 Server dist。不要在源码目录创建该联接。

```powershell
Set-Content -Encoding ascii package.json '{"name":"r11-consumer","type":"module","version":"1.0.0","private":true}'
npm.cmd install --offline --ignore-scripts --no-audit --no-fund $packageFile
node.exe $tsc --strict --noEmit --module NodeNext --moduleResolution NodeNext --target ES2022 test/v2-consumer.mts
New-Item -ItemType Junction -Path provider -Target "$PWD\node_modules\@pi-coffee\desktop-provider"
node.exe --experimental-strip-types --test --test-concurrency=2 --test-reporter=tap test/*.test.mjs
```

[Note.cs](fixture/Note.cs) 是单独编译的验收样本，使用 Windows .NET Framework csc，引用 System.Windows.Forms.dll 和 System.Drawing.dll。参数为独立标题和新测试文件的绝对路径。保存后自动退出，新实例读取同一路径并显示内容。启动归测评准备，GUI 操作必须走当前提供方。交付验收看实际结果，已取消 A/B。

回退前停止接收新调用，查清写入和显示归还，保留私有回执目录。新任务可切回原 R10 整包，不要将两个提供方同时绑定到同一任务。
