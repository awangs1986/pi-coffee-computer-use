# Oh My Pi 19.7.1 的 Windows 桌面执行层能给 PI Coffee 补上什么

2026-12-17 · [Server #182](https://github.com/awangs1986/pi-coffee-server/issues/182) · Desktop Runner 源码复核与选型建议

**优先把 Oh My Pi 的 Windows 原生执行器列为验证对象，保留 PI Coffee 的设备连接和任务控制，模型侧沿用 OpenAI 的常用动作名。** 本次在上游找到了真实的 Win32 输入、菜单、应用启动和焦点管理代码。它们覆盖 153 上五道未完成题所缺的多项操作，但尚无 Oh My Pi 在 153 上的通过成绩。当前建议只涉及技术选型。

## 1. 版本与调用路径

| 对象 | 核查结果 |
|---|---|
| 已测基线 | [Server 1.39 的动作声明](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/tools.ts#L9-L33)与 [Windows 助手 0.3.1](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/package.json#L1-L11)。沿用 12 月 17 日的 153 验收题号及原有判分。 |
| 旧桥接 | [12 月 15 日调研](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/docs/research/desktop-runner-20261215.md#L28-L40)记载内部 pi-computer-use v4 固定 Oh My Pi 19.4.3。此前参考上游快照 [d38b8d5](https://github.com/can1357/oh-my-pi/blob/d38b8d5e20f9ebeaf2892fef4054d8edc92c2576/packages/natives/package.json#L1-L5) 的原生包版本为 19.6.1。两者用途不同。 |
| 本次上游 | [正式版 v19.7.1](https://github.com/can1357/oh-my-pi/releases/tag/v19.7.1) 对应 e79d8af。本次读取的 [main 快照 745aa29](https://github.com/can1357/oh-my-pi/tree/745aa29ba5db65fc6d744c539f344581a7f47d78) 位于其后 [14 个提交](https://github.com/can1357/oh-my-pi/compare/v19.7.1...745aa29ba5db65fc6d744c539f344581a7f47d78)。比对这 14 个提交的 32 个变动路径，本报告引用的 35 份当前主线文件均未发生变化。 |

**旧包已经具备基础操作。** [19.4.3 的公开类型](https://github.com/can1357/oh-my-pi/blob/v19.4.3/packages/natives/native/index.d.ts#L66-L116)已有启动应用、选菜单、组合键和激活窗口。该版 [menus.rs](https://github.com/can1357/oh-my-pi/blob/v19.4.3/crates/natives/src/desktop/win32/menus.rs) 与 [applications.rs](https://github.com/can1357/oh-my-pi/blob/v19.4.3/crates/natives/src/desktop/win32/applications.rs) 的 Git 文件对象分别与本次主线相同。旧版也有[多行编辑修改通知](https://github.com/can1357/oh-my-pi/blob/v19.4.3/crates/natives/src/desktop/win32/value_write.rs#L391-L403)。这说明要优先补通动作调用路径。不能根据依赖版本推断助手已经支持这些动作。

**版本变化。** 相对旧包，19.7.0 的发布说明记录了 `axFind` 取代 `axQuery`，并提供了读取完整性、窗口归属校验、控件树增量和输入后的短暂等待。19.7.1 又改进了部分 WPF 按钮的后台点击，条件包括点击位置未被遮挡。不能将这一改动外推到所有应用。[原生包更新记录](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/CHANGELOG.md#L5-L41) · [前次快照至本次主线的差异](https://github.com/can1357/oh-my-pi/compare/d38b8d5e20f9ebeaf2892fef4054d8edc92c2576...745aa29ba5db65fc6d744c539f344581a7f47d78)

**现有链路为什么没用到这些能力。** 自动连接模式由 [automatic.mjs](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/automatic.mjs#L41-L58) 创建 [windowsDriver](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/windows.mjs#L13-L22)，直接调用自有 Windows 驱动。手动模式才有[可选 v4 入口](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/device.mjs#L49-L61)。[v4.mjs](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/v4.mjs#L5-L45) 调用 `capture_window_wgc` 读取图像或 OCR，[外部截图](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/capture.mjs#L19-L29) 不签发点击凭据。单改 npm 版本不会给当前自动路径增加保存或启动能力。

**上游分工。** Oh My Pi 的 [Eval 接口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/docs/computer-use.md#L40-L75) 提供 JavaScript 和 Python 的 `computer` 对象，[调用方法表](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/call.ts#L15-L114)区分观察和执行。[监督器](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/supervisor.ts#L162-L207)管理惰性启动的常驻工作线程。[worker 的输入策略](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L914-L1005)决定是否切换前台。底层由 [createDesktopSession](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/desktop.js#L1-L15) 加载 [Rust 原生接口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/index.d.ts#L196-L268)。只接入原生接口时，PI Coffee 仍需实现输入策略、授权、取消和业务回读。

## 2. 逐题判断

下表首列为既有 153 测试记录，其余两列为候选方案和后续验收标准。原生组在 Linux Host 缺少直达 153 的桌面入口，仍然没有双方同条件的对照成绩。

| 既有结果 | 可以借用的实现 | 复测时的通过条件 |
|---|---|---|
| N01 双窗口，东区编辑区已改，文件未变 | [多行编辑框改动通知](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/value_write.rs#L395-L405)和[精确窗口按键](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1237-L1298) | 东区保存后重开正文和校验行均正确，西区内存和文件都不变。 |
| N10 能读短码，不能复制粘贴 | [组合键](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1631-L1699)，分别确认来源和接收框的焦点 | 接收页只发生一次真实 paste，内容与来源一致，原文件不变。直接填写相同文字不计。 |
| N11 点击“文件”被拒，未出现另存为 | [原生菜单和 UIA 菜单](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/menus.rs#L113-L159)，再识别所属对话框 | 源文件保留，唯一副本生成并能重开。遇到重名停下。 |
| N12 找不到尚未启动的计算器 | [普通及打包应用启动](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/applications.rs#L673-L767) | 从未运行开始启动，重新绑定计算器窗口，在标准模式算出 703。 |
| N13 算出 703，写回编辑区后文件仍未变 | [切换目标和恢复焦点](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1076-L1184)，再用与 N01 相同的保存流程 | 记录计算器结果和原记事本保存后的独立回读，只替换“待填”。 |

### 保存尤其容易误判

PI Coffee 0.3.1 的[经典编辑框路径](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/windows.ps1#L44-L57)会用无障碍接口设置值。[控件校验](https://github.com/awangs1986/pi-coffee/blob/b207aeef38c225abc45b9301b2e4be44719c61c8/packages/desktop-runner/desktop.mjs#L30-L40)只比较控件值和截断状态。153 两次都没有发出保存动作，不能据此断定某个 Windows 消息造成了原问题。

Oh My Pi 对经典 Win32 Edit 另做了处理。它写入整段文字后设置 `EM_SETMODIFY`。对于多行控件，还要重新核验父窗口及控件 ID，才向父窗口发送一次 `EN_CHANGE` 通知。[上游实现](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/value_write.rs#L468-L516)对应微软记录的[多行编辑框通知例外](https://learn.microsoft.com/en-us/windows/win32/controls/en-change)和[修改标记语义](https://learn.microsoft.com/en-us/windows/win32/controls/em-setmodify)。

建议分别记录三件事。第一，控件内容已改变。第二，应用已收到保存命令。第三，文件重开后内容与预期一致。只有第三项能把这两道题判为已保存。改动通知仅适用于已识别且确有该行为的控件，不能在所有控件输入后统一补发。

## 3. 哪些操作可以在后台完成

**Oh My Pi 的 Windows 后台按键路径拒绝直接投递 Ctrl+C 或 Ctrl+V。** 默认采用 [fallback 策略](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/settings.ts#L1078-L1095)。[窗口按键和长按](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L2083-L2100)先尝试后台投递。默认模式仅在发送前收到 `BackgroundUnavailable` 且策略允许时，[worker 才会转前台重试一次](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L914-L1005)。显式禁用接管、用户介入或可能已发送部分输入时，不能据此自动重发。[桌面和显示器目标](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L2027-L2049)直接走系统输入，显示器还会[校验焦点窗口所在屏幕](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/mod.rs#L1168-L1193)。

- **后台按键。** [接收控件](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L662-L715)必须有明确的键盘焦点，或是目标窗口内指定的子窗口。该路径用 [PostMessageW](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L295-L316) 投递按下和松开消息。由于消息不建立真实修饰键状态，[发送前检查](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L811-L835)会拒绝 [Ctrl、Alt、Shift、Win 及键盘布局隐含的修饰键](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/delivery.rs#L197-L214)。[窗口类型规则](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/delivery.rs#L129-L184)还会拦截 Chromium、XAML 和非前台 WPF 等已知会丢弃的输入。[独立的手势接口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/gesture/windows.rs#L109-L178)要求原窗口和控件保持焦点，也拒绝修饰键。
- **临时接管。** 临时接管窗口或元素时，会先确认有 [5 秒](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/control.rs#L43-L47)的[空闲期并检查鼠标按钮和修饰键](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/activity.rs#L288-L337)，随后[保存原前台并尝试激活目标](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1085-L1132)。[每次按下前复核准确的 HWND 和用户活动](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1237-L1298)，按[接收线程的键盘布局](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1643-L1699)用 `SendInput` 逐键按下，[逆序释放已按下的键](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1573-L1603)。[恢复焦点时](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1155-L1184)会保留用户新切入的第三个窗口。[显式置前](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L2099-L2115)和 [UIA 元素聚焦](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/ax.rs#L1751-L1753)是独立操作。[物理 Esc](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/control/windows.rs#L24-L38)会触发停止，程序注入的 Esc 不触发。
- **直接输入文字。** [后台逐个发送 UTF-16 单元](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L842-L873)，[前台用 Unicode 事件](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1701-L1740)，两者都把换行转为回车。窗口接管输入结束时会[探测目标是否已读完队列](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L1784-L1861)，无法确认时可返回未确认原因。这仍不能证明字段值正确。
- **菜单与模态窗。** [窗口菜单](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/menus.rs#L113-L159)优先走原生 `HMENU`，缺少菜单句柄时才查 UI Automation，[未暴露的延迟菜单或分离弹窗](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/menus.rs#L418-L423)不能依靠这条路径选择。[原生命令](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/menus.rs#L354-L415)重查菜单路径后发送 `WM_COMMAND` 或 `WM_MENUCOMMAND`。若 1.5 秒内未确认返回，仅当原窗口被禁用，且出现同进程、同线程、由它直接拥有、可见可用并[响应探测的新窗口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/menus.rs#L308-L352)，才[认定命令已送达](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/delivery.rs#L282-L312)。这能证明对话框已弹出，后续仍须[明确选中该对话框](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/input.rs#L250-L263)。
- **剪贴板与定向粘贴。** [系统剪贴板接口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L2955-L2985)读写文本，Windows [读取异常时回退到 PowerShell](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/utils/clipboard.ts#L429-L445)，[原生写入错误可能被忽略](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/utils/clipboard.ts#L239-L245)。[窗口粘贴](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L1787-L1805)在上游完整工作线程中另需任务控制权和本次内容审批，并[复核观察记录、窗口和焦点元素](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/paste.rs#L128-L183)。仅支持符合条件的原生 Edit 或 RichEdit。纯文本经 `EM_REPLACESEL` 写入并回读，HTML 和渲染后的 Markdown 通过 RichEdit 的私有数据对象交付，[不改系统剪贴板](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/paste/windows.rs#L214-L309)。富文本仍须核对实际效果。
- **启动应用。** [应用清单](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/applications.rs#L673-L698)合并注册项、开始菜单快捷方式和打包应用。[普通应用](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/applications.rs#L707-L767)使用 `ShellExecuteExW`，打包应用显式激活时使用 [IApplicationActivationManager](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/applications.rs#L548-L609)。默认请求不激活，[应用仍可能自行置前](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/applications.rs#L1-L7)。[Windows 启动结果不附窗口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/applications.rs#L298-L313)，调用方须另行[枚举窗口](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/capture.rs#L299-L346)确认目标及其状态。

## 4. 如何把一次模型调用用在多步操作上

保留现有 `coffee_desktop.inspect / run` 和 Host 的连接选择。Codex、Pi 共用 Windows 执行器。用户继续自然语言发起任务，Work 测试机和 /sshme 沿用已有目标绑定，目标机无需运行 Codex 或登录另一个模型账号。[现有目标路由](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/routing.ts) · [内置桌面合同](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/docs/spec/computer-use-core.md#L31-L57)

### 模型能看到什么

用 [OpenAI Agents SDK 的动作语义](https://github.com/openai/openai-agents-python/blob/main/src/agents/computer.py#L24-L69)组织普通 GUI 动作。下表为建议的适配关系。保留 MCP 传输，未声称获得原生 Computer Use 通道，也没有证据表明仅调整命名就会提高 GPT 的通过率。

| 模型动作 | Oh My Pi 候选执行入口 | 适配要求 |
|---|---|---|
| `screenshot` | `capture`、`captureRegion` | 输入只认同一窗口最后一张有效全图，局部放大不改变坐标系。 |
| `click`、`double_click`、`move`、`drag`、`scroll` | `click`、`moveMouse`、`drag`、`scroll` | 双击映射为 `count=2`。保留按钮、修饰键、路径、滚动方向和窗口几何校验。 |
| `type`、`keypress` | `typeText`、`keyChord` | 真实按键、文本输入、控件赋值和剪贴板事件分别验收。 |
| `wait` | Coffee 设备侧等待与条件检查 | 能从控件读取时等待目标状态。超过时间返回当前证据及不确定原因。 |
| Coffee 的应用、窗口和控件扩展 | `listApplications`、`openApplication`、`raiseWindow`、`menuSelect`、`axFind`、`axPerform` | 保留本地控件操作和窗口绑定，限制每批可以触达的目标。 |

原生方法见 [DesktopSession 类型](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/index.d.ts#L196-L270)、[按键与鼠标选项](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/index.d.ts#L4659-L4679)和[双击转换](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/worker.ts#L2006-L2013)。[OpenAI 的保存示例](https://developers.openai.com/api/docs/guides/tools-computer-use-integration)也把按键批次和保存结果检查分开。

### 减少无效往返

- **先查控件。** [上游核心提示](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/prompts/tools/computer-core.md#L3-L9)优先使用控件，画布和自绘区域才取图。调用 `axFind` 必须保留 `complete`。一次树遍历不完整，不能判断按钮已消失。[AX 增量结构](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/ax_delta.rs#L76-L90)区分新增、修改、移动和移除，且保留暂时没读全的节点。
- **连续执行后再取证。** 保留 Coffee [最多 12 步的本地批次](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/tools.ts#L9-L24)。让设备在同一已绑定窗口内执行已知的短序列，成功返回必要的控件变化，出现模态窗口、焦点变化或结果不明时停下取证。上游[写后等待](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/input_settle.rs#L1-L16)在下一次相关读取前等待，Windows 默认[每 50 ms 采样、上限 600 ms](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/input_settle.rs#L47-L52)，比较[连续两次窗口和控件特征](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/input_settle.rs#L247-L294)。这只能减少过早回读，不能证明文件写入或异步提交成功。
- **保留各自的坐标依据。** 上游[普通截屏与隔离取图](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/mod.rs#L163-L201)使用不同路径，后者校验窗口归属后调用 WGC。不能拿外部读图模块输出的像素凭据驱动另一个模块。先保留当前像素点击实现，候选驱动要独立完成取图、输入、结果验证。
- **单独报告桌面状态。** [会话状态代码](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/session.rs#L12-L83)结合 WTS 和输入桌面检查，将断连、锁定或不可交互等情况收敛到锁定判断。Coffee 应保留细分原因，分别报告设备在线、桌面可用、目标存在、目标能否接收输入。不能靠重试点击修复 RDP 断开。
- **不增加常驻小模型。** [win.act](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/computer/act.ts#L223-L258)调用[会话判断器](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/coding-agent/src/tools/act/decide.ts#L200-L268)选择目标。首版只复用确定性执行路径。也不把用户可编程的 `computer.run` 直接搬到远端，官方已[说明只读标志的边界](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/docs/computer-use.md#L71-L75)。

## 5. 集成成本和选择

先把 Oh My Pi 作为可替换的 Windows 执行模块做小范围验证。相比只复用通用输入接口，它能直接验证我们最缺的记事本修改通知、原生菜单和打包应用启动。保留 [Microsoft HCU 的输入队列确认](https://github.com/microsoft/Hybrid-Computer-Use/blob/main/docs/PLATFORMS.md#L131-L155)作为对照。首轮只选一个模块负责每次输入，杜绝一个驱动结果未知就换另一个驱动重发。

窗口临时接管与持续控制是两条路径。上游的[持续控制申请](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/docs/computer-use.md#L230-L235)要求本地交互确认，不能假设无界面的远端可自动取得。普通任务应沿用 Coffee 已有授权、只发目标受限的单次动作，设备不具备条件时明确报出原因。无需为此增加独立桌面指令、额外设备选择步骤或常驻模型。

以下为两条备选实现路径。

| 方案 | 适合验证的内容 | 代价 |
|---|---|---|
| 单独的本地 Bun 进程调用 `@oh-my-pi/pi-natives/desktop` | 先复用已发布原生代码，验证菜单、按键和应用启动。进程只接收结构化请求，由 Coffee 管理授权、会话和回执 | 需要分发并缓存匹配的运行时与原生包，按能力探测。直接调用底层不包含上层的前台切换策略 |
| 从上游改编小范围 Windows 模块 | 需控制依赖和安装体积时，优先考虑菜单、应用枚举和修改通知 | 需自行维护 Rust 依赖、跨线程取消、窗口校验、输入恢复与版本更新。保留上游许可和适用的第三方声明 |

**分发是实际限制。** 读取 npm 19.7.1 包并按注册表完整性值核对后，[Windows x64 平台包](https://registry.npmjs.org/@oh-my-pi%2fpi-natives-win32-x64/19.7.1)压缩大小为 72,636,770 字节，约 69.27 MiB，解包约 167.43 MiB。它包含整个原生扩展，不能等同于单独桌面功能的大小。另有[主包](https://registry.npmjs.org/@oh-my-pi%2fpi-natives/19.7.1)和 Bun 运行时。[包清单](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/package.json#L55-L89)声明 Bun 1.4.4 及以上，[加载器](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/loader-state.js#L909-L929)直接引用 Bun。仅凭 N-API 不能判定现有 Node 进程能原样加载。

Coffee 目前的[助手直传入口](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/transfer.ts#L142-L154)只接受不超过 4 MiB 的包。[启动器](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/src/host/desktop/launch.ts#L89-L126)在无法直传时还有其他传输路径。这个限制只针对快捷通道。建议保留小型启动包，候选模块另按架构、版本、哈希自动下载并缓存，复用前核对版本和接口，启动失败明确返回实际可用能力。不要把大依赖塞入原包后依赖慢速分片兜底。实际首次传输耗时仍待测。[上游 ABI 校验](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/packages/natives/native/desktop-adapter.js#L27-L78) · [上游 MIT 许可](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/LICENSE)

## 6. 下一轮验收顺序

1. **先验证保存。** 同一台 153、同一 Windows 会话、同一组新样本，保留旧版得分作基线。分别观察改动标记、保存动作和磁盘重开。复测 N01、N13，再测 N11 的原生菜单、对话框与重名处理。
2. **验证事件语义。** N10 必须读到真实粘贴事件。N12 从无进程开始，以新窗口和计算结果验收。N03 更换三角形位置并切换前后台。N14、N15 在两条输入路径上都要通过，拒绝或叫停后无后续输入。上游[真实 Windows 焦点测试](https://github.com/can1357/oh-my-pi/blob/745aa29ba5db65fc6d744c539f344581a7f47d78/crates/natives/src/desktop/win32/mod.rs#L621-L685)有手动运行标记，不能用“仓库存在测试”推断当前环境已经验证。
3. **分开比较接口和驱动。** 第一轮保持同一模型、题目与动作含义，比较执行器能否完成这五项。第二轮固定同一执行器、相同可用动作和权限，只变模型看到的接口表达。为原有实现缺失的动作单列补齐测试。使用新样本交替顺序，分别记录首次完成、错误输入、模型调用、截图、工具往返与完成时间。任一操作已发送但结果未知时，只重新观察，禁止自动补发。

本轮完成源码、发行包和既有记录核查。未连接测试机、运行桌面操作、修改产品代码或部署。文档记录候选方向，不改变现行 [Desktop Runner 设计](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/docs/spec/computer-use-core.md)。
