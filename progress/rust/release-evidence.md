# R2 制品还原与回退

**P0–P5 Windows 和 Linux 隔离候选**　[配对与适用范围](pi-parity.md) · [69 项来源摘要](pi-source.sha256) · [Pi 试次](pi-probes.json)。主机及 Windows CLI 与配套设备均由 154 构建，未打包新 Mac 制品。

## 配对与取证

| 制品 | 用途 | SHA-256 |
|---|---|---|
| [三平台业务配对](../../../artifacts/Computer-Use-Rust-R2-business-cf6efd1.tar) | Windows x64、Linux x86_64、macOS arm64 配对，含独立 FreeRDP 监管、Host 报告、V2 补丁、CLI、源码及许可 | `cab55cef8ac73f94e7e206325e0d19bfc32befd60243b743b0e53b61785d9154` |
| [153 同源码只读配对](../../../artifacts/Computer-Use-Rust-R2-windows-read-75daa60.tar) | R2-A1 已验 Windows 冷启动与只读观察。清单摘要 `75daa60862323086e4f140223a43eca54df00b6846da7c41e5505b9b6ec8f429` | `cebb6365bfd02c683deb2ae3e744d1204491a40163233f423f0aa76d66716840` |
| [Windows 保存恢复配对](../../../artifacts/Computer-Use-Rust-R2-windows-recovery-2cbb676.tar) | 153 已实测设备端 SSH 单次命令、实际保存和原号恢复。含同次编译的 Host 和设备包、源码与摘要。 | `e40d8dcbbbfd9df03e01eea2d683e72195ab52ba9dd8cc7a1b7ba2d94b1cb9be` |
| [Windows 保存关闭重开配对](../../../artifacts/Computer-Use-Rust-R2-windows-closure-c587a33.tar) | 153 实测原号关闭恢复、重开、文本与磁盘核验、进程收尾及报告。含同次编译的 Host、设备包、恢复源码、依赖及许可。 | `40a1f8e8a635820fe4e839176e1f6800ff7348a0bf38c32168857f5b5b305f47` |
| [Windows 双窗现场配对](../../../artifacts/Computer-Use-Rust-R2-windows-field-6889279.tar) | 153 实测同名窗口、空白控件后台编辑、拒绝未获准前台操作和活动桌面复用。含同次编译的宿主、设备及核对过的源码。 | `fa5906c080aacb6e168a47e9865d0c485eb66f68dc316db826ca3c7c1f717946` |
| [三平台控制与回执候选](../../../artifacts/Computer-Use-Rust-R2-three-platforms-control-fence.tar) | 同一源码构建 Windows、Linux、macOS，打入 CLI、源码、依赖、SBOM、许可与 V2 补丁。154 实测写入拦截，153 验证原生程序，105 验证原号查询和向导签名。 | `655ac4c4a44c933a13e1b29ab6103934189fd1b008ea8c3b2cdce8f6103f22a8` |
| [三平台原回执兼容候选](../../../artifacts/Computer-Use-Rust-R2-three-platforms-legacy-dispatch.tar) | 最新 Rust Provider 保留旧版已确认的派发状态、失败原因及进度。包含三平台完整配对、源码、CLI 和 SBOM。隔离 V2 已验三份新配对，远端助手沿用上一行的构建号及包摘要。 | `7508ea33da7e97a2fcffd15b88c4f68801b0ae3bcffb8eefc34542eae189d0c7` |
| [三平台保存恢复候选](../../../artifacts/Computer-Use-Rust-R2-three-platforms-save-recovery.tar) | 同一次源码快照构建三平台，新增 POSIX 保存回执查证。包含三套配对、恢复源码、CLI、SBOM、许可和隔离 V2 补丁。 | `ac38d88451e5b3349b600fca44771634b631a4b10ceb69ba27ac5868dc5e8e14` |
| [Linux GNOME 候选](../../../artifacts/Computer-Use-Rust-R2-linux-gnome-848e104.tar) | 原登录真实文字观察及归还通过，私有 Wayland 局部图通过。包含 Linux 配对、CLI、源码、依赖清单、许可和回归记录。 | `2d2c1fce0abff8cb1d7d433f213e597ae0069356d5921abc8f8b213a24bb3aba` |
| [macOS 控件候选](../../../artifacts/Computer-Use-Rust-R2-macos-controls-22fbb16.tar) | 用同一快照内的单个控件凭证核实可操作性，识别精确激活回执，保留关闭的进程退出判据。包含 macOS 配对、签名向导、CLI、源码、依赖清单、许可和回归记录。 | `3fd65bf332756a1e288450098ad84ca97b7bc40b8db39b0666b541c26809f4b4` |
| [三平台关闭恢复候选](../../../artifacts/Computer-Use-Rust-R2-three-platforms-close-recovery.tar) | 三平台使用同一源码快照，关窗前绑定原文档和进程。包含三套配对、CLI、签名向导、源码、SBOM、许可及回归记录。 | `a7f4a59508bfa210483ca92ae8cb1ac9ba5d3674b9eb4d098d943c62656ca3d6` |
| [三平台派发回执候选](../../../artifacts/Computer-Use-Rust-R2-dispatch-proof.tar) | 区分已派发与效果未知，支持最终保存回执丢失时按原号恢复。包含三套配对、CLI、签名向导、源码、SBOM、许可及回归。 | `ebdc72a4a2fbf47cb25fd0267925e1636afe8f562ce3e380c86c7b99fd777d83` |
| [Windows 前台视觉增量候选](../../../artifacts/Computer-Use-Rust-R2-windows-vision-2289af9.tar) | 更新 Windows 原尺寸帧和 Cua 前台点击派发判定，附完整 Windows 配对、源码、清单及许可。三平台归档仍作为 Linux 与 macOS 配对的来源。 | `8e517ce7d43d23cb9e63b9545404898387d02cab811a6224401bab59e18db605` |

