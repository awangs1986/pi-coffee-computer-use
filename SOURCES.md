# 源码定位与还原

交接包保留三个候选各自相对于基线的全部差异文件，以及理解桌面链路需要的既有文件。全部采用原始路径和字节。每棵树都可用原仓的固定基线还原。没有把两个 Pi 分支拼成一个不存在的发布版本。

| 目录 | 对应原仓 | 固定基线 | 候选 | 已收录 | 相对基线新增或修改 |
|---|---|---|---|---:|---:|
| [Server](sources/server/) | [pi-coffee-server](http://gitea/awangs/pi-coffee-server) | 94a3a6c | a20f055 | 225 | 173 |
| [Windows 助手](sources/device/packages/desktop-runner/) | [pi-coffee](http://gitea/awangs/pi-coffee) | f7b9486 | fdaa936 | 71 | 59 |
| [Pi Handoff](sources/handoff/packages/context-handoff/) | [pi-coffee](http://gitea/awangs/pi-coffee) | b207aee | 87f1b09 | 71 | 10 |

[完整提交、基线及树标识](provenance/sources.json) · [Server 文件](provenance/server.tsv) · [设备文件](provenance/device.tsv) · [Pi 文件](provenance/handoff.tsv)。Server 两端主线一致。Pi 的 Gitea 主线比 GitHub 主线多 166 个提交。设备候选沿用 Gitea 祖先，手动交接分支沿用 GitHub 祖先并单独对齐原 Server 固定的插件源码。这里交接工作成果，保留原仓所有权、依赖和发布流程。

## R14.1 开发候选

[构建器](tools/r14/build.mjs)使用 R13.2 固定 Provider 与完整补丁，另从 R14 RC2 的固定设备包复用 Node、Cua 和许可。R14 原版构建器及其输入规则保留在 `c67860f`。见 [0.9.3 接入说明](tools/r14/DEVELOPMENT-14.1.md)和 [151 记录](progress/151/r14.1/README.md)。

## R14 Windows Cua 候选

[构建入口](tools/r14/build.mjs)使用 R13.2 的固定 Provider 和 V2 完整补丁、签名 Windows Node、许可与 Cua 官方 CLI。设备包从 [Windows 源码](tools/r14/windows/) 独立生成，复用 R13 驱动传输、PNG 和资源跟踪代码。[Provider](tools/r14/provider/) 在装配时更新 Windows 分支、接入类型与设备摘要。详见[接入说明](tools/r14/RELEASE.md)及 [151 验证](progress/151/r14/README.md)。

## R13.2 Mac 真机候选

基于 b083b55，Provider 和 POSIX 助手更新至 0.12.0。沿用 0.11.2 向导、0.84.1 Cua 及原 Windows 载荷。以 [完整补丁](tools/r13/v2/README.md) 在 PI-COFFEEV2 42d0e85 独立检出还原。补丁已经嵌入 npm 包。Host 另配置 [离线制品](tools/r13/DEPLOY.md)，无需向 105 传送全量离线包。接续依赖和[验证边界](tools/r13/MAC-RESUME.md)分开说明。参见 [105 报告](progress/105/r13.2/README.md)。

## R13.1 Mac 首次设置

0.11.2 在初版 0d38b59 基础上修复原生拖动手势冲突，新增 AppKit 回归。请配套 0.11.2 的向导、依赖包和依赖锁。

在 19ccebc 上新增 [AppKit 原生向导](tools/r13/mac-guide/)、[设备端](tools/r13/device/mac-setup.mjs)、[Host 与 Web](tools/r13/v2/mac-setup.md)。从 42d0e85 使用完整补丁即可还原 V2。向导随离线制品单独分发。构建见 [Mac 说明](tools/r13/MAC.md)，[105 现场](progress/105/r13.1/README.md)列出未验收范围。

## R13 候选

[源码和装配](tools/r13/README.md)以本仓 5314c21 的 R12 为开发起点，保留原 Windows 代码，新增 POSIX 设备助手、Cua Driver 0.84.1 适配和 Host 分流。[制品来源](tools/r13/DEPLOY.md)、[KWin 构建](tools/r13/kwin/README.md)、[V2 增量](tools/r13/v2/README.md)、[154 证据](progress/154/r13-development/evidence.json)分列。完整 R13 V2 补丁直接针对 42d0e85de84191234bd33a0530cdf170b34185a6，已含 0.11.0 安装包。请勿重复应用 R12 完整补丁。

## R12 候选

[构建说明](tools/r12/README.md)以本仓 R11 提交 1ab28ab 为开发起点，使用 R9 ce8b67a 的固定 Server dist 和 coffee-070.zip，直接应用 [R12 设备文件](tools/r12/device/) 生成 coffee-090.zip，再由 [Provider 源码](tools/r12/provider/) 构建 0.10.0。验收环境版本和包摘要见 [153 证据](progress/153/r12/tdd.json)。

[V2 增量](tools/r12/v2/)针对 PI-COFFEEV2 main 的 42d0e85de84191234bd33a0530cdf170b34185a6。三个工具的边界类型与原版一致。按 [V2 接入说明](tools/r12/V2-TASK.md)从完整二进制补丁或拆分文件还原，勿重复应用。原仓与本仓早期候选未改。

## R11 基线

[构建与验证](tools/r11/README.md)以本仓 R10 提交 581417e 的接口和 R9 固定 Server dist 为基线。设备以 R9 主包为输入，应用 [Windows 增量](tools/r11/device/)，生成 0.8.0 主包及清单。[接入包源码](tools/r11/provider/)生成 0.9.0，构建期同步主包摘要和握手版本。版本与实测摘要在 [153 记录](progress/153/r11/tdd.json)。R10 文件及上游基线保留原样。

## R10 第一批

独立的 [Provider 0.8.0 源码与构建方法](tools/r10/README.md)以本仓 R9 提交 ce8b67a 还原的 Server dist 为输入。保留 [V2 38348df 接口快照](tools/r10/contract/desktop-provider.ts)。包内 Windows 助手仍为 0.7.0。[153 交付包验证和摘要](progress/153/r10/README.md)与[V2 开发任务书](tools/r10/V2-TASK.md)分列。未修改两边原仓或运行服务。

## R9 增量

当前候选为 Windows 0.7.0。在已还原的 R8 两棵树上应用 [R9 补丁](tools/r9/README.md)。[29 个变更文件](tools/r9/files.json)已在 [153 验证](progress/153/r9/README.md)。主包携带 Windows 构建的 CoffeeGraphics.dll，HCU 保持 0.5.6。测试样本、第三方软件渲染库均不进入产品。

## R8 增量

R8 为 Windows 0.6.0。先还原 R7，再按 [R8 说明](tools/r8/README.md)将两份补丁应用到对应根目录。[54 个变更文件](tools/r8/files.json)在 [153 实测](progress/153/r8/README.md)目录和补丁还原目录逐一匹配。HCU 仍为 0.5.6。评测工具和输入样本独立于产品。

## R7 增量

R7 为 Windows 0.5.9。还原 R6 后应用 [R7 两份补丁](tools/r7/README.md)。[50 个文件的 SHA-256](tools/r7/files.json)与[受测目录比对结果](progress/153/r7/README.md)配套。只有主助手和 Host 桥更新至 0.5.9，HCU 保持 0.5.6。现有主线与原始快照不变。

## R6 增量

在 R5 还原目录应用 [R6 的两份增量](tools/r6/README.md)。R6 主助手及桥均为 0.5.8。保留既有原始快照和 R5 发布前候选。对应 [46 个文件的校验清单](tools/r6/files.json)与[实测记录](progress/153/r6/README.md)。

## R5 增量

[还原说明及两份 Git 补丁](tools/r5/README.md)以 Server R4 和设备 fdaa936 为输入。Server 补丁包含新版主包，配套登记端一起更新。窗口范围和准备流程见还原后 Server 的 `deploy/desktop/README.md`。原始三棵树和来源清单不变。[变更字节摘要](tools/r5/files.json)与 [153 结果](progress/153/r5/README.md)分列。

## 旧设计与修订稿

[设计修订索引](docs/README.md)按原文件名给出当前产品判断。下列源码和 sources/server/docs 中的文档保留候选原始字节，供核对当时实现与还原版本。当前产品行为以 [WORKFLOW.md](WORKFLOW.md) 为准，证据与缺口见 [能力证据表](progress/CAPABILITIES.md)。

## 按问题找代码

| 现场 | 首先查看 |
|---|---|
| Codex 看不到工具，审批未到达 | [Codex 接入](sources/server/src/host/codex/desktop.ts) · [审批](sources/server/src/host/codex/coffee-approvals.ts) · [Registry](sources/server/src/host/tool-registry/) |
| Pi 工具发现、交接、恢复 | [Pi 扩展](sources/server/src/host/pi-environment-extension.ts) · [适配器](sources/server/src/host/pi-adapter.ts) · [交接日志](sources/handoff/packages/context-handoff/src/plugin/journal.ts) |
| SSHME 与 Work 目标混用 | [路由](sources/server/src/host/desktop/routing.ts) · [Runner](sources/server/src/host/runners.ts) · [SSH 通道](sources/server/src/host/runner-ssh.ts) |
| 预检、助手投送、版本绑定 | [Host 桌面目录](sources/server/src/host/desktop/) · [传输](sources/server/src/host/transfer.ts) · [注册组件与固定包](sources/server/packages/desktop-runner/) |
| 锁屏后未接续 | [传输选择](sources/server/packages/desktop-runner/transport.ts) · [作业许可](sources/server/packages/desktop-runner/dedicated.ts) · [IPC](sources/server/packages/desktop-runner/console-broker.ts) · [服务](sources/server/src/desktop-vm-console.ts) · [启动与归还](sources/server/src/host/desktop/job-display.ts) |
| 权限、回执、防重、回退 | [操作记录](sources/server/packages/desktop-runner/operations.ts) · [提供方](sources/server/src/host/tool-registry/providers/hcu.ts) · [Web](sources/server/public/desktop.js) |
| 窗口、控件、OCR、视觉、DX、游戏 | [设备入口](sources/device/packages/desktop-runner/README.md) · [主执行器](sources/device/packages/desktop-runner/omp-session.mjs) · [备用](sources/device/packages/desktop-runner/hcu-driver.mjs) · [第三方归属](sources/device/packages/desktop-runner/THIRD-PARTY.md) |
| 回归和评分 | [Server 用例](sources/server/test/) · [助手用例](sources/device/packages/desktop-runner/test/) · [独立评分](sources/server/scripts/desktop-score.mjs) · [专项汇总](sources/server/scripts/desktop-check-report.mjs) |

## 还原完整源码树

[R2 恢复候选](tools/r17/return/README.md)提供从 a20f055 开始的累计补丁。应用后再叠加 [R3 Host 准备超时补丁](tools/r17/deadline/README.md)，含新增五项测试。需要还原隔离控制候选时，再应用 [R4 桌面操作增量](tools/r17/interaction/README.md)。仅 R4 及之前的运营端沿用 R2。原始候选树仍按以下固定来源还原。

克隆本仓后从根目录执行以下命令。只需要 Git、Python 3 和原仓主线读取权限。脚本使用固定提交和原始文件标识，分别在临时克隆中计算 Git 树，一致后才导出至全新目录。它不会写回原仓，导出目录没有 Git 历史。可用 `--mirror` 指向有同一祖先的可信原仓镜像。不要把口令放进命令。两套 Pi 输出不能相互覆盖。

```sh
python3 tools/materialize.py server ../coffee-server-a20f055
python3 tools/materialize.py device ../coffee-device-fdaa936
python3 tools/materialize.py handoff ../coffee-handoff-87f1b09
```

直接浏览无需还原。完整构建和运行需要原仓声明的依赖、对应平台、独立测试环境及另行配置的授权。未提供个人登录、运行配置、浏览器状态、原始模型响应、生产环境或大体积外部运行时。历史文档中的相对路径基于当时的仓库或交付目录，主入口以本仓索引为准。

## 同名候选的区别

- 本轮验证的 [0.2.0-experimental.9](artifacts/context-handoff-0.2.0-experimental.9.tgz) 来自 408f45d，最终提交 87f1b09 只改测试。SHA-256 为 `695f3f8a974ac5c8b1693f5a4ab58e13529e03c2ca60df193549748fba0d0a81`。
- 12 月 18 日旧候选 3d0cd68 的同名归档 SHA-256 为 `2a5f864a3cd7495caa506379e063eae41e232d43e57a6deacd0f91e48dfd5807`。只保留其[相对 3d61b42 的源码差异](archive/previous-handoff/3d0cd68.patch)供比较。两者都不能用版本号单独识别。正式发布前核对两份实现并使用未占用的不可变版本，禁止覆盖既有制品。
- Server 的原始清单仍固定 experimental.8。本仓没有替换依赖，未创建发行版。
