# PI Coffee 的 macOS 和 Linux 桌面方案

2026-12-19 · 技术调研与建议 · 关联 Server #182、#238、#239、#240

**建议复用一套 Desktop Runner。** Codex 和 Pi 继续用同一套工具，Host 统一处理选机、授权、传输、停止与回执。设备端按实际图形会话选择 Windows、macOS、Linux X11 或 Linux Wayland 执行器。单独决定如何取得这次工作的桌面。用户协助复用指定桌面，无人值守测试可以使用专门创建的隔离桌面。

**最重要的区别**　若用户说“修改我已经打开的工程”，在新虚拟桌面打开同名文件不能算成功。若用户说“在干净环境测试这个构建”，新桌面往往更适合。两者即使在同一台机器上，也必须绑定不同的目标。

这是源码和一手资料调研。未登录测试机、运行测试、改变设置或发布版本。以下的支持范围和优先级均为建议。

## 1. 先决定用户体验

| 目标 | 希望实现的常用路径 | 第一次缺条件时 | 切勿推断 |
|---|---|---|---|
| Mac 个人电脑 | 通过 SSH 核对已选用户，复用该用户的图形助手。先读控件、改值、验证结果 | 指明需要登录桌面、批准助手、辅助功能或屏幕录制中的哪一项 | SSH 成功、卷已解锁、返回了一张图都不能证明看到了目标窗口 |
| Mac 专用测试机 | 先用已登录的测试账号。后续评估在 Apple 芯片 Mac 上维护独立测试虚拟机 | 测试镜像未准备、系统授权失效，给出明确状态 | 不承诺在任意未登录的 Mac 上从 SSH 自动建立可用用户桌面 |
| Linux 个人电脑 | 找到用户当前的 X11 或 Wayland 图形会话，先查 AT-SPI 控件 | 会话不明、系统授权或窗口分享缺失时提示对应步骤 | 不能在新显示器或 XWayland 中假装控制了原来的原生 Wayland 窗口 |
| Linux 专用测试机 | 对可在新会话启动的普通应用，优先评估独立 X11 虚拟显示、窗口管理器和会话服务 | 应用依赖真实 GPU、桌面合成器或原生 Wayland 时，调度到相符的测试环境 | 虚拟显示通过不代表显卡、真实 Xorg 或 Wayland 通过 |
| Windows | 保留现有 SSH 方案，受管 RDP 只作为另行授权的会话准备路径 | 继续按原 Windows 方案区分缺会话、锁定和登录授权 | 不要求 Mac 或 Linux 都装 RDP，也不把 Windows 计划中的缺口算成已实现 |

## 2. 现有代码能复用到哪里

审阅范围为本地候选 Server `f20e1db` 和设备 `76ae9ab`。两者在各自仓库的 `feature/desktop-ssh-p0-p6` 分支，后续应以实际合并版本复核。Server 主线为 `94a3a6c`。设备 GitHub 主线 `b207aee` 与 Gitea `f7b9486` 文件树相同。候选助手 0.5.2 本身仍是 Windows 包。

