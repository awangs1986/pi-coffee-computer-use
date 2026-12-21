# 第 17 项 · Server 候选补丁

如需接单时原登录已断开的恢复入口，使用[后续候选](../resume/README.md)。本页对应先完成关窗取证的版本。

基于交接仓还原的 Server a20f055。保留 sources、provenance 和原仓不变。[实际验证范围](../../../progress/153/r17/managed/README.md) · [独立运营端说明](overlay/deploy/desktop/README.md)

## 取用方式

只在新的开发副本使用。以下两条路径选其一。

| 已有源码 | 要用的文件 |
|---|---|
| [按 SOURCES.md 还原](../../../SOURCES.md)的原始 Server a20f055 | 在该目录运行 `git apply /绝对路径/server-a20f055-managed.patch`。此[累计补丁](server-a20f055-managed.patch)已含上轮诊断 |
| a20f055 加[上一轮诊断](../server-a20f055-display.patch) | 在已含诊断的副本运行 `git apply /绝对路径/server-after-diagnostics.patch`。只用[增量补丁](server-after-diagnostics.patch) |

[overlay](overlay/) 按 Server 相对路径列出累计变化的 26 个文件，便于直接审阅。它不含未改动的依赖文件。两条路径还原的完整目录已与本轮开发树逐文件核对。未更新原仓、切换线上服务或改写旧安装包。

## 实现入口

| 部分 | 代码 |
|---|---|
| 作业登记、真实目标与独立审批 | [登记](overlay/src/desktop-register.ts) · [私有目录、路由与身份](overlay/src/host/desktop/operator-job.ts) · [Host](overlay/src/main.ts) |
| 人工退出取证 | [工作站观察器](overlay/deploy/desktop/watch-client.ps1) · [运营端进程](overlay/src/desktop-exit-observer.ts) · [事件与心跳](overlay/src/host/desktop/exit-evidence.ts) |
| 显示服务 | [监督](overlay/src/desktop-supervise.ts) · [服务](overlay/src/desktop-managed.ts) · [持有和归还](overlay/src/host/desktop/job-display.ts) · [运行时核验](overlay/src/host/desktop/display-runtime.ts) |
| 事后核对 | [入口](overlay/src/desktop-receipt.ts) · [单号只读核对](overlay/src/host/desktop/job-receipt.ts) |
| 回归 | [本轮新增 40 项](overlay/test/desktop-exit-evidence.test.ts) · [上一轮交接诊断脚本](../windows-diagnostic.mjs) |

## 在获准 Windows 环境复核

仅限 Windows 153 隔离目录。按原 Server 锁文件和[上一轮说明](../README.md)准备依赖和诊断脚本。验证过程中不启动模型，不改系统策略。Windows 只验证适用的源码、只读会话元数据和模拟生命周期。Linux Host 和 WSL 不运行这些检查。

```powershell
$env:PI_COFFEE_MISHU = 'off'
$items = 'exit-evidence','job-display','retained','ssh','switch','runner-ui','console','console-rdp','console-recovery','console-restart','console-service' |
    ForEach-Object { "test/desktop-$_.test.ts" }
node.exe node_modules/vitest/vitest.mjs run --maxWorkers=1 @items
node.exe node_modules/typescript/bin/tsc -p tsconfig.json --pretty false --noEmitOnError --declaration false --sourceMap false
node.exe --experimental-transform-types --disable-warning=ExperimentalWarning windows-diagnostic.mjs
```

## 运营端交付

PI-Coffee-R17-Operator.tar.gz 独立交付，含从 Windows 编译结果选出的 5 个入口、23 个依赖模块、Linux 内核模块、Windows 客户端脚本、私有 FreeRDP 3 与上游版权资料。附内部 SHA256SUMS，保留三个库的相对符号链接。独立包依赖部署方的 Node、Xvfb、xauth、OpenSSH 和兼容系统库。完整 Host 需由上述还原目录构建。

重建运行时使用[四个固定 Debian 软件包的版本、来源和 SHA-256](freerdp-packages.json)。分别校验原包摘要，再用 dpkg-deb 的解包模式导出到同一个全新私有 runtime 目录，保留所有链接、许可及通知文件。不要做系统安装。制品摘要保存在[本轮结果](../../../progress/153/r17/managed/results.json)。线上默认配置不会使用本补丁。
