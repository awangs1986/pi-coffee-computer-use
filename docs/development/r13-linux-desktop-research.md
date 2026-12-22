# R13 Linux 桌面调研 · GNOME、KDE Plasma、Xfce

2026-12-22 · 对照 Computer Use R12 5314c21。范围只含这三种桌面。以下是上游代码与文档核对，没有读取测试机配置或运行测试。机器所用的具体版本、显示协议、权限与控件覆盖率均待实测。

**建议先在 Xfce 的 GTK 应用验证后台控件，再复用同一实现到 GNOME 和 KDE。** 三种桌面共用一套 AT-SPI 控件操作。截图和前台输入按实际会话选择 X11 或 Wayland，焦点、缩放、权限及特定方法的兼容性再按需处理。不要维护三套应用操作脚本。

## 1　Xfce 的控件能否直接操作

以 Xfce 4.20 的文件管理器 Thunar 为例。应用的 GTK 3 和 Exo 控件通过 ATK 提供无障碍对象，AT-SPI 是助手可调用的跨进程接口。能否操作取决于当前对象暴露的接口、状态和应用实现。Xfce 自身有[辅助技术启动选项和 AT-SPI 组件检查](https://github.com/xfce-mirror/xfce4-settings/blob/xfce4-settings-4.20.0/dialogs/accessibility-settings/main.c#L65-L100)。实际探测要读到目标应用的节点，不能仅检查选项。

| 业务动作 | 上游如何实现 | PI Coffee 应核实 |
|---|---|---|
| 修改路径输入框 | [ThunarPathEntry 继承 GtkEntry](https://github.com/xfce-mirror/thunar/blob/thunar-4.20.0/thunar/thunar-path-entry.c#L180-L194)。[GTK 可编辑接口](https://github.com/GNOME/gtk/blob/gtk-3-24/gtk/a11y/gtkentryaccessible.c#L1218-L1231)检查可编辑性后直接设值 | 输入前看可编辑状态，写后读回。设值与真正进入目录分别核对 |
| 按按钮或切换选项 | [Thunar 设置页](https://github.com/xfce-mirror/thunar/blob/thunar-4.20.0/thunar/thunar-preferences-dialog.c#L325-L399)使用标准 GTK 控件。[按钮的无障碍动作](https://github.com/GNOME/gtk/blob/gtk-3-24/gtk/a11y/gtkbuttonaccessible.c#L228-L245)检查可见和可用后调用点击处理 | 读回选中状态、打开的对话框或目标值。不要为确认是否生效再按一次 |
| 选中一个文件 | [图标视图采用 ExoIconView](https://github.com/xfce-mirror/thunar/blob/thunar-4.20.0/thunar/thunar-abstract-icon-view.c#L182-L205)。[Exo 的选择接口](https://github.com/xfce-mirror/exo/blob/exo-4.20.0/exo/exo-icon-view-accessible.c#L1796-L1822)可以按当前子项索引选中，[列表视图](https://github.com/xfce-mirror/thunar/blob/thunar-4.20.0/thunar/thunar-details-view.c#L293-L312)还可走 [GTK 树视图选择接口](https://github.com/GNOME/gtk/blob/gtk-3-24/gtk/a11y/gtktreeviewaccessible.c#L909-L945) | 读取当前子项名称与身份，选择后重新读选中项。目录刷新或排序改变后废弃旧索引 |
| 打开一个文件夹 | [Exo 的 activate 动作](https://github.com/xfce-mirror/exo/blob/exo-4.20.0/exo/exo-icon-view-accessible.c#L77-L124)由应用处理，与选择是不同的动作 | 先确认用户要求打开，随后核对目录变化。仅要求选中时不得触发打开 |

**最值得补的接口是通用列表选择。** [AT-SPI Selection.SelectChild](https://gnome.pages.gitlab.gnome.org/at-spi2-core/libatspi/method.Selection.select_child.html) 通过[桥接层](https://github.com/GNOME/at-spi2-core/blob/main/atk-adaptor/adaptors/selection-adaptor.c#L82-L101)调用控件选择接口。Oh My Pi [公开类型](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/packages/natives/native/index.d.ts#L247-L273)有控件查找、执行动作、设值与文本选区。文本选区不等同于选文件。在所查 Linux 实现中，组合框会[通过 Selection 读取已选项](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax/combo.rs#L215-L255)，未找到面向任意列表的独立 selectChild 入口。建议先复用现有动作，缺失时再补通用 Selection 支持。

[ATK 的动作桥接](https://github.com/GNOME/at-spi2-core/blob/main/atk-adaptor/adaptors/action-adaptor.c#L204-L239)可能先把动作排入队列就返回。[文本桥接](https://github.com/GNOME/at-spi2-core/blob/main/atk-adaptor/adaptors/editabletext-adaptor.c#L33-L52)也可能在调用后直接回成功。后台操作必须核实真实效果。直接调用控件无需移动鼠标，但应用可能自行弹窗、激活或抢键盘。用户要求不打扰时，已知会抢焦点的动作应避开。

## 2　Oh My Pi 哪些地方有桌面差异

核对了与 R12 依赖同版本的 [v19.7.1 源码](https://github.com/can1357/oh-my-pi/tree/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux)及调研时的 [main 快照](https://github.com/can1357/oh-my-pi/tree/acf6d9ef279a4a8787b8320cb59840aee420d217/crates/natives/src/desktop/linux)。这两份的 linux 子目录 Git 树标识均为 `43f7cd62c7f0de25e256aef0a2ee130a6dc17b6d`。结论限于这一目录。此前 [18.0.6 的 Wayland 故障报告](https://github.com/can1357/oh-my-pi/issues/9935)不能代表该版本。

- **共用路径。** [入口](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/mod.rs#L42-L52)先检查 WAYLAND_DISPLAY，再检查 DISPLAY。[X11](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/x11/mod.rs#L17-L47) 和 [Wayland](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/wayland/mod.rs#L282-L304)都接入 AT-SPI。直接[写文本并回读](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax.rs#L1314-L1352)与[执行控件动作](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax.rs#L1902-L1924)可复用。画面、控件与原生输入分别探测。
- **GNOME 与 KDE 的焦点。** GNOME Shell 主舞台和 Plasma 屏幕键盘都可能自报活动。[焦点消歧](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax.rs#L238-L282)先排除合成器的干扰，再考虑标题和键盘焦点。无法唯一判断时不猜窗口。[两种桌面的用例](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax.rs#L3059-L3098)有直接参考价值。
- **KDE X11 有显式特殊分支。** 上游为避免部分 Plasma 6 和 Qt 6 会话在虚拟设备热插拔时崩溃，[识别 KDE X11](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/x11/toolkit.rs#L101-L145)并[禁用该后台虚拟输入路径](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/x11/input.rs#L1488-L1503)。此限制只针对这一条输入路径，不能据此禁用标准控件操作，也不能直接推断虚拟手柄的兼容性。
- **KDE Wayland 的文本与点击。** [libei 输入](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/wayland/libei.rs#L847-L871)依据实际文本设备选择完整字符串的发送方式，防止混合输入顺序变化。Qt 多击间隔的问题由[公共点击代码](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/mod.rs#L15-L37)处理。建议单独核对中英文混输与一次双击的实际效果。
- **Xfce。** 在所查 linux 目录的 29 个 Rust 源文件里未找到以 Xfce、Xfwm 或 Thunar 命名的专门分支。标准控件优先走共用适配。Xfce 未必运行 X11，[4.20 官方说明](https://www.xfce.org/about/tour420/)将 Wayland 支持列为实验性。
- **控件工具包也影响结果。** [组合框的处理](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/ax/combo.rs#L1-L44)区分 GTK、Qt 和 Chromium。部分 GTK 3 选项可直接选择，Qt 隐藏列表的 Toggle 可能只改变行状态。弹出下拉框可能抢走用户键盘，不能统一用“展开再点”。

## 3　其他项目如何处理

| 项目 | 代码证据与借鉴 |
|---|---|
| OpenCode | [检测当前显示后端](https://github.com/anomalyco/opencode/blob/34c8ee1ff09e13d2f774154057398d6bb0575919/packages/desktop/features/windows/src/placement.rs#L219-L238)先看实际显示 ID，之后回退环境变量。[终端清单](https://github.com/anomalyco/opencode/blob/34c8ee1ff09e13d2f774154057398d6bb0575919/packages/desktop/features/open-in/src/linux.rs#L18-L30)和[启动参数](https://github.com/anomalyco/opencode/blob/34c8ee1ff09e13d2f774154057398d6bb0575919/packages/desktop/features/open-in/src/linux.rs#L168-L191)区分 GNOME Terminal、Konsole、xfce4-terminal。所查代码处理自身窗口和启动外部程序，未找到针对三桌面的通用第三方 GUI 控件执行器。 |
| KDE Selenium AT-SPI | [项目说明](https://github.com/KDE/selenium-webdriver-at-spi)与[KDE 官方自动化文档](https://develop.kde.org/docs/apps/tests/appium/)展示 Linux 应用如何通过无障碍对象被 WebDriver 操作。适合参考元素定位、状态断言和测试样例。 |
| RustDesk | [会话发现](https://github.com/rustdesk/rustdesk/blob/2bb79522c04a0b34952f7a86812be60884b824cf/src/platform/linux.rs#L2901-L2922)共用 X11 逻辑。[GNOME 专用路径](https://github.com/rustdesk/rustdesk/blob/2bb79522c04a0b34952f7a86812be60884b824cf/src/platform/linux.rs#L156-L241)读取 Mutter 显示布局。[部分 Plasma 环境](https://github.com/rustdesk/rustdesk/blob/2bb79522c04a0b34952f7a86812be60884b824cf/libs/scrap/src/wayland/pipewire.rs#L41-L57)缺少位置，另有[逻辑尺寸校正](https://github.com/rustdesk/rustdesk/blob/2bb79522c04a0b34952f7a86812be60884b824cf/libs/scrap/src/wayland/pipewire.rs#L1514-L1562)。只借鉴实际布局校验，不在用户要求不打扰时移动鼠标做校准。 |

## 4　截图和输入为何仍需按环境验证

- [GNOME](https://github.com/GNOME/xdg-desktop-portal-gnome/blob/bae15b895154a6d111989163600c10fd59adac20/src/remotedesktop.c#L621-L643)把画面流关联到 Mutter 控制会话。[KDE 控制会话](https://github.com/KDE/xdg-desktop-portal-kde/blob/080fcb2d54d5c1ac354a4fddbd1b40eb8270fd63/src/remotedesktop.cpp#L179-L203)在多屏单源时可能返回整个工作区。PI Coffee 应在设备端裁图，只传目标区域。坐标换算需要流、逻辑尺寸、原图像素尺寸、裁剪偏移和缩放。见 [ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html) 与 [RemoteDesktop](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html)。
- [GNOME](https://github.com/GNOME/xdg-desktop-portal-gnome/blob/bae15b895154a6d111989163600c10fd59adac20/src/screencast.c#L447-L490)和[KDE](https://github.com/KDE/xdg-desktop-portal-kde/blob/080fcb2d54d5c1ac354a4fddbd1b40eb8270fd63/src/screencast.cpp#L80-L105)恢复窗口分享时都可能根据应用 ID 和标题相似度匹配。重连后应重新核对窗口内容和身份，丢弃原画面操作凭证。
- [OMP 的 Wayland 范围校验](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/wayland/mod.rs#L352-L379)指出，窗口流的 ID 不能直接证明它与目标 AT-SPI 对象相同。[原生输入能力探测](https://github.com/can1357/oh-my-pi/blob/e79d8af59aee0a1b441c2d7f725d0681f1780918/crates/natives/src/desktop/linux/wayland/portal.rs#L105-L137)独立于采集。若 Xfce Wayland 使用 [wlr 后端](https://github.com/emersion/xdg-desktop-portal-wlr/blob/670b588d254eb20b79169064bc6c578be468c209/README.md#L3-L10)，该后端只提供截图和投屏，仍需判断有无其他输入服务。
- [GTK 4 无障碍文档](https://docs.gtk.org/gtk4/section-accessibility.html)说明自绘控件需要应用提供相应语义。同一软件在不同桌面上可能暴露相近的控件树。同一桌面上的标准按钮和游戏画布则可能完全不同。已授权、能看到画面、能操作、能够在锁屏后接回，均需独立记录。

## 5　对 PI Coffee 的最小开发和验收建议

R12 当前在 tools/r12/provider/index.mjs 的 attach 和 tools/r12/v2/src/host/tool-registry/service.ts 的 begin 中筛选 Windows，设备驱动还直接引入 Windows 适配。R12 的 OMP 依赖包含 Win32 原生组件。Linux 需另行选择对应原生包和桌面会话，不能把解除 Windows 条件视为完成移植。

1. Host 保持现有工具入口。设备助手在目标用户的图形会话内探测显示协议、AT-SPI 总线、目标窗口和允许的操作。SSH 命令环境可能与用户桌面不同。普通聊天和状态查询不主动弹出共享选择框。
2. 按控件能力选择直接调用。必要时在授权范围内取局部图并用前台输入。用户已要求不打扰时保持限制，无法确认已派发动作的结果时只核验。选择、激活、保存、重开分开回读。
3. 只测三种桌面。各取现有登录的实际协议，不要求先装齐六种组合。三者共用同一个普通 GTK 测试应用，另选一个原生应用查差异。应用名仅作为验收样本。

| 顺序 | 最小实机任务 | 判断依据 |
|---|---|---|
| 1 · Xfce | 在前台另有输入的情况下，给后台标准编辑框设值并读回。用 Thunar 在独立目录只选中一个指定文件，再单独激活一个测试文件夹 | 编辑结果正确。只选择时未打开。激活后目标目录正确。分别记录指针与前台焦点变化 |
| 2 · GNOME | 运行相同 GTK 任务，加入 Shell 概览、同名窗口和一次局部截图 | 识别真正目标，未误操作 Shell。授权提示及本轮获得的画面、输入分开记录 |
| 3 · KDE Plasma | 运行相同 GTK 任务，再用 Qt 应用核对混合文字、下拉框、双击和缩放后的局部坐标 | 文本无错序，选中值真实改变，动作次数正确，换屏后旧坐标失效 |

需要先回答的开发问题是，标准应用的多少步骤可以只靠控件完成。每个失败单独标记为未连入图形会话、无控件树、缺动作、焦点变化、图像映射不明或业务回读不符。这样才能决定应补通用控件接口、某种显示协议，还是桌面环境的兼容逻辑。
