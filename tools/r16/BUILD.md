# R16 独立候选与只读交接

## 隔离构建

在获准构建机的 tools/r16 中使用 Node 22.19 或以上、Rust、x86_64-pc-windows-gnu 目标与 MinGW。Linux 需要 unzip。Windows 可以使用系统 tar.exe。R14 的 coffee-092.zip 只提供既有运行时与许可。构建不需要旧 Provider、V2 代码、补丁或任何设备凭据。下例假定离线源已备好。

```sh
cargo build --manifest-path rust/Cargo.toml --locked --offline --release --target x86_64-pc-windows-gnu
export CU_WINDOWS_SCHEDULER="$PWD/rust/target/x86_64-pc-windows-gnu/release/cu-scheduler.exe"
export CU_BASE_ZIP="/absolute/path/coffee-092.zip"
node build.mjs "$CU_BASE_ZIP" "$CU_WINDOWS_SCHEDULER" ../out-read read
```

输出目录必须尚不存在。使用源码快照构建时可设置 R16_SOURCE_COMMIT 和 R16_SOURCE_BRANCH 记录已核实的来源。否则从源码 Git 目录读取，缺少来源会写入 null，此时不能签收。每批单独保存整套文件。read、business、full 分别是只读、业务、完整交付的构建标识。每个组合有独立的 buildId、设备清单和 SHA-256，不能仅凭版本号混用。business 和 full 的实际可用能力以获准会话和运行时握手为准，构建标识不代表验收通过。

- release.json 给出来源、组件、包摘要和构建标识。SHA256SUMS 覆盖两个包和交付清单。files.json 是设备 ZIP 内文件的独立清单，pins.json 同时装入 Provider。核对 Provider 内的 FILES.sha256 后再加载。
- Windows 包只从固定摘要的 R14 压缩包复用 Node 和 Cua Driver 0.84.1 文件。保留 LICENSE.node、LICENSE.cua、cua/LICENSE、cua/THIRD_PARTY_NOTICES.md。现有驱动由适配层调用，未修改第三方二进制。自行编译的 cu-scheduler.exe 在设备端承接选窗和调度。Rust 源码见 rust/src，锁文件与所用依赖的许可和来源见 Cargo.lock 和 LICENSE.scheduler.txt。
- 旧设备脚本、旧完整执行器和 V2 补丁不进入新包。保留当前已知可用的旧组合。切换或回退时先停止写入，核实停止和归还，保留未决回执，用匹配组合重新只读观察。不能改名覆盖旧版或同时开启两个写入者。

## 接入与最小取证

在独立项目安装 computer-use-provider-0.16.0-rc.1.tgz。用 session.status() 查本地状态。要自动准备设备包，创建 Provider 时传入 assets 绝对目录、execute(command, input, request) 和 launch(command, request)。前者经已授权的 SSH 执行固定准备命令，原样发送可选的二进制 stdin，随后关闭输入并返回 {code, stdout}。后者经同一 SSH 绑定打开双向标准流。request 含 context 和 signal。也可以通过 channel(request) 连接已备好的同版助手。两种接入方式互斥。其他接口见 COMPATIBILITY.md。

在获准的隔离验收机执行 `node --test test/release.test.mjs`，需保留两个 CU 环境变量并提供 tar。它只确认包结构、两包绑定、只读限制和错版握手。examples/standalone.mjs 只产生合成回执。不能用这些结果替代以下现场证据。

1. 通过本轮获准的专机入口核实真实接收者、目标和两包摘要。先用只读观察获取目标窗口，再查 status 记录实际握手中的 profile、buildId、assistantVersion、driverVersion 和 scheduler。核对 release.json。
2. 保存该窗口脱敏后的只读摘要，核对没有默认整屏图。只在需要时观察指定局部区域。再查两个同名窗口，保存歧义结果和候选 ID 数量。按返回的某个 ID 单独观察，核实没有混淆身份。不要将画面、窗口私人内容、连接信息写入交付包。
3. 对首次准备和下一次新连接复用分别记时，核对二进制传输次数和版本。单列仅 pwsh 的现场条件，最后核实 close 结果。缺少真实握手、单窗或歧义任一样本时，保留未测标记。