| 位置 | 核实的现状 | 跨平台改造 |
|---|---|---|
| Server 的 `src/host/runners.ts`、`public/runners.js` | 个人 SSHME 接受 Windows、Linux、macOS。普通测试机保存明确拒绝非 Windows。Web 测试机表单仍围绕 Windows + WSL。 | 两种入口共享目标描述，Work 允许原生 Mac、Linux。保留现有 Windows + WSL 配置。WSL 为命令环境，不能推断它拥有宿主的图形桌面。 |
| `src/host/tool-registry/runner.ts`、`transfer.ts`、`runner-ssh.ts` | 底层已有 POSIX 命令和文件传输。注册中心命令与传输仍检查 Windows，文件核验使用 PowerShell。 | 采用匹配目标的命令、路径和校验适配器。保留作用域、文件边界、摘要、防重复与目标复核。命令和文件能力不依赖 GUI。 |
| `src/host/desktop/routing.ts`、`tools.ts`、`public/desktop.js` | 已经按个人绑定和 Work 默认目标路由，但提示与报错仍假定 Windows。 | 保留目标选择顺序，按设备实际能力返回缺少的唯一下一步。普通 Chat 不新增机器提示词。 |
| `packages/desktop-runner/agents.ts`、`transport.ts`、`src/host/server.ts` | 目标用 `windows` 布尔值。观察、用户确认、同机校验与备用接管存在多处限制。 | 目标描述携带平台和用途，实际能力随会话握手返回。逐处改造，不能只删除 `windows_required`。HCU 继续限定在原有已验证范围。 |
| `src/host/desktop/ssh-stream.ts`、`launch.ts`、`runners.ts` 的 `matchDesktop` | 固定调用 Windows 启动脚本和本地标记。二进制 SSH 通道、握手、分块、心跳与 Windows 引导混在同一路径。 | 复用 SSH、固定主机身份、分帧和传输限额，拆开包选择、引导程序和同用户图形会话证明。不得用 SSH 通道直接模拟输入。 |
| 设备包 `omp-pin.mjs`、`omp-worker.mjs`、`omp-session.mjs` | 固定 Oh My Pi 19.7.1、Windows x64 和 Bun 1.4.4。现有适配按数字窗口句柄和 PID 配对，部分菜单、启动应用及角色映射有 Windows 假设。 | 给每种经过验证的系统与架构建立独立制品清单。窗口标识改用不透明引用。保留原控件比对和写后回读。 |
| 设备包 `desktop.mjs`、`on-demand.mjs`、`arbiter.mjs`、`receipts.mjs` 及 Server `operations.ts` | 批处理、结果未知、按请求号查回执已有基础。当前写入仲裁对象存在于单个进程，Windows 还依赖急停热键独占。 | 共享批处理与回执语义。在同一图形会话内由单一助手仲裁主、备进程，分别验证本机停止通道。 |

## 3. 开源项目给出的直接证据

### Oh My Pi 仍是首选的通用执行库

