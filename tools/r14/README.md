# R14.1 · Windows 0.9.3 开发候选

本版 [P0–P6](PLAN-14.1.md) 见[接入说明](DEVELOPMENT-14.1.md)、[151 验证](../../progress/151/r14.1/README.md)与[设备摘要](provider/pins.json)。Cua 是默认执行器，WGC 和特殊 UIA 先预留接口。P7 尚未执行。

## 历史 · R14 Windows 0.9.2 RC2

RC2 的 [Windows 上线候选说明](RELEASE.md)、[151 真机记录](../../progress/151/r14/README.md)和[开发清单](PLAN.md)对应提交 `c67860f`。Provider 0.13.0 接回既有 Work 和显示管理，未动正式服务。

## 历史 · Windows 0.9.1 只读加速预览

参见[实测、局限和替换判断](../../progress/153/r14-preview/README.md)。这个包只验证 Windows 只读观察的加速方案。0.9.0、R13.2 npm 包和 V2 仍使用原来的版本和摘要。没有部署生产服务或更改 153 的正式运行库。

## 如何选择执行器

1. 保留原有 OnDemand、Windows 选窗和授权。只有本次许可为 view 且受信运行库有可用的 Cua Driver 时，才尝试经私有标准流读取当前窗口控件。首次会核实两个可执行文件的固定摘要，驱动需要版本握手。进程内关闭产品遥测，不启动常驻服务。
2. 一个只读许可内复用进程，按 PID 和句柄读窗，读后用 PI Coffee 原有枚举器重新核对窗口身份、标题、归属和会话。过滤受保护元素，不把驱动令牌传到工具外。只读结果不发放输入动作。窗口变更和撤权使旧结果无效。
3. 缺包、驱动不可用或空树可在身份有效时使用原读窗能力。请求图片和 OCR 仍由本机原执行器执行。观察路径不在同一次操作中切换写入执行器。
4. 结束只读授权时关闭对应驱动。停止未确认则拒绝升权。控制授权重新读取原生控件，复用原输入、局部图、回执与停止逻辑。专门的严格后台模式、保存后的写入限制和进程释放逻辑没有在这里重写。

## 构建与核验

仅在获准的 Windows 测试机上构建。需要 Node 22.19 以上、Windows tar.exe、PI Coffee 0.9.0 原始 ZIP。以当前树为起点，在新目录运行以下命令。

```powershell
node tools/r14/pack-device.mjs PI-Coffee-Windows-Assistant-0.9.0.zip out
```

构建器校验旧包及旧清单，保留原设备文件，加入 preview、candidate 和来自 R13 的标准流驱动模块。在 provider-panel 组装桌面执行器的地方接入新入口，再生成新清单和 ZIP。输出版本 0.9.1，文件名及摘要见 pins.json。原包和旧会话保持独立。压缩结果若因运行时不同出现变化，应重新核对清单。

本预览不分发 Cua 的 Windows 二进制。为预览单独准备受信运行库，在其 components/cua-driver-0.84.1-win-x64 目录放置 [Cua 官方 0.84.1 x86_64 CLI 压缩包](https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.84.1/cua-driver-rs-0.84.1-windows-x86_64-cli.zip) 解包后的文件，保留第三方许可。上游 ZIP SHA-256 为 `31780f43beae61b25a8f20d0af99fb7e19c0fcfd016c5ff9d08211d3a161f4a7`。当前还没有接入生产 Host 的自动分发。不能直接替换原 Host 的 ZIP 或跳过摘要核对。

## 复现本次对照

- 仅使用 153 的独立交互会话。测试根目录放 bench.mjs、summary.mjs、R13 的 driver.mjs 和 png.mjs。把 0.9.0 解到 pi，0.9.1 解到 preview/engine，Cua 官方 CLI 包去掉外层目录解到 cua。混合组另按上述说明在 preview/runtime 中准备 Cua。运行预览契约测试时，把 preview.test.mjs 的两个相对导入指向预览包的 on-demand.mjs 和 preview.mjs，执行 `node --test preview.test.mjs`。
- 按[样本说明](fixture/README.md)编译 CoffeeTwin.exe。DX11 使用[图形样本](../r9/fixture/README.md)编译为 Scene14.exe。本轮临时副本的时限缩短到 180 秒，首次命中后 25 秒自行退出。渲染与命中判断保持原样。计时退出仅用于资源收尾。
- 为每个试次建立新的 4–12 位字母数字目录。由受信测试控制器在已授权的交互会话中启动 `node bench.mjs <目录名> <pi|cua|mixed> <twin|dx11|note>`。程序只启动自己的测试实例。按 ready.json 确认应用 PID，外部控制端检查交互登录、用户和测试目标。助手层测试不代表生产网页模型自主操作。
- 测试控制器按照顺序提供单份请求文件 1.in、2.in 等，按对应序号读取 JSON 回执和可选的临时图。只接受 coffee_desktop.inspect、coffee_desktop.run 和 stop。先按本次标题或应用名观察，有歧义时逐个查看返回 ID，按已观察 ID 设置 requestControl。确认 control 后才使用新 view、控件或帧。每个 run 只传一个 step，局部点击由适配器添加 waitChange。Cua 组的变化需另行观察。结果不明时严禁重放。SSH 不模拟输入。
- 本轮合成文字固定为 `Coffee 153 中文`。后台保存只操作 A，B 用来观察焦点和点击。记事本只处理新建的独立文本文件。图形样本使用整窗读取随机编号，按现场局部图选点，核对新编号和应用事件。
- 关闭助手后独立核对应用、测试进程、驱动、启动任务和原登录保护状态。summary.mjs 仅输出测试目录中的计时、结果码、事件和合成文件摘要。原始截图、逐次控件内容和真实设备配置不得随报告提交。
