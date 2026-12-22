# R13 macOS 候选

**到此停在 Mac 实机测试前。** 已写接入代码，在 Linux 154 用模拟的 Apple API 和 Cua 回复核对契约。没有登录 Mac、安装软件、启动 Mac 进程、申请系统权限或操作真实 Mac 窗口。以下待验项暂不算通过。

## 如何接入

Host 将已授权测试机标为 `macos`，使用 [POSIX 制品配置](DEPLOY.md)。Apple 芯片和 Intel 共用 Cua Universal 应用，Node 按目标架构选包。R13 候选以 macOS 14 及以上为首批目标，参见 [Cua 平台支持表](https://cua.ai/docs/cua-driver/concepts/platform-support)。本轮只接入已经登录、未锁定的本机控制台，对 macOS 无人值守解锁没有作出承诺。

1. `provider/deploy.mjs` 在用户私有目录下准备已校验版本。每个版本保留稳定路径。开发者直接调用 `prepareMac` 时也可指定一个已安装的同版 CLI，旁边要有签名的 `CuaDriver.app`，或保留默认路径 `/Applications/CuaDriver.app`。设备端单独准备版本可使用 `policy.macArchive` 指向本机的绝对文件路径，Host 自动分发时统一使用受信制品目录。
2. `device/mac.mjs` 根据 `IOConsoleUsers` 和 `/dev/console` 核对控制台用户、会话代次和锁屏状态。校验签名应用的文件摘要、`codesign` 和 CLI 版本。仅启动自己的应用实例，使用短路径私有 Unix socket 和 PID 文件。通过 [LaunchServices 启动方式](https://github.com/trycua/cua/blob/7146d0d8ae3869bc5ddff8738603231f3a50bcbc/libs/cua-driver/rust/crates/cua-driver/src/cli.rs#L2002-L2011) 让进程拥有独立 TCC 身份。
3. 关闭驱动首次引导以及自动化请求弹窗，保留驱动标准授权策略。只用 `check_permissions({"prompt":false})` 读取 [进程归属](https://github.com/trycua/cua/blob/7146d0d8ae3869bc5ddff8738603231f3a50bcbc/libs/cua-driver/rust/crates/platform-macos/src/tools/check_permissions.rs#L383-L417)。只有本轮 PID、`driver-daemon`、`com.trycua.driver` 三者同时匹配才接受权限状态。需要用户在系统设置中完成一次 [辅助功能和屏幕录制授权](https://cua.ai/docs/cua-driver/guides/permissions)。缺少辅助功能时停止。缺少录屏权限时继续观察可读取的控件，并明确报告不能取图。Tahoe 等系统的录屏开关不足以证明直接捕获权限，首次截图仍需实机确认。
4. 复用 [桌面动作实现](device/desktop.mjs)。先按窗口名观察，同名先选返回的 ID，再按 ID 申请控制。AX 可操作项和只读观察项分开，按当前快照的 token 发动作。Mac [set_value](https://github.com/trycua/cua/blob/7146d0d8ae3869bc5ddff8738603231f3a50bcbc/libs/cua-driver/rust/crates/platform-macos/src/tools/set_value.rs#L55-L101) 原生参数没有 `delivery_mode`。编辑后独立重读控件，值可见也不能证明已保存到磁盘。前台路径额外核对当前活动进程、Space 和普通窗口顺序，排除系统共享指示器。局部图采用原始 PNG 像素裁剪，不以屏幕逻辑点换算。只有同一有效捕获和区域才允许点按，回看局部变化后仍需核对任务结果。
5. 会话切换、锁屏、PID 变化或权限撤回后停止使用旧绑定。任务结束或取消时，只向本轮 socket 和 PID 发停止请求。回收无法确认时报告失败。不会停用户事先启动的 Cua 服务。

## 证据边界

[模拟测试](test/mac.test.mjs) 覆盖控制台切换、权限归属与撤回、错包拒绝、控件映射、焦点、像素裁剪、失败回执、取消清理，以及经过标准输入输出 MCP、窗口观察、授权、写入、独立读回的串联用例。上游 [窗口读取源码](https://github.com/trycua/cua/blob/7146d0d8ae3869bc5ddff8738603231f3a50bcbc/libs/cua-driver/rust/crates/platform-macos/src/tools/get_window_state.rs#L725-L790) 明确控件树可能不完整。看不到条目时不推断该功能不存在。

准备实机验收时，先在独立测试账号核实以下内容。

- Apple 芯片与 Intel 各自完成已签名包启动、PID 文件和 socket 归属、控制台字段及普通 SSH 会话下 LaunchServices 可用性检查。
- 首次授权、录屏未授权、已授权、撤销授权四种状态分别检查。关注 Tahoe 额外提示，确认任务本身不会代用户操作系统授权界面。
- 两个同名窗口中只改指定控件，独立读回。观察后台操作对用户焦点的实际影响，再核验前台快捷键、跨 Space、Retina 窗口和双屏局部图的位置。
- 在控制后锁屏、换用户、关闭应用、断连和撤销任务，确保旧动作不再送出，回收私有实例并保留用户原服务。
