# PI Coffee Computer Use 1.36 上线复盘

2026-12-16 UTC · 适用于两人协作、Codex 和 Pi、Windows 交互桌面。

**建议进入小范围试用。保留现有生产版本作为回滚点，暂不承诺原生 Computer Use 的全部能力。** 优先支持一个已授权的 Windows 窗口、有人值守的工作流。真实模型能否在自然语言任务中稳定选择工具，仍需生产条件下验收。

## 目前在哪一步

| 层次 | 核对结果 |
|---|---|
| GitHub 与 Gitea 主线 | 两边均为 [598358b](https://github.com/awangs1986/pi-coffee-server/commit/598358bdb6c8923445723e7509e4685c09033be1) |
| 生产静态页面 | 1.34，长消息修复已上线 |
| 生产 Web 网关和 Host | 1.21，两个服务运行中，尚未接入 1.36 链路 |
| Computer Use | 两边的 codex/desktop-router 分支均为 [7fc724d](https://github.com/awangs1986/pi-coffee-server/tree/7fc724db731873942d6da6bde84d307d34f2c2f8)，助手 0.3.0 |
| 整合版验证 | 1,690 项测试通过，136 项跳过，18 个常规 Chromium 场景通过。专项真实窗口验收单独记录 |

## 按严重程度处理

### P0　默认切换之前必须通过

1. **确认工具接管结果。** [Codex 工厂](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/src/host/native/factory.ts#L126-L133) 根据交互任务和状态回调决定是否使用路由。[启动逻辑](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/src/host/codex-adapter.ts#L202-L214) 会关闭原生 computer_use；实际注册 Coffee MCP 还需要 [Host 返回可用通道](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/src/host/server.ts#L1105-L1116)。禁用、监听失败或工具清单未就绪时不能宣称接管成功。维持拒绝未知目标的设计，明确报告可恢复原因，禁止转向另一台电脑。切换前应核对真实清单、设备、当前用户、选窗和停止能力。
2. **补齐真实选择和实际网络证据。** [原生探针](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/scripts/probe-desktop-native.mjs#L57-L85) 的模拟服务指定 inspect 和 run。已验证真实 CLI 与 Windows 窗口的执行，不能推断模型自主选用的成功率。试用时先用现有任务顺序验证 Codex Work、Pi SSHME，再覆盖两位用户与 Chat。只描述目标，不报工具名。核对首次授权、实际窗口结果、停止、改目标后的旧权限失效与不重复发送。没有 CLI 证据和程序回读就不算完成。

### P1　扩大范围前建议补齐

- [Pi 路由](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/src/host/pi-environment-extension.ts#L122-L129) 拦截三个已知名称。它不能证明任意第三方工具都走 Coffee。建议用自动检查分别核对 Codex 实际工具清单、Pi 工具注册、禁用态和恢复后的状态。
- [浏览器检查清单](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/scripts/check-browser.mjs) 没有固定运行桌面专项探针。建议把无模型路由、停止与回执恢复加入常规发布检查。实体窗口测试独立运行并记录。把 Session 0、锁屏、输出休眠、窗口遮挡、WGC 回退和 DXGI 成功分别计数。
- [CI 超时](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/.github/workflows/check.yml) 为 15 分钟。此次指定测试机的最终完整验证约 23 分钟，环境不同，不能推断 CI 必然失败。建议按运行历史设置预算，保留全部断言，先区分快速检查和真机验收。

### P2　按实际需求扩展

多窗口接力、跨应用切换、浏览器 DOM 级控制、长时间后台工作和真实游戏独占全屏均不计入本次替代范围。当前切换对话或隐藏页面会停止共享。游戏移动使用自有应用接入 GamePort，通用游戏输入不在已验收范围。

## 已经验证到哪一层

- [前台验收](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/docs/reviews/computer-use-foreground-20261216.md) 覆盖两种原生 CLI × 三种目标，真实测试窗 24 步通过，控件路径未请求截图。最终整合提交还复核了 Codex 测试机和 Pi SSHME 两条路径。模型和 SSH 目标核对使用替身。
- [图形补验](https://github.com/awangs1986/pi-coffee-server/issues/207#issuecomment-7783632390) 覆盖 D3D11 Flip、D3D12、自有无边框全屏场景。164 上三种采集方式共 48 帧，原版助手 DLL 贡献 16 帧。熄屏可导致 DXGI 超时。助手已有 WGC 回退与 30 秒冷却，Demo 的亮屏选项没有部署到助手。
- [启用流程](https://github.com/awangs1986/pi-coffee-server/blob/7fc724db731873942d6da6bde84d307d34f2c2f8/packages/desktop-runner/README.md) 需要匹配版本的页面、网关和 Host，显式配置内网监听，Windows 端在交互桌面启动助手、配对并选择可共享窗口。SSH 继续承担命令和文件。用户按需授权后，同一窗口可执行成批操作。
- **回滚判定**　发生错目标、撤权后仍可操作、重复输入或旧窗口结果串入新任务时，停止桌面试用并核对回执。要恢复原接入方式，应保留可用旧版本及其配置。仅关闭新监听不能证明原生能力已恢复。

本轮仅复盘与只读核查，未启用生产插件、改写配置、重启服务或发起模型任务。
