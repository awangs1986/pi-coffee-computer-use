# Computer Use 全量 Rust 迁移基线

**静态检查后续**　原 inventory.json 保留初始阶段状态。当前查阅 [79 项职责映射](progress/rust/parity-map.csv)、[编译来源摘要](progress/rust/pi-source.sha256)、[Pi 实测](progress/rust/pi-parity.md)。此轮 Windows 与 Linux 是测试候选，Mac 只交叉检查。

正文沿用 R2 及对话中的 R2-A1。产品验收依据为 [用户原话](goal.md)，唯一日常流程见 [WORKFLOW.md](WORKFLOW.md)。逐文件来源、制品、摘要与间接依赖见 [机器可读清单](progress/rust/inventory.json)，验收仍沿用 [R01–R26](progress/rust/acceptance.csv)。

| 身份 | 已锁定事实 | 待核验 |
|---|---|---|
| 原源码基准 | `28d159352f3000da0af6e60bdc230ea06dd9383e` | 运行时行为按原公开接口取样 |
| Windows 基准全包 | `R16-full-288282a.zip`，Provider、助手 `0.16.0-rc.1`，Cua `0.84.1`，协议 1，buildId `b0760d5d33877562877e82f420a484fb35ebbb72e988150bbcd04f972841f538` | 旧制品的证据见 [R16 发布说明](tools/r16/RELEASE.md) |
| Linux 与 macOS 基准 | R13.2 Provider `0.12.0`，Cua `0.84.1`。R13.2 打包引入 R12 Provider `0.10.0` 及其回执、文档与执行逻辑 | 五类 Linux 桌面、Mac 已有授权与图像结果需用 Rust 候选复验 |
| R16 最新行为候选 | 工作区以原源码基准为底，保留桌面归还和回执保留修复；对应应用和测试的 Git diff SHA-256 为 `63e2e51340b02a6c706aa5a1bd1b0adf1e1a72ff4fe4737a46dcf26ac7033ebf`。154 重建 full 配套制品并通过 `check-pair.mjs`，buildId `ae5386540c7f8fd9cf88f83b2826ba2b6257ce9984d5fea16acc334c1832cdaa` | 真实 RDP 及 V2 归还联调 |
| 真实隔离 V2 | 154 上构建真实 V2 `2.1.0`、`249c02efa1f10a9c579f34f2f432ac1eaefd4108`。仅替换隔离副本的 R16 配套制品固定值，实际 `verifyR16Install` 核对 `ae53865…` 成功，真实工厂选择 R16 并限定所配任务。Host 选择原生 Pi，Web 返回 HTTP 200 | P0-03 的真实 Agent 任务、153 绑定、应用读写和归还 |
| 实际生产 | 只读取清单，V2 `2.1.0`、`249c02efa1f10a9c579f34f2f432ac1eaefd4108`，导入的 R16 buildId 为 `b0760d5d33877562877e82f420a484fb35ebbb72e988150bbcd04f972841f538` | 本轮验证使用隔离环境 |
| Rust 候选 | 工作区 Cargo workspace，开发版本 `0.17.0`。隔离配对 `e5ddef1…` 已在真实 V2 工厂通过 Work 只读状态试验，并实测 SSH 原始流完整安装与缓存复用 | 真实设备握手、应用和 R01–R26 验收 |

153 的 [48/48 定向记录](progress/153/r16/lifecycle.md) 为工作区候选的受控回归证据，按 R2-A1 保持 REPORTED。本轮以同一工作区源码在 153 复跑 display、retire 和 command-channel 三个套件，共 22/22 通过。样本涉及协议端点与文件账本，真实 RDP、V2 归还和 Rust 迁移各有独立验收。

154 重建的行为基准包位于 `../artifacts/R16-Rust-migration-baseline-ae53865.tar`，外层 SHA-256 为 `4e1d76d5e436c44e86aeeb5d5b75690efbbd44fd4c6b845916d60b5718217c8d`。Provider 和 Windows ZIP 分别为 `d4ac3b94ede95e7d9a58e74c2efae4d32b678a585dd06102fb95c7b66e5a5564`、`b5e07f096edfae803fc0f100caf6f1a60135c5d2d12c7e5d9171b4afa99a54a5`。发布元数据 SHA-256 为 `a6e85bca75ab737c0327513048137b155353a566a11615820d02575fab8f2333`。基准包用于隔离取证，生产仍使用原配对。