### Windows 前台视觉增量候选

Windows 构建号 `2289af9edb8e13a9b8b0ebb9e6d6277e13859cd6976429bc1dd6c9110112e800`，配对清单 SHA-256 为 `62b527109747868550d381ceddb61ed6406dfcfa6f72139bcb694500920e6a4d`。154 构建 Windows x64 业务包，执行 5 项定向测试并完成 macOS arm64 交叉检查。外层归档的 109 个文件逐一核验。Host 二进制与三平台派发回执候选一致。153 的实机局部帧、一次点击及并发写权证据来自前一配对 `1c4e3b5…`，本次派发回执修复只完成组件与构建验证。 [实机记录](windows-bootstrap.md#153-局部图前台单击与并发控制)

### 三平台派发回执候选

154 在同一源码快照构建三平台制品。解包后逐文件验证，`source.sha256` 的 SHA-256 为 `d897a15157d91395fa0f1e490dda43ffea60bd64815178b25a01b66f07b258e7`。真实隔离 V2 `249c02e` 的配对加载器校验了三份候选。105 校验签名后的同版向导，并清理临时签名目录。

| 平台 | buildId | 配对清单 SHA-256 |
|---|---|---|
| Windows x64 | `02d497793af4866d4b886a94c70f9ccecdd65c3ddd50dab81465f58c1759d42f` | `b3604e5f02dc998e34b68fae0682e5694d67cbe8d60bca4f46f24469ada225cf` |
| Linux x64 | `42f22a6a28b7ad0e0bd5b8722e7a52c34d259c7a85e89976f709df1a4e6a492e` | `2d68f96806817a75cf35c7dd2d78ff67547bb1e196792bdc03eeb4077c1563da` |
| macOS arm64 | `2156cca215075a72309e64e13a1befb0e38d4ff063d295eb60a404d7e7bcbf58` | `f688d246d1f538d08f9965cbaee1d988dd7eba8378a39aa54fb9921fd97eeb52` |

三个配对均有实际运行握手。153 经隔离 V2 Work 验证缺包冷装、同版复用、真实局部图和显示归还。154 经独立 CLI 观察 Mousepad 取得 160 × 100 PNG，原号查证和控制限制保持。105 经独立 CLI 观察 TextEdit、查询原号，在第二次连接时核实助手复用和新增传输 0 字节。三台的本轮临时安装及样本均已清理。 [Windows 结果](windows-bootstrap.md#153-当前配对的冷装及同版复用) · [平台结果](platform-setup.md#105-同版复用及原号查证)

### 三平台关闭恢复候选

154 从同包恢复源码并逐文件验证，`source.sha256` 的摘要为 `cf4182695ed63c5a284de1938480e736cb53d8b6fa28b76d0aea8767af27726f`。隔离 V2 `249c02e` 的实际加载器接受三份配对。105 核对同版助手并签发向导后，删除签名临时文件。

| 平台 | buildId | 配对清单 SHA-256 |
|---|---|---|
| Windows x64 | `5ffc6b722da406cbfb27c452cd575c38c3836296fa3fd502bfff8a8bd9d2743c` | `265f072143429cb9c549f0d2e40496b7d90d0b916f3cdade189a1cdc4c734f30` |
| Linux x64 | `ba091a8a3f6fcf6722dc87d4258c389e3c22a828ac7d39f71b4b0ae08d18300b` | `74265b9ed986ec789d83e30a72f718d5b34d5f9ba8207f1190cf2c39d35ba187` |
| macOS arm64 | `2f4cfe6f42a45b00a6beb9a4bfd461ecc7f380467a82ff0b82fb67ba5b8d99ab` | `9d6c921a91ca4b258d16e8c35a0dc9501234cd8b88668a076e5a4495305cf2c7` |

### macOS 控件候选

macOS arm64 buildId 为 `22fbb16568a2aed3cdf84268cb5ba6a96b502ce7c470f92741c4533f35a13deb`。配对清单 SHA-256 为 `0ed5bafddf7f7c47c726f4d468837c93e1f0671c3bc749094ce5831d8fafdc93`，设备包 SHA-256 为 `e40cea7b1d7a4de861497a3589d9ba5984339a9edd1cf4bff12614af04e1ccce`。154 从同包恢复源码并逐文件核验，`source.sha256` 的摘要为 `1d9a0932a59700d815b88263e3955a3e746c758c0963c1a2e33fe34d41e258f5`。隔离 V2 `249c02e` 的实际加载器通过检查并返回连接工厂。105 校验 arm64 助手签名并签出同次构建的向导。 [平台现场](platform-setup.md#105-控件寻址与关闭核验)

### Linux GNOME 候选

Linux x64 buildId 为 `848e104624021ff73d0f3a97065e795a2ea6cb31f0d7c08fdfa133cafe2e20a5`。配对清单 SHA-256 为 `a043c413cae78a0eb880f0cd722dff673e8caf8cc0e79514c02fc33ddd0ebfff`，设备包 SHA-256 为 `e3a2768508bee6ab833ab8f81d3d9094b8c59915d8b66a0f85829c650a19a3ec`。154 从同包恢复源码并逐文件核验，`source.sha256` 的摘要为 `cb155202ee95f489d4f4274a31e56009e2f557d6616bb10eda8dcecb95cca416`。隔离 V2 `249c02e` 的实际加载器接受该配对并返回连接工厂。105 向导启动验证使用三平台归档中的 `1101e0e…` 配对。[平台现场记录](platform-setup.md#154-原-gnome-wayland-登录复核)

### POSIX 保存恢复候选

154 构建、解包并逐文件核验恢复源码，`source.sha256` 的摘要为 `3d6d07645ffb0ae49c1ce3115598273d3163df55c1a428e0c43bf5f38e822c80`。隔离 V2 `249c02e` 的实际加载器接受三个配对。105 上的 macOS 向导签名已验证，同版独立 CLI 完成真实 TextEdit 只读验收，临时文件均已清理。[POSIX 现场及回归记录](platform-setup.md#105-独立-cli-与-posix-保存对账)

| 平台 | buildId | 配对清单 SHA-256 |
|---|---|---|
| Windows x64 | `c75f52f606d95758469c17fdfbdbd7e31e54c1bd3f395e75517c1f5f6abcdba6` | `e47c8ff814b74ae265f83c9e5f18508879ef93eb97550ffbefa842c8ce4a73c7` |
| Linux x64 | `1b3796b3b58f696da60d15c1d894576e9fc5c505121d05c02a305e4b955d6007` | `e8c3d36242c4582d8ecad5e9107e0605c117e1c3af1317ae2425705b9a08852a` |
| macOS arm64 | `1101e0e64d6d532d772cade30445de8675612808b883c31ceb88241338d5567d` | `8c9af2b85d773b0589f3348bb00c448ebbdd4d519bac856d9231d3f281b1749d` |

### 原回执兼容更新

154 以 R13.2 Provider 0.12.0 和 R16 `288282a` 原发行包的账本模块生成两种旧回执。旧版已确认派发，应用结果仍未知。修复前，Rust 原号查询返回 `dispatch: unknown`。更新后保留 `dispatch: sent`、`save_unconfirmed` 和 `verify_only`，禁止重放。缺少旧登录凭据时对账未确认，不启动远端会话，同一写入栅栏保持。三组定向回归合计 8 项通过。图形动作由受控协议样本提供，真实应用升级验收保持开放。

新配对清单摘要见下表。三份设备包的字节、buildId 及摘要经比对与控制和回执候选相同。隔离 V2 `249c02e` 的实际加载器均接受新配对。源码归档已在 154 解包并逐文件核验，`source.sha256` 的摘要为 `ab1dfcbb170cada6c6c3024c4fe2faf65c6f6f4346bb652c29e9899854f889b8`。

| 平台 | 原回执兼容配对清单 SHA-256 |
|---|---|
| Windows x64 | `d44b9e9ebca2e419c3130b241f9ce0a11a28cd62459bc31a5ccda42ff9491b63` |
| Linux x64 | `a64590b9bd006940fac818f63576846650b3121d15ce90f46aaff4e80da9a5d6` |
| macOS arm64 | `29682564406efe28e912fe128647e26231f36f4bb23ef3251a515c97c35a127d` |

### 三平台设备构建证据

新三平台候选共用同一 Rust Host 及宿主适配。已在 154 解包并逐文件核对恢复源码，`source.sha256` 的 SHA-256 为 `37a8d554e5e21636b293445a5d440cfa905f7d5bb8d734e922b24ab041445f52`。设定隔离 V2 的平台配对时使用各自的 `pair.json` 摘要。

| 平台 | buildId | 配对清单 SHA-256 |
|---|---|---|
| Windows x64 | `3fa1b4ea40bd9bb1c0484265d8a86c98dcb5ea92b3f5ea87352b96a0ee6d3c1c` | `050953ded95b31b14741a18c0bbbf84b5fd8e373623f6c7c0a0b70f140260aea` |
| Linux x64 | `459f31da8c6d349e393a4ebf4c7b30b1fd55ded283476435eabb69f979dbecc5` | `4d33b16e1e16656491378330628fd565b9fe61ce3509dc4dc8cf9269b8e131e0` |
| macOS arm64 | `0b98f00e73aef5a9b5f03e34a7ec3019849f4cee9d8c6b78f0f2a3addd865658` | `df33f18be186653f5d5029a58a9d4ed6ca43be52af6cc0b8f10d79bf8905d5ee` |

制品源基线为 Git `28d159352f3000da0af6e60bdc230ea06dd9383e`，实际编译使用有改动的源码快照。业务包内的 `source.tar.gz` 收录 workspace、Rust 构建脚本、向导原始 Info.plist 和 KWin 输入锁。154 已在新目录解包，并按同包的 `source.sha256` 核对全部文件。归档另含针对 V2 `249c02e` 的接入补丁。

`manifest.json` 记录外层文件摘要、设备构建号、配对清单摘要和设备包大小。三套业务设备包逐文件校验。Windows 重建只读和业务包，修复交互助手的跨权限进程身份检查与双向管道。Windows 业务构建号 `82c844dfcf22eb8edfeb26713ba8dd04a8583a249e2fde99976e6c690b47d913`，清单摘要 `38d21d4630e1793e0342ab6e9e45099997724f4d86d0352395a1bef6ae8b51a7`。Linux、macOS 和 Rust Host 二进制沿用已固定制品。V2 补齐省略旧依赖时的 RDP 类型声明，154 在两套旧桌面包缺席时完成类型检查和运行时打包。 [153 现场记录](windows-bootstrap.md#153-真实只读接续)

## 运行时与依赖

- Windows 设备包使用 Rust 助手、固定 Cua 0.84.1 和 Windows 系统任务功能。PowerShell 用于安装自举和启动环境。macOS 设备包含同次编译、在 105 重新签名的 Rust AppKit 向导。三平台设备包均无 Node 或旧助手脚本。
- Linux 设备的 JavaScript 为 Cua 上游的 GNOME WinRects 扩展。可选的 KDE Wayland 组件随外层归档单独提供，独立 ABI 锁及许可证留在组件内。配套 Rust 设备仍要求授权明确启用。
- `runtime-sbom.json` 记录设备文件摘要、Cargo 依赖及许可、系统依赖、可选 KWin 和受管 FreeRDP 的固定上游软件包。归档收录 45 个 Rust 依赖的许可证原文。固定 Cua 许可和第三方声明随设备包。V2 保留 Node 薄适配和已有 SSH、SCP、LocalSend 能力。受管 FreeRDP 客户端使用宿主已有或独立制备的系统运行时，进程由同一配对内的 Rust 代码监管。

## 构建与复核

在读过 `toolchain.txt` 并准备好对应 Rust 工具链、目标链接器、macOS SDK 和 Cargo.lock 的构建机上，解出 `source.tar.gz` 后先运行 `sha256sum -c source.sha256`。使用锁定的依赖目录构建 `cu-provider` 和设备助手。业务设备启用 `business` feature，只读 Windows 设备关闭该 feature。

~~~sh
cargo build --locked --offline -p cu-provider --release
cargo build --locked --offline -p cu-device --release --features business
cargo build --locked --offline -p cu-device --release --features business --target x86_64-pc-windows-gnu
cargo build --locked --offline -p cu-device --release --features business --target aarch64-apple-darwin
cargo build --locked --offline -p cu-device --release --target x86_64-pc-windows-gnu
~~~

两次 Windows 构建使用相同的 Cargo 输出路径。构建只读版本前先保存业务二进制，或分别指定两个 `CARGO_TARGET_DIR`。按 `toolchain.txt` 配置 MinGW 与 Apple 交叉链接器，并使用 macOS deployment target 11.0。签名向导的 AppKit 最低系统版本沿用 Info.plist。用 [Windows 构建器](../../tools/rust/build-windows.py)及 [POSIX 构建器](../../tools/rust/build-posix.py)生成配对，传入同次编译的 Linux Provider 和源码中的 Host 适配器。两个构建器会核对输入的固定 Cua 归档。macOS 先用 [向导签名脚本](../../tools/rust/package-macos-guide.sh)生成向导，再用 POSIX 构建器打入设备包。可选 KWin 依照 [ABI 锁及构建说明](../../tools/r13/kwin/README.md) 单独生成。

同一工作树的可还原性已由源码摘要验证。跨环境重新编译后逐字节相同还缺独立构建证据。当前架构覆盖 Windows x64、Linux x86_64 和 macOS arm64。

## 切换和回退

1. 在隔离 V2 配置该平台的最新配对，核对真实目标、清单摘要和允许范围。Windows 先用上述只读配对完成缺包安装、真实观察、停止和归还。
2. 正式切换前核实原 Provider、远端助手和显示预约均已释放。保留原目标、未决操作号、回执、报告及写入限制。只在下一次观察时启用配套版本。
3. 若需回退，按平台恢复已验证的完整 Host 与设备配对。Windows 的旧基线是 R16 `288282a`，POSIX 的旧基线是 R13.2。隔离行为修复候选 `ae53865` 与实际旧制品分别记录。恢复旧版本写权前，先用同一原号证实旧账本仍可查询且能阻止重复写入。未决无法证明时继续只读对账。旧配对、摘要和适用范围见 [迁移基线](../../RUST-MIGRATION-BASELINE.md)。

隔离 V2 可在同一 Host 按原授权目标选择三平台配对。153 已通过隔离 Work 的真实只读流程和独立宿主 CLI 验证。三平台分别完成真实旧配对回退核验，Linux 与 Mac 按只读授予继续查证两个原号。三平台实际 Web/Agent 与生产切换仍按验收表跟进。[R01–R26](acceptance.csv)

Windows 恢复配对的设备 buildId 为 `2cbb6763d0ea8f0fa4a6be951718a4b5351a68a36c817790ce1599cd72814ddf`。配对清单 SHA-256 为 `ee5fb620560c38de1dc1b961cdd3bf7fcf04ab14f982a6dbc01a537e82545422`，ZIP SHA-256 为 `c5f769d80ddc6284675f70d79da01680307a2dc0c997f2cca8073f70a991b07a`。该配对基于有改动的 `28d1593` 快照，包内 `source.tar.gz` 及 `source.sha256` 对应实机保存恢复版本。关闭原号仍未决，完整关闭重开验收开放。[153 现场记录](windows-bootstrap.md#原生单次命令与真实保存恢复)

新版 Windows 配对的设备 buildId 为 `c587a33a5cc18ee19564547ee9d60a5a30597be9d2ddfadf831029143c320a2d`，配对清单 SHA-256 为 `91f53e0e315aabfd458abaafc165d4878516918dec288278090bab387e32d6a3`，设备 ZIP SHA-256 为 `6a232ceaa2706e1b90a7e6165b91e2c486e9447f34d424ea0889f46071b809dc`。使用此前遗留的原关闭号完成实机恢复及重开。新包源码在 154 从归档解出并逐文件核对，清单确认 Windows 设备包使用 Rust 助手和固定 Cua。 [现场记录](windows-bootstrap.md#153-同号关闭对账与重开)

双窗现场配对 buildId 为 `688927976ac0ef9edd77e8d358a7a5350fcdd1b4d674cf2903bdc9c57642d2b2`，配对清单 SHA-256 为 `1656d19df171ba928225c08a58eb8c2da10d7b1230024a3b5af19938437e4ac9`，设备 ZIP SHA-256 为 `4a8f765b8fa88a04bb75a34cf8d17a7576ced6b184356d8ca13d2dcce5153b88`。该场次验证 Windows RPC 观察和单次命令操作。154 从同一归档解包重验源码摘要。后续宿主空闲保活修复在同一个设备包上单独完成实机回归。本归档对应双窗现场场次。[153 双窗现场记录](windows-bootstrap.md#153-同名窗口后台编辑和活动桌面复用)