先核对本项目固定的 [v19.7.1 原生包](https://github.com/can1357/oh-my-pi/blob/v19.7.1/packages/natives/package.json)，再比对 [本次读取的上游快照 8894f6f](https://github.com/can1357/oh-my-pi/tree/8894f6f8e14a056e48b35d0c8d3dd7067f8b2cb2)。上游快照包版本为 19.8.4。本次没有升级依赖。

- [独立 desktop 入口](https://github.com/can1357/oh-my-pi/blob/v19.7.1/packages/natives/native/desktop.js)按需创建会话。[加载器](https://github.com/can1357/oh-my-pi/blob/v19.7.1/packages/natives/native/loader-state.js#L31-L40)列出 Darwin 和 Linux 的 x64、arm64。可以先试现成原生层，目标机不必运行完整模型客户端。清单里有平台名称不代表二进制、系统库和权限组合已经验证。
- [macOS 后端](https://github.com/can1357/oh-my-pi/blob/v19.7.1/crates/natives/src/desktop/macos/mod.rs#L93-L132)分别给出录屏、辅助功能、后台输入、事件监听、锁定和显示状态。后台输入还依赖 SkyLight 能力。安全输入状态可能让全局 Escape 监听失效。不能把安装成功等同于能后台操作和急停。
- [Linux 后端选择](https://github.com/can1357/oh-my-pi/blob/v19.7.1/crates/natives/src/desktop/linux/mod.rs#L40-L51)优先识别 Wayland，再考虑 X11。SSH 进程的环境无法证明它归属于正确的图形会话。应在目标用户会话里初始化执行器。
- [X11 输入实现](https://github.com/can1357/oh-my-pi/blob/v19.7.1/crates/natives/src/desktop/linux/x11/input.rs#L1-L14)区分真实桌面输入、独立输入设备和窗口事件。工具包可能拒收后台事件。必须核验应用结果，不能以发送成功作为完成。
- [Wayland 能力报告](https://github.com/can1357/oh-my-pi/blob/v19.7.1/crates/natives/src/desktop/linux/wayland/mod.rs#L282-L346)明确不提供通用逐窗后台输入、强制切前台、全局 Escape 和隔离窗口截图。其原生输入与捕获权限可能仍需提示。AT-SPI 控件动作应当单独判断。
- [Linux 连续画面检查](https://github.com/can1357/oh-my-pi/blob/v19.7.1/crates/natives/src/desktop/feed/login.rs)核对进程所属登录实例、图形类型、活动状态及锁定。仅给一个 SSH 进程指定显示名不能满足这些条件。无本地登录的虚拟显示也可能不满足该接口，需单独测试，不能跳过检查。
- [上游工具文档](https://github.com/can1357/oh-my-pi/blob/v19.7.1/docs/computer-use.md)说明默认后台路径可能回退到前台，且其 Eval 运行时并非隔离环境。Coffee 保留有限动作接口和独立前台许可，不把通用脚本执行暴露给模型。

### 可借鉴的其他实现

| 参考项目 | 借用什么 | 边界与取舍 |
|---|---|---|
| [Cua Driver 平台矩阵](https://cua.ai/docs/cua-driver/concepts/platform-support)与[测试说明](https://github.com/trycua/cua/blob/main/libs/cua-driver/docs/linux-desktop-validation.md) | Linux 按 Xorg、GNOME、KDE、Sway、niri 和 XWayland 分开验收，按工具包列支持能力。可作为独立交叉验证驱动。 | GNOME 有额外窗口定位条件，KDE 仍有实验限制。不能把一个桌面环境的成绩推广到所有 Wayland。只评估[默认无模型驱动](https://github.com/trycua/cua/blob/main/libs/cua-driver/README.md)，不引入视觉小模型或额外云服务。 |
| [Peekaboo 权限说明](https://github.com/openclaw/Peekaboo/blob/main/docs/permissions.md#L61-L80)及[Swift 组件](https://github.com/openclaw/Peekaboo/blob/main/Package.swift) | 让已有权限的 Mac 图形助手通过本机桥接执行。可验证 AutomationKit 或 Bridge 是否能补足 OMP 的单窗操作。 | SSH 下直接抓图可能只有壁纸或被遮盖。验证真实窗口标志。先验证独立组件、依赖和签名，不引入另一套模型服务。 |
| [Cua Spaces 与 Lume](https://github.com/trycua/cua#lume)及 [Lume 文档](https://cua.ai/docs/lume) | 将专用测试环境做成可重建的虚拟机，适合重复验收。 | macOS 虚拟机依赖兼容的 Apple 芯片 Mac。现有 Linux Host 负责调度，不能据此假设 Linux 可直接运行 macOS 客体。 |
| [GNOME Remote Desktop](https://github.com/GNOME/gnome-remote-desktop/blob/main/README.md) | 把协助已有用户、单用户无显示器会话和远程登录分开。 | 仅作已配置 GNOME 环境的可选会话提供方。不同模式和版本的协议支持有差异。 |
| [RustDesk Wayland 后端](https://github.com/rustdesk/rustdesk/blob/master/src/server/wayland.rs) | 借鉴 Portal 不可用、缺显示源、PipeWire 与逻辑尺寸不一致时的诊断。 | 参考行为与测试场景。该仓库采用 [AGPL-3.0](https://github.com/rustdesk/rustdesk/blob/master/LICENCE)，不直接复制代码。 |

## 4. 建议的共用架构

```text
Codex MCP  /  Pi 扩展
          │   搜索、调用
Host Tool Registry
          │   desktop.status / desktop.inspect / desktop.run
Desktop Runner 核心
          ├─ 账号、任务代次、用途、设备、登录实例、窗口
          ├─ 控制授权、前台许可、独占、回执、停止
          └─ 既有 SSH 二进制 RPC
                     │
              设备接收端
                     │   受限的本机 IPC
              目标会话内的助手
                     ├─ 会话状态、授权、急停
                     ├─ 窗口和控件、后台动作
                     └─ 必要时捕获窗口、读回与验证
```

**按职责分开。** 同一台 PC 可以同时存在多个桌面。建议使用设备、用户、登录实例和显示标识共同限定会话，窗口再绑定进程实例与本次观察版本。任何一项变化都使旧视图失效。模型不传主机、账号、会话号、显示名或工具路径。

| 建议接口 | 谁负责 | 关键结果 |
|---|---|---|
| `TargetResolver` | Host | 显式个人绑定优先，否则按项目使用已配置测试机。配置失效就停，不猜另一个目标。 |
| `SessionProvider` | 每个平台及用途 | 区分已有桌面、可分配的专用桌面、缺登录、锁定、有歧义或状态未知。只有预授权的专用环境才可分配新桌面。 |
| `DesktopDriver` | 图形会话内助手 | 窗口枚举、控件观察、限定动作与结果回读。先接 OMP，再按缺口选单一补充实现。 |
| `CaptureProvider` | 图形会话内助手 | 区分保证单窗隔离、仅能共享显示器、无图像能力。缩放、位置、遮挡和帧过期由设备检查。 |
| `SafetyController` | Host 与助手 | 独占写入、停止、用户接管、权限撤销和回执对账。助手直接执行本机停止，不等待 SSH。 |

接口名称为设计建议。MCP 保留在客户端与 Host 之间，设备优先复用 SSH RPC。无需在客户机暴露另一个公网或局域网 MCP 服务。Windows 的 WSS 手动分享保留原行为。

**发现与授权**　纯状态查询只返回已知信息和新鲜度，不建连或拉起系统授权。首次明确的 GUI 需求触发 `inspect`，设备返回当前能力和缺项。建议至少区分控件读、控件写、后台窗口输入、前台输入、隔离捕获和本地停止。每项允许“可用、需授权、不可用、未知”四种结果。只将与当前操作有关的阻塞项给模型和 Web。

**执行与性能**　先读取限窗控件，按角色、名称、属性选择。设备一次接收一批步骤，逐步检查接收者和作用结果。优先系统事件与短时局部回读。控件无法识别再请求限定区域图像，不持续向模型发桌面视频。没有可验证的隔离截图就停在语义路径。可获准的视觉操作也要绑定新帧。主执行器明确尚未派发、旧控制已撤销、目标仍可核实，才允许另一实现重新观察。锁屏、拒绝、停止、未知写入不触发自动换工具。

## 5. macOS 实施建议

**首个试点**　Apple 芯片、macOS 15 或更高版本、已登录用户，先验证 TextEdit 和一个 Electron 应用。这是试点范围，不代表其他机型不支持。

1. **启动与身份。** 采用稳定签名身份的菜单栏助手，使用 [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice) 管理用户登录项或 LaunchAgent。SSH 接收端通过受限的本机 IPC 找到该用户的 Aqua 图形会话助手，用对端身份和本轮请求核验。系统后台服务只做非图形工作。参见 [Apple 进程上下文](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/DesigningDaemons.html)。
2. **按需授权。** 在真实执行进程分别检查[辅助功能](https://support.apple.com/guide/mac-help/allow-accessibility-apps-to-access-your-mac-mh43185/mac)、[屏幕录制](https://support.apple.com/guide/mac-help/control-access-to-screen-and-system-audio-recording-mchld6aa7d23/mac)和停止通道。只有辅助功能可用且能确认窗口时，让纯控件题继续。若缺图像或热键权限，只明确说明受影响的能力。系统批准后复核，不能靠重复启动蒙混过关。
3. **静默执行。** 优先复用 OMP 的 AX 能力。对缺口采用 Apple 的 [AX 属性写入](https://developer.apple.com/documentation/applicationservices/1460434-axuielementsetattributevalue)、[控件动作](https://developer.apple.com/documentation/applicationservices/1462091-axuielementperformaction)、[事件通知](https://developer.apple.com/documentation/applicationservices/1462089-axobserveraddnotification)。非标准控件按支持情况降级。后台失败不能擅自激活应用。
4. **图像与停止。** 使用 [ScreenCaptureKit 的单窗过滤](https://developer.apple.com/documentation/screencapturekit/sccontentfilter)。验证 Retina 比例、跨屏和被遮挡窗口。保留菜单栏停止入口。若实际运行环境无法满足本机急停条件，停用写入。锁屏、快速切换用户或睡眠后重新核验。
5. **无人登录。** [Apple DTS](https://developer.apple.com/forums/thread/775067)说明没有通用受支持方式在后台为指定用户创建图形登录。即便特定 Apple 芯片和 macOS 26+ 条件下可[远程解锁 FileVault](https://support.apple.com/guide/security/managing-filevault-sec8447f5049/web)，磁盘可读仍不能作为图形登录证据。个人机提示手动登录。专用测试机另行验证受管 Mac 虚拟机或已配置的[屏幕共享虚拟显示](https://support.apple.com/guide/mac-help/screen-sharing-type-options-on-mac-mchl1883115d/mac)，不预设 Linux Host 能代替 Apple 屏幕共享客户端。

## 6. Linux 实施建议

**先按业务目的分类，再按显示系统选驱动。** 同一 Wayland 桌面可能同时运行 XWayland 应用。检测目标窗口属于哪种后端，不能看到 DISPLAY 就认定全部都是 X11。

### 6.1 个人电脑或已有工作桌面

- 在支持 systemd 的发行版，读取 [logind 会话信息](https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.login1.html)并结合助手对目标窗口的实读。会话服务可绑定 [graphical-session.target](https://www.freedesktop.org/software/systemd/man/latest/systemd.special.html)。锁定提示是信号之一，不能单独判定可控。多个候选或会话归属不明时停止。
- 两类桌面都优先 [AT-SPI](https://gnome.pages.gitlab.gnome.org/at-spi2-core/libatspi/) 的可访问对象、动作、可编辑文本、选择与事件。按目标应用实际暴露的接口声明动作。可读取不代表可写入，控件缺失也不等于 SSH 掉线。
- **X11。** 用 OMP 的窗口发现、控件和条件式后台输入。优先具备隔离证明的窗口捕获。无合成器、目标被覆盖或工具包忽略事件时，检查真实应用结果。不可静默完成时上报，不默认转为真实键鼠接管。
- **Wayland。** 先针对 GNOME 做控件与窗口身份验证。需要视觉时检查 [ScreenCast Portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html) 支持的来源类型。优先系统明确授权的单窗口流，经 PipeWire 传给本机助手。若只有整屏，不能用几何裁剪冒充隔离单窗。需要前台原生输入时，在许可范围内走 [RemoteDesktop Portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html) 和受支持的 EIS/libei。
- Portal 是当前桌面向应用提供的授权接口，不负责让用户登录系统。规范支持某些授权恢复，但取决于版本和桌面后端，失效时可能需要用户再次选择。OMP 当前文档明确说明其 Wayland 输入授权不会持久保留。不能承诺一次确认后永久无弹窗。
- GNOME 下先验证不额外安装扩展可完成的动作。需要更可靠的几何或激活能力，再评估 Cua 的合成器适配方式。KDE、Sway、niri 等分别建立证据。未经授权不安装扩展、不改桌面策略，不把真实桌面回退成另一个登录。

### 6.2 专用无人值守测试

**建议先做隔离 X11。** 项目事先选择专用测试环境。SSH 成功后为作业分配有独立生命周期的虚拟显示、窗口管理器、用户会话服务和助手，在里面启动测试应用。只回收自己创建的资源，保留必要的结果与回执。个人 /sshme 不触发这条路径。

- [Xvfb](https://manpages.debian.org/trixie/xvfb/Xvfb.1.en.html) 能在没有物理显示器的机器上提供 X 服务。它本身不提供完整桌面、用户登录、应用无障碍总线或真实 GPU。可按需评估 [Xpra 的独立桌面](https://xpra.org/manual)。
- 第一个实验必须核实窗口管理、AT-SPI、RandR、XTEST、会话隔离、单窗捕获和停止能力。特别验证 OMP 对本地图形登录的要求。若所需能力依赖 Xvfb 无法提供的登录或隔离条件，使用具备完整受管图形登录的专用测试 VM，保留限制。
- 需要原生 Wayland、GPU、游戏或真实桌面行为时，使用对应的专用桌面或虚拟机。合成器内嵌会话适合隔离实验，其结果不能代表普通用户的 GNOME 或 KDE。无人登录且要求操作已有系统用户环境时，可另行评估 GNOME Remote Login 的适用条件。

### 6.3 一次任务实际怎么走

以“把当前窗口的项目名改成中文并保存”为例。模型第一次观察只收到目标窗口、支持的控件动作和必要的文本。第二次请求把改值、确认新值、请求保存和等待新状态组成同一批。助手在本地逐步核对。若弹出另存为或窗口身份变化，停在新界面重新观察。只有控件不足、单窗来源可验证且获得许可时才取图。这是减少远程往返的设计目标，不承诺所有应用都能两次调用完成。

## 7. 研发与验收顺序

| 阶段 | 最小可交付结果 | 失败判据或后续选择 |
|---|---|---|
| P0 共用层 | 用合成设备覆盖 Work 和 /sshme，新增平台描述、会话与能力合同。Windows 旧入口、回执、文件和 WSS 回归。 | 任一入口仍硬编码 Windows、未授权即写、发生跨设备回退，均停止扩展。 |
| P1 Mac 已登录 | 首次授权后再连接，无需重复选机。两个同名 TextEdit 窗口中读盲码、改一项、保存并重开。 | 单凭壁纸、应用列表或成功退出不能通过。若 OMP 无法稳定保持窗口边界，优先验证 Peekaboo 或直接 AX。 |
| P1 Linux 专用测试 | 无人维持客户端的隔离 X11 作业，启动 GTK 文本编辑器，通过控件完成同题，结束后验证资源释放。 | 不能验证独占、捕获隔离、急停或图形会话时，不承诺对应能力。换完整桌面 VM 做对照。 |
| P2 Linux 个人桌面 | 真实 Xorg、GNOME Wayland 分别验证 GTK 和 Electron。至少包含一次用户拒绝 Portal 和一次部分授权。 | 不能静默完成的题明确报受限。无单窗隔离就不传图。不能把 XWayland 成绩算给原生 Wayland。 |
| P3 扩展与冷启动 | KDE 等合成器、Mac 专用 VM、GNOME 远程登录各自验收。 | 只有有需求、获准且走通端到端的组合才列入支持清单。 |

**每个平台的共同题目**

1. 只问项目问题、查状态、传文件，检查没有拉起图形助手、系统授权或截图。首次 GUI 请求再按需准备。普通任务和个人绑定分别跑。
2. 在同名干扰窗旁读取指定窗的新随机码。支持控件的题要求模型图像数为零、焦点和指针无变动。对比应用端和工具端记录。
3. 编辑、保存、重开，应用独立计数为一次，干扰窗保持不变。提交后断开 SSH，查原回执，不重发。
4. 视觉题才请求单窗图。验证跨屏、缩放、遮挡、窗口重建后旧帧全部失效，邻窗标记不进入模型输入。
5. 在批次中途接管、撤权、锁屏、切用户、退出助手和急停，后续输入均为零。各平台实测其停止方式，不能以 Windows 热键实现代替。
6. 对比每题首次成功、端到端中位数与 P90、模型工具调用数、图片块与字节、实际焦点变化、首次准备与人工介入次数。把会话协议本身的流量单列。

**比较原则**　Windows 153 的 42 对、严格胜出及其他门槛继续适用于原 Windows 发布。Mac 和 Linux 要分别确认本地官方 Codex 在同一平台有真实同等入口，再按相同题面、模型、权限和显示条件比较。没有可用原生基线就标记缺证。可用 Cua Driver 作工程对照，不能代替原生 Codex 的胜出证明。

**结论**　最划算的共用单位是一个任务绑定、一个授权与回执协议、一套本地批处理。平台差异集中在谁能创建桌面、谁有权读取窗口、输入能否静默送达，以及怎样证明操作生效。先让 Mac 已登录桌面与 Linux 隔离测试桌面各完成一次真实保存，再扩大平台承诺。
