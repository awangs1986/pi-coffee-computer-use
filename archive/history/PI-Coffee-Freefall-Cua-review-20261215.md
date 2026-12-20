# PI Coffee · Freefall 与 Cua 对照评估

2026-12-15 · 源码与既有证据审阅 · 设计建议，未实施

**建议保留 PI Coffee 的 Codex、Host 和设备授权。优先吸收 Freefall 对变化的判断、Cua 的捕获选路和两者的验证方法。游戏控制由目标机执行短流程，游戏测试构建提供真实状态。**

参考提交为 [Freefall 49a36d7b](https://github.com/walidboulanouar/freefall/tree/49a36d7b450b8f146618f6f240d7ba27dfef876b) 和 [Cua 65c84a97](https://github.com/trycua/cua/tree/65c84a97cd518173aab66e9f4b4189cd1a353f92)。本次未安装或运行上游软件。PI Coffee 对照来自 Server 1.33 / Windows 助手 0.1.1 的自建 Direct3D 窗口测试，未验证真实游戏。

## 1. 通用 Computer Use 还应学习什么

[总规格 #182](https://github.com/awangs1986/pi-coffee-server/issues/182) 已覆盖条件执行、有限循环、控件增量、浏览器操作、后台输入、关联弹窗、驱动评估、脱敏回看和跨平台。以下是额外建议。票号表示最适合对照的工作，未改动已发布票面。

| 上游实现 | 适合 PI Coffee 的做法 | 建议落点 |
|---|---|---|
| [Freefall 变化区域](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/app/Sources/FreefallClient/FrameGate.swift#L4-L57)、[计划失效判断](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/brain/loop.py#L1520-L1607) | 分开判断“需要传图”“计划是否还成立”“本次是否允许输入”。长期变化区只降低重复上报频率。新窗口、遮挡、目标移动或关键状态变化必须复核。 | #185 之外补视觉增量，独立于控件增量 |
| [Freefall 时间戳帧缓存](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/capture/ring.py)、[动作后的观察](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/brain/loop.py#L1609-L1630) | 设备本机记录采样时刻、动作提交时刻、序列号和窗口代次。即使网络包乱序，动作前采到的帧也不能证明动作成功。 | #183、#190 |
| [Freefall 语义流程](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/tasks/routines.py#L135-L169)、[重新定位](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/server/routines.py#L43-L76) | 把经审核的常用步骤保存为带前置条件的模板。在新窗口重新定位，歧义时停止。模板与 #192 只读时间线分离，不从记录自动执行。 | 单独评估 |
| [Freefall 六段计时](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/clock.py#L1-L17) | 分开记录观察帧龄、传输、模型响应、派发、应用反应、反馈。标明测不到的区间和可能重叠的时间。用设备单调时钟测本机间隔，不能直接相减不同机器的时间。 | #190、#191 |
| [Freefall 指针任务委派](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/point/dexter.py#L1-L12)、[Cua-S1 专项研究](https://github.com/trycua/cua/blob/65c84a97cd518173aab66e9f4b4189cd1a353f92/libs/cua-s1/README.md#L1-L19) | 高频判断先交给规则和应用状态，视觉定位有歧义时再评估小模型。比较额外等待和误判率，不给第二个模型独立控制权。 | #190 的扩展对照 |
| [Freefall 流式执行](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/src/freefall/brain/loop.py#L1339-L1407)、[Cua 批次](https://cua.ai/docs/cua-driver/reference/mcp-tools/batch-recording-and-settings) | 可以在授权范围内预取只读状态。保留完整批次预检和去重，禁止把未生成完的计划提前变成写入。 | #183、#184 |

**版本边界。** Freefall 的 macOS 客户端计算变化矩形，但当前 [Rust 客户端帧数据](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/clients/core/src/session.rs#L204-L230) 未填该字段。[Windows 无界面启动器](https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/clients/core/src/runner.rs#L54-L68) 拒绝 Drive 模式。Cua 的[动作后异步观察](https://github.com/trycua/cua/blob/65c84a97cd518173aab66e9f4b4189cd1a353f92/libs/cua-driver/rust/crates/cua-driver-core/src/post_action_wait.rs#L4-L24) 也有平台边界，不能直接折算为 Windows 延迟收益。

## 2. 游戏方案应当怎么组合

### 捕获

- 窗口模式优先测试 Windows.Graphics.Capture 的单窗口路径，核对客户区、帧龄、尺寸、来源和目标身份。标题栏亮不代表客户区有效。合法黑色过场和捕获异常无法区分时停止坐标输入。
- [Cua 的全屏选路](https://github.com/trycua/cua/blob/65c84a97cd518173aab66e9f4b4189cd1a353f92/libs/cua-driver/rust/crates/platform-windows/src/capture.rs#L659-L731) 处理覆盖单屏的可见窗口，使用 [DXGI Desktop Duplication](https://github.com/trycua/cua/blob/65c84a97cd518173aab66e9f4b4189cd1a353f92/libs/cua-driver/rust/crates/platform-windows/src/dxgi_duplication.rs#L6-L57) 并剔除没有实际呈现的初始帧。它针对全屏画面滞后。[上游问题 #7091](https://github.com/trycua/cua/issues/7091) 给出了 Unity 场景。此路径不能解释先前小窗口 DX9 与 DX11 Blt 的显示异常。
- DXGI 取的是显示器输出。普通单窗口授权不自动启用。单独授权并在采集前后确认目标独占可见区域。窗口移动、内容被覆盖、显示器变化、身份不确定时丢弃图像并停止该路径。设备只返回获准内容。

### 动作判断

- 上次菜单实测有边框和无边框各覆盖 DX11 Flip、DX12。静止命中 4/4，仅角落进度条动时 0/4，暂停后 4/4。[现有实现](https://github.com/awangs1986/pi-coffee/blob/964bf903eafe7a21788a7930d422dcdf212e785c/packages/desktop-runner/windows.ps1#L216-L260) 依赖整张 JPEG 摘要相等。
- 动画区域只用于决定是否上报。输入前重新取得新鲜帧，确认目标状态、局部特征、周边锚点、窗口几何、遮挡与前台归属。目标模糊、同名、被覆盖时拒绝。不可仅删除整图检查，也不可按画面变化面积直接放行。
- 对自研游戏，测试构建可用场景 ID、菜单状态、输入计数、帧号、角色位置和朝向回读。外部输入测试仍走真实应用接受的通道，调试接口只读判定。另设引擎逻辑测试，允许通过测试接口触发动作。分别报告，不把逻辑测试算成键鼠通过。

### 执行与停止

Codex 一次下达“开始关卡，移动到标记并停止”。设备在时间与步数上限内，等待场景就绪、短时输入、读取反馈并调整，完成后回传结果、关键帧和必要计数。失焦、用户接管、失联、超时或急停立即停止后续输入并释放助手持有的键。应用已可能响应时不自动重发。无需让 Codex 逐帧观看，也不需要新增对话。

## 3. 推荐的首批验收

| 场景 | 通过证据 | 必须拦住的错误 |
|---|---|---|
| 动态菜单 | 仅角落动画时，实际命中一次并进入预期场景 | 目标移动、尺寸突变、同位置覆盖层出现时零误点 |
| 帧有效性 | 连续呈现场景编号与捕获帧序一致，记录帧龄分布 | 旧帧、黑色客户区加亮标题栏、动作之前采样的帧不得证明成功 |
| 输入与移动 | 分别报告发出次数、应用收到次数、位移、方向、最终到达率 | 回执成功但实际未移动，或者接管后残留按键 |
| 效率 | 同一设备同一构建，按原规格串行重复测试，分列冷启动和热运行 p50/p95、图片字节、模型往返和成功率 | 不用减少核验次数或降低安全边界换取速度 |

[trycua/cua-driver-fps-bench](https://github.com/trycua/cua-driver-fps-bench) 的[实验记录](https://github.com/trycua/cua-driver-fps-bench/blob/main/docs/results/2026-08-29-mouse-look-baseline-vs-exp4.md)显示，基线中 16 次键盘输入全部到达，两局都没走到终点。测试使用 Linux WebKitGTK 与 Three.js，读取游戏内部状态评分，仅可参考测量方法。Windows 性能应使用自己的测试机核验。

**建议顺序。** 先以已有菜单夹具验证局部变化和停止，再用自研游戏测试构建区分游戏收到输入与实际行为，最后按真实全屏需求评估 DXGI。将游戏验收另立规格，保留 #182 的通用桌面边界。

