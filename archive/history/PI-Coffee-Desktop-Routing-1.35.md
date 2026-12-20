# PI Coffee 远程桌面接入与验收

## Desktop Runner 统一接入 · Server 1.35 / Windows 0.2.1 候选

- [Server 477183a](https://github.com/awangs1986/pi-coffee-server/commit/477183a107853c21e862e8c35006bfaacc79f4ad) · [Windows e671eba](https://github.com/awangs1986/pi-coffee/commit/e671ebaf6bdd9ada428c404c31a8937ac36fcc49) · [规格](https://github.com/awangs1986/pi-coffee-server/blob/477183a107853c21e862e8c35006bfaacc79f4ad/docs/spec/desktop-routing.md)
- 评审分支 `codex/desktop-router` 已同步。Server 两端提交相同。设备仓 Gitea 通过 13d1080 保留既有历史，与 GitHub 内容树相同。尚未合入 main 或部署。
- #17 的 SSHME 和 #15 的 Work 测试机可显式关联共享窗口。按账号、对话和用途核对 Windows 用户目录内的单次连接标记。更新 SSH 配置、设备重连或切换对话后重新授权。SSH 仍负责命令与文件。
- Codex 0.177.3 使用原生动态工具发现和已授权的 MCP 动作。已验证真实 CLI、回环模拟提供方、原生回调和第二次推理输入，以及合成控件的 inspect / run。Pi Work 和 Chat 的工具清单通过真实 Pi 与模拟提供方核对。Chromium 实测 SSHME 在工具就绪后只发送一次，使用模拟 SSH 通道。另在 Windows 经 SSH 验证标记的创建、匹配与清理。
- 首轮 Server 检查 1652 项通过、136 项跳过、6 项失败。受限 Pi 加载不到桌面共享模块，已将模块移至 Host 源码目录。最终提交的干净克隆通过构建、JS 检查、17 个相关测试文件（含原失败项，153 项通过、1 项跳过，允许两次重试）、3 个隔离用例、18 个浏览器探针及桌面专项。未在最终提交上重跑全部套件，不能视为完整发布验收。
- 设备仓首次从源文件压缩包验证时缺少 Git 元数据，打包检查失败。改用提交的干净克隆后通过完整检查、24 个设备用例、6 个安装用例和打包验证。Windows 离线安装通过。插件包 SHA-256 为 `03a7b978e8fa04583b777be76e09b6148fb5ccb09af9717dd27799ec54a4f0eb`。
- 仍需现场验证 Claude 和各 ACP 客户端的实际 MCP 加载、真实 Windows 窗口与 SSH 的一体化流程及自然语言下的工具自主选择。不会拦截任意 shell 或第三方 CLI 内部脚本。保留原路线未通过的验收项。

## 使用方法

1. 需要配套的 Server 1.35，且 Host 已配置内网桌面监听。Windows 端解压至独立目录，运行 01-install.cmd。已配对的 v2 用户可保留配对，首次使用通过左上角桌面设备生成配对码，再运行 02-pair.cmd。
2. 在 Windows 运行 03-share.cmd，选择一个允许模型查看的窗口。默认仅查看，允许操作时须在 Windows 和 Web 两边开启。
3. 协助自己的电脑时输入 `/sshme 检查当前应用的设置`，选择 Windows，勾选「同时共享窗口」。测试机在 Work 对话的「配置测试服务器」里点「关联桌面」。不需要 SSH 的独立共享使用 `/desktop`。
4. 只在同一 Windows 用户下关联。标签页隐藏或切换任务会撤销授权。Windows 端可用 Ctrl+Alt+F9 停止。已提交到目标应用的输入不会撤销，结果不明时请先检查状态。

离线 ZIP 的 SHA-256 为 `91ffd7e27cf251239dfa9cd996615525576a867a4039ed966e3d74ff6986d4ca`。此包只安装设备助手，无法启用或更新生产 Host。

[上游原生动态工具](https://developers.openai.com/codex/app-server/) · [Codex Rust 分发实现](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/dynamic.rs) · [验收记录](https://github.com/awangs1986/pi-coffee-server/issues/182#issuecomment-7771424041)
