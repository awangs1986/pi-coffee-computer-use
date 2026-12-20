# 验收范围与证据

## 源码

| 仓库 | GitHub | Gitea |
|---|---|---|
| Server 1.36 | [d475e1f](https://github.com/awangs1986/pi-coffee-server/tree/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d) | d475e1f |
| Windows 助手 0.3.0 | [780590c](https://github.com/awangs1986/pi-coffee/tree/780590c9eec531fb8e7785a2c91518c282db1765/packages/desktop-runner) | 1f663b9，文件树 c809b8d78044b157f3dc9a00aa1ec1cb76034dc8 一致 |

两个仓库均使用评审分支 `codex/desktop-router`，没有生产操作。Windows 程序包的 SHA-256 为 `09024a628d84e0cf48803f8f1ea0febd9b5b2ce4b19808d5a68fcce011d38d63`。图形库使用之前对相同 Graphics.cs 源码构建的 DLL，SHA-256 为 `9a7324f7244aad7996139d3716bada2aa55b3444f6ae8c58f4fe3cb1961afc59`，本轮未重新编译该 DLL。

## 测试机和安装

只在指定 Windows 测试机及其 WSL 上执行。WSL 使用 Node 22.23.2。Server 在最终提交的全新克隆中离线安装 542 个依赖，执行 `npm run check -- --without-mishu --retry-transient-tests`。按要求不运行专用 MISHU 用例。

最终提交全新检出后，Server 整仓检查退出码为 0。共 1,681 个测试通过，136 个跳过，另有 18 个浏览器探针全部通过。按约定排除专用 MISHU 用例。一个已有的任务中断恢复用例重试一次后通过，随后在关闭重试的情况下单独复核也通过。

设备仓的完整检查和制品打包通过。桌面助手 29 个用例、6 个打包与安装检查通过。Windows Node 26.14.0 使用全新目录和独立缓存离线安装，包内 16 项 SHA-256 校验全部匹配。

## 调用和恢复

真实 Chromium、Web、Host、Codex CLI 0.177.3 或 Pi 1.6.0 与 Windows 助手协作。两种引擎各通过 Chat、Work 和 SSHME 三条路径。使用模拟推理、受限的 SSH 测试程序与内存窗体。Windows 实际执行同机标记检查。每组按顺序修改文本、启用同步、点击应用、等待状态变化，四步全部核验，无截图。

真实 Codex 压缩和恢复后仍可发现工具。真实 Pi 先调用桌面状态，再手动交接压缩并恢复。摘要阶段不提供桌面工具。普通 Pi Chat 保持零系统提示。两种客户端均使用本地模拟提供方。

人为丢弃设备执行后的回包，重启两端，再向原设备核对。动作只执行一次，没有恢复输入权限。0.2.1 旧端会保持未知，0.3.0 返回已验证结果。模拟经过 24 小时后回执查询过期。

脚本入口为 `scripts/probe-desktop-web.mjs`、`scripts/probe-desktop-native.mjs`、`scripts/probe-desktop-recovery.mjs`、`scripts/probe-desktop-discovery.mjs` 和 `scripts/probe-desktop-runner.mjs`。参数与条件见 [Host 说明](https://github.com/awangs1986/pi-coffee-server/blob/d475e1f987b7f988d1d65ea0c0fbddc6ebf74a1d/packages/desktop-runner/README.md)。

## 执行效率

同一测试机上的 30 组预热后模拟控件测量。每组六步，单次设备调用，零截图。下列单位为毫秒，成对差值的分位数单独计算。

| 路径 | 中位数 | P95 |
|---|---:|---:|
| 直接设备执行 | 5.93 | 6.94 |
| MCP → Host → WSS 回环 | 9.08 | 11.88 |
| 成对差值 | 3.31 | 5.33 |

这项测量只衡量测试控件的本地处理与回环传输，不含模型、物理网络、界面动画或真实 Windows 应用耗时。

## 已知限制与复检

复检记录　测试环境最初遇到临时目录路径过长、LSP 启动时序和浏览器探针临时目录回收冲突。之后使用短路径、降低设备仓检查并发，并仅对探针的临时目录回收设置有界重试。保留原有验证条件。Codex 限制性只读配置可能阻止 MCP，验收沿用 PI Coffee 当前的交互默认配置。

Windows OpenSSH 进程为非交互 Session 0。默认真实窗口探针返回 `The selected window is not visible`，保留可见性检查和窗口身份限制。真实交互桌面与 WinForms、自有产品应用、GPU 抓取、游戏及付费模型自主选择均未作为本版已通过项目。选用 `--synthetic` 的原生探针只证明真实调用链对受控输入的行为。Windows 包内 `04-check-window.cmd` 提供交互桌面本机自检。没有在共享 Linux Host 运行测试。
