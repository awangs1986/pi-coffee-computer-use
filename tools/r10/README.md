# R10 第一批 · V2 Windows 桌面提供方

[验收目标](../../goal.md) · [V2 同事开发任务书](V2-TASK.md) · [153 报告](../../progress/153/r10/README.md)

首批交付独立的 `@pi-coffee/desktop-provider` 0.8.0。面向已授权的 Windows testing 设备，复用 R9 的 Windows 0.7.0、原有 SSH 启动与版本校验、局部图、控件和输入通道。不修改 Web、两种模型客户端、线上默认设备或 R9 历史基线。

## 责任与进度

| 工作项 | 负责方 | 当前证据与下一步 |
|---|---|---|
| CU-01　独立接入包、工具发现和目标复核 | Computer Use | 0.8.0 在 153 离线安装，严格类型检查与接口用例通过 |
| CU-02　任务限制、停止、去重和查询 | Computer Use | 旧会话失效，按原号只查摘要。待 V2 持久化同任务限制与调用号，联调插话和恢复 |
| CU-03　已授权桌面接续与归还 | Computer Use | 首次观察按需调用显示服务，153 独立诊断通过。后续把临时显示服务替换为正式服务，核验用户接管、自动锁屏和重启后的身份与归还 |
| CU-04　文件可验证结果 | Computer Use | 已修复保存送达误报成功。后续把同设备、同操作、同文件的独立内容证据接入，分别验证写盘、重开和内容 |
| V2-01 至 V2-04 | V2 | 先实现正文与轮次分离、授权和工具发现，再对接本包，执行真实 Codex、Pi 的 Web 用例 |

优先拿本包跑通真实 Web Work 的首个任务。CU-03、CU-04 可在 V2 接入期间并行。旧的 17–19 正式场景、纯净机安装与升级、双屏与原生对照仍按各自条件验收。

## 接口

- V2 接口基线为 [38348df](http://gitea:3000/awangs/PI-COFFEEV2/src/commit/38348dfc3b6877e028e70e0ba371060a4ee489ff/src/host/desktop-provider.ts)。[contract/desktop-provider.ts](contract/desktop-provider.ts) 是对应文件原文，SHA-256 为 `5a9e4f313f4e1bbb45ecd8c8fecf49029e2756c4d6d35a9f964368daff2026b2`。[声明](provider/index.d.mts)和[消费端示例](test/v2-consumer.mts)沿用 V2 类型。示例用于编译检查，不能作为真实授权实现。
- Host 只需按[任务书](V2-TASK.md)提供账号私有状态根目录、本地授权与停止回执处理。搜索读 capabilities，按需 open，整个轮次复用同一个会话，结束时 close。Host 为同一设备组织单一写入路径。不得复制状态目录以绕过未决结果。
- desktop.status 只读本地状态。desktop.inspect 先读目标窗口，作出选择后按 ID 申请控制。desktop.run 交给 R9 处理，受当前授权、任务限制、窗口和最新视图约束。图片单独返回。若 view 已过期且明确没有派发，重新观察再决定。结果不明时禁止重放。
- 保留 R9 的最后操作日志，另在 provider-receipts 以散列键保存 Host 调用号和结果摘要的对应关系。先独占预留，派发后原子替换。同号重复只返回摘要。查询用 session.receipt(id)，无需重交参数。未知结果维持未知。各业务任务使用唯一 task，跨轮查询仍需匹配 generation 与目标版本。当前摘要没有自动清理机制，后续需在保证未决操作可追溯的前提下制定容量与保留规则。
- 可选 prepareDisplay 只交给有权接续桌面的受信服务。服务遵守 AbortSignal，负责处理准备失败时的内部资源和超时。提供方确认已停后才调用 release，confirmed 与 displayReturned 分列。没有显示服务时，沿用原有活动桌面。生产部署仍需外部 RDP 接续能力和 R9 组件目录。

## 从 R9 重建

按 [R9 还原说明](../r9/README.md)还原并在专用 Windows 机上构建 Server。使用该次构建的 dist 与锁定依赖，含 TypeScript 和 ws 8.21.3。下面在本目录执行，使用全新输出目录。构建脚本保留模块相对位置，校验主包版本及固定摘要，按静态引用挑选文件。不要把整个旧 Server 目录复制到 V2。

```powershell
node.exe build.mjs $serverDist $serverNodeModules $newPackageDir
Push-Location $newPackageDir
npm.cmd pack --offline --ignore-scripts
Pop-Location
New-Item -ItemType Directory $unpackDir
tar.exe -xf "$newPackageDir\pi-coffee-desktop-provider-0.8.0.tgz" -C $unpackDir
node.exe test/pack-check.mjs "$unpackDir\package"
```

## 在专用 Windows 机复核交付包

在含 test、contract 两个子目录的全新目录执行。将 $packageFile 设为接入包的完整路径，$tsc 设为 TypeScript 的 bin/tsc 路径。测试目录 provider 是指向刚安装的本地包的目录联接，不依赖原 Server 的 dist。源码工作树中已有 provider 目录，请另建消费端目录。

```powershell
Set-Content -Encoding ascii package.json '{"name":"r10-consumer","type":"module","version":"1.0.0","private":true}'
npm.cmd install --offline --ignore-scripts --no-audit --no-fund $packageFile
node.exe $tsc --strict --noEmit --module NodeNext --moduleResolution NodeNext --target ES2022 test/v2-consumer.mts
New-Item -ItemType Junction -Path provider -Target "$PWD\node_modules\@pi-coffee\desktop-provider"
node.exe --experimental-strip-types --test --test-reporter=tap test/*.test.mjs
```

全流程只读本地测试配置或独立样本。真实 Windows 操作另见[诊断报告](../../progress/153/r10/README.md)。回退时停止接新调用，核对撤权、未决动作和显示归还，保留私有回执目录。只能在后续新任务上切换版本。