## 当前业务配对

Windows x64、Linux x86_64 和 macOS arm64 的业务制品与最新隔离 V2 接入见 [R2 业务候选与验收记录](progress/rust/business-candidate.md)。下列只读制品用于记录首次真实写入以前的阶段。

## 三平台只读开发候选

归档 `../artifacts/Computer-Use-Rust-R2-read-candidates.tar`，SHA-256 `3d5c3162e0f681c98e20a75fe8b4ab5cca99c1e47b077cb73930ba1bb142987f`。构建基于本页锁定提交的工作区修改，组件版本为 Rust Provider/助手 `0.17.0`、Cua `0.84.1`、协议 `1`。

| 平台与目标 | buildId | 配对清单 SHA-256 |
|---|---|---|
| Windows · x86_64-pc-windows-gnu | `59efaf204ae1b86c5d145a2a0206990660a7a90008916f6febd6d45773967506` | `ed1e77936191591f6049f1500b1352414f610bf99529a398545595fa694aaabf` |
| Linux · x86_64-unknown-linux-gnu | `c3598938d8ab2b62190d6f5300c2229da08b7b9e896bc690b941b66bbf7bd637` | `508a3e7845fe7d25abf8b7165aa72bfdfdd5b0acae6c5e5ebe87f3a2a6619a2a` |
| macOS · aarch64-apple-darwin | `35304ec6dbec3b04d7d774877f268a1a442e7108c8ebddaea57a1a3e48515043` | `789822f38a02ad5b2c9848fdbbfbbf2f292f6aeefdceccd72578b109bb416e9b` |

最新 Windows 配对通过隔离 V2 只读调用和故障补报。Linux 包验证冷装、丢回执查证和复用。Mac 包内向导在 105 签名核验后回传给 154 打包，105 的临时签名文件已清理。正式切换仍按 [R01–R26](progress/rust/acceptance.csv)验收。

后续 Linux 虚拟桌面开发候选单独打包，沿用同一 Host 接口。新增的 buildId 和配对摘要见 [最新 Linux 只读配对](progress/rust/platform-setup.md#最新-linux-只读配对)。

当前 Windows P1 缺包验证使用最新同源码只读配对，Windows 设备 buildId 为 `263584e…`。Host、适配器和配对摘要见 [制品核验](progress/rust/release-evidence.md#配对与取证)。先完成真实只读观察和归还，再按 R2-A1 验首次真实写入。

候选 Rust 依赖版本和声明的许可证由锁定的 Cargo 依赖图按编译目标导出。各设备包另带 Cua 许可证及第三方声明。实际发行仍需汇总宿主系统依赖、RDP 和 Linux 可选桌面组件的运行时清单。[Cargo 依赖清单](progress/rust/candidate-cargo-dependencies.json)

## 契约来源

- R16 [公开 Provider](tools/r16/provider/index.d.mts)、[命令行](tools/r16/CLI.md)、[发布配对](tools/r16/BUILD.md)与[验收依据](tools/r16/TEST-AUDIT.md)。
- R13.2 [平台接入](tools/r13/README.md)、[公开接口](tools/r13/provider/index.d.mts)和 [R12 实际展开方式](tools/r13/build.mjs)。
- ADR-R01–R06 以 R2 正文为准。原生 SSH 独立可用，首次观察才部署，已授权时接续同一桌面，后台优先并绑定最新视图，未决写入原号查证，资源释放提醒、REPORT 和首次授权继续可用。
- 首次真实写入前必须落盘原操作号和目标的未决状态。派发后断线和 Provider 重启按原机原号只读核验。P2 验证完整的跨版本对账与回退。
- 安装包依序选择 LocalSend、SCP、SSH 二进制流和 PowerShell 分块。结果未知先查原机原号与暂存包。验证版本、长度和 SHA-256 后使用该包。仍未知时保留未决并停止。
- 独立宿主与真实隔离 V2 分别保留真实观察、原号回执及停止归还证据。
