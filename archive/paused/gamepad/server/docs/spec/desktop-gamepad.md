# Windows 双 Xbox 360 手柄

本功能扩展 [Desktop Runner](desktop-runner.md) 与 [实时游戏测试](desktop-realtime.md)。相关路线为 [#182](https://github.com/awangs1986/pi-coffee-server/issues/182)、[#195](https://github.com/awangs1986/pi-coffee-server/issues/195)。状态为开发中。

## 设备与操作

Windows x64 测试机预装 ViGEmBus。虚拟设备对系统可见。一个 Windows 主机同时允许一个任务持有一至两只手柄。只在当前桌面控制授权下使用。Work 和 SSHME 复用同一通道。首版排除振动和热插拔测试。

1. 通过 inspect 选窗并申请控制。检查 gamepad.available 和当前 indices。缺少能力的旧版助手继续使用原有窗口操作。
2. 使用最新 view 作为 base，单步 run 创建设备。count 取 1 或 2。游戏只在启动时枚举手柄时，自动模式可先选启动器，open 加 beforeLaunch=true，再显式 inspect 游戏窗口。仅移交一次空闲设备，窗口变化使旧 view 失效。
3. 每次操作后重新 inspect。按 indices 顺序识别 pad1、pad2，通过游戏加入画面或应用状态另外确认玩家归属。
4. 单步 play 批量执行，设备按本地时钟调度。每帧 16–750 毫秒，最多 64 帧，受原有默认 8 秒、最多 15 秒的调用时限约束。省略的字段和手柄归零。每批结束核对中立状态。双手柄按顺序提交，maxDispatchSpanMs 记录两次提交的总耗时。
5. close 主动释放。停止、撤权、连接关闭、超时按设备生命周期清理，失焦中断正在进行的输入。每次提交后按原有回执去重，结果不明时重新观察，禁止自动重放。

## 操作示例

每个 JSON 对象是一次独立 run 的唯一 step，使用前重新获取 view。

```json
{"op":"gamepad","action":"open","count":2}
```

```json
{"op":"gamepad","action":"play","frames":[{"ms":250,"pad1":{"lx":18000},"pad2":{"lx":-18000}},{"ms":80,"pad1":{"buttons":["A"]},"pad2":{"buttons":["B"],"rt":190}}]}
```

```json
{"op":"gamepad","action":"close"}
```

## 验收

- 独立 XInput 读取器应确认两路按键、轴、扳机和归零。竞争任务失败，助手崩溃、失去心跳均释放设备。
- Desktop Runner 需要验证单手柄边界、组合按键、输入前整批拒绝、游戏启动前创建、停止与旧操作去重。
- MCP 要能发现上述能力。delivered 只表示设备侧交付。游戏通过条件为两名玩家加入成功、角色各自响应、操作结束后停止。需要窗口截图、语义控件或游戏状态证据。
